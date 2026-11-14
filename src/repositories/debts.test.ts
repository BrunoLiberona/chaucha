import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    answerDebt,
    cancelDebt,
    createDebt,
    createInverseDebt,
    deleteDebt,
    listDebts,
    setDebtType,
    updateDebt,
    type DebtInput,
} from "./debts";
import { createAccount, type AccountInput } from "./accounts";
import { contactPurgePreview, createContact, deleteContact, purgeContact } from "./contacts";
import { createRecurring, listOccurrences, payOccurrence, updateRecurring } from "./recurring";
import {
    createTransaction,
    deleteTransaction,
    listTransactions,
    updateTransaction,
    type ItemInput,
    type TransactionInput,
} from "./transactions";
import {
    createType,
    deleteType,
    ensureDefaultTypes,
    listTypes,
    purgePreview,
    purgeType,
    updateType,
} from "./transactionTypes";
import { createUser } from "./users";
import { currentBalance } from "../lib/accounts";
import { db } from "../lib/db";
import type { Account, Contact, Debt, TransactionType, User } from "../types";

/**
 * RF9 against a real IndexedDB. What was paid of a debt is always derived
 * from the transactions that pay it (decision 17), and a debt adjudicated
 * from an item lives and dies with that item (RF4).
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
let ana: Contact;
let salud: TransactionType;
let supermercado: TransactionType;

beforeEach(async () => {
    freezeClock("2026-10-10T15:00:00.000Z");
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    rut = await createAccount(user.id, sight);
    await ensureDefaultTypes(user.id);
    salud = await typeNamed("Salud");
    supermercado = await typeNamed("Supermercado");
    ana = await createContact(user.id, { name: "Ana" });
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
 * 20.000 the user owes Ana for the dentist, due on the 20th.
 */
function dentist(overrides: Partial<DebtInput> = {}): DebtInput {
    return {
        direction: "PAYABLE",
        contactId: ana.id,
        typeId: salud.id,
        name: "Dentista",
        currency: "CLP",
        amount: 20000,
        exchangeRate: 1,
        date: "2026-10-01",
        dueDate: "2026-10-20",
        lines: [],
        ...overrides,
    };
}

/**
 * A payment from the account: leaving it for a debt the user owes, entering
 * it for one owed to them.
 */
function payment(amount: number, typeId = salud.id): TransactionInput {
    return {
        accountId: rut.id,
        name: "Pago",
        timestamp: "2026-10-12T15:00:00.000Z",
        items: [{ name: "Pago", typeId, currency: "CLP", quantity: 1, amount, exchangeRate: 1 }],
    };
}

/**
 * One CLP line spent from the account, shared as given.
 */
function line(typeId: string, amount: number, shares?: ItemInput["shares"]): ItemInput {
    return {
        name: "Compra",
        typeId,
        currency: "CLP",
        quantity: 1,
        amount,
        exchangeRate: 1,
        shares,
    };
}

/**
 * The stored debt, failing when there is none.
 */
async function stored(id: string): Promise<Debt> {
    const debt = await db.debts.get(id);
    if (!debt) throw new Error(`No debt ${id}`);
    return debt;
}

/**
 * The live debts adjudicated from an item.
 */
async function debtsOfItem(itemId: string): Promise<Debt[]> {
    const debts = await db.debts.where("originId").equals(itemId).toArray();
    return debts.filter((debt) => !debt.deletedAt);
}

describe("createDebt", () => {
    it("starts with nothing paid, approved, created by the user and shared with nobody", async () => {
        const debt = await createDebt(user.id, dentist({ name: "  Dentista  " }));

        expect(await stored(debt.id)).toEqual({
            id: debt.id,
            userId: user.id,
            createdByUserId: user.id,
            contactId: ana.id,
            sharedId: null,
            direction: "PAYABLE",
            typeId: salud.id,
            name: "Dentista",
            currency: "CLP",
            amount: 20000,
            paidAmount: 0,
            exchangeRate: 1,
            baseAmount: 20000,
            paidBaseAmount: 0,
            status: "OPEN",
            approvalStatus: "AUTO",
            date: "2026-10-01",
            dueDate: "2026-10-20",
            paidAt: null,
            originId: null,
            originDebtId: null,
            lines: [],
            createdAt: "2026-10-10T15:00:00.000Z",
            updatedAt: "2026-10-10T15:00:00.000Z",
            deletedAt: null,
        });
    });

    it("freezes the base amount at the rate given for a foreign currency", async () => {
        const debt = await createDebt(
            user.id,
            dentist({ currency: "USD", amount: 100, exchangeRate: 950 }),
        );

        expect(debt.baseAmount).toBe(95000);
    });

    it("needs an active person of the user and an active expense leaf", async () => {
        const beto = await createContact(user.id, { name: "Beto" });
        await deleteContact(beto.id);
        const sueldo = await typeNamed("Sueldo");
        const mercaderia = await typeNamed("Mercadería");

        await expect(createDebt(user.id, dentist({ contactId: null }))).rejects.toThrow(
            "Elige una persona",
        );
        await expect(createDebt(user.id, dentist({ contactId: beto.id }))).rejects.toThrow(
            "Beto está eliminada",
        );
        await expect(createDebt(user.id, dentist({ typeId: sueldo.id }))).rejects.toThrow(
            "Una deuda va en una categoría de gasto",
        );
        await expect(createDebt(user.id, dentist({ typeId: mercaderia.id }))).rejects.toThrow(
            "Elige una subcategoría de Mercadería",
        );
        await expect(createDebt(user.id, dentist({ exchangeRate: 2 }))).rejects.toThrow(
            "En CLP el tipo de cambio es 1",
        );
    });

    it("lists the debts by due date, those without one last, deleted ones included", async () => {
        const late = await createDebt(user.id, dentist({ name: "Tarde", dueDate: "2026-12-01" }));
        await createDebt(user.id, dentist({ name: "Sin fecha", dueDate: null }));
        await createDebt(user.id, dentist({ name: "Pronto", dueDate: "2026-10-15" }));
        await deleteDebt(late.id);

        expect((await listDebts(user.id)).map((debt) => debt.name)).toEqual([
            "Pronto",
            "Tarde",
            "Sin fecha",
        ]);
    });
});

