import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { PostgrestError, type Session, type SupabaseClient } from "@supabase/supabase-js";
import {
    AccountWithoutUserError,
    adoptSession,
    pushUser,
    startSync,
    syncAndWait,
    syncNow,
} from "./sync";
import { getSupabase, requireSupabase } from "../lib/supabase";
import { db } from "../lib/db";
import { createAccount } from "../repositories/accounts";
import { enqueueReplica, listPending, markRefused, syncSummary } from "../repositories/outbox";
import { createRecurring } from "../repositories/recurring";
import { ensureDefaultTypes } from "../repositories/transactionTypes";
import { createUser, updateUser } from "../repositories/users";
import { fakeCloud } from "../test/cloud";
import type { User } from "../types";

/**
 * These are the tests that guard decision 18: signing up from local mode must
 * keep the local `id`, because everything created offline points at it through
 * `userId`. Reassigning it would orphan every future entity.
 *
 * They also pin the shape of the `users` row. `toRemote` and `toLocal` are
 * hand-written, so nothing but a test notices when the migration and the client
 * drift apart.
 */
vi.mock("../lib/supabase", () => ({
    getSupabase: vi.fn(),
    requireSupabase: vi.fn(),
    isSupabaseConfigured: true,
}));

let select: Mock;
let eq: Mock;
let maybeSingle: Mock;
let upsert: Mock;
let from: Mock;
let rpc: Mock;

beforeEach(() => {
    // PostgREST is a fluent builder: each call returns the next link of the
    // chain. The double reproduces the chains sync.ts uses,
    // `from().select().eq().maybeSingle()` and `from().upsert()`, and answers
    // the pull's with an empty cloud (pull.test.ts covers the pull itself).
    maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    eq = vi.fn(() => ({ maybeSingle }));
    const emptyPage = { data: [], error: null };
    select = vi.fn(() => ({
        eq,
        gte: () => ({ order: () => ({ order: () => ({ range: () => emptyPage }) }) }),
    }));
    upsert = vi.fn().mockResolvedValue({ error: null });
    from = vi.fn(() => ({ select, upsert }));
    rpc = vi.fn().mockResolvedValue({ data: { now: "", stale: [] }, error: null });

    vi.mocked(requireSupabase).mockReturnValue({ from, rpc } as unknown as SupabaseClient);
    vi.mocked(getSupabase).mockReturnValue({
        auth: { getSession: () => Promise.resolve({ data: { session }, error: null }) },
    } as unknown as SupabaseClient);
});

const session = {
    user: { id: "auth-uid", email: "bruno@correo.com" },
} as unknown as Session;

const remoteRow = {
    id: "cloud-id",
    uid: "auth-uid",
    name: "Bruno en la nube",
    email: "bruno@correo.com",
    base_currency: "USD",
    timezone: "Europe/Madrid",
    created_at: "2026-01-01T10:00:00.000Z",
    updated_at: "2026-08-01T10:00:00.000Z",
    deleted_at: null,
};

