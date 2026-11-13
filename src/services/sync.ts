import type { Session } from "@supabase/supabase-js";
import Dexie from "dexie";
import { db, onSyncedWrite, writeFromCloud } from "../lib/db";
import { requireSupabase } from "../lib/supabase";
import { onOtherTabs, tellOtherTabs } from "../lib/tabs";
import { enqueueReplica, markReplicaEnqueued } from "../repositories/outbox";
import { getCurrentUser, updateUser } from "../repositories/users";
import type { User } from "../types";
import { getSession } from "./auth";
import { pullChanges } from "./pull";
import { pushPending, restoreClockOffset } from "./push";

/**
 * Synchronization with the cloud (RF12): adopting a session, which leaves the
 * user row consistent between device and cloud (RF1), and the loop that keeps
 * uploading the outbox while there is an account. The upload itself is in
 * `push.ts`.
 */

/**
 * Shape of the `users` row in Postgres, in snake_case.
 */
interface RemoteUser {
    id: string;
    uid: string;
    name: string;
    email: string | null;
    base_currency: string;
    timezone: string;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
}

/**
 * Translates the remote row into the client model.
 */
function toLocal(row: RemoteUser): User {
    return {
        id: row.id,
        uid: row.uid,
        name: row.name,
        email: row.email,
        baseCurrency: row.base_currency,
        timezone: row.timezone,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
    };
}

/**
 * Translates the client model into the remote row.
 */
function toRemote(user: User): RemoteUser {
    if (!user.uid) throw new Error("No se puede subir un usuario sin uid");
    return {
        id: user.id,
        uid: user.uid,
        name: user.name,
        email: user.email ?? null,
        base_currency: user.baseCurrency,
        timezone: user.timezone,
        created_at: user.createdAt,
        updated_at: user.updatedAt,
        deleted_at: user.deletedAt ?? null,
    };
}

/**
 * Looks up an account's user. Null when the account has no row of its own yet.
 */
async function fetchRemoteUser(uid: string): Promise<User | null> {
    const supabase = requireSupabase();
    // Without generated database types PostgREST returns `any`; the generic on
    // `maybeSingle` is what restores type checking at this boundary.
    const { data, error } = await supabase
        .from("users")
        .select("*")
        .eq("uid", uid)
        .maybeSingle<RemoteUser>();

    if (error) throw error;
    return data ? toLocal(data) : null;
}

/**
 * Uploads the user, creating or updating it according to its `id`.
 */
export async function pushUser(user: User): Promise<void> {
    const supabase = requireSupabase();
    const { error } = await supabase.from("users").upsert(toRemote(user), { onConflict: "id" });
    if (error) throw error;
}

/**
 * Reconciles a freshly obtained session with whatever is on the device.
 *
 * Two paths, and the difference matters:
 *
 * - **The device already has this account's user** — the page was reloaded
 *   with a live session. Their data stays, pending changes included, and the
 *   sync loop brings what is new. The cloud is not asked, so a device opened
 *   offline is still signed in.
 * - **The account already has a user in the cloud** — an existing account was
 *   signed into on a device with another user, or none. The whole replica is
 *   replaced by the account's, pulled before returning: Settings warns about
 *   it before signing in, and leaving the old rows would keep them pointing at
 *   a user no longer on the device. Pulling first also keeps the screens from
 *   creating the default types anew, stamped now, which would beat the ones
 *   the user already edited in the cloud.
 * - **The account has no user** — this is the sign-up of someone who had been
 *   using the app in local mode. The local row keeps its `id` and only gets
 *   `uid` and `email` filled in (decision 18), which is what later allows
 *   uploading everything already created without reassigning its `userId`.
 *
 * Merging the local data into the existing account instead of discarding it
 * was left out of RF12: the default types and their budgets have ids derived
 * from the user (decision 25), so merging means remapping them.
 *
 * Signing in also fires the auth event, and both adopt the same session: the
 * second joins the adoption under way. Two would each wipe the replica, and
 * the second could do it after the sync loop started on the first.
 */
export function adoptSession(session: Session): Promise<User> {
    const uid = session.user.id;
    if (adopting?.uid === uid) return adopting.user;
    const user = adopt(session).finally(() => {
        if (adopting?.user === user) adopting = null;
    });
    adopting = { uid, user };
    return user;
}

let adopting: { uid: string; user: Promise<User> } | null = null;

/**
 * One adoption, as `adoptSession` describes it.
 */