describe("paying a debt", () => {
    it("derives what was paid from its payments, partially and then in full", async () => {
        const debt = await createDebt(user.id, dentist());

        await createTransaction(user.id, payment(-5000), { paidDebtId: debt.id });
        expect(await stored(debt.id)).toMatchObject({
            paidAmount: 5000,
            paidBaseAmount: 5000,
            status: "PARTIALLY_PAID",
            paidAt: null,
        });

        await createTransaction(user.id, payment(-15000), { paidDebtId: debt.id });
        expect(await stored(debt.id)).toMatchObject({
            paidAmount: 20000,
            status: "PAID",
            paidAt: "2026-10-12T15:00:00.000Z",
        });
    });

    it("recomputes the sum instead of adding to it, so no payment is lost", async () => {
        const debt = await createDebt(user.id, dentist());
        // As if another device had left a stale counter behind.
        await db.debts.update(debt.id, { paidAmount: 999 });

        await createTransaction(user.id, payment(-5000), { paidDebtId: debt.id });

        expect((await stored(debt.id)).paidAmount).toBe(5000);
    });

    it("follows the edits and deletion of a payment", async () => {
        const debt = await createDebt(user.id, dentist());
        const paid = await createTransaction(user.id, payment(-20000), { paidDebtId: debt.id });

        await updateTransaction(paid.id, {
            ...payment(-8000),
            items: [{ ...payment(-8000).items[0], id: paid.items[0].id }],
        });
        expect(await stored(debt.id)).toMatchObject({ paidAmount: 8000, status: "PARTIALLY_PAID" });

        await deleteTransaction(paid.id);
        expect(await stored(debt.id)).toMatchObject({ paidAmount: 0, status: "OPEN" });
    });

    it("keeps the payment as a debt payment when it is edited", async () => {
        const debt = await createDebt(user.id, dentist());
        const paid = await createTransaction(user.id, payment(-5000), { paidDebtId: debt.id });

        await updateTransaction(paid.id, payment(-6000));

        expect((await db.transactions.get(paid.id))?.paidDebtId).toBe(debt.id);
    });

    it("lets a payment be edited after its debt was paid, cancelled or deleted", async () => {
        const paidOff = await createDebt(user.id, dentist({ amount: 5000 }));
        const cancelled = await createDebt(user.id, dentist());
        const deleted = await createDebt(user.id, dentist());
        const payments = [
            await createTransaction(user.id, payment(-5000), { paidDebtId: paidOff.id }),
            await createTransaction(user.id, payment(-5000), { paidDebtId: cancelled.id }),
            await createTransaction(user.id, payment(-5000), { paidDebtId: deleted.id }),
        ];
        await cancelDebt(cancelled.id);
        await deleteDebt(deleted.id);

        for (const paid of payments) {
            await updateTransaction(paid.id, { ...payment(-5000), name: "Pago corregido" });
            expect((await db.transactions.get(paid.id))?.name).toBe("Pago corregido");
        }
        expect((await stored(deleted.id)).paidAmount).toBe(5000);
    });

    it("collects a debt owed to the user with money coming in", async () => {
        const debt = await createDebt(user.id, dentist({ direction: "RECEIVABLE" }));

        await createTransaction(user.id, payment(20000), { paidDebtId: debt.id });

        expect(await stored(debt.id)).toMatchObject({ paidAmount: 20000, status: "PAID" });
    });

    it("refuses a payment the wrong way, in another currency, or of a closed debt", async () => {
        const debt = await createDebt(user.id, dentist());
        const cancelled = await createDebt(user.id, dentist());
        await cancelDebt(cancelled.id);
        const paid = await createDebt(user.id, dentist({ amount: 1000 }));
        await createTransaction(user.id, payment(-1000), { paidDebtId: paid.id });
        const dollars = await createAccount(user.id, {
            ...sight,
            name: "Dólares",
            currency: "USD",
        });

        await expect(
            createTransaction(user.id, payment(5000), { paidDebtId: debt.id }),
        ).rejects.toThrow("El pago de una deuda en contra sale de la cuenta");
        await expect(
            createTransaction(
                user.id,
                {
                    ...payment(-10),
                    accountId: dollars.id,
                    items: [{ ...payment(-10).items[0], currency: "USD", exchangeRate: 950 }],
                },
                { paidDebtId: debt.id },
            ),
        ).rejects.toThrow("El pago de esta deuda va en CLP");
        await expect(
            createTransaction(user.id, payment(-5000), { paidDebtId: cancelled.id }),
        ).rejects.toThrow("La deuda está anulada");
        await expect(
            createTransaction(user.id, payment(-5000), { paidDebtId: paid.id }),
        ).rejects.toThrow("La deuda ya está pagada");
    });

    it("pays a debt in dollars from a peso account, settling it in dollars (RF11)", async () => {
        // USD 50 owed at 900, paid from the Cuenta RUT as $47.500.
        const debt = await createDebt(
            user.id,
            dentist({ currency: "USD", amount: 50, exchangeRate: 900 }),
        );

        await createTransaction(
            user.id,
            {
                ...payment(-50),
                accountRate: 950,
                items: [{ ...payment(-50).items[0], currency: "USD", exchangeRate: 950 }],
            },
            { paidDebtId: debt.id },
        );

        // Settled in its own currency, at the rate it was agreed at; the
        // account lost what was charged to it.
        expect(await stored(debt.id)).toMatchObject({
            paidAmount: 50,
            paidBaseAmount: 45000,
            status: "PAID",
        });
        expect(currentBalance(rut, await listTransactions(user.id))).toBe(-47500);
    });

    it("adjudicates part of a payment to someone else, without lowering what it pays", async () => {
        // Ana paid the trip for the user and Juan; the user pays her all of
        // it, and Juan owes the user his half.
        const juan = await createContact(user.id, { name: "Juan" });
        const debt = await createDebt(user.id, dentist());

        const paid = await createTransaction(
            user.id,
            {
                ...payment(-20000),
                items: [line(salud.id, -20000, [{ contactId: juan.id, amount: 10000 }])],
            },
            { paidDebtId: debt.id },
        );

        expect(await stored(debt.id)).toMatchObject({ paidAmount: 20000, status: "PAID" });
        expect(await debtsOfItem(paid.items[0].id)).toEqual([
            expect.objectContaining({
                direction: "RECEIVABLE",
                contactId: juan.id,
                typeId: salud.id,
                amount: 10000,
            }),
        ]);
    });
});

