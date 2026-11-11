import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    countTransactionsOfTypes,
    createTransaction,
    deleteTransaction,
    listTransactions,
    updateTransaction,
    type ItemInput,
    type TransactionInput,
} from "./transactions";
import { createAccount, deleteAccount, purgeAccount, type AccountInput } from "./accounts";
import { createType, deleteType, ensureDefaultTypes, listTypes } from "./transactionTypes";
import { createUser } from "./users";
import { currentBalance } from "../lib/accounts";
import { db } from "../lib/db";
import type { Account, TransactionType, User } from "../types";

/**
 * RF4 against a real IndexedDB. A transaction and its items are one unit: the
 * rules here keep every transaction with at least one item, all in the same
 * currency, on leaves, and with its base amount frozen when written.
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
let supermercado: TransactionType;
let feria: TransactionType;

beforeEach(async () => {
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    rut = await createAccount(user.id, sight);
    await ensureDefaultTypes(user.id);
    supermercado = await typeNamed("Supermercado");
    feria = await typeNamed("Feria");
});

/**
 * The user's type with that name, failing if there is none.
 */
async function typeNamed(name: string, userId = user.id): Promise<TransactionType> {
    const type = (await listTypes(userId)).find((t) => t.name === name);
    if (!type) throw new Error(`No type named ${name}`);
    return type;
}

/**
 * One CLP line, spent from the account.
 */
function item(typeId: string, amount: number, name = "Compra"): ItemInput {
    return { name, typeId, currency: "CLP", quantity: 1, amount, exchangeRate: 1 };
}

/**
 * A simple purchase on the account: one item, as the simple form sends it.
 */
function purchase(overrides: Partial<TransactionInput> = {}): TransactionInput {
    return {
        accountId: rut.id,
        name: "Líder",
        timestamp: "2026-09-29T15:00:00.000Z",
        items: [item(supermercado.id, -25990, "Líder")],
        ...overrides,
    };
}

