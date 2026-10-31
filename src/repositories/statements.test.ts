import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    ensureStatements,
    listStatementPayments,
    listStatements,
    updateStatement,
} from "./statements";
import {
    createAccount,
    deleteAccount,
    purgeAccount,
    restoreAccount,
    updateAccount,
    type AccountInput,
} from "./accounts";
import { createRecurring } from "./recurring";
import { createTransaction, updateTransaction, type TransactionInput } from "./transactions";
import { createTransfer, updateTransfer, type TransferInput } from "./transfers";
import { ensureDefaultTypes, listTypes } from "./transactionTypes";
import { createUser } from "./users";
import { db } from "../lib/db";
import { derivedId } from "../lib/id";
import type { Account, CreditStatement, TransactionType, User } from "../types";

/**
 * RF2 against a real IndexedDB. A card's statements appear on their own from
 * its closing day, keep the dates the user moved, stay contiguous, and go only
 * when the card is purged.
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
 * A CLP card closing on the 22nd and paid on the 5th from the RUT account.
 */
function card(overrides: Partial<AccountInput> = {}): AccountInput {
    return {
        name: "Visa",
        institution: "Banco de Chile",
        type: "CREDIT_CARD",
        currency: "CLP",
        initialBalance: 0,
        creditLimit: 1000000,
        statementClosingDay: 22,
        paymentDueDay: 5,
        paymentAccountId: rut.id,
        installmentRelease: null,
        setAsideAccountId: null,
        countsInSurplus: false,
        capitalFactor: 0,
        ...overrides,
    };
}

/**
 * A CLP debit account with nothing in it.
 */