describe("updateDebt", () => {
    it("moves a debt of the user's own to the day given, but keeps an adjudicated one on its transaction's", async () => {
        const debt = await createDebt(user.id, dentist());
        await updateDebt(debt.id, dentist({ date: "2026-09-15" }));
        expect((await stored(debt.id)).date).toBe("2026-09-15");

        const transaction = await createTransaction(user.id, {
            ...payment(0),
            items: [line(salud.id, -30000, [{ contactId: ana.id, amount: 10000 }])],
        });
        const [adjudicated] = await debtsOfItem(transaction.items[0].id);
        await updateDebt(adjudicated.id, {
            ...dentist({ direction: "RECEIVABLE", amount: 10000, date: "2026-09-15" }),
        });

        expect((await stored(adjudicated.id)).date).toBe("2026-10-12");
    });

    it("keeps a detail whose lines add up to the amount, and refuses one that does not (decision 166)", async () => {
        const lines = [
            { name: "Leche", amount: 7980 },
            { name: "Leche condensada", amount: 4590 },
        ];
        const debt = await createDebt(user.id, dentist({ amount: 12570, lines }));
        expect((await stored(debt.id)).lines).toEqual(lines);

        await expect(updateDebt(debt.id, dentist({ amount: 12000, lines }))).rejects.toThrow(
            /suma de sus líneas/,
        );
        await expect(
            updateDebt(debt.id, dentist({ amount: 0.5, lines: [{ name: " ", amount: 0.5 }] })),
        ).rejects.toThrow(/nombre/);
    });

    it("leaves the detail of an adjudicated debt to its transaction", async () => {
        const transaction = await createTransaction(user.id, {
            ...payment(0),
            items: [line(salud.id, -30000, [{ contactId: ana.id, amount: 10000 }])],
        });
        const [adjudicated] = await debtsOfItem(transaction.items[0].id);

        await expect(
            updateDebt(adjudicated.id, {
                ...dentist({ direction: "RECEIVABLE", amount: 10000 }),
                lines: [{ name: "Almuerzo", amount: 10000 }],
            }),
        ).rejects.toThrow(/su transacción/);
        expect(adjudicated.lines).toEqual([]);
    });

    it("leaves the payments as they are, and a debt below them overpaid", async () => {
        const debt = await createDebt(user.id, dentist());
        const paid = await createTransaction(user.id, payment(-15000), { paidDebtId: debt.id });

        await updateDebt(debt.id, dentist({ amount: 10000 }));

        expect(await stored(debt.id)).toMatchObject({
            amount: 10000,
            baseAmount: 10000,
            paidAmount: 15000,
            status: "PAID",
        });
        expect((await db.transactionItems.get(paid.items[0].id))?.amount).toBe(-15000);
    });

    it("reopens a paid debt whose amount goes up", async () => {
        const debt = await createDebt(user.id, dentist({ amount: 5000 }));
        await createTransaction(user.id, payment(-5000), { paidDebtId: debt.id });

        await updateDebt(debt.id, dentist({ amount: 8000 }));

        expect((await stored(debt.id)).status).toBe("PARTIALLY_PAID");
    });

    it("keeps the currency of a debt that already has payments", async () => {
        const debt = await createDebt(user.id, dentist());
        await createTransaction(user.id, payment(-5000), { paidDebtId: debt.id });

        await expect(
            updateDebt(debt.id, dentist({ currency: "USD", exchangeRate: 950 })),
        ).rejects.toThrow("La deuda ya tiene pagos: no puede cambiar de moneda");
    });
});

