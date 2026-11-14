import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    createRecurring,
    deleteRecurring,
    editOccurrence,
    ensureOccurrences,
    listOccurrences,
    listPaidTwice,
    listSplits,
    listRecurring,
    pauseRecurring,
    payOccurrence,
    resumeRecurring,
    skipOccurrence,
    unskipOccurrence,
    updateRecurring,
    type RecurringInput,
} from "./recurring";
import { createAccount, deleteAccount, purgeAccount, type AccountInput } from "./accounts";
import { createContact, deleteContact } from "./contacts";
import {
    createTransaction,
    deleteTransaction,
    listTransactions,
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
import { db } from "../lib/db";
import { derivedId } from "../lib/id";
import { transactionOrigin } from "../lib/transactions";
import type { Account, ScheduledOccurrence, TransactionType, User } from "../types";

/**
 * RF7 against a real IndexedDB. A recurrence materializes its calendar up to
 * 12 months ahead, each occurrence with its own status; what the user does to
 * one occurrence never moves the rest of the series, and editing the series
 * never undoes what was paid, skipped or changed by hand.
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
        setAsideAccountId: null,
        countsInSurplus: false,
        capitalFactor: 0,
    };
}

let user: User;
let rut: Account;
let dolares: Account;
let arriendo: TransactionType;
let sueldo: TransactionType;

beforeEach(async () => {
    // Noon of Saturday 10 October 2026 in Santiago.
    freezeClock("2026-10-10T15:00:00.000Z");
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    rut = await createAccount(user.id, debit("Cuenta RUT"));
    dolares = await createAccount(user.id, debit("Dólares", "USD"));
    await ensureDefaultTypes(user.id);
    arriendo = await typeNamed("Arriendo/Dividendo");
    sueldo = await typeNamed("Sueldo");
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
 * The rent: 450.000 CLP every month from the 5th of October, with no end.
 */
function rent(overrides: Partial<RecurringInput> = {}): RecurringInput {
    return {
        accountId: rut.id,
        typeId: arriendo.id,
        name: "Arriendo",
        amount: 450000,
        recurrence: "MONTHLY",
        startDate: "2026-10-05",
        endDate: null,
        totalRepetitions: null,
        referenceRate: null,
        splits: [],
        ...overrides,
    };
}

/**
 * The live occurrences of a recurrence, by due date.
 */
async function occurrencesOf(recurringId: string): Promise<ScheduledOccurrence[]> {
    return (await listOccurrences(user.id)).filter(
        (occurrence) => occurrence.recurringTransactionId === recurringId,
    );
}

/**
 * The occurrence of a recurrence on a calendar date, failing if there is none.
 */
async function occurrenceOn(recurringId: string, slot: string): Promise<ScheduledOccurrence> {
    const occurrence = (await occurrencesOf(recurringId)).find((o) => o.scheduledDate === slot);
    if (!occurrence) throw new Error(`No occurrence on ${slot}`);
    return occurrence;
}

/**
 * Paying an occurrence as projected, on its own date at noon in Santiago.
 */
function payment(occurrence: ScheduledOccurrence, amount = -occurrence.amount): TransactionInput {
    return {
        accountId: rut.id,
        name: "Arriendo",
        timestamp: `${occurrence.date}T15:00:00.000Z`,
        items: [
            {
                name: "Arriendo",
                typeId: arriendo.id,
                currency: "CLP",
                quantity: 1,
                amount,
                exchangeRate: 1,
            },
        ],
    };
}

describe("createRecurring", () => {
    it("projects its occurrences 12 months ahead, so a yearly one shows before it is due", async () => {
        const monthly = await createRecurring(user.id, rent());
        const yearly = await createRecurring(
            user.id,
            rent({ name: "Permiso de circulación", recurrence: "YEARLY", startDate: "2027-03-31" }),
        );

        const dates = (await occurrencesOf(monthly.id)).map((o) => o.date);
        // Up to 10 October 2027, twelve months from today.
        expect(dates).toHaveLength(13);
        expect(dates[0]).toBe("2026-10-05");
        expect(dates[12]).toBe("2027-10-05");
        expect((await occurrencesOf(yearly.id)).map((o) => o.date)).toEqual(["2027-03-31"]);
    });

    it("stores the recurrence in its account's currency, with each occurrence pending", async () => {
        const recurring = await createRecurring(user.id, rent({ name: "  Arriendo  " }));

        expect(recurring).toMatchObject({
            name: "Arriendo",
            currency: "CLP",
            status: "ACTIVE",
            referenceRate: null,
        });
        expect(await occurrenceOn(recurring.id, "2026-10-05")).toMatchObject({
            userId: user.id,
            date: "2026-10-05",
            amount: 450000,
            exchangeRate: 1,
            baseAmount: 450000,
            status: "PENDING",
            edited: false,
        });
    });

    it("gives each occurrence an id every device derives the same from its date", async () => {
        const recurring = await createRecurring(user.id, rent());

        const occurrence = await occurrenceOn(recurring.id, "2026-11-05");
        expect(occurrence.id).toBe(await derivedId(recurring.id, "2026-11-05"));
    });

    it("keeps the dates before today as overdue rather than dropping them", async () => {
        const recurring = await createRecurring(user.id, rent({ startDate: "2026-08-05" }));

        const [first, second, third] = await occurrencesOf(recurring.id);
        expect([first.date, second.date, third.date]).toEqual([
            "2026-08-05",
            "2026-09-05",
            "2026-10-05",
        ]);
        expect(first.status).toBe("PENDING");
    });

    it("projects a foreign currency with the last rate the user entered for it", async () => {
        await createTransaction(user.id, {
            accountId: dolares.id,
            name: "Netflix",
            timestamp: "2026-10-01T15:00:00.000Z",
            items: [
                {
                    name: "Netflix",
                    typeId: arriendo.id,
                    currency: "USD",
                    quantity: 1,
                    amount: -10,
                    exchangeRate: 950,
                },
            ],
        });

        const recurring = await createRecurring(
            user.id,
            rent({ accountId: dolares.id, name: "Hosting", amount: 20 }),
        );

        expect(recurring.currency).toBe("USD");
        expect(recurring.referenceRate).toBe(950);
        expect(await occurrenceOn(recurring.id, "2026-10-05")).toMatchObject({
            amount: 20,
            exchangeRate: 950,
            baseAmount: 19000,
        });
    });

    it("asks for a rate in a foreign currency the user never entered one for", async () => {
        await expect(
            createRecurring(user.id, rent({ accountId: dolares.id, amount: 20 })),
        ).rejects.toThrow("Indica el tipo de cambio de USD");

        const recurring = await createRecurring(
            user.id,
            rent({ accountId: dolares.id, amount: 20, referenceRate: 940 }),
        );
        expect((await occurrenceOn(recurring.id, "2026-10-05")).baseAmount).toBe(18800);
    });

    it("refuses a transfer category, an end both by date and by repetitions, and no amount", async () => {
        const traspaso = await typeNamed("Traspaso");

        await expect(createRecurring(user.id, rent({ typeId: traspaso.id }))).rejects.toThrow(
            "no un traspaso",
        );
        await expect(
            createRecurring(user.id, rent({ endDate: "2027-01-05", totalRepetitions: 3 })),
        ).rejects.toThrow("no ambas");
        await expect(createRecurring(user.id, rent({ endDate: "2026-09-05" }))).rejects.toThrow(
            "posterior al inicio",
        );
        await expect(createRecurring(user.id, rent({ amount: 0 }))).rejects.toThrow(
            "mayor que cero",
        );
        await expect(createRecurring(user.id, rent({ startDate: "2026-02-30" }))).rejects.toThrow(
            "fecha de inicio",
        );
    });

    it("refuses a parent category, whose amounts would count in no leaf", async () => {
        const casa = await typeNamed("Casa");

        await expect(createRecurring(user.id, rent({ typeId: casa.id }))).rejects.toThrow(
            "Elige una subcategoría de Casa",
        );
    });
});

describe("ensureOccurrences", () => {
    it("moves the horizon with the calendar, adding a month as one goes by", async () => {
        const recurring = await createRecurring(user.id, rent());

        freezeClock("2026-11-10T15:00:00.000Z");
        await ensureOccurrences(user.id);

        const dates = (await occurrencesOf(recurring.id)).map((o) => o.date);
        expect(dates).toHaveLength(14);
        expect(dates.at(-1)).toBe("2027-11-05");
    });

    it("re-projects pending occurrences with a newer rate, leaving paid ones as they were", async () => {
        const recurring = await createRecurring(
            user.id,
            rent({ accountId: dolares.id, amount: 20, referenceRate: 940 }),
        );

        await createTransaction(user.id, {
            accountId: dolares.id,
            name: "Netflix",
            timestamp: "2026-10-09T15:00:00.000Z",
            items: [
                {
                    name: "Netflix",
                    typeId: arriendo.id,
                    currency: "USD",
                    quantity: 1,
                    amount: -10,
                    exchangeRate: 980,
                },
            ],
        });
        await ensureOccurrences(user.id);

        expect((await occurrenceOn(recurring.id, "2026-11-05")).baseAmount).toBe(19600);
    });

    it("values a paid occurrence at the rate typed in its transaction, not the projected one", async () => {
        // Projected at 940, paid at 990 (RF11).
        const recurring = await createRecurring(
            user.id,
            rent({ accountId: dolares.id, amount: 20, referenceRate: 940 }),
        );
        const first = await occurrenceOn(recurring.id, "2026-10-05");
        expect(first.baseAmount).toBe(18800);

        const paid = await payOccurrence(first.id, {
            ...payment(first),
            accountId: dolares.id,
            items: [{ ...payment(first).items[0], currency: "USD", exchangeRate: 990 }],
        });

        expect(paid.items[0]).toMatchObject({ amount: -20, exchangeRate: 990, baseAmount: -19800 });
        expect(await occurrenceOn(recurring.id, "2026-10-05")).toMatchObject({ status: "PAID" });
        // The ones still pending follow the newer rate.
        expect((await occurrenceOn(recurring.id, "2026-11-05")).baseAmount).toBe(19800);
    });

    it("finishes a recurrence once its last repetition is paid or skipped", async () => {
        const recurring = await createRecurring(user.id, rent({ totalRepetitions: 2 }));
        const [first, second] = await occurrencesOf(recurring.id);

        await payOccurrence(first.id, payment(first));
        expect((await listRecurring(user.id))[0].status).toBe("ACTIVE");

        await skipOccurrence(second.id);
        expect((await listRecurring(user.id))[0].status).toBe("FINISHED");

        await unskipOccurrence(second.id);
        expect((await listRecurring(user.id))[0].status).toBe("ACTIVE");
    });
});

describe("updateRecurring", () => {
    it("moves pending occurrences to the new amount, never paid, skipped or hand-edited ones", async () => {
        const recurring = await createRecurring(user.id, rent());
        const [october, november, december] = await occurrencesOf(recurring.id);
        await payOccurrence(october.id, payment(october));
        await skipOccurrence(november.id);
        await editOccurrence(december.id, { date: "2026-12-07", amount: 460000 });

        await updateRecurring(recurring.id, rent({ amount: 480000 }));

        expect(await occurrenceOn(recurring.id, "2026-10-05")).toMatchObject({
            status: "PAID",
            amount: 450000,
        });
        expect(await occurrenceOn(recurring.id, "2026-11-05")).toMatchObject({
            status: "SKIPPED",
            amount: 450000,
        });
        expect(await occurrenceOn(recurring.id, "2026-12-05")).toMatchObject({
            date: "2026-12-07",
            amount: 460000,
        });
        expect(await occurrenceOn(recurring.id, "2027-01-05")).toMatchObject({
            amount: 480000,
            baseAmount: 480000,
        });
    });

    it("drops the pending occurrences a new calendar no longer has, and keeps paid ones", async () => {
        const recurring = await createRecurring(user.id, rent());
        const [october] = await occurrencesOf(recurring.id);
        await payOccurrence(october.id, payment(october));

        await updateRecurring(recurring.id, rent({ startDate: "2026-10-20" }));

        const occurrences = await occurrencesOf(recurring.id);
        expect(occurrences[0]).toMatchObject({ scheduledDate: "2026-10-05", status: "PAID" });
        expect(occurrences.slice(1).map((o) => o.scheduledDate)).toEqual(
            expect.arrayContaining(["2026-10-20", "2026-11-20"]),
        );
        expect(occurrences.some((o) => o.scheduledDate === "2026-11-05")).toBe(false);
    });

    it("brings back a dropped date when the calendar returns to it, under the same id", async () => {
        const recurring = await createRecurring(user.id, rent());
        const before = await occurrenceOn(recurring.id, "2026-11-05");

        await updateRecurring(recurring.id, rent({ startDate: "2026-10-20" }));
        await updateRecurring(recurring.id, rent());

        const after = await occurrenceOn(recurring.id, "2026-11-05");
        expect(after.id).toBe(before.id);
        expect(after.status).toBe("PENDING");
    });

    it("ends the series at the new number of repetitions", async () => {
        const recurring = await createRecurring(user.id, rent());

        await updateRecurring(recurring.id, rent({ totalRepetitions: 3 }));

        expect((await occurrencesOf(recurring.id)).map((o) => o.date)).toEqual([
            "2026-10-05",
            "2026-11-05",
            "2026-12-05",
        ]);
    });
});

describe("occurrences one by one", () => {
    it("skips one without moving the next ones or adding a repetition at the end", async () => {
        const recurring = await createRecurring(user.id, rent({ totalRepetitions: 3 }));

        await skipOccurrence((await occurrenceOn(recurring.id, "2026-11-05")).id);

        expect((await occurrencesOf(recurring.id)).map((o) => [o.scheduledDate, o.status])).toEqual(
            [
                ["2026-10-05", "PENDING"],
                ["2026-11-05", "SKIPPED"],
                ["2026-12-05", "PENDING"],
            ],
        );
    });

    it("changes the date and amount of one occurrence without touching the recurrence", async () => {
        const recurring = await createRecurring(user.id, rent());
        const november = await occurrenceOn(recurring.id, "2026-11-05");

        await editOccurrence(november.id, { date: "2026-11-02", amount: 455000 });
        await ensureOccurrences(user.id);

        expect(await occurrenceOn(recurring.id, "2026-11-05")).toMatchObject({
            id: november.id,
            date: "2026-11-02",
            amount: 455000,
            baseAmount: 455000,
            edited: true,
        });
        expect((await listRecurring(user.id))[0].amount).toBe(450000);
        expect(await occurrencesOf(recurring.id)).toHaveLength(13);
    });

    it("pays an occurrence with a transaction of its own, written together", async () => {
        const recurring = await createRecurring(user.id, rent());
        const october = await occurrenceOn(recurring.id, "2026-10-05");

        const transaction = await payOccurrence(october.id, payment(october, -452000));

        expect(transactionOrigin(transaction)).toBe("SCHEDULED");
        expect(transaction.scheduledOccurrenceId).toBe(october.id);
        expect(transaction.items[0].amount).toBe(-452000);
        expect((await occurrenceOn(recurring.id, "2026-10-05")).status).toBe("PAID");
    });

    it("leaves the occurrence pending when its transaction is refused", async () => {
        const recurring = await createRecurring(user.id, rent());
        const october = await occurrenceOn(recurring.id, "2026-10-05");

        await expect(payOccurrence(october.id, { ...payment(october), items: [] })).rejects.toThrow(
            "al menos un ítem",
        );

        expect((await occurrenceOn(recurring.id, "2026-10-05")).status).toBe("PENDING");
        expect(await listTransactions(user.id)).toEqual([]);
    });

    it("pays only a pending occurrence, so none is paid twice", async () => {
        const recurring = await createRecurring(user.id, rent());
        const october = await occurrenceOn(recurring.id, "2026-10-05");
        await payOccurrence(october.id, payment(october));

        await expect(payOccurrence(october.id, payment(october))).rejects.toThrow(
            "instancia pendiente",
        );
        expect(await listTransactions(user.id)).toHaveLength(1);
    });

    it("reopens the occurrence when the transaction that paid it is deleted", async () => {
        const recurring = await createRecurring(user.id, rent());
        const october = await occurrenceOn(recurring.id, "2026-10-05");
        const transaction = await payOccurrence(october.id, payment(october));

        await deleteTransaction(transaction.id);

        expect((await occurrenceOn(recurring.id, "2026-10-05")).status).toBe("PENDING");
    });
});

describe("pausing and resuming", () => {
    it("drops the pending occurrences from today on, keeping overdue and hand-edited ones", async () => {
        const recurring = await createRecurring(user.id, rent({ startDate: "2026-09-05" }));
        const december = await occurrenceOn(recurring.id, "2026-12-05");
        await editOccurrence(december.id, { date: "2026-12-05", amount: 460000 });

        await pauseRecurring(recurring.id);
        await ensureOccurrences(user.id);

        expect((await occurrencesOf(recurring.id)).map((o) => o.scheduledDate)).toEqual([
            "2026-09-05",
            "2026-10-05",
            "2026-12-05",
        ]);
        expect((await listRecurring(user.id))[0].status).toBe("PAUSED");
    });

    it("resumes from today, skipping what went by in the pause so the series ends on time", async () => {
        const recurring = await createRecurring(user.id, rent({ totalRepetitions: 4 }));
        await pauseRecurring(recurring.id);

        freezeClock("2026-12-10T15:00:00.000Z");
        await resumeRecurring(recurring.id);

        expect((await occurrencesOf(recurring.id)).map((o) => [o.scheduledDate, o.status])).toEqual(
            [
                ["2026-10-05", "PENDING"],
                ["2026-11-05", "SKIPPED"],
                ["2026-12-05", "SKIPPED"],
                ["2027-01-05", "PENDING"],
            ],
        );
        expect((await listRecurring(user.id))[0].status).toBe("ACTIVE");
    });
});

describe("deleteRecurring", () => {
    it("takes its pending occurrences away and keeps what was already paid", async () => {
        const recurring = await createRecurring(user.id, rent());
        const october = await occurrenceOn(recurring.id, "2026-10-05");
        const transaction = await payOccurrence(october.id, payment(october));

        await deleteRecurring(recurring.id);

        expect(await listRecurring(user.id)).toEqual([]);
        expect((await occurrencesOf(recurring.id)).map((o) => o.status)).toEqual(["PAID"]);
        expect((await listTransactions(user.id)).map((t) => t.id)).toEqual([transaction.id]);
    });

    it("drops the occurrence of a deleted recurrence whose payment is deleted", async () => {
        const recurring = await createRecurring(user.id, rent());
        const october = await occurrenceOn(recurring.id, "2026-10-05");
        const transaction = await payOccurrence(october.id, payment(october));
        await deleteRecurring(recurring.id);

        await deleteTransaction(transaction.id);

        expect(await occurrencesOf(recurring.id)).toEqual([]);
    });
});

describe("the account behind a recurrence", () => {
    it("pauses the recurrence when the account is deleted, until it gets another one", async () => {
        const recurring = await createRecurring(user.id, rent());

        await deleteAccount(rut.id);

        expect((await listRecurring(user.id))[0].status).toBe("PAUSED");
        await expect(resumeRecurring(recurring.id)).rejects.toThrow("cuenta activa");

        const otra = await createAccount(user.id, debit("Cuenta corriente"));
        await updateRecurring(recurring.id, rent({ accountId: otra.id }));
        await resumeRecurring(recurring.id);
        expect((await listRecurring(user.id))[0]).toMatchObject({
            status: "ACTIVE",
            accountId: otra.id,
        });
    });

    it("leaves the recurrence paused and without account when the account is purged", async () => {
        const recurring = await createRecurring(user.id, rent());
        await deleteAccount(rut.id);

        await purgeAccount(rut.id);

        expect((await listRecurring(user.id))[0]).toMatchObject({
            id: recurring.id,
            accountId: null,
            status: "PAUSED",
        });
        await expect(
            updateRecurring(recurring.id, rent({ accountId: null })),
        ).resolves.toMatchObject({ accountId: null });
    });
});

describe("the category behind a recurrence", () => {
    it("is reassigned to the wildcard of its kind when the category is purged", async () => {
        const recurring = await createRecurring(
            user.id,
            rent({ name: "Sueldo", typeId: sueldo.id, amount: 1500000 }),
        );
        await deleteType(sueldo.id);

        expect((await purgePreview(sueldo.id)).recurring).toBe(1);
        await purgeType(sueldo.id);

        const otrosIngresos = await typeNamed("Otros ingresos");
        expect((await listRecurring(user.id))[0]).toMatchObject({
            id: recurring.id,
            typeId: otrosIngresos.id,
        });
    });

    it("follows a leaf to its hidden Otros as it gets a subcategory, so it keeps counting in a leaf", async () => {
        const mascotas = await typeNamed("Mascotas");
        await createRecurring(user.id, rent({ name: "Comida", typeId: mascotas.id }));

        await createType(user.id, {
            name: "Veterinario",
            icon: "🐶",
            color: "#64748b",
            kind: "EXPENSE",
            parentId: mascotas.id,
        });

        const hidden = (
            await db.transactionTypes.where("parentId").equals(mascotas.id).toArray()
        ).find((type) => type.isImplicit);
        expect((await listRecurring(user.id))[0].typeId).toBe(hidden?.id);
    });

    it("keeps its category from becoming a transfer, which does not repeat", async () => {
        const mascotas = await typeNamed("Mascotas");
        await createRecurring(user.id, rent({ name: "Comida", typeId: mascotas.id }));

        await expect(
            updateType(mascotas.id, {
                name: mascotas.name,
                icon: mascotas.icon,
                color: mascotas.color,
                kind: "TRANSFER",
                parentId: null,
            }),
        ).rejects.toThrow("no puede ser un traspaso");
    });
});

describe("the replica", () => {
    it("stores the occurrence's base amount as amount times rate", async () => {
        const recurring = await createRecurring(
            user.id,
            rent({ accountId: dolares.id, amount: 12.5, referenceRate: 900 }),
        );

        const stored = await db.scheduledOccurrences.get(
            (await occurrenceOn(recurring.id, "2026-10-05")).id,
        );
        expect(stored?.baseAmount).toBe(11250);
    });
});

describe("splits", () => {
    it("shares an expense with people, one row per person under an id both devices derive", async () => {
        const ana = await createContact(user.id, { name: "Ana" });
        const beto = await createContact(user.id, { name: "Beto" });

        const recurring = await createRecurring(
            user.id,
            rent({
                splits: [
                    { contactId: ana.id, mode: "PERCENT", value: 50 },
                    { contactId: beto.id, mode: "FIXED", value: 50000 },
                ],
            }),
        );

        const splits = await listSplits(user.id);
        expect(splits).toHaveLength(2);
        expect(splits.find((split) => split.contactId === ana.id)).toMatchObject({
            id: await derivedId(recurring.id, ana.id),
            userId: user.id,
            recurringTransactionId: recurring.id,
            installmentPurchaseId: null,
            mode: "PERCENT",
            value: 50,
        });
    });

    it("replaces the splits on edit, keeping who stays and leaving a tombstone for who leaves", async () => {
        const ana = await createContact(user.id, { name: "Ana" });
        const beto = await createContact(user.id, { name: "Beto" });
        const recurring = await createRecurring(
            user.id,
            rent({
                splits: [
                    { contactId: ana.id, mode: "PERCENT", value: 50 },
                    { contactId: beto.id, mode: "PERCENT", value: 20 },
                ],
            }),
        );
        const before = await listSplits(user.id);

        await updateRecurring(
            recurring.id,
            rent({ splits: [{ contactId: ana.id, mode: "FIXED", value: 100000 }] }),
        );

        const after = await listSplits(user.id);
        expect(after).toEqual([
            expect.objectContaining({
                id: before.find((split) => split.contactId === ana.id)?.id,
                mode: "FIXED",
                value: 100000,
            }),
        ]);
        const tombstone = await db.recurringSplits.get(await derivedId(recurring.id, beto.id));
        expect(tombstone?.deletedAt).toBe("2026-10-10T15:00:00.000Z");
    });

    it("refuses splitting an income, the same person twice, and more than the whole", async () => {
        const ana = await createContact(user.id, { name: "Ana" });
        const beto = await createContact(user.id, { name: "Beto" });

        await expect(
            createRecurring(
                user.id,
                rent({
                    typeId: sueldo.id,
                    splits: [{ contactId: ana.id, mode: "PERCENT", value: 10 }],
                }),
            ),
        ).rejects.toThrow("Solo un gasto se reparte");
        await expect(
            createRecurring(
                user.id,
                rent({
                    splits: [
                        { contactId: ana.id, mode: "PERCENT", value: 10 },
                        { contactId: ana.id, mode: "FIXED", value: 1000 },
                    ],
                }),
            ),
        ).rejects.toThrow("una sola vez");
        await expect(
            createRecurring(
                user.id,
                rent({
                    splits: [
                        { contactId: ana.id, mode: "PERCENT", value: 60 },
                        { contactId: beto.id, mode: "PERCENT", value: 50 },
                    ],
                }),
            ),
        ).rejects.toThrow("suman más de 100");
        expect(await listRecurring(user.id)).toEqual([]);
    });

    it("refuses a deleted person, unless the recurrence already shared with them", async () => {
        const ana = await createContact(user.id, { name: "Ana" });
        const recurring = await createRecurring(
            user.id,
            rent({ splits: [{ contactId: ana.id, mode: "PERCENT", value: 50 }] }),
        );
        await deleteContact(ana.id);

        await expect(
            createRecurring(
                user.id,
                rent({ splits: [{ contactId: ana.id, mode: "PERCENT", value: 50 }] }),
            ),
        ).rejects.toThrow("Ana está eliminada");
        await expect(
            updateRecurring(
                recurring.id,
                rent({
                    amount: 480000,
                    splits: [{ contactId: ana.id, mode: "PERCENT", value: 50 }],
                }),
            ),
        ).resolves.toMatchObject({ amount: 480000 });
    });

    it("goes with its recurrence when the recurrence is deleted", async () => {
        const ana = await createContact(user.id, { name: "Ana" });
        const recurring = await createRecurring(
            user.id,
            rent({ splits: [{ contactId: ana.id, mode: "PERCENT", value: 50 }] }),
        );

        await deleteRecurring(recurring.id);

        expect(await listSplits(user.id)).toEqual([]);
    });

    it("keeps a shared recurrence's category an expense", async () => {
        const ana = await createContact(user.id, { name: "Ana" });
        const mascotas = await typeNamed("Mascotas");
        await createRecurring(
            user.id,
            rent({
                name: "Comida",
                typeId: mascotas.id,
                splits: [{ contactId: ana.id, mode: "PERCENT", value: 50 }],
            }),
        );

        await expect(
            updateType(mascotas.id, {
                name: mascotas.name,
                icon: mascotas.icon,
                color: mascotas.color,
                kind: "INCOME",
                parentId: null,
            }),
        ).rejects.toThrow("Quita el reparto");
    });
});

describe("listPaidTwice", () => {
    it("finds an occurrence two devices paid offline, with both payments, until one goes", async () => {
        // Both are kept, since both moved money (decision 68); the user picks
        // which one to delete.
        const recurring = await createRecurring(user.id, rent());
        const october = await occurrenceOn(recurring.id, "2026-10-05");
        const first = await payOccurrence(october.id, payment(october));
        expect(await listPaidTwice(user.id)).toEqual([]);

        // The other device's payment, as the pull leaves it.
        const second = await createTransaction(user.id, payment(october), {
            scheduledOccurrenceId: october.id,
        });

        const [twice, ...rest] = await listPaidTwice(user.id);
        expect(rest).toEqual([]);
        expect(twice).toMatchObject({
            occurrence: { id: october.id },
            name: "Arriendo",
            transferIds: [],
        });
        expect(twice.transactionIds.sort()).toEqual([first.id, second.id].sort());

        await deleteTransaction(second.id);
        expect(await listPaidTwice(user.id)).toEqual([]);
    });
});

describe("purchases in installments (decision 92)", () => {
    let visa: Account;

    beforeEach(async () => {
        visa = await createAccount(user.id, {
            ...debit("Visa"),
            type: "CREDIT_CARD",
            creditLimit: 1000000,
            statementClosingDay: 22,
            paymentDueDay: 5,
        });
    });

    it("are an expense on a credit card, ending after their cuotas", async () => {
        const purchase = await createRecurring(
            user.id,
            rent({ accountId: visa.id, totalRepetitions: 12, isInstallment: true }),
        );

        expect(purchase.isInstallment).toBe(true);
        expect((await createRecurring(user.id, rent())).isInstallment).toBe(false);
    });

    it("refuse a debit account, no end, or an income", async () => {
        await expect(
            createRecurring(user.id, rent({ totalRepetitions: 12, isInstallment: true })),
        ).rejects.toThrow("Solo una compra con tarjeta de crédito va en cuotas");
        await expect(
            createRecurring(user.id, rent({ accountId: visa.id, isInstallment: true })),
        ).rejects.toThrow("Una compra en cuotas termina");
        await expect(
            createRecurring(
                user.id,
                rent({
                    accountId: visa.id,
                    typeId: sueldo.id,
                    totalRepetitions: 12,
                    isInstallment: true,
                }),
            ),
        ).rejects.toThrow("Solo un gasto va en cuotas");
    });

    it("stay so through an edit that leaves it out, and after their card is purged", async () => {
        const purchase = await createRecurring(
            user.id,
            rent({ accountId: visa.id, totalRepetitions: 12, isInstallment: true }),
        );

        const renamed = await updateRecurring(
            purchase.id,
            rent({ accountId: visa.id, totalRepetitions: 12, name: "Televisor" }),
        );
        await deleteAccount(visa.id);
        await purgeAccount(visa.id);
        const orphan = await updateRecurring(
            purchase.id,
            rent({ accountId: null, totalRepetitions: 12, name: "Tele" }),
        );

        expect(renamed.isInstallment).toBe(true);
        expect(orphan.isInstallment).toBe(true);
    });
});