async function adopt(session: Session): Promise<User> {
    // A reload with a live session: the device already has this user, and
    // there is nothing to ask the cloud, which may not answer. Opened offline,
    // the device stays signed in, and can still sign out (decision 66).
    const uid = session.user.id;
    const email = session.user.email ?? null;
    const local = await getCurrentUser();
    if (local?.uid === uid) return local;

    // Find out whether the account already came with data in the cloud.
    const remote = await fetchRemoteUser(uid);

    // An existing account was signed into: the cloud's replica replaces this
    // one. Nothing on the device is theirs yet, so there is nothing to upload.
    // A row with the local `id` is this device's own sign-up, which another tab
    // or a concurrent auth event already uploaded: wiping would lose its data.
    if (remote && remote.id !== local?.id) {
        await writeFromCloud(async () => {
            await Promise.all(db.tables.map((table) => table.clear()));
            await markReplicaEnqueued(remote.id);
            await db.users.put(remote);
        });
        await pullChanges();
        return remote;
    }

    // This is the sign-up of someone who was in local mode, so a local row must
    // exist; without one there is nothing to migrate nor to associate.
    if (!local) throw new AccountWithoutUserError();

    // The row keeps its `id` and only gains `uid` and `email` (decision 18).
    const migrated = await updateUser(local.id, { uid, email });
    await pushUser(migrated);
    return migrated;
}

/**
 * An account with no user anywhere: its sign-up confirmation was opened in
 * another browser than the one that signed up, such as the mail app's, and
 * the user is still only on that device until it signs in (decision 81).
 */
export class AccountWithoutUserError extends Error {
    constructor() {
        super(
            "Esta cuenta todavía no tiene datos. Entra primero en el dispositivo donde la creaste.",
        );
        this.name = "AccountWithoutUserError";
    }
}

/**
 * Keeps the device and the cloud in step while the device's user has an
 * account (RF12): right away, a couple of seconds after each write, when the
 * connection comes back, when the app gets the focus again, and every minute.
 * `onPulled` runs when a pull changed the replica, to reload what is on
 * screen. Returns the function that stops it.
 *
 * Each turn pulls before it uploads: a purge done on another device is
 * replayed here first, so a pending edit of the purged row is dropped
 * instead of bringing it back in the cloud. Before the first turn the whole
 * replica is enqueued once, which is what takes what was created in local
 * mode, or before RF12, to the cloud (RF1).
 * A failed attempt is left for the next one: everything stays in the outbox.
 * So is an attempt without a session, such as after signing out in another
 * tab: the cloud would refuse every row, and they would be set aside.
 *
 * Only the tab holding the sync lock pulls, so it tells the other tabs, which
 * reload their screens too. `handlers.status` hears how the loop is doing,
 * and again after each write, since what is pending changed.
 */