describe("createInverseDebt", () => {
    it("turns what was overpaid into a debt the other way, linked to the original", async () => {
        const debt = await createDebt(user.id, dentist());
        await createTransaction(user.id, payment(-20000), { paidDebtId: debt.id });
        await updateDebt(debt.id, dentist({ amount: 12000 }));

        const inverse = await createInverseDebt(debt.id);

        expect(inverse).toMatchObject({
            direction: "RECEIVABLE",
            contactId: ana.id,
            typeId: salud.id,
            name: "Dentista (excedente)",
            amount: 8000,
            paidAmount: 0,
            status: "OPEN",
            date: "2026-10-10",
            dueDate: null,
            originDebtId: debt.id,
            lines: [],
        });
    });

    it("only from an overpaid debt, and only once", async () => {
        const debt = await createDebt(user.id, dentist());
        await expect(createInverseDebt(debt.id)).rejects.toThrow(
            "La deuda no está pagada en exceso",
        );

        await createTransaction(user.id, payment(-25000), { paidDebtId: debt.id });
        await createInverseDebt(debt.id);
        await expect(createInverseDebt(debt.id)).rejects.toThrow(
            "Ya generaste la deuda inversa de esta deuda",
        );
    });
});

describe("cancelling and deleting", () => {
    it("cancels a debt still owed and keeps its payments", async () => {
        const debt = await createDebt(user.id, dentist());
        const paid = await createTransaction(user.id, payment(-5000), { paidDebtId: debt.id });

        await cancelDebt(debt.id);

        expect(await stored(debt.id)).toMatchObject({ status: "CANCELLED", paidAmount: 5000 });
        expect((await db.transactions.get(paid.id))?.deletedAt).toBeNull();
    });

    it("does not cancel a debt already paid, nor edit a cancelled one", async () => {
        const debt = await createDebt(user.id, dentist({ amount: 1000 }));
        await createTransaction(user.id, payment(-1000), { paidDebtId: debt.id });
        await expect(cancelDebt(debt.id)).rejects.toThrow("La deuda ya está pagada");

        const other = await createDebt(user.id, dentist());
        await cancelDebt(other.id);
        await expect(updateDebt(other.id, dentist())).rejects.toThrow("La deuda está anulada");
    });

    it("deletes a debt as a tombstone, its payments kept", async () => {
        const debt = await createDebt(user.id, dentist());
        const paid = await createTransaction(user.id, payment(-5000), { paidDebtId: debt.id });

        await deleteDebt(debt.id);

        expect((await stored(debt.id)).deletedAt).toBe("2026-10-10T15:00:00.000Z");
        expect(await db.transactions.get(paid.id)).toMatchObject({
            deletedAt: null,
            paidDebtId: debt.id,
        });
    });
});