describe("adoptSession, signing into an account that already has data", () => {
    beforeEach(() => {
        maybeSingle.mockResolvedValue({ data: remoteRow, error: null });
    });

    it("translates the row out of snake_case", async () => {
        const user = await adoptSession(session);

        expect(user).toEqual({
            id: "cloud-id",
            uid: "auth-uid",
            name: "Bruno en la nube",
            email: "bruno@correo.com",
            baseCurrency: "USD",
            timezone: "Europe/Madrid",
            createdAt: "2026-01-01T10:00:00.000Z",
            updatedAt: "2026-08-01T10:00:00.000Z",
            deletedAt: null,
        });
    });

    it("adopts once when signing in and the auth event ask at the same time", async () => {
        // Signing in also fires the auth event, and both adopt the session. Two
        // adoptions each wipe the replica: the second could wipe it after the
        // sync loop started on the first, leaving the device with almost nothing.
        const [first, second] = await Promise.all([adoptSession(session), adoptSession(session)]);

        expect(second).toEqual(first);
        expect(maybeSingle).toHaveBeenCalledTimes(1);
    });

    it("looks the user up by uid, not by id", async () => {
        await adoptSession(session);

        expect(from).toHaveBeenCalledWith("users");
        expect(eq).toHaveBeenCalledWith("uid", "auth-uid");
    });

    it("replaces the local replica: the cloud wins", async () => {
        await createUser({ name: "Local", baseCurrency: "CLP", timezone: "America/Santiago" });

        await adoptSession(session);

        const stored = await db.users.toArray();
        expect(stored).toHaveLength(1);
        expect(stored[0].id).toBe("cloud-id");
    });

    it("discards the previous local user's accounts too, as Settings warns before signing in", async () => {
        // Left behind, they would point at a user no longer on the device.
        const local = await createUser({
            name: "Local",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });
        await createAccount(local.id, {
            name: "Cuenta RUT",
            institution: "BancoEstado",
            type: "SIGHT",
            currency: "CLP",
            initialBalance: 0,
            creditLimit: null,
            statementClosingDay: null,
            paymentDueDay: null,
            paymentAccountId: null,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
            capitalFactor: 0,
        });

        await adoptSession(session);

        expect(await db.accounts.count()).toBe(0);
    });

    it("keeps this user's own accounts when a reload adopts the same session again", async () => {
        // Every reload with a live session runs adoptSession again. Wiping here
        // would erase, on each reload, everything not yet uploaded.
        await db.users.put({
            id: "cloud-id",
            uid: "auth-uid",
            name: "Bruno en la nube",
            email: "bruno@correo.com",
            baseCurrency: "USD",
            timezone: "Europe/Madrid",
            createdAt: "2026-01-01T10:00:00.000Z",
            updatedAt: "2026-08-01T10:00:00.000Z",
            deletedAt: null,
        });
        await createAccount("cloud-id", {
            name: "Cuenta RUT",
            institution: "BancoEstado",
            type: "SIGHT",
            currency: "CLP",
            initialBalance: 0,
            creditLimit: null,
            statementClosingDay: null,
            paymentDueDay: null,
            paymentAccountId: null,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
            capitalFactor: 0,
        });

        await adoptSession(session);

        expect(await db.accounts.count()).toBe(1);
    });

    it("adopts this device's own session without the cloud, so opened offline it stays signed in", async () => {
        // Otherwise the device would start as local, and could not even sign
        // out while offline (decision 66).
        const local = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
            uid: "auth-uid",
        });
        maybeSingle.mockResolvedValue({ data: null, error: { message: "Failed to fetch" } });

        expect(await adoptSession(session)).toEqual(local);
        expect(maybeSingle).not.toHaveBeenCalled();
    });

    it("keeps this user's pending edits when a reload adopts the same session", async () => {
        // The pull decides between both versions by when each was made; the
        // row in the cloud must not simply overwrite one not uploaded yet.
        await db.users.put({
            id: "cloud-id",
            uid: "auth-uid",
            name: "Bruno",
            email: "bruno@correo.com",
            baseCurrency: "USD",
            timezone: "Europe/Madrid",
            createdAt: "2026-01-01T10:00:00.000Z",
            updatedAt: "2026-08-01T10:00:00.000Z",
            deletedAt: null,
        });
        await updateUser("cloud-id", { name: "Editado sin conexión" });

        const user = await adoptSession(session);

        expect(user.name).toBe("Editado sin conexión");
        expect((await db.users.get("cloud-id"))?.name).toBe("Editado sin conexión");
    });

    it("uploads nothing: there was nothing local to migrate", async () => {
        await adoptSession(session);

        expect(upsert).not.toHaveBeenCalled();
    });

    it("pulls the account's data before letting a new device in", async () => {
        // Otherwise the screens would create the default types anew, stamped
        // now, and they would beat the ones edited in the cloud.
        await createUser({ name: "Local", baseCurrency: "CLP", timezone: "America/Santiago" });
        const cloud = fakeCloud(
            {
                users: [remoteRow],
                accounts: [
                    {
                        id: "cloud-account",
                        user_id: "cloud-id",
                        name: "Cuenta en la nube",
                        institution: "BancoEstado",
                        type: "SIGHT",
                        currency: "CLP",
                        initial_balance: 0,
                        credit_limit: null,
                        statement_closing_day: null,
                        payment_due_day: null,
                        payment_account_id: null,
                        created_at: "2026-09-01T10:00:00+00:00",
                        updated_at: "2026-09-01T10:00:00+00:00",
                        deleted_at: null,
                        synced_at: "2026-09-01T10:00:01+00:00",
                    },
                ],
            },
            rpc,
        );
        vi.mocked(requireSupabase).mockReturnValue(cloud.client);

        await adoptSession(session);

        expect(await db.accounts.get("cloud-account")).toMatchObject({ name: "Cuenta en la nube" });
        expect(await db.outbox.count()).toBe(0);
    });

    it("does not upload again what came from the cloud with the replaced replica", async () => {
        // Whatever lands in the replica from the account is already in the
        // cloud; enqueuing the whole replica would send all of it back.
        await createUser({ name: "Local", baseCurrency: "CLP", timezone: "America/Santiago" });

        await adoptSession(session);
        await createAccount("cloud-id", {
            name: "Cuenta RUT",
            institution: "BancoEstado",
            type: "SIGHT",
            currency: "CLP",
            initialBalance: 0,
            creditLimit: null,
            statementClosingDay: null,
            paymentDueDay: null,
            paymentAccountId: null,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
            capitalFactor: 0,
        });
        await db.outbox.clear();
        await enqueueReplica("cloud-id");

        expect(await db.outbox.count()).toBe(0);
    });
});