function debit(name: string): AccountInput {
    return {
        name,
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
}

let user: User;
let rut: Account;
let visa: Account;
let otros: TransactionType;
let traspaso: TransactionType;

beforeEach(async () => {
    freezeClock("2026-09-10T15:00:00.000Z");
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    rut = await createAccount(user.id, debit("Cuenta RUT"));
    visa = await createAccount(user.id, card());
    await ensureDefaultTypes(user.id);
    otros = await wildcard("EXPENSE");
    traspaso = await wildcard("TRANSFER");
});

/**
 * The user's wildcard of a kind, failing if there is none.
 */
async function wildcard(kind: TransactionType["kind"]): Promise<TransactionType> {
    const type = (await listTypes(user.id)).find((t) => t.isSystem && t.kind === kind);
    if (!type) throw new Error(`No wildcard of kind ${kind}`);
    return type;
}

/**
 * A purchase of `amount` on the card, on a day at noon in Santiago.
 */
function purchase(
    day: string,
    amount: number,
    extra: Partial<TransactionInput> = {},
): TransactionInput {
    return {
        accountId: visa.id,
        name: "Compra",
        timestamp: `${day}T15:00:00.000Z`,
        items: [
            {
                name: "Compra",
                typeId: otros.id,
                currency: "CLP",
                quantity: 1,
                amount: -amount,
                exchangeRate: 1,
            },
        ],
        ...extra,
    };
}

/**
 * The card's live statements as their periods, oldest first.
 */
async function periods(): Promise<string[]> {
    return (await listStatements(user.id))
        .filter((statement) => statement.accountId === visa.id)
        .map((statement) => `${statement.startDate}..${statement.endDate}`);
}

/**
 * The card's live statement holding a day, failing if there is none.
 */
async function statementHolding(day: string): Promise<CreditStatement> {
    const found = (await listStatements(user.id)).find(
        (statement) =>
            statement.accountId === visa.id &&
            statement.startDate <= day &&
            day <= statement.endDate,
    );
    if (!found) throw new Error(`No statement holds ${day}`);
    return found;
}

describe("ensureStatements", () => {
    it("materializes the card's periods from its oldest movement up to the one open today", async () => {
        await createTransaction(user.id, purchase("2026-07-30", 1000));
        freezeClock("2026-10-23T15:00:00.000Z");

        await ensureStatements(user.id);

        expect(await periods()).toEqual([
            "2026-07-23..2026-08-22",
            "2026-08-23..2026-09-22",
            "2026-09-23..2026-10-22",
            "2026-10-23..2026-11-22",
        ]);
        expect((await statementHolding("2026-10-01")).dueDate).toBe("2026-11-05");
    });

    it("reaches back to a purchase registered before the card's first period", async () => {
        await ensureStatements(user.id);
        await createTransaction(user.id, purchase("2026-07-30", 1000));

        await ensureStatements(user.id);

        expect(await periods()).toEqual(["2026-07-23..2026-08-22", "2026-08-23..2026-09-22"]);
        expect((await statementHolding("2026-08-01")).id).toBe(
            await derivedId(visa.id, "statement", "2026-08"),
        );
    });

    it("reaches back to the start of a purchase in installments, whose first cuotas were billed already", async () => {
        await ensureStatements(user.id);
        await createRecurring(user.id, {
            accountId: visa.id,
            typeId: otros.id,
            name: "Televisor",
            amount: 50000,
            recurrence: "MONTHLY",
            startDate: "2026-08-15",
            endDate: null,
            totalRepetitions: 12,
            referenceRate: null,
            isInstallment: true,
            splits: [],
        });

        await ensureStatements(user.id);

        expect((await periods())[0]).toBe("2026-07-23..2026-08-22");
    });

    it("derives each id from the card and the month it closes in, so two devices create the same row", async () => {
        await ensureStatements(user.id);

        const open = await statementHolding("2026-09-10");
        expect(open.id).toBe(await derivedId(visa.id, "statement", "2026-09"));
    });

    it("stamps a fresh period as of its start, so an edit made on any device beats it", async () => {
        await ensureStatements(user.id);

        const open = await statementHolding("2026-09-10");
        expect(open.updatedAt).toBe("2026-08-23T00:00:00.000Z");
        expect(open.edited).toBe(false);
    });

    it("is idempotent, writing nothing when the periods are already there", async () => {
        await ensureStatements(user.id);
        const before = await db.creditStatements.toArray();

        await ensureStatements(user.id);

        expect(await db.creditStatements.toArray()).toEqual(before);
    });

    it("leaves a card without a closing day, a deleted one and a debit account without statements", async () => {
        await createAccount(user.id, card({ name: "Sin día", statementClosingDay: null }));
        const gone = await createAccount(user.id, card({ name: "Eliminada" }));
        await deleteAccount(gone.id);

        await ensureStatements(user.id);

        const owners = new Set((await listStatements(user.id)).map((s) => s.accountId));
        expect([...owners]).toEqual([visa.id]);
    });

    it("moves the open period with the card's new closing day, and leaves the closed ones", async () => {
        await createTransaction(user.id, purchase("2026-08-01", 1000));
        await ensureStatements(user.id);

        await updateAccount(visa.id, { ...card(), statementClosingDay: 15, paymentDueDay: 25 });
        await ensureStatements(user.id);

        expect(await periods()).toEqual(["2026-07-23..2026-08-22", "2026-08-23..2026-09-15"]);
        expect((await statementHolding("2026-09-15")).dueDate).toBe("2026-09-25");
    });

    it("leaves the open period alone once the user set its dates", async () => {
        await ensureStatements(user.id);
        const open = await statementHolding("2026-09-10");
        await updateStatement(open.id, { ...open, endDate: "2026-09-21" });

        await updateAccount(visa.id, { ...card(), statementClosingDay: 15 });
        await ensureStatements(user.id);

        expect(await periods()).toEqual(["2026-08-23..2026-09-21"]);
    });
});

describe("updateStatement", () => {
    beforeEach(async () => {
        await createTransaction(user.id, purchase("2026-07-30", 1000));
        freezeClock("2026-10-10T15:00:00.000Z");
        await ensureStatements(user.id);
    });

    it("moves the neighbours with it, so the periods stay contiguous", async () => {
        const september = await statementHolding("2026-09-01");

        await updateStatement(september.id, {
            startDate: "2026-08-25",
            endDate: "2026-09-24",
            dueDate: "2026-10-05",
        });

        expect(await periods()).toEqual([
            "2026-07-23..2026-08-24",
            "2026-08-25..2026-09-24",
            "2026-09-25..2026-10-22",
        ]);
        expect((await db.creditStatements.get(september.id))?.edited).toBe(true);
    });

    it("refuses to leave a neighbour without a single day", async () => {
        const september = await statementHolding("2026-09-01");

        await expect(
            updateStatement(september.id, { ...september, endDate: "2026-10-22", dueDate: null }),
        ).rejects.toThrow("El período siguiente quedaría vacío");
        await expect(
            updateStatement(september.id, { ...september, startDate: "2026-07-22" }),
        ).rejects.toThrow("El período anterior quedaría vacío");
    });

    it("refuses a period that ends before it starts, or is due before it closes", async () => {
        const september = await statementHolding("2026-09-01");

        await expect(
            updateStatement(september.id, {
                ...september,
                startDate: "2026-09-23",
                endDate: "2026-09-22",
            }),
        ).rejects.toThrow("El período termina antes de empezar");
        await expect(
            updateStatement(september.id, { ...september, dueDate: "2026-09-01" }),
        ).rejects.toThrow("El pago vence antes de que cierre el período");
    });
});

describe("statements of transactions and transfers", () => {
    beforeEach(async () => {
        await ensureStatements(user.id);
    });

    it("keeps a transaction moved to a statement by hand, and drops it when it changes card", async () => {
        const next = await statementHolding("2026-09-10");
        const other = await createAccount(user.id, card({ name: "Master" }));

        const moved = await createTransaction(
            user.id,
            purchase("2026-08-22", 1000, { statementId: next.id }),
        );
        const renamed = await updateTransaction(moved.id, {
            ...purchase("2026-08-22", 1000),
            name: "Otra",
        });
        const elsewhere = await updateTransaction(moved.id, {
            ...purchase("2026-08-22", 1000),
            accountId: other.id,
        });

        expect(moved.statementId).toBe(next.id);
        expect(renamed.statementId).toBe(next.id);
        expect(elsewhere.statementId).toBeNull();
    });

    it("refuses a statement of another card", async () => {
        const other = await createAccount(user.id, card({ name: "Master" }));
        const statement = await statementHolding("2026-09-10");

        await expect(
            createTransaction(user.id, {
                ...purchase("2026-09-01", 1000),
                accountId: other.id,
                statementId: statement.id,
            }),
        ).rejects.toThrow("La facturación es de otra tarjeta");
    });

    it("lets a transfer into the card pay one of its statements, and forgets it if it goes elsewhere", async () => {
        const statement = await statementHolding("2026-09-10");
        const payment: TransferInput = {
            fromAccountId: rut.id,
            toAccountId: visa.id,
            name: "Pago Visa",
            timestamp: "2026-09-05T15:00:00.000Z",
            typeId: traspaso.id,
            amount: 1000,
            received: 1000,
            baseRate: 1,
            statementId: statement.id,
        };

        const transfer = await createTransfer(user.id, payment);
        expect((await listStatementPayments(user.id)).map((t) => t.id)).toEqual([transfer.id]);

        const savings = await createAccount(user.id, debit("Ahorro"));
        await updateTransfer(transfer.id, {
            ...payment,
            statementId: undefined,
            toAccountId: savings.id,
        });
        expect(await listStatementPayments(user.id)).toEqual([]);
    });

    it("refuses to pay a statement of a card the transfer does not go into", async () => {
        const statement = await statementHolding("2026-09-10");

        await expect(
            createTransfer(user.id, {
                fromAccountId: visa.id,
                toAccountId: rut.id,
                name: "Al revés",
                timestamp: "2026-09-05T15:00:00.000Z",
                typeId: traspaso.id,
                amount: 1000,
                received: 1000,
                baseRate: 1,
                statementId: statement.id,
            }),
        ).rejects.toThrow("La facturación es de otra tarjeta");
    });
});

describe("deleting and purging the card", () => {
    it("keeps the statements of a deleted card, so restoring it brings them back", async () => {
        await ensureStatements(user.id);
        const before = await periods();

        await deleteAccount(visa.id);
        await restoreAccount(visa.id);

        expect(await periods()).toEqual(before);
    });

    it("removes them for good on purge, leaving its purchases and payments without statement", async () => {
        await ensureStatements(user.id);
        const statement = await statementHolding("2026-09-10");
        const moved = await createTransaction(
            user.id,
            purchase("2026-08-22", 1000, { statementId: statement.id }),
        );
        const transfer = await createTransfer(user.id, {
            fromAccountId: rut.id,
            toAccountId: visa.id,
            name: "Pago Visa",
            timestamp: "2026-09-05T15:00:00.000Z",
            typeId: traspaso.id,
            amount: 1000,
            received: 1000,
            baseRate: 1,
            statementId: statement.id,
        });

        await deleteAccount(visa.id);
        await purgeAccount(visa.id);

        expect(await db.creditStatements.count()).toBe(0);
        expect((await db.transactions.get(moved.id))?.statementId).toBeNull();
        expect((await db.transfers.get(transfer.id))?.statementId).toBeNull();
    });
});