describe("adjudicating items", () => {
    it("dates each debt on its transaction's day where the user lives, and moves it with the transaction", async () => {
        // 23:00 of 30 September in Santiago, already October in UTC.
        const transaction = await createTransaction(user.id, {
            ...payment(0),
            timestamp: "2026-10-01T02:00:00.000Z",
            items: [line(supermercado.id, -30000, [{ contactId: ana.id, amount: 10000 }])],
        });
        const [debt] = await debtsOfItem(transaction.items[0].id);
        expect(debt.date).toBe("2026-09-30");

        // An edit that leaves the parts alone still carries them to the new day.
        await updateTransaction(transaction.id, {
            ...payment(0),
            timestamp: "2026-10-15T15:00:00.000Z",
            items: [{ ...line(supermercado.id, -30000), id: transaction.items[0].id }],
        });

        expect((await stored(debt.id)).date).toBe("2026-10-15");
    });

    it("takes the due date each part says, keeping its own when an edit says nothing", async () => {
        const beto = await createContact(user.id, { name: "Beto" });
        const transaction = await createTransaction(user.id, {
            ...payment(0),
            items: [
                line(supermercado.id, -30000, [
                    { contactId: ana.id, amount: 10000, dueDate: "2026-11-30" },
                    { contactId: beto.id, amount: 10000, dueDate: null },
                ]),
            ],
        });
        const itemId = transaction.items[0].id;
        const debts = await debtsOfItem(itemId);
        const ofAna = debts.find((debt) => debt.contactId === ana.id);
        const ofBeto = debts.find((debt) => debt.contactId === beto.id);
        expect(ofAna?.dueDate).toBe("2026-11-30");
        expect(ofBeto?.dueDate).toBeNull();

        await updateTransaction(transaction.id, {
            ...payment(0),
            items: [
                {
                    ...line(supermercado.id, -30000, [
                        { id: ofAna?.id, contactId: ana.id, amount: 10000 },
                        {
                            id: ofBeto?.id,
                            contactId: beto.id,
                            amount: 10000,
                            dueDate: "2026-12-05",
                        },
                    ]),
                    id: itemId,
                },
            ],
        });

        expect((await stored(ofAna?.id ?? "")).dueDate).toBe("2026-11-30");
        expect((await stored(ofBeto?.id ?? "")).dueDate).toBe("2026-12-05");
    });

    it("refuses a part's due date that is not a day", async () => {
        await expect(
            createTransaction(user.id, {
                ...payment(0),
                items: [
                    line(supermercado.id, -30000, [
                        { contactId: ana.id, amount: 10000, dueDate: "30/11/2026" },
                    ]),
                ],
            }),
        ).rejects.toThrow("La fecha límite no es válida");
    });

    it("turns each person's part of an item into a debt owed to the user, born from it", async () => {
        const transaction = await createTransaction(user.id, {
            ...payment(0),
            name: "Líder",
            items: [line(supermercado.id, -30000, [{ contactId: ana.id, amount: 10000 }])],
        });

        const [debt] = await debtsOfItem(transaction.items[0].id);
        expect(debt).toMatchObject({
            direction: "RECEIVABLE",
            contactId: ana.id,
            typeId: supermercado.id,
            name: "Compra",
            currency: "CLP",
            amount: 10000,
            exchangeRate: 1,
            baseAmount: 10000,
            status: "OPEN",
            dueDate: null,
            originId: transaction.items[0].id,
        });
    });

    it("inherits the item's rate, so the shared part cancels exactly", async () => {
        const dollars = await createAccount(user.id, {
            ...sight,
            name: "Dólares",
            currency: "USD",
        });
        const transaction = await createTransaction(user.id, {
            ...payment(0),
            accountId: dollars.id,
            items: [
                {
                    ...line(supermercado.id, -100, [{ contactId: ana.id, amount: 50 }]),
                    currency: "USD",
                    exchangeRate: 943.5,
                },
            ],
        });

        const [debt] = await debtsOfItem(transaction.items[0].id);
        expect(debt.baseAmount).toBe(-transaction.items[0].baseAmount / 2);
    });

    it("refuses parts beyond the item, on an income, or twice for the same person", async () => {
        const sueldo = await typeNamed("Sueldo");

        await expect(
            createTransaction(user.id, {
                ...payment(0),
                items: [line(supermercado.id, -1000, [{ contactId: ana.id, amount: 1500 }])],
            }),
        ).rejects.toThrow("Lo adjudicado no puede pasar del monto del ítem");
        await expect(
            createTransaction(user.id, {
                ...payment(0),
                items: [line(sueldo.id, 1000, [{ contactId: ana.id, amount: 500 }])],
            }),
        ).rejects.toThrow("Solo se reparte un gasto que sale de la cuenta");
        await expect(
            createTransaction(user.id, {
                ...payment(0),
                items: [
                    line(supermercado.id, -1000, [
                        { contactId: ana.id, amount: 100 },
                        { contactId: ana.id, amount: 100 },
                    ]),
                ],
            }),
        ).rejects.toThrow("Cada persona va una sola vez por ítem");
    });

    it("edits the same debt when the part changes, and deletes it when the person leaves", async () => {
        const transaction = await createTransaction(user.id, {
            ...payment(0),
            items: [line(supermercado.id, -30000, [{ contactId: ana.id, amount: 10000 }])],
        });
        const itemId = transaction.items[0].id;
        const [debt] = await debtsOfItem(itemId);

        await updateTransaction(transaction.id, {
            ...payment(0),
            items: [
                {
                    ...line(supermercado.id, -30000, [
                        { id: debt.id, contactId: ana.id, amount: 15000 },
                    ]),
                    id: itemId,
                },
            ],
        });
        expect(await stored(debt.id)).toMatchObject({ amount: 15000, deletedAt: null });

        await updateTransaction(transaction.id, {
            ...payment(0),
            items: [{ ...line(supermercado.id, -30000, []), id: itemId }],
        });
        expect((await stored(debt.id)).deletedAt).not.toBeNull();
    });

    it("leaves the debts alone when an edit does not say anything about them", async () => {
        const transaction = await createTransaction(user.id, {
            ...payment(0),
            items: [line(supermercado.id, -30000, [{ contactId: ana.id, amount: 10000 }])],
        });

        await updateTransaction(transaction.id, {
            ...payment(0),
            name: "Otro nombre",
            items: [{ ...line(supermercado.id, -30000), id: transaction.items[0].id }],
        });

        expect(await debtsOfItem(transaction.items[0].id)).toHaveLength(1);
    });

    it("follows the item's category unless the user changed the debt's", async () => {
        const feria = await typeNamed("Feria");
        const transaction = await createTransaction(user.id, {
            ...payment(0),
            items: [line(supermercado.id, -30000, [{ contactId: ana.id, amount: 10000 }])],
        });
        const [debt] = await debtsOfItem(transaction.items[0].id);

        await updateTransaction(transaction.id, {
            ...payment(0),
            items: [
                {
                    ...line(feria.id, -30000, [{ id: debt.id, contactId: ana.id, amount: 10000 }]),
                    id: transaction.items[0].id,
                },
            ],
        });

        expect((await stored(debt.id)).typeId).toBe(feria.id);
    });

    it("deletes the item's debts with the item or the transaction, payments kept", async () => {
        const transaction = await createTransaction(user.id, {
            ...payment(0),
            items: [
                line(supermercado.id, -30000, [{ contactId: ana.id, amount: 10000 }]),
                line(salud.id, -5000, [{ contactId: ana.id, amount: 5000 }]),
            ],
        });
        const [first] = await debtsOfItem(transaction.items[0].id);
        const [second] = await debtsOfItem(transaction.items[1].id);
        const collected = await createTransaction(user.id, payment(5000), {
            paidDebtId: second.id,
        });

        // The first item is dropped from the breakdown.
        await updateTransaction(transaction.id, {
            ...payment(0),
            items: [{ ...line(salud.id, -5000), id: transaction.items[1].id }],
        });
        expect((await stored(first.id)).deletedAt).not.toBeNull();
        expect((await stored(second.id)).deletedAt).toBeNull();

        await deleteTransaction(transaction.id);
        expect((await stored(second.id)).deletedAt).not.toBeNull();
        expect((await db.transactions.get(collected.id))?.deletedAt).toBeNull();
    });

    it("keeps an adjudicated debt owed to the user, in its item's currency, and within the item", async () => {
        const transaction = await createTransaction(user.id, {
            ...payment(0),
            items: [line(supermercado.id, -30000, [{ contactId: ana.id, amount: 10000 }])],
        });
        const [debt] = await debtsOfItem(transaction.items[0].id);
        const asIs: DebtInput = { ...debt };

        await expect(updateDebt(debt.id, { ...asIs, direction: "PAYABLE" })).rejects.toThrow(
            "Una deuda adjudicada desde una transacción es siempre a favor",
        );
        await expect(
            updateDebt(debt.id, { ...asIs, currency: "USD", exchangeRate: 950 }),
        ).rejects.toThrow("Una deuda adjudicada va en la moneda de su transacción");
        await expect(updateDebt(debt.id, { ...asIs, amount: 40000 })).rejects.toThrow(
            "Lo adjudicado no puede pasar del monto del ítem",
        );
        await updateDebt(debt.id, { ...asIs, amount: 12000, dueDate: "2026-11-01" });
        expect(await stored(debt.id)).toMatchObject({ amount: 12000, dueDate: "2026-11-01" });
    });
});

