import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    confirmCuota,
    createInstallment,
    deleteInstallment,
    ensureCuotas,
    listCuotas,
    listInstallments,
    listInstallmentSplits,
    setCuotaValues,
    updateInstallment,
    type InstallmentInput,
} from "./installments";
import {
    createAccount,
    deleteAccount,
    purgeAccount,
    updateAccount,
    type AccountInput,
} from "./accounts";
import { createContact } from "./contacts";
import { ensureStatements, listStatements, updateStatement } from "./statements";
import { deleteTransaction, listTransactions, type TransactionInput } from "./transactions";
import {
    createType,
    deleteType,
    ensureDefaultTypes,
    listTypes,
    purgeType,
    updateType,
} from "./transactionTypes";
import { createUser } from "./users";
import { reservedInstallments } from "../lib/accounts";
import { db } from "../lib/db";
import { derivedId } from "../lib/id";
import { amortization, cuotasOf } from "../lib/installments";
import type { Account, ScheduledOccurrence, TransactionType, User } from "../types";

/**
 * RF13 against a real IndexedDB. A purchase in installments materializes
 * every cuota at once, each billed in one statement of its card; editing it
 * never touches what was confirmed, and the card's credit follows what the
 * purchase still owes.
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
 * An account of the user: the Visa closing on the 22nd unless overridden.
 */
function anAccount(overrides: Partial<AccountInput> = {}): AccountInput {
    return {
        name: "Visa",
        institution: "Banco de Chile",
        type: "CREDIT_CARD",
        currency: "CLP",
        initialBalance: 0,
        creditLimit: 2000000,
        statementClosingDay: 22,
        paymentDueDay: 5,
        paymentAccountId: null,
        installmentRelease: "GRADUAL",
        setAsideAccountId: null,
        countsInSurplus: false,
        capitalFactor: 0,
        ...overrides,
    };
}

let user: User;
let visa: Account;
let tecnologia: TransactionType;