describe("adoptSession, signing up from local mode", () => {
    let local: User;

    beforeEach(async () => {
        maybeSingle.mockResolvedValue({ data: null, error: null });
        local = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });
    });

    it("keeps the local id and only fills in uid and email (decision 18)", async () => {
        const user = await adoptSession(session);

        expect(user.id).toBe(local.id);
        expect(user).toMatchObject({
            uid: "auth-uid",
            email: "bruno@correo.com",
            name: "Bruno",
            baseCurrency: "CLP",
        });
    });

    it("uploads the row in the exact shape the migration declares", async () => {
        const user = await adoptSession(session);

        expect(upsert).toHaveBeenCalledWith(
            {
                id: local.id,
                uid: "auth-uid",
                name: "Bruno",
                email: "bruno@correo.com",
                base_currency: "CLP",
                timezone: "America/Santiago",
                created_at: local.createdAt,
                updated_at: user.updatedAt,
                deleted_at: null,
            },
            { onConflict: "id" },
        );
    });

    it("leaves the device with the linked user, not a second row", async () => {
        await adoptSession(session);

        const stored = await db.users.toArray();
        expect(stored).toHaveLength(1);
        expect(stored[0].uid).toBe("auth-uid");
    });

    it("keeps the local data when another tab already uploaded this same user", async () => {
        // The confirmation tab and the one that asked for the sign-up both adopt
        // the session. The later one can read the user before the first linked
        // it, and then find it in the cloud: that is this device's own row, not
        // an existing account whose replica replaces this one.
        await createAccount(local.id, {
            name: "Cuenta RUT",
            institution: "BancoEstado",
            type: "SIGHT",
            currency: "CLP",
            initialBalance: 0,
            creditLimit: null,
            statementClosingDay: null,
            paymentDueDay: null,
            paymentAccountId: null,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
            capitalFactor: 0,
        });
        maybeSingle.mockResolvedValue({
            data: { ...remoteRow, id: local.id, name: "Bruno", base_currency: "CLP" },
            error: null,
        });

        const user = await adoptSession(session);

        expect(user).toMatchObject({ id: local.id, uid: "auth-uid" });
        expect(await db.accounts.count()).toBe(1);
    });
});