describe("debts from a shared recurrence", () => {
    /**
     * A monthly Isapre of 80.000, half Ana's, and its occurrence of the 28th.
     */
    async function isapre(): Promise<{ recurringId: string; occurrenceId: string }> {
        const recurring = await createRecurring(user.id, {
            accountId: rut.id,
            typeId: salud.id,
            name: "Isapre",
            amount: 80000,
            recurrence: "MONTHLY",
            startDate: "2026-10-28",
            endDate: null,
            totalRepetitions: null,
            referenceRate: null,
            splits: [{ contactId: ana.id, mode: "PERCENT", value: 50 }],
        });
        const occurrences = await listOccurrences(user.id);
        const occurrence = occurrences.find((candidate) => candidate.date === "2026-10-28");
        if (!occurrence) throw new Error("No occurrence");
        return { recurringId: recurring.id, occurrenceId: occurrence.id };
    }

    it("is born owed to the user when the occurrence is paid, due on its date", async () => {
        const { occurrenceId } = await isapre();

        const paid = await payOccurrence(occurrenceId, {
            ...payment(0),
            name: "Isapre",
            items: [
                {
                    ...line(salud.id, -80000, [{ contactId: ana.id, amount: 40000 }]),
                    name: "Isapre",
                },
            ],
        });

        const [debt] = await debtsOfItem(paid.items[0].id);
        expect(debt).toMatchObject({
            direction: "RECEIVABLE",
            name: "Isapre",
            amount: 40000,
            typeId: salud.id,
            dueDate: "2026-10-28",
        });
    });

    it("is not touched by editing the split afterwards", async () => {
        const { recurringId, occurrenceId } = await isapre();
        const paid = await payOccurrence(occurrenceId, {
            ...payment(0),
            items: [line(salud.id, -80000, [{ contactId: ana.id, amount: 40000 }])],
        });

        await updateRecurring(recurringId, {
            accountId: rut.id,
            typeId: salud.id,
            name: "Isapre",
            amount: 80000,
            recurrence: "MONTHLY",
            startDate: "2026-10-28",
            endDate: null,
            totalRepetitions: null,
            referenceRate: null,
            splits: [{ contactId: ana.id, mode: "PERCENT", value: 25 }],
        });

        const [debt] = await debtsOfItem(paid.items[0].id);
        expect(debt.amount).toBe(40000);
    });
});

