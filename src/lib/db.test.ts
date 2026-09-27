import { describe, expect, it } from "vitest";
import { clearLocalData, db } from "./db";
import type { User } from "../types";

/**
 * The local replica is the source of truth the interface works against, so a
 * schema change that loses data is the most expensive bug this project can
 * ship. These tests pin the declared schema and the wipe used on sign-out.
 */

function aUser(overrides: Partial<User> = {}): User {
    return {
        id: "user-1",
        createdAt: "2026-08-30T12:00:00.000Z",
        updatedAt: "2026-08-30T12:00:00.000Z",
        deletedAt: null,
        name: "Bruno",
        baseCurrency: "CLP",
        timezone: "America/Santiago",
        uid: null,
        email: null,
        ...overrides,
    };
}

describe("schema", () => {
    it("declares version 1 with the indexes the queries need", () => {
        // A failure here means someone edited an existing `.version()` instead
        // of adding a new one. Doing that leaves devices that already ran the
        // old version with a schema nobody upgrades. Every new table or index
        // goes in as an additional version, with its own migration test below.
        expect(db.verno).toBe(1);
        expect(db.users.schema.primKey.keyPath).toBe("id");
        expect(db.users.schema.indexes.map((index) => index.name).sort()).toEqual([
            "uid",
            "updatedAt",
        ]);
    });

    it("stores fields that are not indexed, such as the name", async () => {
        await db.users.add(aUser({ name: "Sin índice" }));

        const stored = await db.users.get("user-1");
        expect(stored?.name).toBe("Sin índice");
    });
});

describe("clearLocalData", () => {
    it("leaves the device empty, so one account's data never mixes with the next", async () => {
        await db.users.add(aUser());

        await clearLocalData();

        expect(await db.users.count()).toBe(0);
    });

    it("leaves the database open and writable afterwards", async () => {
        await db.users.add(aUser());
        await clearLocalData();

        await db.users.add(aUser({ id: "user-2", name: "Otra persona" }));

        expect(await db.users.count()).toBe(1);
    });
});
