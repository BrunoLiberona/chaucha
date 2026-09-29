import { describe, expect, it } from "vitest";
import Dexie from "dexie";
import { clearLocalData, db } from "./db";
import type { Account, User } from "../types";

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

function anAccount(overrides: Partial<Account> = {}): Account {
    return {
        id: "account-1",
        createdAt: "2026-09-27T12:00:00.000Z",
        updatedAt: "2026-09-27T12:00:00.000Z",
        deletedAt: null,
        userId: "user-1",
        name: "Cuenta RUT",
        institution: "BancoEstado",
        type: "SIGHT",
        currency: "CLP",
        initialBalance: 0,
        creditLimit: null,
        statementClosingDay: null,
        paymentDueDay: null,
        paymentAccountId: null,
        ...overrides,
    };
}

describe("schema", () => {
    it("declares version 3 with the indexes the queries need", () => {
        // A failure here means someone edited an existing `.version()` instead
        // of adding a new one. Doing that leaves devices that already ran the
        // old version with a schema nobody upgrades. Every new table or index
        // goes in as an additional version, with its own migration test below.
        expect(db.verno).toBe(3);
        expect(db.users.schema.primKey.keyPath).toBe("id");
        expect(db.users.schema.indexes.map((index) => index.name).sort()).toEqual([
            "uid",
            "updatedAt",
        ]);
        expect(db.accounts.schema.primKey.keyPath).toBe("id");
        expect(db.accounts.schema.indexes.map((index) => index.name).sort()).toEqual([
            "paymentAccountId",
            "updatedAt",
            "userId",
        ]);
    });

    it("stores fields that are not indexed, such as the name", async () => {
        await db.users.add(aUser({ name: "Sin índice" }));

        const stored = await db.users.get("user-1");
        expect(stored?.name).toBe("Sin índice");
    });
});

describe("upgrade from version 1", () => {
    it("keeps the user of a device that ran RF1 before accounts existed", async () => {
        // Rebuild the device as RF1 left it: version 1, with its user.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(1).stores({ users: "id, uid, updatedAt" });
        await old.table("users").add(aUser());
        old.close();

        await db.open();

        expect(await db.users.get("user-1")).toEqual(aUser());
        expect(await db.accounts.count()).toBe(0);
    });
});

describe("upgrade from version 2", () => {
    it("keeps the user and accounts of a device that ran RF2 before transaction types existed", async () => {
        // Rebuild the device as RF2 left it: version 2, with a user and an account.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(1).stores({ users: "id, uid, updatedAt" });
        old.version(2).stores({ accounts: "id, userId, paymentAccountId, updatedAt" });
        await old.table("users").add(aUser());
        await old.table("accounts").add(anAccount());
        old.close();

        await db.open();

        expect(await db.users.get("user-1")).toEqual(aUser());
        expect(await db.accounts.get("account-1")).toEqual(anAccount());
        expect(await db.transactionTypes.count()).toBe(0);
    });
});

describe("clearLocalData", () => {
    it("leaves the device empty, so one account's data never mixes with the next", async () => {
        await db.users.add(aUser());
        await db.accounts.add(anAccount());

        await clearLocalData();

        expect(await db.users.count()).toBe(0);
        expect(await db.accounts.count()).toBe(0);
    });

    it("leaves the database open and writable afterwards", async () => {
        await db.users.add(aUser());
        await clearLocalData();

        await db.users.add(aUser({ id: "user-2", name: "Otra persona" }));

        expect(await db.users.count()).toBe(1);
    });
});
