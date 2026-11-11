import { afterEach, describe, expect, it, vi } from "vitest";
import {
    createAccount,
    deleteAccount,
    listAccounts,
    purgeAccount,
    restoreAccount,
    updateAccount,
    type AccountInput,
} from "./accounts";
import { db } from "../lib/db";

/**
 * RF2 against a real IndexedDB. Deletion is where accounts differ from a plain
 * CRUD: the logical one must keep every reference, and purging must null the
 * references instead of taking anything else down with it.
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

const stamps = {
    createdAt: "2026-09-27T12:00:00.000Z",
    updatedAt: "2026-09-27T12:00:00.000Z",
    deletedAt: null,
};

const debit: AccountInput = {
    name: "Cuenta RUT",
    institution: "BancoEstado",
    type: "SIGHT",
    currency: "CLP",
    initialBalance: 250000,
    creditLimit: null,
    statementClosingDay: null,
    paymentDueDay: null,
    paymentAccountId: null,
    installmentRelease: null,
    setAsideAccountId: null,
    countsInSurplus: false,
    capitalFactor: 0,
};

const card: AccountInput = {
    name: "Visa",
    institution: "Banco de Chile",
    type: "CREDIT_CARD",
    currency: "CLP",
    initialBalance: -300000,
    creditLimit: 1500000,
    statementClosingDay: 25,
    paymentDueDay: 5,
    paymentAccountId: null,
    installmentRelease: null,
    setAsideAccountId: null,
    countsInSurplus: false,
    capitalFactor: 0,
};

describe("createAccount", () => {
    it("stores the account under its user, with the entity fields filled in", async () => {
        freezeClock("2026-09-27T12:00:00.000Z");

        const account = await createAccount("user-1", debit);

        expect(account.id).toEqual(expect.any(String));
        expect(account).toEqual({
            ...debit,
            id: account.id,
            userId: "user-1",
            createdAt: "2026-09-27T12:00:00.000Z",
            updatedAt: "2026-09-27T12:00:00.000Z",
            deletedAt: null,
        });
        expect(await db.accounts.get(account.id)).toEqual(account);
    });

    it("links a card to the debit account it is paid from", async () => {
        const payer = await createAccount("user-1", debit);

        const created = await createAccount("user-1", { ...card, paymentAccountId: payer.id });

        expect(created.paymentAccountId).toBe(payer.id);
    });

    it("refuses to pay a card from a credit account", async () => {
        const other = await createAccount("user-1", card);

        await expect(
            createAccount("user-1", { ...card, paymentAccountId: other.id }),
        ).rejects.toThrow("La cuenta de pago tiene que ser una cuenta de débito");
    });

    it("refuses a paying account that belongs to someone else", async () => {
        const foreign = await createAccount("user-2", debit);

        await expect(
            createAccount("user-1", { ...card, paymentAccountId: foreign.id }),
        ).rejects.toThrow("La cuenta de pago no existe");
    });

    it("refuses a deleted paying account", async () => {
        const payer = await createAccount("user-1", debit);
        await deleteAccount(payer.id);

        await expect(
            createAccount("user-1", { ...card, paymentAccountId: payer.id }),
        ).rejects.toThrow("La cuenta de pago está eliminada");
    });
});

describe("listAccounts", () => {
    it("includes deleted accounts, whose names the history still shows", async () => {
        const kept = await createAccount("user-1", debit);
        const gone = await createAccount("user-1", card);
        await deleteAccount(gone.id);

        const listed = await listAccounts("user-1");

        expect(listed.map((account) => account.id).sort()).toEqual([kept.id, gone.id].sort());
    });

    it("lists only the given user's accounts", async () => {
        await createAccount("user-2", debit);

        expect(await listAccounts("user-1")).toEqual([]);
    });

    it("keeps creation order, so editing does not reshuffle the list", async () => {
        freezeClock("2026-09-27T12:00:00.000Z");
        const first = await createAccount("user-1", debit);
        vi.setSystemTime(new Date("2026-09-27T12:05:00.000Z"));
        const second = await createAccount("user-1", card);
        vi.setSystemTime(new Date("2026-09-27T12:10:00.000Z"));
        await updateAccount(first.id, { ...debit, name: "Renombrada" });

        const listed = await listAccounts("user-1");

        expect(listed.map((account) => account.id)).toEqual([first.id, second.id]);
    });
});

describe("updateAccount", () => {
    it("replaces the properties and stamps updatedAt, which orders conflicts", async () => {
        freezeClock("2026-09-27T12:00:00.000Z");
        const account = await createAccount("user-1", debit);
        vi.setSystemTime(new Date("2026-09-27T13:00:00.000Z"));

        const updated = await updateAccount(account.id, {
            ...debit,
            name: "Vista",
            currency: "USD",
        });

        expect(updated).toMatchObject({
            name: "Vista",
            currency: "USD",
            createdAt: "2026-09-27T12:00:00.000Z",
            updatedAt: "2026-09-27T13:00:00.000Z",
        });
        expect(await db.accounts.get(account.id)).toEqual(updated);
    });

    it("keeps a paying account deleted after it was chosen, so the card stays editable", async () => {
        const payer = await createAccount("user-1", debit);
        const visa = await createAccount("user-1", { ...card, paymentAccountId: payer.id });
        await deleteAccount(payer.id);

        const updated = await updateAccount(visa.id, {
            ...card,
            name: "Visa Signature",
            paymentAccountId: payer.id,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
            capitalFactor: 0,
        });

        expect(updated.paymentAccountId).toBe(payer.id);
    });

    it("refuses to make a card pay itself", async () => {
        const visa = await createAccount("user-1", card);

        await expect(
            updateAccount(visa.id, { ...card, type: "CHECKING", paymentAccountId: visa.id }),
        ).rejects.toThrow("Una tarjeta no puede pagarse a sí misma");
    });

    it("refuses to turn into credit an account that pays a card", async () => {
        // Otherwise the card would silently end up paying from a credit account.
        const payer = await createAccount("user-1", debit);
        await createAccount("user-1", { ...card, paymentAccountId: payer.id });

        await expect(updateAccount(payer.id, { ...card, name: "Ahora tarjeta" })).rejects.toThrow(
            "No puede pasar a ser de crédito: paga Visa. Cambia primero su cuenta de pago.",
        );
    });

    it("keeps the currency of an account with transactions, whose amounts are in it", async () => {
        const account = await createAccount("user-1", debit);
        await db.transactions.put({
            ...stamps,
            id: "lider",
            userId: "user-1",
            accountId: account.id,
            accountRate: null,
            name: "Líder",
            timestamp: "2026-09-20T15:00:00.000Z",
            statementId: null,
            paidDebtId: null,
            scheduledOccurrenceId: null,
            transferId: null,
            fromSavings: false,
        });

        await expect(updateAccount(account.id, { ...debit, currency: "USD" })).rejects.toThrow(
            "Tiene movimientos registrados: su moneda ya no se puede cambiar",
        );
        expect(await updateAccount(account.id, { ...debit, name: "Vista" })).toMatchObject({
            name: "Vista",
            currency: "CLP",
        });
    });

    it("keeps the currency of an account a recurrence or a saving goes into", async () => {
        const rut = await createAccount("user-1", debit);
        const ahorro = await createAccount("user-1", { ...debit, name: "Ahorro" });
        const schedule = {
            recurrence: "MONTHLY" as const,
            startDate: "2026-09-05",
            endDate: null,
            totalRepetitions: null,
            referenceRate: null,
            status: "ACTIVE" as const,
            isInstallment: false,
        };
        await db.recurringTransactions.put({
            ...stamps,
            ...schedule,
            id: "arriendo",
            userId: "user-1",
            accountId: rut.id,
            typeId: "casa",
            name: "Arriendo",
            currency: "CLP",
            amount: 450000,
        });
        await db.savingSchedules.put({
            ...stamps,
            ...schedule,
            id: "colchon",
            userId: "user-1",
            accountId: ahorro.id,
            sourceAccountId: rut.id,
            name: "Colchón",
            currency: "CLP",
            amountMode: "FIXED",
            amount: 50000,
            minAmount: null,
            maxAmount: null,
        });

        await expect(updateAccount(rut.id, { ...debit, currency: "USD" })).rejects.toThrow(
            "Tiene transacciones recurrentes: su moneda ya no se puede cambiar",
        );
        await expect(
            updateAccount(ahorro.id, { ...debit, name: "Ahorro", currency: "USD" }),
        ).rejects.toThrow("Recibe un ahorro: su moneda ya no se puede cambiar");
    });

    it("refuses to edit a deleted account", async () => {
        const account = await createAccount("user-1", debit);
        await deleteAccount(account.id);

        await expect(updateAccount(account.id, debit)).rejects.toThrow(
            "La cuenta está eliminada: restáurala para editarla",
        );
    });
});

describe("deleteAccount", () => {
    it("is logical: the row stays, marked, so its name survives in the history", async () => {
        freezeClock("2026-09-27T12:00:00.000Z");
        const account = await createAccount("user-1", debit);
        vi.setSystemTime(new Date("2026-09-27T14:00:00.000Z"));

        await deleteAccount(account.id);

        expect(await db.accounts.get(account.id)).toMatchObject({
            name: "Cuenta RUT",
            deletedAt: "2026-09-27T14:00:00.000Z",
            updatedAt: "2026-09-27T14:00:00.000Z",
        });
    });

    it("keeps the cards that pay from it pointing at it", async () => {
        const payer = await createAccount("user-1", debit);
        const visa = await createAccount("user-1", { ...card, paymentAccountId: payer.id });

        await deleteAccount(payer.id);

        expect((await db.accounts.get(visa.id))?.paymentAccountId).toBe(payer.id);
    });

    it("does not move the deletion date when deleted twice", async () => {
        freezeClock("2026-09-27T12:00:00.000Z");
        const account = await createAccount("user-1", debit);
        await deleteAccount(account.id);
        vi.setSystemTime(new Date("2026-09-28T12:00:00.000Z"));

        await deleteAccount(account.id);

        expect((await db.accounts.get(account.id))?.deletedAt).toBe("2026-09-27T12:00:00.000Z");
    });
});

describe("restoreAccount", () => {
    it("brings a deleted account back as it was", async () => {
        const account = await createAccount("user-1", debit);
        await deleteAccount(account.id);

        const restored = await restoreAccount(account.id);

        expect(restored).toMatchObject({ ...debit, deletedAt: null });
    });
});

describe("purgeAccount", () => {
    it("removes the row for good", async () => {
        const account = await createAccount("user-1", debit);
        await deleteAccount(account.id);

        await purgeAccount(account.id);

        expect(await db.accounts.get(account.id)).toBeUndefined();
    });

    it("only purges an account already deleted, since it cannot be undone", async () => {
        const account = await createAccount("user-1", debit);

        await expect(purgeAccount(account.id)).rejects.toThrow(
            "Solo se puede purgar una cuenta ya eliminada",
        );
        expect(await db.accounts.get(account.id)).toBeDefined();
    });

    it("leaves the cards that paid from it without a paying account, not deleted", async () => {
        freezeClock("2026-09-27T12:00:00.000Z");
        const payer = await createAccount("user-1", debit);
        const visa = await createAccount("user-1", { ...card, paymentAccountId: payer.id });
        await deleteAccount(payer.id);
        vi.setSystemTime(new Date("2026-09-27T15:00:00.000Z"));

        await purgeAccount(payer.id);

        // The card changed, so it carries a new `updatedAt` for sync to see.
        expect(await db.accounts.get(visa.id)).toMatchObject({
            name: "Visa",
            deletedAt: null,
            paymentAccountId: null,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
            capitalFactor: 0,
            updatedAt: "2026-09-27T15:00:00.000Z",
        });
    });

    it("keeps its transactions without an account, so they still count in their month", async () => {
        freezeClock("2026-09-27T12:00:00.000Z");
        const account = await createAccount("user-1", debit);
        await db.transactions.add({
            id: "lunch",
            userId: "user-1",
            accountId: account.id,
            accountRate: null,
            name: "Almuerzo",
            timestamp: "2026-09-27T16:00:00.000Z",
            statementId: null,
            paidDebtId: null,
            scheduledOccurrenceId: null,
            transferId: null,
            fromSavings: false,
            createdAt: "2026-09-27T12:00:00.000Z",
            updatedAt: "2026-09-27T12:00:00.000Z",
            deletedAt: null,
        });
        await deleteAccount(account.id);
        vi.setSystemTime(new Date("2026-09-27T15:00:00.000Z"));

        await purgeAccount(account.id);

        expect(await db.transactions.get("lunch")).toMatchObject({
            name: "Almuerzo",
            deletedAt: null,
            accountId: null,
            updatedAt: "2026-09-27T15:00:00.000Z",
        });
    });
});
