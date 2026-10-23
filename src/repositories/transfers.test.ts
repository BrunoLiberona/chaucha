import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTransfer, deleteTransfer, updateTransfer, type TransferInput } from "./transfers";
import {
    deleteTransaction,
    listTransactions,
    updateTransaction,
    type TransactionWithItems,
} from "./transactions";
import { createAccount, deleteAccount, purgeAccount, type AccountInput } from "./accounts";
import { ensureDefaultTypes, listTypes } from "./transactionTypes";
import { createUser } from "./users";
import { currentBalance } from "../lib/accounts";
import { db } from "../lib/db";
import { transactionOrigin } from "../lib/transactions";
import { transferLegs } from "../lib/transfers";
import type { Account, TransactionType, User } from "../types";

/**
 * RF5 against a real IndexedDB. A transfer is two transactions that move
 * together: created, edited and deleted as one, never one leg alone, and
 * surviving the purge of either account.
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

/**
 * A debit account in a currency, with nothing in it.
 */
function debit(name: string, currency = "CLP"): AccountInput {
    return {
        name,
        institution: "BancoEstado",
        type: "SIGHT",
        currency,
        initialBalance: 0,
        creditLimit: null,
        statementClosingDay: null,
        paymentDueDay: null,
        paymentAccountId: null,
        installmentRelease: null,
    };
}

let user: User;
let rut: Account;
let ahorro: Account;
let dolares: Account;
let euros: Account;
let traspaso: TransactionType;

beforeEach(async () => {
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    rut = await createAccount(user.id, debit("Cuenta RUT"));
    ahorro = await createAccount(user.id, debit("Cuenta de ahorro"));
    dolares = await createAccount(user.id, debit("Dólares", "USD"));
    euros = await createAccount(user.id, debit("Euros", "EUR"));
    await ensureDefaultTypes(user.id);
    traspaso = await typeNamed("Traspaso");
});

/**
 * The user's type with that name, failing if there is none.
 */
async function typeNamed(name: string): Promise<TransactionType> {
    const type = (await listTypes(user.id)).find((t) => t.name === name);
    if (!type) throw new Error(`No type named ${name}`);
    return type;
}

/**
 * Moving 100.000 CLP from the RUT account to the savings one.
 */
function move(overrides: Partial<TransferInput> = {}): TransferInput {
    return {
        fromAccountId: rut.id,
        toAccountId: ahorro.id,
        name: "Traspaso",
        timestamp: "2026-10-02T15:00:00.000Z",
        typeId: traspaso.id,
        amount: 100000,
        received: 100000,
        baseRate: 1,
        ...overrides,
    };
}

/**
 * The live legs of a transfer, told apart, failing if they are not a pair.
 */
async function legsOf(
    transferId: string,
): Promise<{ from: TransactionWithItems; to: TransactionWithItems }> {
    const transactions = await listTransactions(user.id);
    const legs = transferLegs(transactions.filter((t) => t.transferId === transferId));
    if (!legs) throw new Error(`Transfer ${transferId} has no pair of legs`);
    return legs;
}