describe("createTransaction", () => {
    it("stores the transaction and its items as one unit, manual and with no statement", async () => {
        freezeClock("2026-09-29T16:00:00.000Z");

        const created = await createTransaction(user.id, purchase());

        expect(await db.transactions.get(created.id)).toEqual({
            id: created.id,
            userId: user.id,
            accountId: rut.id,
            name: "Líder",
            timestamp: "2026-09-29T15:00:00.000Z",
            accountRate: null,
            statementId: null,
            paidDebtId: null,
            scheduledOccurrenceId: null,
            transferId: null,
            fromSavings: false,
            createdAt: "2026-09-29T16:00:00.000Z",
            updatedAt: "2026-09-29T16:00:00.000Z",
            deletedAt: null,
        });
        const items = await db.transactionItems.where("transactionId").equals(created.id).toArray();
        expect(items).toEqual([
            expect.objectContaining({
                userId: user.id,
                typeId: supermercado.id,
                name: "Líder",
                amount: -25990,
                exchangeRate: 1,
                baseAmount: -25990,
                updatedAt: "2026-09-29T16:00:00.000Z",
            }),
        ]);
    });

    it("keeps a breakdown in several items, each with its own type", async () => {
        const created = await createTransaction(
            user.id,
            purchase({
                items: [item(supermercado.id, -18000, "Abarrotes"), item(feria.id, -6000, "Fruta")],
            }),
        );

        expect(created.items.map((line) => [line.name, line.typeId, line.amount])).toEqual([
            ["Abarrotes", supermercado.id, -18000],
            ["Fruta", feria.id, -6000],
        ]);
    });

    it("freezes the base amount at the rate entered, so a later rate cannot move a closed month", async () => {
        const dollars = await createAccount(user.id, {
            ...sight,
            name: "Dólares",
            currency: "USD",
        });

        const created = await createTransaction(
            user.id,
            purchase({
                accountId: dollars.id,
                items: [{ ...item(supermercado.id, -12.5), currency: "USD", exchangeRate: 950 }],
            }),
        );

        expect(created.items[0]).toMatchObject({
            amount: -12.5,
            exchangeRate: 950,
            baseAmount: -11875,
        });
    });

    it("refuses a transaction without items, which the model forbids", async () => {
        await expect(createTransaction(user.id, purchase({ items: [] }))).rejects.toThrow(
            "Una transacción tiene al menos un ítem",
        );
        expect(await db.transactions.count()).toBe(0);
    });

    it("refuses items in different currencies", async () => {
        const mixed = [
            item(supermercado.id, -1000),
            { ...item(feria.id, -2), currency: "USD", exchangeRate: 950 },
        ];

        await expect(createTransaction(user.id, purchase({ items: mixed }))).rejects.toThrow(
            "Todos los ítems de una transacción van en la misma moneda",
        );
    });

    it("refuses a rate other than 1 in the base currency, which would inflate the budget", async () => {
        const inflated = [{ ...item(supermercado.id, -1000), exchangeRate: 2 }];

        await expect(createTransaction(user.id, purchase({ items: inflated }))).rejects.toThrow(
            "En CLP el tipo de cambio es 1",
        );
    });

    it("refuses a zero amount or a fractional quantity", async () => {
        await expect(
            createTransaction(user.id, purchase({ items: [item(supermercado.id, 0)] })),
        ).rejects.toThrow(/distinto de cero/);
        await expect(
            createTransaction(
                user.id,
                purchase({ items: [{ ...item(supermercado.id, -10), quantity: 1.5 }] }),
            ),
        ).rejects.toThrow(/entero/);
    });

    it("requires an active account of the same user", async () => {
        const foreign = await createAccount("someone-else", sight);
        const gone = await createAccount(user.id, { ...sight, name: "Antigua" });
        await deleteAccount(gone.id);

        await expect(createTransaction(user.id, purchase({ accountId: null }))).rejects.toThrow(
            "Elige una cuenta",
        );
        await expect(
            createTransaction(user.id, purchase({ accountId: foreign.id })),
        ).rejects.toThrow("La cuenta no existe");
        await expect(createTransaction(user.id, purchase({ accountId: gone.id }))).rejects.toThrow(
            "La cuenta está eliminada",
        );
    });

    it("refuses a parent type, whose items would count in no leaf", async () => {
        const mercaderia = await typeNamed("Mercadería");

        await expect(
            createTransaction(user.id, purchase({ items: [item(mercaderia.id, -1000)] })),
        ).rejects.toThrow("Elige una subcategoría de Mercadería");
    });

    it("refuses a deleted type, or one of someone else", async () => {
        const cafe = await createType(user.id, {
            name: "Café",
            icon: "☕",
            color: "#78716c",
            kind: "EXPENSE",
            parentId: null,
        });
        await deleteType(cafe.id);
        await ensureDefaultTypes("someone-else");
        const foreign = await typeNamed("Supermercado", "someone-else");

        await expect(
            createTransaction(user.id, purchase({ items: [item(cafe.id, -1000)] })),
        ).rejects.toThrow("Café está eliminada");
        await expect(
            createTransaction(user.id, purchase({ items: [item(foreign.id, -1000)] })),
        ).rejects.toThrow("La categoría no existe");
    });
});

describe("in a currency other than the account's (RF11)", () => {
    it("moves the account's balance by what was charged to it, in its currency", async () => {
        // A purchase of USD 20 on the Cuenta RUT, charged as $19.000.
        const created = await createTransaction(
            user.id,
            purchase({
                accountRate: 950,
                items: [{ ...item(supermercado.id, -20), currency: "USD", exchangeRate: 950 }],
            }),
        );

        expect(await db.transactions.get(created.id)).toMatchObject({ accountRate: 950 });
        expect(created.items[0]).toMatchObject({
            amount: -20,
            currency: "USD",
            baseAmount: -19000,
        });
        expect(currentBalance(rut, await listTransactions(user.id))).toBe(-19000);
    });

    it("keeps the rate to the base currency apart when neither side is in it", async () => {
        // EUR 10 on a dollar account, with the peso as base.
        const dollars = await createAccount(user.id, {
            ...sight,
            name: "Dólares",
            currency: "USD",
        });

        const created = await createTransaction(
            user.id,
            purchase({
                accountId: dollars.id,
                accountRate: 1.08,
                items: [{ ...item(supermercado.id, -10), currency: "EUR", exchangeRate: 1020 }],
            }),
        );

        expect(created.items[0]).toMatchObject({ baseAmount: -10200 });
        expect(currentBalance(dollars, await listTransactions(user.id))).toBeCloseTo(-10.8);
    });

    it("asks how much reached the account, which the balance cannot do without", async () => {
        await expect(
            createTransaction(
                user.id,
                purchase({
                    items: [{ ...item(supermercado.id, -20), currency: "USD", exchangeRate: 950 }],
                }),
            ),
        ).rejects.toThrow("Indica cuánto se cargó a la cuenta en CLP");
    });

    it("refuses a conversion when the transaction is already in the account's currency", async () => {
        await expect(createTransaction(user.id, purchase({ accountRate: 1 }))).rejects.toThrow(
            "En la moneda de la cuenta no hay nada que convertir",
        );
    });

    it("refuses a rate to the base currency other than what reached an account in it", async () => {
        // Two rates for the same conversion would leave the balance and the budget apart.
        await expect(
            createTransaction(
                user.id,
                purchase({
                    accountRate: 950,
                    items: [{ ...item(supermercado.id, -20), currency: "USD", exchangeRate: 900 }],
                }),
            ),
        ).rejects.toThrow("La cuenta está en CLP: el tipo de cambio es el de lo cargado");
    });

    it("refuses a conversion of zero or less", async () => {
        await expect(
            createTransaction(
                user.id,
                purchase({
                    accountRate: 0,
                    items: [{ ...item(supermercado.id, -20), currency: "USD", exchangeRate: 950 }],
                }),
            ),
        ).rejects.toThrow("Lo cargado a la cuenta tiene que ser mayor que cero");
    });

    it("corrects what was charged on an edit, and drops it when back in the account's currency", async () => {
        const line = { ...item(supermercado.id, -20), currency: "USD", exchangeRate: 950 };
        const created = await createTransaction(
            user.id,
            purchase({ accountRate: 950, items: [line] }),
        );

        await updateTransaction(
            created.id,
            purchase({ accountRate: 960, items: [{ ...line, exchangeRate: 960 }] }),
        );
        expect(currentBalance(rut, await listTransactions(user.id))).toBe(-19200);

        await updateTransaction(created.id, purchase());
        expect(await db.transactions.get(created.id)).toMatchObject({ accountRate: null });
        expect(currentBalance(rut, await listTransactions(user.id))).toBe(-25990);
    });
});

