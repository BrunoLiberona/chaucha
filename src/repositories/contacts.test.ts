import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    contactPurgePreview,
    countSplitsOf,
    createContact,
    deleteContact,
    listContacts,
    purgeContact,
    restoreContact,
    setDebtPermission,
    updateContact,
} from "./contacts";
import { createAccount } from "./accounts";
import { createRecurring, listSplits } from "./recurring";
import { ensureDefaultTypes, listTypes } from "./transactionTypes";
import { createUser } from "./users";
import { db } from "../lib/db";
import type { User } from "../types";

/**
 * RF8 against a real IndexedDB. A person is just a name until RF12 connects
 * them; deleting them keeps them where they already were, and purging them
 * takes their splits along.
 */

/**
 * Only `Date` is faked, so Dexie keeps its own scheduling.
 */
function freezeClock(iso: string): void {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
}

afterEach(() => {
    vi.useRealTimers();
});

let user: User;

beforeEach(async () => {
    freezeClock("2026-10-10T15:00:00.000Z");
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
});

/**
 * Shares a monthly Isapre of 80.000 with a person, half each.
 */
async function shareIsapreWith(contactId: string): Promise<void> {
    const account = await createAccount(user.id, {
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
    await ensureDefaultTypes(user.id);
    const salud = (await listTypes(user.id)).find((type) => type.name === "Salud");
    if (!salud) throw new Error("No default types");
    await createRecurring(user.id, {
        accountId: account.id,
        typeId: salud.id,
        name: "Isapre",
        amount: 80000,
        recurrence: "MONTHLY",
        startDate: "2026-10-28",
        endDate: null,
        totalRepetitions: null,
        referenceRate: null,
        splits: [{ contactId, mode: "PERCENT", value: 50 }],
    });
}

describe("createContact", () => {
    it("adds a person with just a name, not connected to anyone yet", async () => {
        const ana = await createContact(user.id, { name: "  Ana  " });

        expect(await db.contacts.get(ana.id)).toEqual({
            id: ana.id,
            userId: user.id,
            linkedUserId: null,
            name: "Ana",
            status: "NONE",
            debtPermission: "NONE",
            createdAt: "2026-10-10T15:00:00.000Z",
            updatedAt: "2026-10-10T15:00:00.000Z",
            deletedAt: null,
        });
    });

    it("refuses a person without a name or with a very long one", async () => {
        await expect(createContact(user.id, { name: "  " })).rejects.toThrow(
            "Ponle un nombre a la persona",
        );
        await expect(createContact(user.id, { name: "x".repeat(61) })).rejects.toThrow(
            "Máximo 60 caracteres",
        );
    });

    it("lists the circle alphabetically, deleted people included", async () => {
        await createContact(user.id, { name: "Beto" });
        const ana = await createContact(user.id, { name: "Ana" });
        await deleteContact(ana.id);

        expect((await listContacts(user.id)).map((contact) => contact.name)).toEqual([
            "Ana",
            "Beto",
        ]);
    });
});

describe("updateContact", () => {
    it("renames a person, but not a deleted one", async () => {
        const ana = await createContact(user.id, { name: "Ana" });

        await updateContact(ana.id, { name: "Ana María" });
        expect((await db.contacts.get(ana.id))?.name).toBe("Ana María");

        await deleteContact(ana.id);
        await expect(updateContact(ana.id, { name: "Ana" })).rejects.toThrow("restáurala");
    });
});

describe("deleting a person", () => {
    it("is logical and can be undone, keeping their splits in force", async () => {
        const ana = await createContact(user.id, { name: "Ana" });
        await shareIsapreWith(ana.id);

        await deleteContact(ana.id);
        expect((await db.contacts.get(ana.id))?.deletedAt).toBe("2026-10-10T15:00:00.000Z");
        expect(await countSplitsOf(ana.id)).toBe(1);

        await restoreContact(ana.id);
        expect((await db.contacts.get(ana.id))?.deletedAt).toBeNull();
    });
});

describe("purging a person", () => {
    it("takes their splits with them, after telling how many", async () => {
        const ana = await createContact(user.id, { name: "Ana" });
        await shareIsapreWith(ana.id);
        await deleteContact(ana.id);

        expect(await contactPurgePreview(ana.id)).toEqual({
            splits: 1,
            openDebts: 0,
            settledDebts: 0,
        });
        await purgeContact(ana.id);

        expect(await db.contacts.get(ana.id)).toBeUndefined();
        expect(await listSplits(user.id)).toEqual([]);
        expect(await db.recurringSplits.count()).toBe(0);
    });

    it("needs the person to be deleted first, since it cannot be undone", async () => {
        const ana = await createContact(user.id, { name: "Ana" });

        await expect(purgeContact(ana.id)).rejects.toThrow("ya eliminada");
        expect(await db.contacts.get(ana.id)).toBeDefined();
    });
});

describe("setDebtPermission", () => {
    it("records what the person may do to the user, to upload with the person", async () => {
        // Set before inviting or accepting (RF8): the cloud reads it from the
        // person, so it has to be a write of its own that syncs.
        const ana = await createContact(user.id, { name: "Ana" });
        await db.outbox.clear();
        freezeClock("2026-10-11T15:00:00.000Z");

        const updated = await setDebtPermission(ana.id, "MANUAL_REVIEW");

        expect(updated).toEqual({
            ...ana,
            debtPermission: "MANUAL_REVIEW",
            updatedAt: "2026-10-11T15:00:00.000Z",
        });
        expect(await db.contacts.get(ana.id)).toEqual(updated);
        expect(await db.outbox.get(`contacts:${ana.id}`)).toBeDefined();
    });

    it("writes nothing when the permission does not change", async () => {
        // A new stamp would beat a rename made meanwhile on another device.
        const ana = await createContact(user.id, { name: "Ana" });
        await db.outbox.clear();

        expect(await setDebtPermission(ana.id, "NONE")).toEqual(ana);
        expect(await db.outbox.count()).toBe(0);
    });
});