describe("categories with debts", () => {
    it("purging a category moves its debts to the wildcard, counted in the preview", async () => {
        const dentista = await createType(user.id, {
            name: "Dentista",
            icon: "🦷",
            color: "#64748b",
            kind: "EXPENSE",
            parentId: null,
        });
        const debt = await createDebt(user.id, dentist({ typeId: dentista.id }));
        await deleteType(dentista.id);

        expect((await purgePreview(dentista.id)).debts).toBe(1);
        await purgeType(dentista.id);

        const wildcard = (await listTypes(user.id)).find(
            (type) => type.isSystem && type.kind === "EXPENSE",
        );
        expect((await stored(debt.id)).typeId).toBe(wildcard?.id);
    });

    it("a leaf's debts move to its hidden Otros as it gets its first subcategory (decision 165)", async () => {
        const debt = await createDebt(user.id, dentist());

        await createType(user.id, {
            name: "Dental",
            icon: "🦷",
            color: "#64748b",
            kind: "EXPENSE",
            parentId: salud.id,
        });

        const hidden = (
            await db.transactionTypes.where("parentId").equals(salud.id).toArray()
        ).find((type) => type.isImplicit);
        expect((await stored(debt.id)).typeId).toBe(hidden?.id);
    });

    it("a category with debts cannot stop being an expense", async () => {
        await createDebt(user.id, dentist());

        await expect(
            updateType(salud.id, {
                name: salud.name,
                icon: salud.icon,
                color: salud.color,
                kind: "INCOME",
                parentId: null,
            }),
        ).rejects.toThrow("Salud tiene deudas");
    });
});

describe("people with debts", () => {
    it("cannot be purged while they have an open debt", async () => {
        await createDebt(user.id, dentist());
        await deleteContact(ana.id);

        expect(await contactPurgePreview(ana.id)).toEqual({
            splits: 0,
            openDebts: 1,
            settledDebts: 0,
        });
        await expect(purgeContact(ana.id)).rejects.toThrow("Ana tiene 1 deuda abierta");
        expect(await db.contacts.get(ana.id)).toBeDefined();
    });

    it("leave their settled debts without a person when purged", async () => {
        const paid = await createDebt(user.id, dentist({ amount: 1000 }));
        await createTransaction(user.id, payment(-1000), { paidDebtId: paid.id });
        const cancelled = await createDebt(user.id, dentist());
        await cancelDebt(cancelled.id);
        await deleteContact(ana.id);

        expect((await contactPurgePreview(ana.id)).settledDebts).toBe(2);
        await purgeContact(ana.id);

        expect((await stored(paid.id)).contactId).toBeNull();
        expect((await stored(cancelled.id)).contactId).toBeNull();
    });

    it("keep showing on a debt after being deleted, and the debt keeps them on edit", async () => {
        const debt = await createDebt(user.id, dentist());
        await deleteContact(ana.id);

        await updateDebt(debt.id, dentist({ name: "Dentista Ana" }));

        expect((await stored(debt.id)).contactId).toBe(ana.id);
    });

    it("a debt left without a person cannot be paid until it gets one", async () => {
        const debt = await createDebt(user.id, dentist());
        await db.debts.update(debt.id, { contactId: null });

        await expect(
            createTransaction(user.id, payment(-5000), { paidDebtId: debt.id }),
        ).rejects.toThrow("La deuda no tiene persona: asígnale una antes de pagarla");
    });
});