describe("updateTransaction", () => {
    it("keeps the id of items still present and leaves dropped ones as tombstones", async () => {
        freezeClock("2026-09-29T16:00:00.000Z");
        const created = await createTransaction(
            user.id,
            purchase({
                items: [item(supermercado.id, -18000, "Abarrotes"), item(feria.id, -6000, "Fruta")],
            }),
        );
        const [abarrotes, fruta] = created.items;
        vi.setSystemTime(new Date("2026-09-29T18:00:00.000Z"));

        const updated = await updateTransaction(created.id, {
            ...purchase(),
            items: [{ ...item(supermercado.id, -20000, "Abarrotes"), id: abarrotes.id }],
        });

        expect(updated.items).toEqual([
            expect.objectContaining({
                id: abarrotes.id,
                amount: -20000,
                createdAt: "2026-09-29T16:00:00.000Z",
            }),
        ]);
        // The whole unit carries the same stamp, which RF12 resolves as one.
        expect(updated.updatedAt).toBe("2026-09-29T18:00:00.000Z");
        expect(updated.items[0].updatedAt).toBe("2026-09-29T18:00:00.000Z");
        expect(await db.transactionItems.get(fruta.id)).toMatchObject({
            deletedAt: "2026-09-29T18:00:00.000Z",
            updatedAt: "2026-09-29T18:00:00.000Z",
        });
    });

    it("lets an edit keep a deleted account and type the transaction already had", async () => {
        const created = await createTransaction(user.id, purchase());
        await deleteAccount(rut.id);
        await deleteType(supermercado.id);

        const updated = await updateTransaction(created.id, purchase({ name: "Líder Express" }));

        expect(updated).toMatchObject({ name: "Líder Express", accountId: rut.id });
        expect(updated.items[0].typeId).toBe(supermercado.id);
    });

    it("lets an edit keep a transaction without account after its account was purged", async () => {
        const created = await createTransaction(user.id, purchase());
        await deleteAccount(rut.id);
        await purgeAccount(rut.id);

        const updated = await updateTransaction(
            created.id,
            purchase({ accountId: null, name: "Líder" }),
        );

        expect(updated.accountId).toBeNull();
    });

    it("recomputes the base amount when the rate is corrected (RF11)", async () => {
        const dollars = await createAccount(user.id, {
            ...sight,
            name: "Dólares",
            currency: "USD",
        });
        const line = { ...item(supermercado.id, -12.5), currency: "USD", exchangeRate: 950 };
        const created = await createTransaction(
            user.id,
            purchase({ accountId: dollars.id, items: [line] }),
        );

        const updated = await updateTransaction(
            created.id,
            purchase({
                accountId: dollars.id,
                items: [{ ...line, id: created.items[0].id, exchangeRate: 960 }],
            }),
        );

        expect(updated.items[0]).toMatchObject({ exchangeRate: 960, baseAmount: -12000 });
    });

    it("keeps a movement paid with savings on an edit that does not say, and drops it on one that does", async () => {
        // The flows that pay an occurrence or a debt edit without the field.
        const created = await createTransaction(user.id, purchase({ fromSavings: true }));
        expect(created.fromSavings).toBe(true);

        const renamed = await updateTransaction(created.id, {
            ...purchase({ name: "Reserva" }),
            items: [{ ...item(supermercado.id, -25990, "Reserva"), id: created.items[0].id }],
        });
        expect(renamed.fromSavings).toBe(true);

        const unmarked = await updateTransaction(created.id, {
            ...purchase({ fromSavings: false }),
            items: [{ ...item(supermercado.id, -25990), id: created.items[0].id }],
        });
        expect((await db.transactions.get(unmarked.id))?.fromSavings).toBe(false);
    });

    it("refuses an item id from another transaction", async () => {
        const other = await createTransaction(user.id, purchase());
        const created = await createTransaction(user.id, purchase());

        await expect(
            updateTransaction(created.id, {
                ...purchase(),
                items: [{ ...item(supermercado.id, -1000), id: other.items[0].id }],
            }),
        ).rejects.toThrow("El ítem no pertenece a esta transacción");
    });
});

