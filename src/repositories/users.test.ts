import { afterEach, describe, expect, it, vi } from "vitest";
import { createUser, getCurrentUser, updateUser } from "./users";
import { db } from "../lib/db";

/**
 * Only `Date` is faked. Faking timers wholesale would stall Dexie, which waits
 * on IndexedDB events, and what these tests need is a controlled clock rather
 * than controlled scheduling.
 */
function freezeClock(iso: string): void {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
}

afterEach(() => {
    vi.useRealTimers();
});

describe("createUser", () => {
    it("stores a local user with no account behind it (decision 18)", async () => {
        freezeClock("2026-08-30T12:00:00.000Z");

        const user = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        expect(user).toMatchObject({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
            uid: null,
            email: null,
            deletedAt: null,
            createdAt: "2026-08-30T12:00:00.000Z",
            updatedAt: "2026-08-30T12:00:00.000Z",
        });
        expect(user.id).toEqual(expect.any(String));
    });

    it("persists it, rather than only returning it", async () => {
        const user = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        expect(await db.users.get(user.id)).toEqual(user);
    });

    it("trims the name before storing it", async () => {
        const user = await createUser({
            name: "  Bruno  ",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        expect(user.name).toBe("Bruno");
    });

    it("keeps the account data when there already is an account", async () => {
        const user = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
            uid: "auth-uid",
            email: "bruno@correo.com",
        });

        expect(user).toMatchObject({ uid: "auth-uid", email: "bruno@correo.com" });
    });
});

describe("getCurrentUser", () => {
    it("returns null on a device that never ran onboarding", async () => {
        expect(await getCurrentUser()).toBeNull();
    });

    it("returns the device's user", async () => {
        const created = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        expect(await getCurrentUser()).toEqual(created);
    });

    it("skips logically deleted rows and finds the active one", async () => {
        const deleted = await createUser({
            name: "Antiguo",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });
        await db.users.update(deleted.id, { deletedAt: "2026-08-29T12:00:00.000Z" });
        const active = await createUser({
            name: "Actual",
            baseCurrency: "USD",
            timezone: "America/Santiago",
        });

        expect(await getCurrentUser()).toEqual(active);
    });

    it("returns null when every row is deleted", async () => {
        const user = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });
        await db.users.update(user.id, { deletedAt: "2026-08-29T12:00:00.000Z" });

        expect(await getCurrentUser()).toBeNull();
    });
});

describe("updateUser", () => {
    it("refreshes updatedAt, which is what orders conflict resolution", async () => {
        freezeClock("2026-08-30T12:00:00.000Z");
        const user = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        vi.setSystemTime(new Date("2026-08-30T18:30:00.000Z"));
        const updated = await updateUser(user.id, { name: "Bruno L." });

        expect(updated.updatedAt).toBe("2026-08-30T18:30:00.000Z");
        expect(updated.createdAt).toBe("2026-08-30T12:00:00.000Z");
        expect(updated.id).toBe(user.id);
    });

    it("touches only the fields in the patch", async () => {
        const user = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        const updated = await updateUser(user.id, { baseCurrency: "USD" });

        expect(updated).toMatchObject({
            name: "Bruno",
            baseCurrency: "USD",
            timezone: "America/Santiago",
        });
    });

    it("links the local user to an account without changing its id (decision 18)", async () => {
        const user = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        const linked = await updateUser(user.id, { uid: "auth-uid", email: "bruno@correo.com" });

        expect(linked.id).toBe(user.id);
        expect(linked).toMatchObject({ uid: "auth-uid", email: "bruno@correo.com" });
    });

    it("fails loudly when the user does not exist", async () => {
        await expect(updateUser("no-existe", { name: "X" })).rejects.toThrow(
            "No existe el usuario no-existe",
        );
    });
});