describe("adoptSession, failures", () => {
    it("refuses when there is neither a cloud user nor local data to migrate", async () => {
        maybeSingle.mockResolvedValue({ data: null, error: null });

        await expect(adoptSession(session)).rejects.toThrow(AccountWithoutUserError);
        expect(upsert).not.toHaveBeenCalled();
    });

    it("propagates a query failure instead of falling back to local mode silently", async () => {
        maybeSingle.mockResolvedValue({
            data: null,
            error: new PostgrestError({
                message: "network error",
                details: "",
                hint: "",
                code: "",
            }),
        });

        await expect(adoptSession(session)).rejects.toThrow("network error");
    });
});

describe("pushUser", () => {
    it("refuses to upload a user with no account behind it", async () => {
        const local = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        await expect(pushUser(local)).rejects.toThrow("No se puede subir un usuario sin uid");
        expect(upsert).not.toHaveBeenCalled();
    });

    it("propagates a rejected write", async () => {
        // 42501 is the insufficient_privilege code Postgres returns when a
        // policy rejects the write; the pgTAP suite asserts the same one.
        upsert.mockResolvedValue({
            error: new PostgrestError({
                message: "row level security",
                details: "",
                hint: "",
                code: "42501",
            }),
        });
        const local = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
            uid: "auth-uid",
        });

        await expect(pushUser(local)).rejects.toThrow("row level security");
    });
});

/** The part of a `push_changes` batch these tests look at. */
interface Changes {
    rows: Record<string, { id: string }[]>;
}

