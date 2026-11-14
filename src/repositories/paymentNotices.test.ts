import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dismissPaymentNotice, listPaymentNotices, recordPaymentNotice } from "./paymentNotices";
import { createAccount, type AccountInput } from "./accounts";
import { createContact } from "./contacts";
import { createDebt, refreshPaid } from "./debts";
import { ensureDefaultTypes, listTypes } from "./transactionTypes";
import { deleteTransaction, listTransactions } from "./transactions";
import { createUser } from "./users";
import { currentBalance } from "../lib/accounts";
import { db, writeFromCloud } from "../lib/db";
import type { Account, Debt, DebtPaymentNotice, User } from "../types";

/**
 * RF12b against a real IndexedDB: what the other side of a shared debt paid
 * counts once in what was paid, whether or not the user records it in an
 * account, and the record of a payment the other side deleted counts nothing
 * (decision 118).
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

const sight: AccountInput = {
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
};

let user: User;
let rut: Account;
let debt: Debt;

beforeEach(async () => {
    freezeClock("2026-10-10T15:00:00.000Z");
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    rut = await createAccount(user.id, sight);
    await ensureDefaultTypes(user.id);
    const salud = (await listTypes(user.id)).find((type) => type.name === "Salud");
    if (!salud) throw new Error("No default types");
    const pauly = await createContact(user.id, { name: "Pauly" });

    // Pauly owes the user 30.000, shared with her.
    debt = await createDebt(user.id, {
        direction: "RECEIVABLE",
        contactId: pauly.id,
        typeId: salud.id,
        name: "Asado",
        currency: "CLP",
        amount: 30000,
        exchangeRate: 1,
        date: "2026-10-01",
        dueDate: null,
        lines: [],
    });
    debt = { ...debt, sharedId: debt.id, approvalStatus: "ACCEPTED" };
    await db.debts.put(debt);
});

/**
 * What the account shows now.
 */
async function balance(): Promise<number> {
    return currentBalance(rut, await listTransactions(user.id));
}

/**
 * A notice of what Pauly paid, as the pull writes it, and what was paid after.
 */
async function pullNotice(overrides: Partial<DebtPaymentNotice> = {}): Promise<DebtPaymentNotice> {
    const notice: DebtPaymentNotice = {
        id: "notice-1",
        userId: user.id,
        debtId: debt.id,
        sourceId: "payment-of-pauly",
        amount: 10000,
        paidAt: "2026-10-12T15:00:00.000Z",
        transactionId: null,
        createdAt: "2026-10-12T15:00:01.000Z",
        updatedAt: "2026-10-12T15:00:01.000Z",
        deletedAt: null,
        ...overrides,
    };
    await writeFromCloud(async () => {
        await db.debtPaymentNotices.put(notice);
        await refreshPaid(debt.id, "2026-10-12T15:00:01.000Z");
    });
    return notice;
}

describe("what the other side paid", () => {
    it("counts in what was paid, without moving any account", async () => {
        await pullNotice();

        expect(await db.debts.get(debt.id)).toMatchObject({
            paidAmount: 10000,
            status: "PARTIALLY_PAID",
        });
        expect(await balance()).toBe(0);
        expect(await listPaymentNotices(user.id)).toHaveLength(1);
    });

    it("recorded in an account, moves its balance and still counts once", async () => {
        const notice = await pullNotice();

        const recorded = await recordPaymentNotice(notice.id, rut.id);

        expect(recorded).toMatchObject({
            accountId: rut.id,
            paidDebtId: debt.id,
            timestamp: "2026-10-12T15:00:00.000Z",
        });
        expect(await db.debtPaymentNotices.get(notice.id)).toMatchObject({
            transactionId: recorded.id,
        });
        expect((await db.debts.get(debt.id))?.paidAmount).toBe(10000);
        expect(await balance()).toBe(10000);
        expect(await db.outbox.get(`debtPaymentNotices:${notice.id}`)).toBeDefined();
        await expect(recordPaymentNotice(notice.id, rut.id)).rejects.toThrow("ya está anotado");
    });

    it("once the other side deleted it, its record counts nothing", async () => {
        const notice = await pullNotice();
        const recorded = await recordPaymentNotice(notice.id, rut.id);

        await pullNotice({ transactionId: recorded.id, deletedAt: "2026-10-13T15:00:00.000Z" });

        expect((await db.debts.get(debt.id))?.paidAmount).toBe(0);
        await expect(recordPaymentNotice(notice.id, rut.id)).rejects.toThrow("ya no existe");
    });

    it("can be recorded again after deleting the movement that recorded it", async () => {
        const notice = await pullNotice();
        const recorded = await recordPaymentNotice(notice.id, rut.id);
        await deleteTransaction(recorded.id);

        expect((await db.debts.get(debt.id))?.paidAmount).toBe(10000);
        expect((await db.debtPaymentNotices.get(notice.id))?.transactionId).toBeNull();
        await recordPaymentNotice(notice.id, rut.id);
        expect(await balance()).toBe(10000);
    });

    it("is set aside without recording it, still counting in what was paid, and the cloud learns it", async () => {
        const notice = await pullNotice();
        freezeClock("2026-10-13T10:00:00.000Z");

        await dismissPaymentNotice(notice.id);

        expect(await db.debtPaymentNotices.get(notice.id)).toMatchObject({
            dismissedAt: "2026-10-13T10:00:00.000Z",
            updatedAt: "2026-10-13T10:00:00.000Z",
            transactionId: null,
        });
        expect((await db.debts.get(debt.id))?.paidAmount).toBe(10000);
        expect(await db.outbox.get(`debtPaymentNotices:${notice.id}`)).toBeDefined();
        expect(await balance()).toBe(0);
    });

    it("leaves nothing behind once the movement left without a payment is deleted", async () => {
        const notice = await pullNotice();
        const recorded = await recordPaymentNotice(notice.id, rut.id);
        await pullNotice({ transactionId: recorded.id, deletedAt: "2026-10-13T15:00:00.000Z" });

        await deleteTransaction(recorded.id);

        expect((await db.debtPaymentNotices.get(notice.id))?.transactionId).toBeNull();
    });

    it("is recorded only in an account in the debt's currency", async () => {
        const notice = await pullNotice();
        const dollars = await createAccount(user.id, {
            ...sight,
            name: "Dólares",
            currency: "USD",
        });

        await expect(recordPaymentNotice(notice.id, dollars.id)).rejects.toThrow(
            "una cuenta en CLP",
        );
    });
});
