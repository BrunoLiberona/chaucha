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
        installmentRelease: null,
        setAsideAccountId: null,
        countsInSurplus: false,
        capitalFactor: 0,
        ...overrides,
    };
}

describe("schema", () => {
    it("declares version 26 with the indexes the queries need", () => {
        // A failure here means someone edited an existing `.version()` instead
        // of adding a new one. Doing that leaves devices that already ran the
        // old version with a schema nobody upgrades. Every new table or index
        // goes in as an additional version, with its own migration test below.
        expect(db.verno).toBe(26);
        expect(db.sharedSeries.schema.indexes.map((index) => index.name).sort()).toEqual([
            "typeId",
            "updatedAt",
            "userId",
        ]);
        expect(db.sharedOccurrences.schema.indexes.map((index) => index.name).sort()).toEqual([
            "seriesId",
            "updatedAt",
            "userId",
        ]);
        expect(db.debtPaymentNotices.schema.indexes.map((index) => index.name).sort()).toEqual([
            "debtId",
            "transactionId",
            "updatedAt",
            "userId",
        ]);
        expect(db.notifications.schema.indexes.map((index) => index.name).sort()).toEqual([
            "updatedAt",
            "userId",
        ]);
        expect(db.users.schema.primKey.keyPath).toBe("id");
        expect(db.users.schema.indexes.map((index) => index.name).sort()).toEqual([
            "uid",
            "updatedAt",
        ]);
        expect(db.accounts.schema.primKey.keyPath).toBe("id");
        expect(db.accounts.schema.indexes.map((index) => index.name).sort()).toEqual([
            "paymentAccountId",
            "setAsideAccountId",
            "updatedAt",
            "userId",
        ]);
        expect(db.transactions.schema.indexes.map((index) => index.name).sort()).toEqual([
            "accountId",
            "paidDebtId",
            "scheduledOccurrenceId",
            "statementId",
            "transferId",
            "updatedAt",
            "userId",
        ]);
        expect(db.transfers.schema.indexes.map((index) => index.name).sort()).toEqual([
            "fromAccountId",
            "scheduledOccurrenceId",
            "setAsideCardId",
            "statementId",
            "toAccountId",
            "updatedAt",
            "userId",
        ]);
        expect(db.creditStatements.schema.indexes.map((index) => index.name).sort()).toEqual([
            "accountId",
            "updatedAt",
            "userId",
        ]);
        expect(db.transactionItems.schema.indexes.map((index) => index.name).sort()).toEqual([
            "transactionId",
            "typeId",
            "updatedAt",
            "userId",
        ]);
        expect(db.recurringTransactions.schema.indexes.map((index) => index.name).sort()).toEqual([
            "accountId",
            "typeId",
            "updatedAt",
            "userId",
        ]);
        expect(db.scheduledOccurrences.schema.indexes.map((index) => index.name).sort()).toEqual([
            "installmentPurchaseId",
            "recurringTransactionId",
            "savingScheduleId",
            "updatedAt",
            "userId",
        ]);
        expect(db.contacts.schema.indexes.map((index) => index.name).sort()).toEqual([
            "updatedAt",
            "userId",
        ]);
        expect(db.recurringSplits.schema.indexes.map((index) => index.name).sort()).toEqual([
            "contactId",
            "installmentPurchaseId",
            "recurringTransactionId",
            "updatedAt",
            "userId",
        ]);
        expect(db.debts.schema.indexes.map((index) => index.name).sort()).toEqual([
            "contactId",
            "originDebtId",
            "originId",
            "typeId",
            "updatedAt",
            "userId",
        ]);
        expect(db.savingSchedules.schema.indexes.map((index) => index.name).sort()).toEqual([
            "accountId",
            "sourceAccountId",
            "updatedAt",
            "userId",
        ]);
        expect(db.installmentPurchases.schema.indexes.map((index) => index.name).sort()).toEqual([
            "accountId",
            "typeId",
            "updatedAt",
            "userId",
        ]);
        expect(db.outbox.schema.primKey.keyPath).toBe("key");
        expect(db.outbox.schema.indexes.map((index) => index.name)).toEqual(["seq"]);
        expect(db.syncState.schema.primKey.keyPath).toBe("key");
        expect(db.syncState.schema.indexes).toEqual([]);
        expect(db.discarded.schema.primKey.keyPath).toBe("id");
        expect(db.discarded.schema.primKey.auto).toBe(true);
        expect(db.discarded.schema.indexes.map((index) => index.name)).toEqual(["at"]);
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

describe("upgrade from version 3", () => {
    it("keeps the types and budgets of a device that ran RF3 before transactions existed", async () => {
        // Rebuild the device as RF3 left it: version 3, with a type and its budget.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(1).stores({ users: "id, uid, updatedAt" });
        old.version(2).stores({ accounts: "id, userId, paymentAccountId, updatedAt" });
        old.version(3).stores({
            transactionTypes: "id, userId, parentId, updatedAt",
            budgetRules: "id, typeId, updatedAt",
            budgets: "id, typeId, updatedAt",
        });
        const type = { id: "type-1", userId: "user-1", parentId: null, name: "Café" };
        const rule = { id: "rule-1", typeId: "type-1", validFrom: "2026-09", amount: 20000 };
        await old.table("users").add(aUser());
        await old.table("transactionTypes").add(type);
        await old.table("budgetRules").add(rule);
        old.close();

        await db.open();

        expect(await db.transactionTypes.get("type-1")).toEqual({ ...type, isImplicit: false });
        expect(await db.budgetRules.get("rule-1")).toEqual(rule);
        expect(await db.transactions.count()).toBe(0);
        expect(await db.transactionItems.count()).toBe(0);
    });
});

describe("upgrade from version 4", () => {
    it("gives the items of a device that ran RF4 before positions existed a position", async () => {
        // Rebuild the device as the first RF4 schema left it: an item with no position.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(1).stores({ users: "id, uid, updatedAt" });
        old.version(2).stores({ accounts: "id, userId, paymentAccountId, updatedAt" });
        old.version(3).stores({
            transactionTypes: "id, userId, parentId, updatedAt",
            budgetRules: "id, typeId, updatedAt",
            budgets: "id, typeId, updatedAt",
        });
        old.version(4).stores({
            transactions: "id, userId, accountId, updatedAt",
            transactionItems: "id, userId, transactionId, typeId, updatedAt",
        });
        await old.table("transactionItems").add({ id: "item-1", transactionId: "t", amount: -1 });
        old.close();

        await db.open();

        expect(await db.transactionItems.get("item-1")).toEqual({
            id: "item-1",
            transactionId: "t",
            amount: -1,
            position: 0,
        });
    });
});

describe("upgrade from version 5", () => {
    it("keeps the transactions of a device that ran RF4 and finds legs by their transfer", async () => {
        // Rebuild the device as RF4 left it: version 5, with a manual transaction.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(1).stores({ users: "id, uid, updatedAt" });
        old.version(2).stores({ accounts: "id, userId, paymentAccountId, updatedAt" });
        old.version(3).stores({
            transactionTypes: "id, userId, parentId, updatedAt",
            budgetRules: "id, typeId, updatedAt",
            budgets: "id, typeId, updatedAt",
        });
        old.version(4).stores({
            transactions: "id, userId, accountId, updatedAt",
            transactionItems: "id, userId, transactionId, typeId, updatedAt",
        });
        old.version(5).stores({});
        await old.table("transactions").add({ id: "t-1", userId: "user-1", transferId: null });
        old.close();

        await db.open();
        await db.transactions.add({
            id: "leg-1",
            userId: "user-1",
            transferId: "transfer-1",
        } as never);

        expect(await db.transactions.get("t-1")).toEqual({
            id: "t-1",
            userId: "user-1",
            transferId: null,
            accountRate: null,
            fromSavings: false,
        });
        const legs = await db.transactions.where("transferId").equals("transfer-1").toArray();
        expect(legs.map((leg) => leg.id)).toEqual(["leg-1"]);
        expect(await db.transfers.count()).toBe(0);
    });
});

describe("upgrade from version 6", () => {
    it("keeps the transactions of a device that ran RF5 and finds what paid an occurrence", async () => {
        // Rebuild the device as RF5 left it: version 6, with a transfer leg.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(1).stores({ users: "id, uid, updatedAt" });
        old.version(2).stores({ accounts: "id, userId, paymentAccountId, updatedAt" });
        old.version(3).stores({
            transactionTypes: "id, userId, parentId, updatedAt",
            budgetRules: "id, typeId, updatedAt",
            budgets: "id, typeId, updatedAt",
        });
        old.version(4).stores({
            transactions: "id, userId, accountId, updatedAt",
            transactionItems: "id, userId, transactionId, typeId, updatedAt",
        });
        old.version(5).stores({});
        old.version(6).stores({
            transfers: "id, userId, fromAccountId, toAccountId, updatedAt",
            transactions: "id, userId, accountId, transferId, updatedAt",
        });
        await old.table("transactions").add({
            id: "leg-1",
            userId: "user-1",
            transferId: "transfer-1",
            scheduledOccurrenceId: null,
        });
        old.close();

        await db.open();
        await db.transactions.add({
            id: "t-1",
            userId: "user-1",
            transferId: null,
            scheduledOccurrenceId: "occurrence-1",
        } as never);

        const legs = await db.transactions.where("transferId").equals("transfer-1").toArray();
        expect(legs.map((leg) => leg.id)).toEqual(["leg-1"]);
        const paid = await db.transactions
            .where("scheduledOccurrenceId")
            .equals("occurrence-1")
            .toArray();
        expect(paid.map((transaction) => transaction.id)).toEqual(["t-1"]);
        expect(await db.recurringTransactions.count()).toBe(0);
        expect(await db.scheduledOccurrences.count()).toBe(0);
    });
});

describe("upgrade from version 7", () => {
    it("keeps the recurrences of a device that ran RF7 and finds a person's splits", async () => {
        // Rebuild the device as RF7 left it: version 7, with a recurrence.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(1).stores({ users: "id, uid, updatedAt" });
        old.version(2).stores({ accounts: "id, userId, paymentAccountId, updatedAt" });
        old.version(3).stores({
            transactionTypes: "id, userId, parentId, updatedAt",
            budgetRules: "id, typeId, updatedAt",
            budgets: "id, typeId, updatedAt",
        });
        old.version(4).stores({
            transactions: "id, userId, accountId, updatedAt",
            transactionItems: "id, userId, transactionId, typeId, updatedAt",
        });
        old.version(5).stores({});
        old.version(6).stores({
            transfers: "id, userId, fromAccountId, toAccountId, updatedAt",
            transactions: "id, userId, accountId, transferId, updatedAt",
        });
        old.version(7).stores({
            recurringTransactions: "id, userId, accountId, typeId, updatedAt",
            scheduledOccurrences: "id, userId, recurringTransactionId, updatedAt",
            transactions: "id, userId, accountId, transferId, scheduledOccurrenceId, updatedAt",
        });
        await old.table("recurringTransactions").add({ id: "r-1", userId: "user-1" });
        old.close();

        await db.open();
        await db.recurringSplits.add({
            id: "s-1",
            userId: "user-1",
            recurringTransactionId: "r-1",
            installmentPurchaseId: null,
            contactId: "ana",
        } as never);

        expect(await db.recurringTransactions.get("r-1")).toEqual({
            id: "r-1",
            userId: "user-1",
            isInstallment: false,
        });
        const splits = await db.recurringSplits.where("contactId").equals("ana").toArray();
        expect(splits.map((split) => split.id)).toEqual(["s-1"]);
        expect(await db.contacts.count()).toBe(0);
    });
});

describe("upgrade from version 8", () => {
    it("keeps the transactions of a device that ran RF8 and finds what paid a debt", async () => {
        // Rebuild the device as RF8 left it: version 8, with a transaction and a person.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(1).stores({ users: "id, uid, updatedAt" });
        old.version(2).stores({ accounts: "id, userId, paymentAccountId, updatedAt" });
        old.version(3).stores({
            transactionTypes: "id, userId, parentId, updatedAt",
            budgetRules: "id, typeId, updatedAt",
            budgets: "id, typeId, updatedAt",
        });
        old.version(4).stores({
            transactions: "id, userId, accountId, updatedAt",
            transactionItems: "id, userId, transactionId, typeId, updatedAt",
        });
        old.version(5).stores({});
        old.version(6).stores({
            transfers: "id, userId, fromAccountId, toAccountId, updatedAt",
            transactions: "id, userId, accountId, transferId, updatedAt",
        });
        old.version(7).stores({
            recurringTransactions: "id, userId, accountId, typeId, updatedAt",
            scheduledOccurrences: "id, userId, recurringTransactionId, updatedAt",
            transactions: "id, userId, accountId, transferId, scheduledOccurrenceId, updatedAt",
        });
        old.version(8).stores({
            contacts: "id, userId, updatedAt",
            recurringSplits: "id, userId, recurringTransactionId, contactId, updatedAt",
        });
        await old.table("transactions").add({ id: "t-1", userId: "user-1", paidDebtId: null });
        await old.table("contacts").add({ id: "ana", userId: "user-1", name: "Ana" });
        old.close();

        await db.open();
        await db.transactions.add({ id: "t-2", userId: "user-1", paidDebtId: "debt-1" } as never);
        await db.debts.add({
            id: "debt-1",
            userId: "user-1",
            contactId: "ana",
            originId: "item-1",
        } as never);

        expect(await db.transactions.get("t-1")).toEqual({
            id: "t-1",
            userId: "user-1",
            paidDebtId: null,
            accountRate: null,
            fromSavings: false,
        });
        const payments = await db.transactions.where("paidDebtId").equals("debt-1").toArray();
        expect(payments.map((payment) => payment.id)).toEqual(["t-2"]);
        const ofAna = await db.debts.where("contactId").equals("ana").toArray();
        expect(ofAna.map((debt) => debt.id)).toEqual(["debt-1"]);
        expect(await db.contacts.get("ana")).toMatchObject({ name: "Ana" });
    });
});

describe("upgrade from version 9", () => {
    it("marks the occurrences and transfers of a device that ran RF9 as of recurrences and of nothing", async () => {
        // Rebuild the device as RF9 left it: version 9, with an occurrence and a transfer.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(1).stores({ users: "id, uid, updatedAt" });
        old.version(2).stores({ accounts: "id, userId, paymentAccountId, updatedAt" });
        old.version(3).stores({
            transactionTypes: "id, userId, parentId, updatedAt",
            budgetRules: "id, typeId, updatedAt",
            budgets: "id, typeId, updatedAt",
        });
        old.version(4).stores({
            transactions: "id, userId, accountId, updatedAt",
            transactionItems: "id, userId, transactionId, typeId, updatedAt",
        });
        old.version(5).stores({});
        old.version(6).stores({
            transfers: "id, userId, fromAccountId, toAccountId, updatedAt",
            transactions: "id, userId, accountId, transferId, updatedAt",
        });
        old.version(7).stores({
            recurringTransactions: "id, userId, accountId, typeId, updatedAt",
            scheduledOccurrences: "id, userId, recurringTransactionId, updatedAt",
            transactions: "id, userId, accountId, transferId, scheduledOccurrenceId, updatedAt",
        });
        old.version(8).stores({
            contacts: "id, userId, updatedAt",
            recurringSplits: "id, userId, recurringTransactionId, contactId, updatedAt",
        });
        old.version(9).stores({
            debts: "id, userId, contactId, typeId, originId, originDebtId, updatedAt",
            transactions:
                "id, userId, accountId, transferId, scheduledOccurrenceId, paidDebtId, updatedAt",
        });
        await old
            .table("scheduledOccurrences")
            .add({ id: "o-1", userId: "user-1", recurringTransactionId: "r-1" });
        await old.table("transfers").add({ id: "t-1", userId: "user-1" });
        old.close();

        await db.open();
        await db.savingSchedules.add({ id: "s-1", userId: "user-1", accountId: "a-1" } as never);

        expect(await db.scheduledOccurrences.get("o-1")).toEqual({
            id: "o-1",
            userId: "user-1",
            recurringTransactionId: "r-1",
            savingScheduleId: null,
            installmentPurchaseId: null,
        });
        expect(await db.transfers.get("t-1")).toEqual({
            id: "t-1",
            userId: "user-1",
            scheduledOccurrenceId: null,
            statementId: null,
            setAsideCardId: null,
            setAsideFrom: null,
            setAsideTo: null,
        });
        const intoA1 = await db.savingSchedules.where("accountId").equals("a-1").toArray();
        expect(intoA1.map((saving) => saving.id)).toEqual(["s-1"]);
    });
});

describe("upgrade from version 10", () => {
    it("marks the transactions of a device that ran RF10 as in their account's currency", async () => {
        // Rebuild the device as RF10 left it: version 10, with a transaction.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(1).stores({ users: "id, uid, updatedAt" });
        old.version(2).stores({ accounts: "id, userId, paymentAccountId, updatedAt" });
        old.version(3).stores({
            transactionTypes: "id, userId, parentId, updatedAt",
            budgetRules: "id, typeId, updatedAt",
            budgets: "id, typeId, updatedAt",
        });
        old.version(4).stores({
            transactions: "id, userId, accountId, updatedAt",
            transactionItems: "id, userId, transactionId, typeId, updatedAt",
        });
        old.version(5).stores({});
        old.version(6).stores({
            transfers: "id, userId, fromAccountId, toAccountId, updatedAt",
            transactions: "id, userId, accountId, transferId, updatedAt",
        });
        old.version(7).stores({
            recurringTransactions: "id, userId, accountId, typeId, updatedAt",
            scheduledOccurrences: "id, userId, recurringTransactionId, updatedAt",
            transactions: "id, userId, accountId, transferId, scheduledOccurrenceId, updatedAt",
        });
        old.version(8).stores({
            contacts: "id, userId, updatedAt",
            recurringSplits: "id, userId, recurringTransactionId, contactId, updatedAt",
        });
        old.version(9).stores({
            debts: "id, userId, contactId, typeId, originId, originDebtId, updatedAt",
            transactions:
                "id, userId, accountId, transferId, scheduledOccurrenceId, paidDebtId, updatedAt",
        });
        old.version(10).stores({
            savingSchedules: "id, userId, accountId, sourceAccountId, updatedAt",
            scheduledOccurrences: "id, userId, recurringTransactionId, savingScheduleId, updatedAt",
            transfers: "id, userId, fromAccountId, toAccountId, scheduledOccurrenceId, updatedAt",
        });
        await old.table("transactions").add({ id: "t-1", userId: "user-1", accountId: "a-1" });
        old.close();

        await db.open();

        expect(await db.transactions.get("t-1")).toEqual({
            id: "t-1",
            userId: "user-1",
            accountId: "a-1",
            accountRate: null,
            fromSavings: false,
        });
    });
});

describe("upgrade from version 11", () => {
    it("keeps the rows of a device that ran RF11, with an empty outbox", async () => {
        // Rebuild the device as RF11 left it: version 11, with an account. Its
        // rows reach the outbox when the replica is enqueued, not here.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(1).stores({ users: "id, uid, updatedAt" });
        old.version(2).stores({ accounts: "id, userId, paymentAccountId, updatedAt" });
        old.version(3).stores({
            transactionTypes: "id, userId, parentId, updatedAt",
            budgetRules: "id, typeId, updatedAt",
            budgets: "id, typeId, updatedAt",
        });
        old.version(4).stores({
            transactions: "id, userId, accountId, updatedAt",
            transactionItems: "id, userId, transactionId, typeId, updatedAt",
        });
        old.version(5).stores({});
        old.version(6).stores({
            transfers: "id, userId, fromAccountId, toAccountId, updatedAt",
            transactions: "id, userId, accountId, transferId, updatedAt",
        });
        old.version(7).stores({
            recurringTransactions: "id, userId, accountId, typeId, updatedAt",
            scheduledOccurrences: "id, userId, recurringTransactionId, updatedAt",
            transactions: "id, userId, accountId, transferId, scheduledOccurrenceId, updatedAt",
        });
        old.version(8).stores({
            contacts: "id, userId, updatedAt",
            recurringSplits: "id, userId, recurringTransactionId, contactId, updatedAt",
        });
        old.version(9).stores({
            debts: "id, userId, contactId, typeId, originId, originDebtId, updatedAt",
            transactions:
                "id, userId, accountId, transferId, scheduledOccurrenceId, paidDebtId, updatedAt",
        });
        old.version(10).stores({
            savingSchedules: "id, userId, accountId, sourceAccountId, updatedAt",
            scheduledOccurrences: "id, userId, recurringTransactionId, savingScheduleId, updatedAt",
            transfers: "id, userId, fromAccountId, toAccountId, scheduledOccurrenceId, updatedAt",
        });
        old.version(11).stores({});
        await old.table("users").add(aUser());
        await old.table("accounts").add(anAccount());
        old.close();

        await db.open();

        expect(await db.accounts.get("account-1")).toEqual(anAccount());
        expect(await db.outbox.count()).toBe(0);
        expect(await db.syncState.count()).toBe(0);
    });
});

describe("upgrade from version 12", () => {
    it("keeps what was waiting to go up, with nothing discarded yet", async () => {
        // Rebuild the device as RF12's second stage left it: the outbox and
        // the markers, with no record of discarded edits.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(12).stores({
            users: "id, uid, updatedAt",
            accounts: "id, userId, paymentAccountId, updatedAt",
            outbox: "key, seq",
            syncState: "key",
        });
        await old.table("users").add(aUser());
        await old.table("accounts").add(anAccount());
        const entry = {
            key: "accounts:account-1",
            table: "accounts",
            rowId: "account-1",
            op: "put",
            seq: 1,
            version: 1,
            error: null,
        };
        await old.table("outbox").add(entry);
        await old.table("syncState").add({ key: "pulled:accounts", value: "2026-10-15" });
        old.close();

        await db.open();

        expect(await db.outbox.toArray()).toEqual([entry]);
        expect(await db.syncState.get("pulled:accounts")).toEqual({
            key: "pulled:accounts",
            value: "2026-10-15",
        });
        expect(await db.discarded.count()).toBe(0);
    });
});

describe("upgrade from version 13", () => {
    it("marks the transfers of a device that ran RF12 as paying no statement", async () => {
        // Rebuild the device as RF12 left it, with a card and a transfer to it.
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(13).stores({
            users: "id, uid, updatedAt",
            accounts: "id, userId, paymentAccountId, updatedAt",
            transactions:
                "id, userId, accountId, transferId, scheduledOccurrenceId, paidDebtId, updatedAt",
            transfers: "id, userId, fromAccountId, toAccountId, scheduledOccurrenceId, updatedAt",
            discarded: "++id, at",
        });
        await old.table("accounts").add(anAccount({ id: "visa", type: "CREDIT_CARD" }));
        await old.table("transfers").add({ id: "t-1", userId: "user-1", toAccountId: "visa" });
        old.close();

        await db.open();

        expect(await db.transfers.get("t-1")).toEqual({
            id: "t-1",
            userId: "user-1",
            toAccountId: "visa",
            statementId: null,
            setAsideCardId: null,
            setAsideFrom: null,
            setAsideTo: null,
        });
        expect(await db.creditStatements.count()).toBe(0);
        expect(await db.transfers.where("statementId").equals("s-1").count()).toBe(0);
    });
});

describe("upgrade from version 14", () => {
    it("marks the recurrences of a device that ran the statements as no purchase in installments", async () => {
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(14).stores({
            users: "id, uid, updatedAt",
            recurringTransactions: "id, userId, accountId, typeId, updatedAt",
        });
        await old.table("recurringTransactions").add({ id: "r-1", userId: "user-1" });
        old.close();

        await db.open();

        expect(await db.recurringTransactions.get("r-1")).toEqual({
            id: "r-1",
            userId: "user-1",
            isInstallment: false,
        });
    });
});

describe("upgrade from version 15", () => {
    it("leaves every occurrence and split with its parent, and every card freeing bit by bit", async () => {
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(15).stores({
            users: "id, uid, updatedAt",
            accounts: "id, userId, paymentAccountId, updatedAt",
            scheduledOccurrences: "id, userId, recurringTransactionId, savingScheduleId, updatedAt",
            recurringSplits: "id, userId, recurringTransactionId, contactId, updatedAt",
        });
        await old.table("accounts").bulkAdd([
            { id: "visa", userId: "user-1", type: "CREDIT_CARD" },
            { id: "linea", userId: "user-1", type: "CREDIT_LINE" },
            { id: "rut", userId: "user-1", type: "SIGHT" },
        ]);
        await old
            .table("scheduledOccurrences")
            .add({ id: "o-1", userId: "user-1", recurringTransactionId: "r-1" });
        await old
            .table("recurringSplits")
            .add({ id: "s-1", userId: "user-1", recurringTransactionId: "r-1", contactId: "ana" });
        old.close();

        await db.open();

        expect((await db.accounts.get("visa"))?.installmentRelease).toBe("GRADUAL");
        expect((await db.accounts.get("linea"))?.installmentRelease).toBeNull();
        expect((await db.accounts.get("rut"))?.installmentRelease).toBeNull();
        expect((await db.scheduledOccurrences.get("o-1"))?.installmentPurchaseId).toBeNull();
        expect((await db.recurringSplits.get("s-1"))?.installmentPurchaseId).toBeNull();
        expect(await db.installmentPurchases.count()).toBe(0);
    });
});

describe("upgrade from version 19", () => {
    it("leaves every card without a set-aside account and every transfer setting nothing aside", async () => {
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(19).stores({
            users: "id, uid, updatedAt",
            accounts: "id, userId, paymentAccountId, updatedAt",
            transfers:
                "id, userId, fromAccountId, toAccountId, scheduledOccurrenceId, statementId, updatedAt",
        });
        await old.table("accounts").add({ id: "visa", userId: "user-1", type: "CREDIT_CARD" });
        await old.table("transfers").add({ id: "t-1", userId: "user-1", toAccountId: "mp" });
        old.close();

        await db.open();

        expect((await db.accounts.get("visa"))?.setAsideAccountId).toBeNull();
        expect(await db.transfers.get("t-1")).toEqual({
            id: "t-1",
            userId: "user-1",
            toAccountId: "mp",
            setAsideCardId: null,
            setAsideFrom: null,
            setAsideTo: null,
        });
        expect(await db.transfers.where("setAsideCardId").equals("visa").count()).toBe(0);
    });
});

describe("upgrade from version 20", () => {
    it("leaves every account out of the surplus until the user marks it", async () => {
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(20).stores({
            users: "id, uid, updatedAt",
            accounts: "id, userId, paymentAccountId, setAsideAccountId, updatedAt",
        });
        await old.table("accounts").add({ id: "mp", userId: "user-1", type: "SIGHT" });
        await old.table("accounts").add({ id: "visa", userId: "user-1", type: "CREDIT_CARD" });
        old.close();

        await db.open();

        expect((await db.accounts.get("mp"))?.countsInSurplus).toBe(false);
        expect((await db.accounts.get("visa"))?.countsInSurplus).toBe(false);
    });
});

describe("upgrade from version 21", () => {
    it("gives no card a capital factor until the user types its available again", async () => {
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(21).stores({
            users: "id, uid, updatedAt",
            accounts: "id, userId, paymentAccountId, setAsideAccountId, updatedAt",
        });
        await old.table("accounts").add({ id: "visa", userId: "user-1", type: "CREDIT_CARD" });
        old.close();

        await db.open();

        expect((await db.accounts.get("visa"))?.capitalFactor).toBe(0);
    });
});

describe("upgrade from version 22", () => {
    it("dates each debt by its transaction or its registration, and lets a mirror take its creator's date from the cloud", async () => {
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(22).stores({
            users: "id, uid, updatedAt",
            transactions:
                "id, userId, accountId, transferId, scheduledOccurrenceId, paidDebtId, updatedAt",
            transactionItems: "id, userId, transactionId, typeId, updatedAt",
            debts: "id, userId, contactId, typeId, originId, originDebtId, updatedAt",
            syncState: "key",
        });
        await old.table("users").add({ id: "user-1", timezone: "America/Santiago" });
        // 23:00 of 30 September in Santiago, already October in UTC.
        await old.table("transactions").add({
            id: "farmacia",
            userId: "user-1",
            timestamp: "2026-10-01T02:00:00.000Z",
        });
        await old.table("transactionItems").add({
            id: "farmacia-0",
            userId: "user-1",
            transactionId: "farmacia",
        });
        const debt = {
            userId: "user-1",
            createdByUserId: "user-1",
            originId: null,
            createdAt: "2026-10-05T01:00:00.000Z",
            termsAt: "2026-10-05T01:00:00.000Z",
        };
        await old.table("debts").bulkAdd([
            { ...debt, id: "adjudicada", originId: "farmacia-0" },
            { ...debt, id: "manual" },
            { ...debt, id: "espejo", createdByUserId: "user-2" },
        ]);
        await old.table("syncState").bulkAdd([
            { key: "pulled:debts", value: "2026-10-06T00:00:00.000Z" },
            { key: "pulled:accounts", value: "2026-10-06T00:00:00.000Z" },
        ]);
        old.close();

        await db.open();

        expect((await db.debts.get("adjudicada"))?.date).toBe("2026-09-30");
        expect((await db.debts.get("manual"))?.date).toBe("2026-10-04");
        expect((await db.debts.get("manual"))?.termsAt).toBe("2026-10-05T01:00:00.000Z");
        expect((await db.debts.get("espejo"))?.termsAt).toBeNull();
        expect(await db.syncState.get("pulled:debts")).toBeUndefined();
        expect(await db.syncState.get("pulled:accounts")).toBeDefined();
    });
});

describe("upgrade from version 23", () => {
    it("leaves every transaction in its month's budget until the user marks it as paid with savings", async () => {
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(23).stores({
            users: "id, uid, updatedAt",
            transactions:
                "id, userId, accountId, transferId, scheduledOccurrenceId, paidDebtId, updatedAt",
        });
        await old.table("transactions").add({ id: "reserva", userId: "user-1" });
        old.close();

        await db.open();

        expect((await db.transactions.get("reserva"))?.fromSavings).toBe(false);
    });
});

describe("upgrade from version 24", () => {
    it("hides no type until they load, where the visible Otros from before is converted with its budget", async () => {
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(24).stores({
            users: "id, uid, updatedAt",
            transactionTypes: "id, userId, parentId, updatedAt",
        });
        await old.table("transactionTypes").add({ id: "otros", userId: "user-1", name: "Otros" });
        old.close();

        await db.open();

        expect((await db.transactionTypes.get("otros"))?.isImplicit).toBe(false);
    });
});

describe("upgrade from version 25", () => {
    it("leaves every debt without a detail, its amount as it was typed", async () => {
        db.close();
        await Dexie.delete("payments-app");
        const old = new Dexie("payments-app");
        old.version(25).stores({
            users: "id, uid, updatedAt",
            debts: "id, userId, contactId, typeId, originId, originDebtId, updatedAt",
        });
        await old.table("debts").add({ id: "dentista", userId: "user-1", amount: 20000 });
        old.close();

        await db.open();

        expect((await db.debts.get("dentista"))?.lines).toEqual([]);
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