describe("deleteTransaction", () => {
    it("deletes the breakdown with it, as tombstones other devices can see", async () => {
        freezeClock("2026-09-29T16:00:00.000Z");
        const created = await createTransaction(user.id, purchase());
        vi.setSystemTime(new Date("2026-09-29T18:00:00.000Z"));

        await deleteTransaction(created.id);

        expect(await listTransactions(user.id)).toEqual([]);
        expect(await db.transactions.get(created.id)).toMatchObject({
            deletedAt: "2026-09-29T18:00:00.000Z",
        });
        expect(await db.transactionItems.get(created.items[0].id)).toMatchObject({
            deletedAt: "2026-09-29T18:00:00.000Z",
        });
    });

    it("cannot edit a deleted transaction back to life", async () => {
        const created = await createTransaction(user.id, purchase());
        await deleteTransaction(created.id);

        await expect(updateTransaction(created.id, purchase())).rejects.toThrow(/No existe/);
    });
});

describe("listTransactions", () => {
    it("lists the user's live transactions newest first, each with its live items", async () => {
        const older = await createTransaction(
            user.id,
            purchase({ name: "Ayer", timestamp: "2026-09-28T15:00:00.000Z" }),
        );
        const newer = await createTransaction(user.id, purchase({ name: "Hoy" }));

        const listed = await listTransactions(user.id);

        expect(listed.map((t) => t.id)).toEqual([newer.id, older.id]);
        expect(listed[0].items).toHaveLength(1);
    });

    it("reads the breakdown back in the order it was written, not by its random ids", async () => {
        const names = ["Pan", "Leche", "Huevos", "Queso", "Fruta", "Arroz", "Café", "Té"];
        const created = await createTransaction(
            user.id,
            purchase({ items: names.map((name) => item(supermercado.id, -1000, name)) }),
        );

        const [listed] = await listTransactions(user.id);
        expect(listed.items.map((line) => line.name)).toEqual(names);

        // Reordering in an edit is kept too.
        const reversed = [...created.items].reverse();
        await updateTransaction(created.id, {
            ...purchase(),
            items: reversed.map((line) => ({
                ...item(supermercado.id, -1000, line.name),
                id: line.id,
            })),
        });
        const [edited] = await listTransactions(user.id);
        expect(edited.items.map((line) => line.name)).toEqual([...names].reverse());
    });

    it("puts the last one registered first among those of the same day", async () => {
        freezeClock("2026-09-29T16:00:00.000Z");
        const first = await createTransaction(user.id, purchase());
        vi.setSystemTime(new Date("2026-09-29T17:00:00.000Z"));
        const second = await createTransaction(user.id, purchase());

        expect((await listTransactions(user.id)).map((t) => t.id)).toEqual([second.id, first.id]);
    });
});

describe("countTransactionsOfTypes", () => {
    it("counts each live transaction once, however many of its items match", async () => {
        await createTransaction(
            user.id,
            purchase({ items: [item(supermercado.id, -1000), item(feria.id, -2000)] }),
        );
        await createTransaction(user.id, purchase());
        const gone = await createTransaction(user.id, purchase());
        await deleteTransaction(gone.id);

        expect(await countTransactionsOfTypes([supermercado.id, feria.id])).toBe(2);
        expect(await countTransactionsOfTypes([feria.id])).toBe(1);
    });
});
