import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { PostgrestError, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { adoptSession, pushUser } from "./sync";
import { requireSupabase } from "../lib/supabase";
import { db } from "../lib/db";
import { createAccount } from "../repositories/accounts";
import { createUser } from "../repositories/users";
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

beforeEach(() => {
    // PostgREST is a fluent builder: each call returns the next link of the
    // chain. The double reproduces the two chains sync.ts actually uses,
    // `from().select().eq().maybeSingle()` and `from().upsert()`.
    maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    eq = vi.fn(() => ({ maybeSingle }));
    select = vi.fn(() => ({ eq }));
    upsert = vi.fn().mockResolvedValue({ error: null });
    from = vi.fn(() => ({ select, upsert }));

    vi.mocked(requireSupabase).mockReturnValue({ from } as unknown as SupabaseClient);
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
        });

        await adoptSession(session);

        expect(await db.accounts.count()).toBe(1);
    });

    it("uploads nothing: there was nothing local to migrate", async () => {
        await adoptSession(session);

        expect(upsert).not.toHaveBeenCalled();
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
});

describe("adoptSession, failures", () => {
    it("refuses when there is neither a cloud user nor local data to migrate", async () => {
        maybeSingle.mockResolvedValue({ data: null, error: null });

        await expect(adoptSession(session)).rejects.toThrow(
            "La cuenta no tiene un usuario asociado y no hay datos locales que migrar",
        );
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