describe("createTransfer", () => {
    it("registers two linked transactions, one leaving the origin and one entering the destination", async () => {
        freezeClock("2026-10-02T16:00:00.000Z");

        const transfer = await createTransfer(user.id, move());

        expect(await db.transfers.get(transfer.id)).toEqual({
            id: transfer.id,
            userId: user.id,
            fromAccountId: rut.id,
            toAccountId: ahorro.id,
            timestamp: "2026-10-02T15:00:00.000Z",
            exchangeRate: null,
            scheduledOccurrenceId: null,
            statementId: null,
            createdAt: "2026-10-02T16:00:00.000Z",
            updatedAt: "2026-10-02T16:00:00.000Z",
            deletedAt: null,
        });
        const { from, to } = await legsOf(transfer.id);
        expect(from).toMatchObject({
            accountId: rut.id,
            name: "Traspaso",
            transferId: transfer.id,
        });
        expect(to).toMatchObject({
            accountId: ahorro.id,
            name: "Traspaso",
            transferId: transfer.id,
        });
        expect(from.items).toEqual([
            expect.objectContaining({ typeId: traspaso.id, amount: -100000, baseAmount: -100000 }),
        ]);
        expect(to.items).toEqual([
            expect.objectContaining({ typeId: traspaso.id, amount: 100000, baseAmount: 100000 }),
        ]);
        expect(transactionOrigin(from)).toBe("TRANSFER");
        expect(transactionOrigin(to)).toBe("TRANSFER");
    });

    it("moves the money between the two balances and nowhere else", async () => {
        await createTransfer(user.id, move());

        const transactions = await listTransactions(user.id);
        expect(currentBalance(rut, transactions)).toBe(-100000);
        expect(currentBalance(ahorro, transactions)).toBe(100000);
        expect(currentBalance(dolares, transactions)).toBe(0);
    });

    it("accepts another category of kind Transfer, such as Ahorro", async () => {
        const ahorroType = await typeNamed("Ahorro");

        const transfer = await createTransfer(user.id, move({ typeId: ahorroType.id }));

        const { from, to } = await legsOf(transfer.id);
        expect(from.items[0].typeId).toBe(ahorroType.id);
        expect(to.items[0].typeId).toBe(ahorroType.id);
    });

    it("refuses an expense category, which would count the move as spending", async () => {
        const supermercado = await typeNamed("Supermercado");

        await expect(createTransfer(user.id, move({ typeId: supermercado.id }))).rejects.toThrow(
            "categoría de traspaso",
        );
        expect(await db.transfers.count()).toBe(0);
        expect(await db.transactions.count()).toBe(0);
    });

    it("refuses moving money from an account to itself", async () => {
        await expect(createTransfer(user.id, move({ toAccountId: rut.id }))).rejects.toThrow(
            "dos cuentas distintas",
        );
    });

    it("refuses a deleted account on either side, leaving nothing half written", async () => {
        await deleteAccount(ahorro.id);

        await expect(createTransfer(user.id, move())).rejects.toThrow("eliminada");
        expect(await db.transfers.count()).toBe(0);
        expect(await db.transactions.count()).toBe(0);
    });

    it("refuses a zero amount", async () => {
        await expect(createTransfer(user.id, move({ amount: 0, received: 0 }))).rejects.toThrow(
            "mayor que cero",
        );
    });

    it("refuses legs that differ between accounts of the same currency", async () => {
        await expect(createTransfer(user.id, move({ received: 90000 }))).rejects.toThrow(
            "misma moneda",
        );
    });
});

describe("transfers across currencies", () => {
    it("keeps the rate applied and lets the legs differ, from a foreign account to the base one", async () => {
        const transfer = await createTransfer(
            user.id,
            move({ fromAccountId: dolares.id, amount: 100, received: 95000 }),
        );

        expect((await db.transfers.get(transfer.id))?.exchangeRate).toBe(950);
        const { from, to } = await legsOf(transfer.id);
        expect(from.items[0]).toMatchObject({
            currency: "USD",
            amount: -100,
            exchangeRate: 950,
            baseAmount: -95000,
        });
        expect(to.items[0]).toMatchObject({
            currency: "CLP",
            amount: 95000,
            exchangeRate: 1,
            baseAmount: 95000,
        });
    });

    it("converts the foreign leg so both weigh the same in the base currency", async () => {
        const transfer = await createTransfer(
            user.id,
            move({ toAccountId: dolares.id, amount: 95000, received: 100 }),
        );

        const { from, to } = await legsOf(transfer.id);
        expect(from.items[0]).toMatchObject({ currency: "CLP", exchangeRate: 1 });
        expect(to.items[0]).toMatchObject({ currency: "USD", amount: 100, exchangeRate: 950 });
        expect(to.items[0].baseAmount).toBeCloseTo(95000);
    });

    it("uses the rate to the base currency the user gives when neither account is in it", async () => {
        const transfer = await createTransfer(
            user.id,
            move({
                fromAccountId: dolares.id,
                toAccountId: euros.id,
                amount: 100,
                received: 90,
                baseRate: 950,
            }),
        );

        expect((await db.transfers.get(transfer.id))?.exchangeRate).toBeCloseTo(0.9);
        const { from, to } = await legsOf(transfer.id);
        expect(from.items[0]).toMatchObject({ exchangeRate: 950, baseAmount: -95000 });
        expect(to.items[0].baseAmount).toBeCloseTo(95000);
    });
});