export function startSync(handlers: SyncHandlers): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<void> | null = null;
    let again = false;
    let retryRefused = true;
    let current: SyncStatus = navigator.onLine ? "idle" : "offline";
    // Who waits for a turn to end: those of the turn running, while it has
    // not pulled yet, and those of the next one.
    let waitingThis: (() => void)[] = [];
    let waitingNext: (() => void)[] = [];
    let pulling = false;
    // A failed turn someone waits for is tried again shortly, a few times.
    let retries = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;

    /** Records and tells how the loop is doing. */
    function report(status: SyncStatus): void {
        current = status;
        handlers.status(status);
    }

    /**
     * One turn at a time in this tab; a trigger during one runs another
     * right after, so no write is left waiting for the next minute.
     */
    function run(): void {
        if (running) {
            again = true;
            return;
        }
        waitingThis = waitingNext;
        waitingNext = [];
        pulling = true;
        running = exclusive(
            async (waited) => {
                const user = await getCurrentUser();
                if (!user?.uid || !(await getSession())) return;
                report("syncing");
                await restoreClockOffset();
                await enqueueReplica(user.id);
                const { applied } = await pullChanges();

                // The screens show what came down before anyone waiting is let go,
                // also what the tab that held the turn pulled: its word that it
                // did may come after.
                if (applied > 0 || waited) await handlers.pulled();
                if (applied > 0) tellOtherTabs("pulled");
                pulling = false;
                await pushPending(retryRefused);
                retryRefused = false;
                await db.syncState.put({ key: "lastSynced", value: new Date().toISOString() });
                report("idle");
            },
            () => waitingThis.length > 0,
        )
            .catch(() => {
                // Offline or unreachable: the next trigger tries again.
                report("offline");

                // Unless someone waits for what is new: a phone waking up gets
                // its connection a moment after the app, and the next trigger
                // may be a minute away. They wait a couple of tries more.
                if (pulling && waitingThis.length > 0 && retries < 2) {
                    retries += 1;
                    waitingNext = [...waitingThis, ...waitingNext];
                    waitingThis = [];
                    clearTimeout(retry);
                    retry = setTimeout(run, 2000);
                }
            })
            .finally(() => {
                running = null;
                pulling = false;
                if (waitingThis.length > 0) retries = 0;
                for (const done of waitingThis) done();
                waitingThis = [];
                if (again) {
                    again = false;
                    run();
                }
            });
    }

    /**
     * Uploads once the writes in progress settle, and says what is pending
     * changed. Each write runs this inside its own transaction; whoever hears
     * it reads the replica, which inside that transaction would join it and
     * have Dexie commit it before the write is done.
     */
    function soon(): void {
        clearTimeout(timer);
        timer = setTimeout(run, 2000);
        Dexie.ignoreTransaction(() => {
            handlers.status(current);
        });
    }

    /** Says so as soon as the device knows it lost the connection. */
    function onOffline(): void {
        report("offline");
    }

    /** Uploads when the app comes back to the screen. */
    function onVisible(): void {
        if (document.visibilityState === "visible") run();
    }

    const stopWrites = onSyncedWrite(soon);
    const stopTabs = onOtherTabs((message) => {
        if (message === "pulled") void handlers.pulled();
    });
    // Hidden, nobody looks at the screens, and coming back runs a turn anyway.
    const every = setInterval(() => {
        if (document.visibilityState !== "hidden") run();
    }, 60_000);
    window.addEventListener("online", run);
    window.addEventListener("offline", onOffline);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", onVisible);
    requestTurn = () => {
        retryRefused = true;
        run();
    };
    awaitTurn = (done) => {
        // A turn that has not pulled yet brings down what is new; one past
        // its pull does not, so the next one does.
        if (running && pulling) waitingThis.push(done);
        else {
            waitingNext.push(done);
            run();
        }
    };
    report(current);
    run();

    return () => {
        stopWrites();
        stopTabs();
        clearTimeout(timer);
        clearTimeout(retry);
        clearInterval(every);
        window.removeEventListener("online", run);
        window.removeEventListener("offline", onOffline);
        window.removeEventListener("focus", run);
        document.removeEventListener("visibilitychange", onVisible);
        requestTurn = null;
        awaitTurn = null;
        for (const done of [...waitingThis, ...waitingNext]) done();
    };
}

/** What the sync loop tells the app. */
export interface SyncHandlers {
    /** A pull changed the replica, in this tab or another: reload the screens. */
    pulled: () => void | Promise<void>;
    /** How the loop is doing; also after each write, since what is pending changed. */
    status: (status: SyncStatus) => void;
}

/**
 * `offline` once a turn could not reach the cloud or the device lost its
 * connection, `syncing` during a turn, `idle` after one went through.
 */
export type SyncStatus = "offline" | "syncing" | "idle";

let requestTurn: (() => void) | null = null;
let awaitTurn: ((done: () => void) => void) | null = null;

/**
 * Runs a turn now, also retrying what the cloud refused before: what the
 * user asks for from the sync screen. Does nothing while no loop is running.
 */
export function syncNow(): void {
    requestTurn?.();
}

/**
 * Runs a turn that brings down what is new, and settles once it ended and the
 * screens show what came down, or failed. Settles at once when no loop runs,
 * as in local mode.
 */
export function syncAndWait(): Promise<void> {
    return new Promise((resolve) => {
        if (awaitTurn) awaitTurn(resolve);
        else resolve();
    });
}

/**
 * Runs a sync step in one tab at a time: two tabs uploading the same outbox
 * would send everything twice. When another tab holds it, this one skips the
 * turn, unless someone waits for it: then it waits for the other tab and runs
 * after it, telling the task it `waited`. Without the Web Locks API, as in
 * tests, it just runs.
 */
async function exclusive(
    task: (waited: boolean) => Promise<void>,
    awaited: () => boolean,
): Promise<void> {
    const locks = navigator.locks as LockManager | undefined;
    if (!locks) {
        await task(false);
        return;
    }
    const ran = await locks.request("payments-app-sync", { ifAvailable: true }, async (lock) => {
        if (!lock) return false;
        await task(false);
        return true;
    });
    if (ran || !awaited()) return;
    await locks.request("payments-app-sync", () => task(true));
}
