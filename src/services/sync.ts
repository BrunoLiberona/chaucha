import type { Session } from "@supabase/supabase-js";
import { db, onSyncedWrite } from "../lib/db";
import { requireSupabase } from "../lib/supabase";
import { enqueueReplica, markReplicaEnqueued } from "../repositories/outbox";
import { getCurrentUser, updateUser } from "../repositories/users";
import type { User } from "../types";
import { getSession } from "./auth";
import { pushPending } from "./push";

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
 * - **The account already has a user in the cloud** — either an existing
 *   account was signed into, or the page was reloaded with a live session. The
 *   cloud's user row wins. If it is a different user from the one on the device,
 *   the whole replica is replaced, accounts included: Settings warns about it
 *   before signing in, and leaving them would keep rows pointing at a user no
 *   longer on the device. If it is the same user, their data stays: whatever
 *   the outbox still holds has not reached the cloud yet.
 * - **The account has no user** — this is the sign-up of someone who had been
 *   using the app in local mode. The local row keeps its `id` and only gets
 *   `uid` and `email` filled in (decision 18), which is what later allows
 *   uploading everything already created without reassigning its `userId`.
 *
 * Merging the local data into the existing account instead of discarding it
 * was left out of RF12: the default types and their budgets have ids derived
 * from the user (decision 25), so merging means remapping them.
 */
export async function adoptSession(session: Session): Promise<User> {
    // Find out whether the account already came with data in the cloud.
    const uid = session.user.id;
    const email = session.user.email ?? null;
    const remote = await fetchRemoteUser(uid);

    // An existing account was signed into: the cloud wins.
    if (remote) {
        const local = await getCurrentUser();
        await db.transaction("rw", db.tables, async () => {
            if (local?.id !== remote.id) {
                await Promise.all(db.tables.map((table) => table.clear()));
                // Nothing on the device is theirs yet, so there is nothing to upload.
                await markReplicaEnqueued(remote.id);
            }
            await db.users.put(remote);
        });
        return remote;
    }

    // This is the sign-up of someone who was in local mode, so a local row must
    // exist; without one there is nothing to migrate nor to associate.
    const local = await getCurrentUser();
    if (!local) {
        throw new Error(
            "La cuenta no tiene un usuario asociado y no hay datos locales que migrar.",
        );
    }

    // The row keeps its `id` and only gains `uid` and `email` (decision 18).
    const migrated = await updateUser(local.id, { uid, email });
    await pushUser(migrated);
    return migrated;
}

/**
 * Keeps the outbox going up while the device's user has an account (RF12):
 * right away, a couple of seconds after each write, when the connection
 * comes back, when the app gets the focus again, and every minute. Returns
 * the function that stops it.
 *
 * Before the first upload the whole replica is enqueued once, which is what
 * takes what was created in local mode, or before RF12, to the cloud (RF1).
 * A failed attempt is left for the next one: everything stays in the outbox.
 * So is an attempt without a session, such as after signing out in another
 * tab: the cloud would refuse every row, and they would be set aside.
 */
export function startSync(): () => void {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running: Promise<void> | null = null;
    let again = false;
    let retryRefused = true;

    /**
     * One upload at a time in this tab; a trigger during one runs another
     * right after, so no write is left waiting for the next minute.
     */
    function run(): void {
        if (running) {
            again = true;
            return;
        }
        running = exclusive(async () => {
            const user = await getCurrentUser();
            if (!user?.uid || !(await getSession())) return;
            await enqueueReplica(user.id);
            await pushPending(retryRefused);
            retryRefused = false;
        })
            .catch(() => {
                // Offline or unreachable: the next trigger tries again.
            })
            .finally(() => {
                running = null;
                if (again) {
                    again = false;
                    run();
                }
            });
    }

    /** Uploads once the writes in progress settle. */
    function soon(): void {
        clearTimeout(timer);
        timer = setTimeout(run, 2000);
    }

    /** Uploads when the app comes back to the screen. */
    function onVisible(): void {
        if (document.visibilityState === "visible") run();
    }

    const stopWrites = onSyncedWrite(soon);
    const every = setInterval(run, 60_000);
    window.addEventListener("online", run);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", onVisible);
    run();

    return () => {
        stopWrites();
        clearTimeout(timer);
        clearInterval(every);
        window.removeEventListener("online", run);
        window.removeEventListener("focus", run);
        document.removeEventListener("visibilitychange", onVisible);
    };
}

/**
 * Runs a sync step in one tab at a time: two tabs uploading the same outbox
 * would send everything twice. When another tab holds it, this one skips the
 * turn. Without the Web Locks API, as in tests, it just runs.
 */
async function exclusive(task: () => Promise<void>): Promise<void> {
    const locks = navigator.locks as LockManager | undefined;
    if (!locks) {
        await task();
        return;
    }
    await locks.request("payments-app-sync", { ifAvailable: true }, async (lock) => {
        if (lock) await task();
    });
}