describe("startSync", () => {
    const account = {
        name: "Cuenta RUT",
        institution: "BancoEstado",
        type: "SIGHT" as const,
        currency: "CLP",
        initialBalance: 0,
        creditLimit: null,
        statementClosingDay: null,
        paymentDueDay: null,
        paymentAccountId: null,
        installmentRelease: null,
        setAsideAccountId: null,
        countsInSurplus: false,
        capitalFactor: 0,
    };

    let user: User;
    let stop: () => void = () => undefined;
    let onPulled: Mock;
    let onStatus: Mock;

    beforeEach(async () => {
        onPulled = vi.fn();
        onStatus = vi.fn();
        user = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
            uid: "auth-uid",
        });
    });

    afterEach(() => {
        stop();
    });

    /**
     * Starts the loop and waits for its first upload to finish.
     */
    async function started(): Promise<void> {
        stop = startSync({ pulled: onPulled, status: onStatus });
        await vi.waitFor(async () => {
            expect(await db.outbox.count()).toBe(0);
        });
        rpc.mockClear();
    }

    it("uploads the whole replica right away, also what predates the account (RF1)", async () => {
        const created = await createAccount(user.id, account);
        await db.outbox.clear();

        stop = startSync({ pulled: onPulled, status: onStatus });

        await vi.waitFor(() => {
            expect(rpc).toHaveBeenCalled();
        });
        const [, { changes }] = rpc.mock.calls[0] as [string, { changes: Changes }];
        expect(changes.rows.accounts.map((row) => row.id)).toEqual([created.id]);
        await vi.waitFor(async () => {
            expect(await db.outbox.count()).toBe(0);
        });
    });

    it("uploads a write a couple of seconds after it happens", async () => {
        await started();

        await createAccount(user.id, account);

        expect(rpc).not.toHaveBeenCalled();
        await vi.waitFor(
            () => {
                expect(rpc).toHaveBeenCalled();
            },
            { timeout: 4000 },
        );
    });

    it("pulls before uploading, and reloads the screens when something came", async () => {
        // Pulling first replays here a purge done elsewhere before a pending
        // edit of the purged row could bring it back in the cloud.
        await createAccount(user.id, account);
        const cloud = fakeCloud(
            {
                accounts: [
                    {
                        id: "cloud-account",
                        user_id: user.id,
                        name: "Cuenta en la nube",
                        institution: "BancoEstado",
                        type: "SIGHT",
                        currency: "CLP",
                        initial_balance: 0,
                        credit_limit: null,
                        statement_closing_day: null,
                        payment_due_day: null,
                        payment_account_id: null,
                        created_at: "2026-09-01T10:00:00+00:00",
                        updated_at: "2026-09-01T10:00:00+00:00",
                        deleted_at: null,
                        synced_at: "2026-09-01T10:00:01+00:00",
                    },
                ],
            },
            rpc,
        );
        vi.mocked(requireSupabase).mockReturnValue(cloud.client);
        const heard: unknown[] = [];
        const otherTab = new BroadcastChannel("payments-app");
        otherTab.onmessage = (event) => heard.push(event.data);

        stop = startSync({ pulled: onPulled, status: onStatus });

        await vi.waitFor(() => {
            expect(rpc).toHaveBeenCalled();
        });
        expect(onPulled.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]);
        expect(await db.accounts.get("cloud-account")).toBeDefined();

        // The other tabs reload too, and this one does not hear itself.
        await vi.waitFor(() => {
            expect(heard).toContainEqual(expect.objectContaining({ message: "pulled" }));
        });
        otherTab.close();
        expect(onPulled).toHaveBeenCalledTimes(1);
    });

    it("lets whoever waits for a turn in only once what came down is on the screens", async () => {
        // Decision 154: a notification opens /avisos once its row is there,
        // not with what the screens held before.
        const cloud = fakeCloud(
            {
                accounts: [
                    {
                        id: "cloud-account",
                        user_id: user.id,
                        name: "Cuenta en la nube",
                        institution: "BancoEstado",
                        type: "SIGHT",
                        currency: "CLP",
                        initial_balance: 0,
                        credit_limit: null,
                        statement_closing_day: null,
                        payment_due_day: null,
                        payment_account_id: null,
                        created_at: "2026-09-01T10:00:00+00:00",
                        updated_at: "2026-09-01T10:00:00+00:00",
                        deleted_at: null,
                        synced_at: "2026-09-01T10:00:01+00:00",
                    },
                ],
            },
            rpc,
        );
        vi.mocked(requireSupabase).mockReturnValue(cloud.client);
        let reloaded: () => void = () => undefined;
        onPulled.mockReturnValue(
            new Promise<void>((resolve) => {
                reloaded = resolve;
            }),
        );
        let settled = false;

        stop = startSync({ pulled: onPulled, status: onStatus });
        void syncAndWait().then(() => {
            settled = true;
        });

        await vi.waitFor(() => {
            expect(onPulled).toHaveBeenCalled();
        });
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(settled).toBe(false);

        reloaded();
        await vi.waitFor(() => {
            expect(settled).toBe(true);
        });
        expect(await db.accounts.get("cloud-account")).toBeDefined();
    });

    it("waits for the tab that holds the sync, rather than letting in with nothing pulled", async () => {
        // Another tab running its turn used to make this one skip it and let
        // whoever waited in at once, before anything came down.
        const cloud = fakeCloud(
            {
                accounts: [
                    {
                        id: "cloud-account",
                        user_id: user.id,
                        name: "Cuenta en la nube",
                        institution: "BancoEstado",
                        type: "SIGHT",
                        currency: "CLP",
                        initial_balance: 0,
                        credit_limit: null,
                        statement_closing_day: null,
                        payment_due_day: null,
                        payment_account_id: null,
                        created_at: "2026-09-01T10:00:00+00:00",
                        updated_at: "2026-09-01T10:00:00+00:00",
                        deleted_at: null,
                        synced_at: "2026-09-01T10:00:01+00:00",
                    },
                ],
            },
            rpc,
        );
        vi.mocked(requireSupabase).mockReturnValue(cloud.client);
        // Another tab holds the sync lock until it is released.
        let release: () => void = () => undefined;
        let held: Promise<void> | null = new Promise((resolve) => {
            release = () => {
                held = null;
                resolve();
            };
        });
        const locks = {
            request: async (
                _name: string,
                options: { ifAvailable?: boolean } | ((lock: unknown) => Promise<unknown>),
                callback?: (lock: unknown) => Promise<unknown>,
            ): Promise<unknown> => {
                const [ifAvailable, granted] =
                    typeof options === "function"
                        ? [false, options]
                        : [options.ifAvailable ?? false, callback];
                if (held && ifAvailable) return granted?.(null);
                if (held) await held;
                return granted?.({});
            },
        };
        Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
        let settled = false;

        try {
            stop = startSync({ pulled: onPulled, status: onStatus });
            void syncAndWait().then(() => {
                settled = true;
            });
            await new Promise((resolve) => setTimeout(resolve, 50));
            expect(settled).toBe(false);

            release();
            await vi.waitFor(() => {
                expect(settled).toBe(true);
            });
            expect(await db.accounts.get("cloud-account")).toBeDefined();
            expect(onPulled).toHaveBeenCalled();
        } finally {
            Reflect.deleteProperty(navigator, "locks");
        }
    });

    it("lets whoever waits in at once without a loop, as in local mode", async () => {
        await expect(syncAndWait()).resolves.toBeUndefined();
    });

    it("lets whoever waits in when the cloud does not answer, rather than holding them", async () => {
        rpc.mockRejectedValue(new Error("Failed to fetch"));
        stop = startSync({ pulled: onPulled, status: onStatus });

        await expect(syncAndWait()).resolves.toBeUndefined();
    }, 10_000);

    it("tries again shortly when the turn someone waits for fails, as when the phone wakes before its connection", async () => {
        // Let in at once, the screens showed what was on the device until the
        // turn of the next minute.
        const cloud = fakeCloud(
            {
                accounts: [
                    {
                        id: "cloud-account",
                        user_id: user.id,
                        name: "Cuenta en la nube",
                        institution: "BancoEstado",
                        type: "SIGHT",
                        currency: "CLP",
                        initial_balance: 0,
                        credit_limit: null,
                        statement_closing_day: null,
                        payment_due_day: null,
                        payment_account_id: null,
                        created_at: "2026-09-01T10:00:00+00:00",
                        updated_at: "2026-09-01T10:00:00+00:00",
                        deleted_at: null,
                        synced_at: "2026-09-01T10:00:01+00:00",
                    },
                ],
            },
            rpc,
        );
        vi.mocked(requireSupabase).mockReturnValue(cloud.client);
        cloud.failWith("Failed to fetch");
        onStatus.mockImplementation((status) => {
            if (status === "offline") cloud.failWith(null);
        });

        stop = startSync({ pulled: onPulled, status: onStatus });
        await syncAndWait();

        expect(await db.accounts.get("cloud-account")).toBeDefined();
    }, 10_000);

    it("uploads nothing without a session, rather than having every row refused", async () => {
        // Signing out in another tab leaves the user with its uid but no
        // session; the cloud would answer each row as forbidden.
        vi.mocked(getSupabase).mockReturnValue({
            auth: { getSession: () => Promise.resolve({ data: { session: null }, error: null }) },
        } as unknown as SupabaseClient);
        await createAccount(user.id, account);

        stop = startSync({ pulled: onPulled, status: onStatus });
        await new Promise((resolve) => setTimeout(resolve, 100));

        expect(rpc).not.toHaveBeenCalled();
        expect(await db.outbox.count()).toBeGreaterThan(0);
    });

    it("skips the turn of each minute while the app is hidden, which comes back to one anyway", async () => {
        // Every turn asks the cloud each table: a tab left in the background
        // would keep asking all day for screens nobody looks at.
        const every = vi.spyOn(window, "setInterval");
        await started();
        const [minute] = every.mock.calls[0] as [() => void];
        from.mockClear();
        const visibility = vi.spyOn(document, "visibilityState", "get");

        visibility.mockReturnValue("hidden");
        minute();
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(from).not.toHaveBeenCalled();

        visibility.mockReturnValue("visible");
        minute();
        await vi.waitFor(() => {
            expect(from).toHaveBeenCalled();
        });
    });

    it("uploads when the connection comes back, and stops once signed out", async () => {
        await started();
        await createAccount(user.id, account);

        window.dispatchEvent(new Event("online"));
        await vi.waitFor(() => {
            expect(rpc).toHaveBeenCalledTimes(1);
        });

        stop();
        await createAccount(user.id, account);
        window.dispatchEvent(new Event("online"));
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(rpc).toHaveBeenCalledTimes(1);
    });
    it("says it is syncing during a turn, and up to date once it went through", async () => {
        await createAccount(user.id, account);

        stop = startSync({ pulled: onPulled, status: onStatus });

        await vi.waitFor(async () => {
            expect(await db.syncState.get("lastSynced")).toBeDefined();
        });
        await vi.waitFor(() => {
            expect(onStatus.mock.calls.map(([status]) => status as string)).toEqual([
                "idle",
                "syncing",
                "idle",
            ]);
        });
    });

    it("says it is offline when the cloud does not answer, or the device loses its connection", async () => {
        await started();
        rpc.mockResolvedValue({ data: null, error: { code: "", message: "Failed to fetch" } });
        await createAccount(user.id, account);

        window.dispatchEvent(new Event("online"));
        await vi.waitFor(() => {
            expect(onStatus).toHaveBeenLastCalledWith("offline");
        });

        rpc.mockResolvedValue({ data: { now: "", stale: [] }, error: null });
        window.dispatchEvent(new Event("online"));
        await vi.waitFor(() => {
            expect(onStatus).toHaveBeenLastCalledWith("idle");
        });
        window.dispatchEvent(new Event("offline"));
        expect(onStatus).toHaveBeenLastCalledWith("offline");
    });

    it("hears about each write, since what is pending changed", async () => {
        await started();
        onStatus.mockClear();

        await createAccount(user.id, account);

        await vi.waitFor(() => {
            expect(onStatus).toHaveBeenCalledWith("idle");
        });
    });

    it("hears about a write outside its transaction, so reading the replica cannot break it", async () => {
        // The screens count the outbox on each notice; inside the write's
        // transaction that read would join it, and Dexie would commit it
        // before the write finished.
        await started();
        const reads: Promise<unknown>[] = [];
        onStatus.mockImplementation(() => reads.push(syncSummary()));
        const types = await ensureDefaultTypes(user.id).then(() => db.transactionTypes.toArray());
        const rent = types.find((type) => type.name === "Arriendo/Dividendo");

        await expect(
            createRecurring(user.id, {
                accountId: (await createAccount(user.id, account)).id,
                typeId: rent?.id ?? "",
                name: "Arriendo",
                amount: 450000,
                recurrence: "MONTHLY",
                startDate: "2026-10-05",
                endDate: null,
                totalRepetitions: null,
                referenceRate: null,
                splits: [],
            }),
        ).resolves.toMatchObject({ name: "Arriendo" });
        await Promise.all(reads);
    });

    it("reloads the screens when another tab's pull changed the replica", async () => {
        // Only the tab holding the sync lock pulls.
        await started();

        const otherTab = new BroadcastChannel("payments-app");
        otherTab.postMessage({ from: "other-tab", message: "pulled" });
        otherTab.close();

        await vi.waitFor(() => {
            expect(onPulled).toHaveBeenCalled();
        });
    });

    it("retries what the cloud refused when asked to", async () => {
        await started();
        const refused = await createAccount(user.id, account);
        await markRefused(await listPending(false), "violates check constraint");
        window.dispatchEvent(new Event("online"));
        await vi.waitFor(() => {
            expect(onStatus).toHaveBeenLastCalledWith("idle");
        });
        expect(rpc).not.toHaveBeenCalled();

        syncNow();

        await vi.waitFor(() => {
            expect(rpc).toHaveBeenCalled();
        });
        const [, { changes }] = rpc.mock.calls[0] as [string, { changes: Changes }];
        expect(changes.rows.accounts.map((row) => row.id)).toEqual([refused.id]);
    });
});