describe("shared debts", () => {
    /**
     * The mirror of a debt Pauly created, as the pull writes it: hers to
     * change, the user's to answer, in the user's wildcard.
     */
    async function mirrorOfPauly(overrides: Partial<Debt> = {}): Promise<Debt> {
        const created = await createDebt(user.id, dentist());
        const mirror: Debt = {
            ...created,
            createdByUserId: "user-pauly",
            sharedId: "pauly-debt",
            approvalStatus: "PENDING",
            termsAt: "2026-10-09T12:00:00.000Z",
            decisionAt: null,
            ...overrides,
        };
        await db.debts.put(mirror);
        return mirror;
    }

    it("keeps the creator's terms: a mirror is not edited, cancelled or deleted here (RF9)", async () => {
        const mirror = await mirrorOfPauly();

        await expect(updateDebt(mirror.id, dentist({ amount: 1 }))).rejects.toThrow(
            "Solo quien la creó",
        );
        await expect(cancelDebt(mirror.id)).rejects.toThrow("Solo quien la creó");
        await expect(deleteDebt(mirror.id)).rejects.toThrow("Solo quien la creó");
        expect(await db.debts.get(mirror.id)).toEqual(mirror);
    });

    it("takes no payment of a debt the user has not accepted, or of a rejected one, so nothing is paid that the user never agreed to", async () => {
        const pending = await mirrorOfPauly();
        const rejected = await mirrorOfPauly({ approvalStatus: "REJECTED" });
        const own = await createDebt(user.id, dentist());
        const turnedDown = { ...own, sharedId: own.id, approvalStatus: "REJECTED" as const };
        await db.debts.put(turnedDown);
        const waiting = await createDebt(user.id, dentist());
        await db.debts.put({ ...waiting, sharedId: waiting.id, approvalStatus: "PENDING" });

        await expect(
            createTransaction(user.id, payment(-5000), { paidDebtId: pending.id }),
        ).rejects.toThrow("Acepta la deuda antes de registrarle pagos");
        await expect(
            createTransaction(user.id, payment(-5000), { paidDebtId: rejected.id }),
        ).rejects.toThrow("La deuda está rechazada");
        await expect(
            createTransaction(user.id, payment(-5000), { paidDebtId: turnedDown.id }),
        ).rejects.toThrow("La deuda está rechazada");

        // Its creator may register one while the other side has not answered.
        await createTransaction(user.id, payment(-5000), { paidDebtId: waiting.id });
        expect((await stored(waiting.id)).paidAmount).toBe(5000);
    });

    it("answers a mirror, stamping the answer for the cloud to compare with the terms", async () => {
        const mirror = await mirrorOfPauly();
        freezeClock("2026-10-11T15:00:00.000Z");

        const answered = await answerDebt(mirror.id, "ACCEPTED", 1);

        expect(answered).toMatchObject({
            approvalStatus: "ACCEPTED",
            decisionAt: "2026-10-11T15:00:00.000Z",
            updatedAt: "2026-10-11T15:00:00.000Z",
        });
        expect(await db.outbox.get(`debts:${mirror.id}`)).toBeDefined();
    });

    it("takes the user's rate when accepting a debt in another currency", async () => {
        // The creator's rate is to their own base currency, which may differ.
        const mirror = await mirrorOfPauly({ currency: "USD", amount: 50, exchangeRate: 1 });

        const answered = await answerDebt(mirror.id, "ACCEPTED", 950);

        expect(answered).toMatchObject({ exchangeRate: 950, baseAmount: 47500 });
        await expect(answerDebt(mirror.id, "REJECTED", 0)).rejects.toThrow("mayor que cero");
    });

    it("accepts a mirror straight into a category of the user's, so it never lands in the wildcard (decision 161)", async () => {
        const mirror = await mirrorOfPauly();

        const answered = await answerDebt(mirror.id, "ACCEPTED", 1, supermercado.id);

        expect(answered).toMatchObject({ approvalStatus: "ACCEPTED", typeId: supermercado.id });
        expect((await stored(mirror.id)).typeId).toBe(supermercado.id);
    });

    it("leaves the category alone on a failed answer, and checks the one chosen", async () => {
        const mirror = await mirrorOfPauly();

        await expect(answerDebt(mirror.id, "ACCEPTED", 1, "nope")).rejects.toThrow(
            "La categoría no existe",
        );
        expect(await stored(mirror.id)).toEqual(mirror);
    });

    it("lets the user move a mirror to a category of theirs", async () => {
        const mirror = await mirrorOfPauly();

        await setDebtType(mirror.id, supermercado.id);

        expect((await db.debts.get(mirror.id))?.typeId).toBe(supermercado.id);
    });

    it("does not ask for an answer on a debt of the user's own", async () => {
        const own = await createDebt(user.id, dentist());

        await expect(answerDebt(own.id, "ACCEPTED", 1)).rejects.toThrow("no espera tu respuesta");
    });

    it("stamps the terms when the creator changes them, and not otherwise", async () => {
        const created = await createDebt(user.id, dentist());
        const shared = { ...created, sharedId: created.id, approvalStatus: "ACCEPTED" as const };
        await db.debts.put(shared);
        freezeClock("2026-10-11T15:00:00.000Z");

        const raised = await updateDebt(created.id, dentist({ amount: 25000 }));
        expect(raised.termsAt).toBe("2026-10-11T15:00:00.000Z");

        freezeClock("2026-10-12T15:00:00.000Z");
        const moved = await updateDebt(
            created.id,
            dentist({ amount: 25000, typeId: supermercado.id }),
        );
        expect(moved.termsAt).toBe("2026-10-11T15:00:00.000Z");
    });

    it("makes the user the creator of the inverse of an overpaid mirror", async () => {
        // Whoever generates the inverse debt creates it (MODEL.md § Debt).
        const mirror = await mirrorOfPauly({ amount: 20000, approvalStatus: "ACCEPTED" });
        await createTransaction(user.id, payment(-30000), { paidDebtId: mirror.id });

        const inverse = await createInverseDebt(mirror.id);

        expect(inverse).toMatchObject({
            createdByUserId: user.id,
            sharedId: null,
            termsAt: null,
            decisionAt: null,
            amount: 10000,
            direction: "RECEIVABLE",
        });
    });
});