describe("updateTransfer", () => {
    it("rewrites both legs together, keeping their identities", async () => {
        freezeClock("2026-10-02T16:00:00.000Z");
        const transfer = await createTransfer(user.id, move());
        const before = await legsOf(transfer.id);
        vi.setSystemTime(new Date("2026-10-02T17:00:00.000Z"));

        await updateTransfer(
            transfer.id,
            move({ name: "Ahorro mensual", toAccountId: dolares.id, amount: 95000, received: 100 }),
        );

        const after = await legsOf(transfer.id);
        expect(after.from.id).toBe(before.from.id);
        expect(after.to.id).toBe(before.to.id);
        expect(after.from.items[0].id).toBe(before.from.items[0].id);
        expect(after.to.items[0].id).toBe(before.to.items[0].id);
        expect(after.from).toMatchObject({ name: "Ahorro mensual", accountId: rut.id });
        expect(after.to).toMatchObject({ name: "Ahorro mensual", accountId: dolares.id });
        expect(after.to.items[0]).toMatchObject({ currency: "USD", amount: 100 });
        expect(await db.transfers.get(transfer.id)).toMatchObject({
            toAccountId: dolares.id,
            exchangeRate: 100 / 95000,
            updatedAt: "2026-10-02T17:00:00.000Z",
        });
        expect(after.from.updatedAt).toBe("2026-10-02T17:00:00.000Z");
        expect(after.to.items[0].updatedAt).toBe("2026-10-02T17:00:00.000Z");
    });

    it("lets an edit keep a side whose account was purged", async () => {
        const transfer = await createTransfer(user.id, move());
        await deleteAccount(ahorro.id);
        await purgeAccount(ahorro.id);

        await updateTransfer(transfer.id, move({ toAccountId: null, name: "Al ahorro" }));

        const { to } = await legsOf(transfer.id);
        expect(to).toMatchObject({ accountId: null, name: "Al ahorro" });
        expect(to.items[0]).toMatchObject({ currency: "CLP", amount: 100000 });
    });
});

describe("one leg alone", () => {
    it("cannot be edited as a transaction, so the legs never disagree", async () => {
        const transfer = await createTransfer(user.id, move());
        const { from } = await legsOf(transfer.id);

        await expect(
            updateTransaction(from.id, {
                accountId: rut.id,
                name: "Otra cosa",
                timestamp: from.timestamp,
                items: [{ ...from.items[0], amount: -1 }],
            }),
        ).rejects.toThrow("traspaso");
        expect((await legsOf(transfer.id)).from.items[0].amount).toBe(-100000);
    });

    it("cannot be deleted, which would leave the other leg alone", async () => {
        const transfer = await createTransfer(user.id, move());
        const { to } = await legsOf(transfer.id);

        await expect(deleteTransaction(to.id)).rejects.toThrow("traspaso");
        expect(await legsOf(transfer.id)).toBeTruthy();
    });
});

describe("deleteTransfer", () => {
    it("deletes both legs and their items, as tombstones other devices can see", async () => {
        freezeClock("2026-10-02T16:00:00.000Z");
        const transfer = await createTransfer(user.id, move());
        const { from, to } = await legsOf(transfer.id);
        vi.setSystemTime(new Date("2026-10-02T17:00:00.000Z"));

        await deleteTransfer(transfer.id);

        const tombstone = {
            deletedAt: "2026-10-02T17:00:00.000Z",
            updatedAt: "2026-10-02T17:00:00.000Z",
        };
        expect(await db.transfers.get(transfer.id)).toMatchObject(tombstone);
        for (const leg of [from, to]) {
            expect(await db.transactions.get(leg.id)).toMatchObject(tombstone);
            expect(await db.transactionItems.get(leg.items[0].id)).toMatchObject(tombstone);
        }
        const transactions = await listTransactions(user.id);
        expect(transactions).toEqual([]);
        expect(currentBalance(rut, transactions)).toBe(0);
    });

    it("cannot delete a transfer twice", async () => {
        const transfer = await createTransfer(user.id, move());
        await deleteTransfer(transfer.id);

        await expect(deleteTransfer(transfer.id)).rejects.toThrow("No existe el traspaso");
    });
});

describe("purging an account", () => {
    it("keeps the transfer and both legs, with only the purged side left without account", async () => {
        freezeClock("2026-10-02T16:00:00.000Z");
        const transfer = await createTransfer(user.id, move());
        await deleteAccount(rut.id);
        vi.setSystemTime(new Date("2026-10-02T17:00:00.000Z"));

        await purgeAccount(rut.id);

        expect(await db.transfers.get(transfer.id)).toMatchObject({
            fromAccountId: null,
            toAccountId: ahorro.id,
            deletedAt: null,
            updatedAt: "2026-10-02T17:00:00.000Z",
        });
        const { from, to } = await legsOf(transfer.id);
        expect(from).toMatchObject({ accountId: null, deletedAt: null });
        expect(to).toMatchObject({ accountId: ahorro.id });
        expect(currentBalance(ahorro, await listTransactions(user.id))).toBe(100000);
    });

    it("still lets the transfer be deleted whole after both accounts are purged", async () => {
        const transfer = await createTransfer(user.id, move());
        for (const account of [rut, ahorro]) {
            await deleteAccount(account.id);
            await purgeAccount(account.id);
        }

        await deleteTransfer(transfer.id);

        expect(await listTransactions(user.id)).toEqual([]);
    });
});