beforeEach(async () => {
    // Noon of Saturday 10 October 2026 in Santiago: October's statement is open.
    freezeClock("2026-10-10T15:00:00.000Z");
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    visa = await createAccount(user.id, anAccount());
    await ensureDefaultTypes(user.id);
    tecnologia = await typeNamed("Tecnología");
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
 * A televisor of 300.000 in 3 cuotas, the first billed in October.
 */
function tele(overrides: Partial<InstallmentInput> = {}): InstallmentInput {
    return {
        accountId: visa.id,
        typeId: tecnologia.id,
        name: "Televisor",
        amount: 300000,
        installments: 3,
        priorInstallments: 0,
        firstMonth: "2026-10",
        purchaseDate: "2026-10-05",
        cuotaAmount: null,
        values: null,
        splits: [],
        ...overrides,
    };
}

/**
 * The live cuotas of a purchase, by number.
 */
async function cuotasOfPurchase(purchaseId: string): Promise<ScheduledOccurrence[]> {
    return cuotasOf({ id: purchaseId }, await listCuotas(user.id));
}

/**
 * Confirming a cuota on the Visa as the editor sends it, for its value.
 */
function billing(cuota: ScheduledOccurrence, amount = cuota.amount): TransactionInput {
    return {
        accountId: visa.id,
        name: "Televisor, cuota",
        timestamp: `${cuota.date}T15:00:00.000Z`,
        items: [
            {
                name: "Televisor, cuota",
                typeId: tecnologia.id,
                quantity: 1,
                amount: -amount,
                currency: "CLP",
                exchangeRate: 1,
            },
        ],
    };
}

describe("registering a purchase in installments", () => {
    it("materializes every cuota at once, past the 12 months, each due when its statement is paid", async () => {
        const purchase = await createInstallment(
            user.id,
            tele({ installments: 18, firstMonth: "2026-11" }),
        );

        const cuotas = await cuotasOfPurchase(purchase.id);
        expect(cuotas).toHaveLength(18);
        expect(cuotas[0]).toMatchObject({
            id: await derivedId(purchase.id, "2026-11-01"),
            scheduledDate: "2026-11-01",
            date: "2026-12-05",
            status: "PENDING",
        });
        expect(cuotas.at(-1)?.date).toBe("2028-05-05");
        expect(purchase.currency).toBe("CLP");
    });

    it("estimates each cuota as the purchase in equal parts while its value is unknown", async () => {
        const purchase = await createInstallment(user.id, tele({ amount: 100000 }));

        const cuotas = await cuotasOfPurchase(purchase.id);
        expect(cuotas.map((cuota) => cuota.amount)).toEqual([33333, 33333, 33334]);
        expect(cuotas.every((cuota) => !cuota.edited)).toBe(true);
    });

    it("keeps the value typed for each cuota when they differ, the ones left out estimated", async () => {
        const purchase = await createInstallment(user.id, tele({ values: [90000, null, 120000] }));

        const cuotas = await cuotasOfPurchase(purchase.id);
        expect(cuotas.map((cuota) => [cuota.amount, cuota.edited])).toEqual([
            [90000, true],
            [100000, false],
            [120000, true],
        ]);
    });

    it("records the cuotas billed before it was registered, outside every statement and budget", async () => {
        // A purchase of July whose fourth cuota is billed in October.
        const purchase = await createInstallment(
            user.id,
            tele({
                installments: 6,
                priorInstallments: 3,
                firstMonth: "2026-07",
                purchaseDate: "2026-06-30",
                amount: 600000,
            }),
        );

        const cuotas = await cuotasOfPurchase(purchase.id);
        expect(cuotas.map((cuota) => cuota.status)).toEqual([
            "SKIPPED",
            "SKIPPED",
            "SKIPPED",
            "PENDING",
            "PENDING",
            "PENDING",
        ]);
        expect(await held(purchase.id)).toBe(300000);

        // The card's statements do not reach back to cuotas billed before.
        await ensureStatements(user.id);
        const statements = await listStatements(user.id);
        expect(statements[0].startDate).toBe("2026-09-23");
    });

    it("reaches the card's statements back to its first cuota billed here, registered late", async () => {
        await createInstallment(
            user.id,
            tele({ firstMonth: "2026-08", purchaseDate: "2026-07-25" }),
        );

        await ensureStatements(user.id);

        const statements = await listStatements(user.id);
        expect(statements[0]).toMatchObject({ startDate: "2026-07-23", endDate: "2026-08-22" });
    });

    it("keeps the credit the card was registered with, when it already took the purchase off", async () => {
        const before = await createAccount(
            user.id,
            anAccount({ name: "Master", initialBalance: -500000 }),
        );

        await createInstallment(
            user.id,
            tele({
                accountId: before.id,
                purchaseDate: "2026-09-01",
                priorInstallments: 1,
                firstMonth: "2026-09",
                keepAvailable: true,
            }),
        );

        // The bank showed 1.500.000 available: 300.000 of the televisor
        // held, of which the September cuota already paid off 100.000.
        const master = await db.accounts.get(before.id);
        expect(master?.initialBalance).toBe(-500000 + 200000);
    });

    it("keeps it too for a purchase with interest, held as much more as the card says", async () => {
        const before = await createAccount(
            user.id,
            anAccount({ name: "Master", initialBalance: -500000, capitalFactor: 0.01 }),
        );

        await createInstallment(
            user.id,
            tele({
                accountId: before.id,
                purchaseDate: "2026-09-01",
                priorInstallments: 1,
                firstMonth: "2026-09",
                cuotaAmount: 110000,
                keepAvailable: true,
            }),
        );

        // What the estimate holds, plus the 1 % more the bank holds (decision 136).
        const master = await db.accounts.get(before.id);
        const left = 300000 - amortization(300000, [110000, 110000, 110000])[0];
        expect(master?.initialBalance).toBeCloseTo(-500000 + left * 1.01);
    });

    it("takes off the credit a purchase made the day the card was registered, as any later one", async () => {
        await createInstallment(user.id, tele({ purchaseDate: "2026-10-10", keepAvailable: true }));

        expect((await db.accounts.get(visa.id))?.initialBalance).toBe(0);
        expect(await held((await listInstallments(user.id))[0].id)).toBe(300000);
    });

    it("refuses what the bank does not bill in installments here", async () => {
        const rut = await createAccount(
            user.id,
            anAccount({
                name: "Cuenta RUT",
                type: "SIGHT",
                creditLimit: null,
                statementClosingDay: null,
                paymentDueDay: null,
                installmentRelease: null,
                setAsideAccountId: null,
                countsInSurplus: false,
                capitalFactor: 0,
            }),
        );
        const sinDia = await createAccount(
            user.id,
            anAccount({ name: "Sin día", statementClosingDay: null }),
        );
        const dolares = await createAccount(
            user.id,
            anAccount({ name: "Visa USD", currency: "USD" }),
        );
        const sueldo = await typeNamed("Sueldo");

        await expect(createInstallment(user.id, tele({ accountId: rut.id }))).rejects.toThrow(
            "Una compra en cuotas va en una tarjeta de crédito",
        );
        await expect(createInstallment(user.id, tele({ accountId: sinDia.id }))).rejects.toThrow(
            "Indica primero el día de facturación de Sin día",
        );
        await expect(createInstallment(user.id, tele({ accountId: dolares.id }))).rejects.toThrow(
            "Una compra en cuotas va en CLP",
        );
        await expect(createInstallment(user.id, tele({ typeId: sueldo.id }))).rejects.toThrow(
            "Una compra en cuotas es un gasto",
        );
        await expect(createInstallment(user.id, tele({ priorInstallments: 3 }))).rejects.toThrow(
            "Las cuotas ya cobradas tienen que ser menos que el total",
        );
        expect(await listInstallments(user.id)).toEqual([]);
    });
});

/**
 * What a purchase on the Visa holds, read back from the replica.
 */
async function held(purchaseId: string): Promise<number> {
    const purchase = await db.installmentPurchases.get(purchaseId);
    return reservedInstallments(visa, {
        purchases: purchase ? [purchase] : [],
        recurring: [],
        occurrences: await cuotasOfPurchase(purchaseId),
        settled: new Set(),
        closing: new Map(),
        forgiven: [],
    });
}

describe("the cuotas follow their statements (decisions 98 and 109)", () => {
    it("moves a cuota with the payment day the user gave its statement, billed in it still", async () => {
        const purchase = await createInstallment(user.id, tele());
        await ensureStatements(user.id);
        const october = (await listStatements(user.id)).find((s) => s.endDate === "2026-10-22");
        if (!october) throw new Error("No October statement");

        await updateStatement(october.id, {
            startDate: october.startDate,
            endDate: "2026-10-21",
            dueDate: "2026-11-06",
        });
        await ensureCuotas(user.id);

        const [first] = await cuotasOfPurchase(purchase.id);
        expect(first).toMatchObject({ scheduledDate: "2026-10-01", date: "2026-11-06" });
        const transaction = await confirmCuota(first.id, billing(first));
        expect(transaction.statementId).toBe(october.id);
    });
});

describe("confirming a cuota", () => {
    it("bills it in its statement for the value the bank charged, keeping that value", async () => {
        const purchase = await createInstallment(user.id, tele());
        await ensureStatements(user.id);
        const [first] = await cuotasOfPurchase(purchase.id);

        const transaction = await confirmCuota(first.id, billing(first, 108000));

        const october = (await listStatements(user.id)).find((s) => s.endDate === "2026-10-22");
        expect(transaction.statementId).toBe(october?.id);
        expect(transaction.scheduledOccurrenceId).toBe(first.id);
        const [after] = await cuotasOfPurchase(purchase.id);
        expect(after).toMatchObject({ status: "PAID", amount: 108000, edited: true });
    });

    it("waits for its statement to begin", async () => {
        const purchase = await createInstallment(user.id, tele());
        await ensureStatements(user.id);
        const cuotas = await cuotasOfPurchase(purchase.id);

        await expect(confirmCuota(cuotas[1].id, billing(cuotas[1]))).rejects.toThrow(
            "La facturación de esta cuota todavía no empieza",
        );
    });

    it("gives each person of the split their part as a debt, due on the cuota's day", async () => {
        const ana = await createContact(user.id, { name: "Ana" });
        const purchase = await createInstallment(
            user.id,
            tele({ splits: [{ contactId: ana.id, mode: "PERCENT", value: 50 }] }),
        );
        await ensureStatements(user.id);
        const [first] = await cuotasOfPurchase(purchase.id);
        expect(await listInstallmentSplits(user.id)).toHaveLength(1);

        const input = billing(first);
        input.items[0].shares = [{ contactId: ana.id, amount: 50000 }];
        await confirmCuota(first.id, input);

        const debts = await db.debts.toArray();
        expect(debts).toHaveLength(1);
        expect(debts[0]).toMatchObject({
            contactId: ana.id,
            direction: "RECEIVABLE",
            amount: 50000,
            dueDate: "2026-11-05",
        });
    });

    it("is pending again once the transaction that confirmed it goes", async () => {
        const purchase = await createInstallment(user.id, tele());
        await ensureStatements(user.id);
        const [first] = await cuotasOfPurchase(purchase.id);
        const transaction = await confirmCuota(first.id, billing(first));

        await deleteTransaction(transaction.id);

        expect(await db.scheduledOccurrences.get(first.id)).toMatchObject({
            status: "PENDING",
            deletedAt: null,
        });
    });

    it("frees what it paid off on a card that frees the credit bit by bit", async () => {
        const purchase = await createInstallment(user.id, tele({ cuotaAmount: 110000 }));
        await ensureStatements(user.id);
        const [first] = await cuotasOfPurchase(purchase.id);
        await confirmCuota(first.id, billing(first));

        const [paidOff] = amortization(300000, [110000, 110000, 110000]);
        expect(await held(purchase.id)).toBeCloseTo(300000 - paidOff, 6);
    });
});

describe("editing a purchase in installments", () => {
    it("changes only the cuotas not confirmed yet", async () => {
        const purchase = await createInstallment(user.id, tele());
        await ensureStatements(user.id);
        const [first] = await cuotasOfPurchase(purchase.id);
        await confirmCuota(first.id, billing(first));

        await updateInstallment(purchase.id, tele({ cuotaAmount: 105000, installments: 4 }));

        const cuotas = await cuotasOfPurchase(purchase.id);
        expect(cuotas.map((cuota) => [cuota.status, cuota.amount])).toEqual([
            ["PAID", 100000],
            ["PENDING", 105000],
            ["PENDING", 105000],
            ["PENDING", 105000],
        ]);
    });

    it("drops the cuotas past the last one, and refuses moving what was confirmed", async () => {
        const purchase = await createInstallment(user.id, tele());
        await ensureStatements(user.id);
        const [first] = await cuotasOfPurchase(purchase.id);
        await confirmCuota(first.id, billing(first));
        const master = await createAccount(user.id, anAccount({ name: "Master" }));

        await updateInstallment(purchase.id, tele({ installments: 2 }));
        expect(await cuotasOfPurchase(purchase.id)).toHaveLength(2);

        await expect(
            updateInstallment(purchase.id, tele({ accountId: master.id })),
        ).rejects.toThrow("Ya hay cuotas confirmadas: la tarjeta no se puede cambiar");
        await expect(
            updateInstallment(purchase.id, tele({ firstMonth: "2026-11" })),
        ).rejects.toThrow("Ya hay cuotas confirmadas: sus facturaciones no se pueden cambiar");
        await expect(
            updateInstallment(purchase.id, tele({ priorInstallments: 1 })),
        ).rejects.toThrow("Una cuota confirmada aquí no puede contar como cobrada antes");
    });

    it("takes the values asked before paying, leaving the others as they were", async () => {
        const purchase = await createInstallment(user.id, tele({ values: [95000, null, null] }));

        await setCuotaValues(purchase.id, new Map([[3, 120000]]));

        const cuotas = await cuotasOfPurchase(purchase.id);
        expect(cuotas.map((cuota) => [cuota.amount, cuota.edited])).toEqual([
            [95000, true],
            [100000, false],
            [120000, true],
        ]);
    });
});

describe("deleting a purchase in installments", () => {
    it("gives the card its credit back, keeping the confirmed cuotas", async () => {
        const ana = await createContact(user.id, { name: "Ana" });
        const purchase = await createInstallment(
            user.id,
            tele({ splits: [{ contactId: ana.id, mode: "PERCENT", value: 50 }] }),
        );
        await ensureStatements(user.id);
        const [first] = await cuotasOfPurchase(purchase.id);
        await confirmCuota(first.id, billing(first));

        await deleteInstallment(purchase.id);

        expect(await listInstallments(user.id)).toEqual([]);
        const cuotas = await cuotasOfPurchase(purchase.id);
        expect(cuotas.map((cuota) => cuota.status)).toEqual(["PAID"]);
        expect(await listInstallmentSplits(user.id)).toEqual([]);
        expect(await listTransactions(user.id)).toHaveLength(1);
    });

    it("goes for good with its card when the card is purged (decision 106)", async () => {
        const purchase = await createInstallment(user.id, tele());

        await deleteAccount(visa.id);
        await purgeAccount(visa.id);

        expect(await db.installmentPurchases.get(purchase.id)).toBeUndefined();
        expect(
            await db.scheduledOccurrences
                .where("installmentPurchaseId")
                .equals(purchase.id)
                .count(),
        ).toBe(0);
    });
});

describe("what a purchase in installments asks of its card and category", () => {
    it("keeps its card a card with a closing day, in its currency", async () => {
        await createInstallment(user.id, tele());

        await expect(
            updateAccount(visa.id, anAccount({ statementClosingDay: null })),
        ).rejects.toThrow(
            "Tiene compras en cuotas: sigue siendo una tarjeta con día de facturación",
        );
        await expect(updateAccount(visa.id, anAccount({ currency: "USD" }))).rejects.toThrow(
            "Tiene compras en cuotas: su moneda ya no se puede cambiar",
        );
    });

    it("keeps its category an expense", async () => {
        await createInstallment(user.id, tele());

        await expect(updateType(tecnologia.id, { ...tecnologia, kind: "INCOME" })).rejects.toThrow(
            "Tecnología tiene compras en cuotas",
        );
    });

    it("goes to its category's hidden Otros when it gets a subcategory, and to the wildcard when the category is purged", async () => {
        const purchase = await createInstallment(user.id, tele());
        await createType(user.id, {
            name: "Televisores",
            icon: "📺",
            color: "#64748b",
            kind: "EXPENSE",
            parentId: tecnologia.id,
        });
        const hidden = (
            await db.transactionTypes.where("parentId").equals(tecnologia.id).toArray()
        ).find((type) => type.isImplicit);
        expect((await db.installmentPurchases.get(purchase.id))?.typeId).toBe(hidden?.id);

        await deleteType(tecnologia.id);
        await purgeType(tecnologia.id);
        const otros = (await listTypes(user.id)).find(
            (type) => type.isSystem && type.kind === "EXPENSE",
        );
        expect((await db.installmentPurchases.get(purchase.id))?.typeId).toBe(otros?.id);
    });
});
