import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    createSaving,
    deleteSaving,
    editSavingOccurrence,
    executeSaving,
    listSavingOccurrences,
    pauseSaving,
    resumeSaving,
    skipSavingOccurrence,
    unskipSavingOccurrence,
    updateSaving,
    type SavingInput,
} from "./savings";
import { createAccount, deleteAccount, purgeAccount, type AccountInput } from "./accounts";
import { listOccurrences } from "./recurring";
import { deleteTransfer, updateTransfer, type TransferInput } from "./transfers";
import { ensureDefaultTypes, listTypes } from "./transactionTypes";
import { createUser } from "./users";
import { db } from "../lib/db";
import { derivedId } from "../lib/id";
import type { Account, ScheduledOccurrence, TransactionType, User } from "../types";

/**
 * RF10 against a real IndexedDB. A saving lays out its occurrences like a
 * recurrence (RF7); executing one moves the money as a transfer (RF5) that
 * knows which occurrence it was, and undoing that transfer reopens it.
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

const checking: AccountInput = {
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
let ahorro: Account;
let ahorroType: TransactionType;

beforeEach(async () => {
    // Noon of Saturday 10 October 2026 in Santiago.
    freezeClock("2026-10-10T15:00:00.000Z");
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    rut = await createAccount(user.id, checking);
    ahorro = await createAccount(user.id, {
        ...checking,
        name: "Cuenta de ahorro",
        type: "SAVINGS",
    });
    await ensureDefaultTypes(user.id);
    const found = (await listTypes(user.id)).find((type) => type.name === "Ahorro");
    if (!found) throw new Error("No default Ahorro type");
    ahorroType = found;
});

/**
 * 100.000 a month into the savings account, from the 25th.
 */
function monthly(overrides: Partial<SavingInput> = {}): SavingInput {
    return {
        accountId: ahorro.id,
        sourceAccountId: rut.id,
        name: "Fondo de emergencia",
        recurrence: "MONTHLY",
        startDate: "2026-10-25",
        endDate: null,
        totalRepetitions: null,
        amountMode: "FIXED",
        amount: 100000,
        minAmount: null,
        maxAmount: null,
        referenceRate: null,
        ...overrides,
    };
}

/**
 * A saving's live occurrences, by calendar date.
 */
async function occurrencesOf(savingId: string): Promise<ScheduledOccurrence[]> {
    const occurrences = await db.scheduledOccurrences
        .where("savingScheduleId")
        .equals(savingId)
        .toArray();
    return occurrences
        .filter((occurrence) => !occurrence.deletedAt)
        .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
}

/**
 * The live occurrence of a saving on a calendar date, failing when there is none.
 */
async function occurrenceOn(savingId: string, slot: string): Promise<ScheduledOccurrence> {
    const occurrence = (await occurrencesOf(savingId)).find(
        (candidate) => candidate.scheduledDate === slot,
    );
    if (!occurrence) throw new Error(`No occurrence on ${slot}`);
    return occurrence;
}

/**
 * Moving an amount from the checking account to the savings one, as the
 * transfer editor sends it.
 */
function moving(amount: number, overrides: Partial<TransferInput> = {}): TransferInput {
    return {
        fromAccountId: rut.id,
        toAccountId: ahorro.id,
        name: "Fondo de emergencia",
        timestamp: "2026-10-25T15:00:00.000Z",
        typeId: ahorroType.id,
        amount,
        received: amount,
        baseRate: 1,
        ...overrides,
    };
}

describe("createSaving", () => {
    it("lays out a year of occurrences on its calendar, with ids every device derives the same", async () => {
        const saving = await createSaving(user.id, monthly({ name: "  Fondo  " }));

        expect(saving).toMatchObject({
            name: "Fondo",
            currency: "CLP",
            status: "ACTIVE",
            referenceRate: null,
        });
        const occurrences = await occurrencesOf(saving.id);
        expect(occurrences).toHaveLength(12);
        expect(occurrences[0]).toMatchObject({
            id: await derivedId(saving.id, "2026-10-25"),
            recurringTransactionId: null,
            savingScheduleId: saving.id,
            installmentPurchaseId: null,
            date: "2026-10-25",
            amount: 100000,
            baseAmount: 100000,
            status: "PENDING",
        });
    });

    it("leaves a computed saving's occurrences at 0, for the month to resolve", async () => {
        const saving = await createSaving(
            user.id,
            monthly({ amountMode: "REMAINING_BUDGET", amount: null, maxAmount: 200000 }),
        );

        expect((await occurrencesOf(saving.id))[0]).toMatchObject({ amount: 0, baseAmount: 0 });
    });

    it("ends like a recurrence, by date or after a number of repetitions", async () => {
        const counted = await createSaving(user.id, monthly({ totalRepetitions: 3 }));
        const dated = await createSaving(user.id, monthly({ endDate: "2026-12-31" }));

        expect(await occurrencesOf(counted.id)).toHaveLength(3);
        expect(await occurrencesOf(dated.id)).toHaveLength(3);
    });

    it("projects a fixed foreign saving at its reference rate, until one is entered", async () => {
        const dollars = await createAccount(user.id, { ...checking, name: "USD", currency: "USD" });

        const saving = await createSaving(
            user.id,
            monthly({ accountId: dollars.id, amount: 100, referenceRate: 950 }),
        );

        expect(saving.currency).toBe("USD");
        expect((await occurrencesOf(saving.id))[0]).toMatchObject({
            amount: 100,
            exchangeRate: 950,
            baseAmount: 95000,
        });
    });

    it("refuses what makes no sense", async () => {
        const dollars = await createAccount(user.id, { ...checking, name: "USD", currency: "USD" });

        await expect(createSaving(user.id, monthly({ name: " " }))).rejects.toThrow(
            "Ponle un nombre al ahorro",
        );
        await expect(
            createSaving(user.id, monthly({ sourceAccountId: ahorro.id })),
        ).rejects.toThrow("Elige cuentas de origen y destino distintas");
        await expect(createSaving(user.id, monthly({ amount: 0 }))).rejects.toThrow(
            "El monto tiene que ser mayor que cero",
        );
        await expect(createSaving(user.id, monthly({ maxAmount: 5 }))).rejects.toThrow(
            "Un monto fijo no lleva mínimo ni tope",
        );
        await expect(
            createSaving(
                user.id,
                monthly({ accountId: dollars.id, amountMode: "REMAINING_INCOME", amount: null }),
            ),
        ).rejects.toThrow("Un ahorro calculado va en CLP");
        await expect(
            createSaving(
                user.id,
                monthly({
                    amountMode: "REMAINING_BUDGET",
                    amount: null,
                    minAmount: 50000,
                    maxAmount: 10000,
                }),
            ),
        ).rejects.toThrow("El mínimo no puede pasar del tope");
        await expect(
            createSaving(user.id, monthly({ endDate: "2026-12-31", totalRepetitions: 2 })),
        ).rejects.toThrow("no ambas");
        await expect(
            createSaving(user.id, monthly({ accountId: dollars.id, amount: 1 })),
        ).rejects.toThrow("Indica el tipo de cambio de USD");
    });

    it("stays out of the recurrences' occurrences", async () => {
        await createSaving(user.id, monthly());

        expect(await listOccurrences(user.id)).toEqual([]);
        expect(await listSavingOccurrences(user.id)).toHaveLength(12);
    });
});

describe("updateSaving", () => {
    it("regenerates the occurrences, keeping executed ones and what was changed by hand", async () => {
        const saving = await createSaving(user.id, monthly());
        const first = await occurrenceOn(saving.id, "2026-10-25");
        await executeSaving(first.id, moving(100000));
        const second = await occurrenceOn(saving.id, "2026-11-25");
        await editSavingOccurrence(second.id, { date: "2026-11-20", amount: 70000 });

        await updateSaving(saving.id, monthly({ amount: 120000 }));

        expect(await occurrenceOn(saving.id, "2026-10-25")).toMatchObject({
            status: "PAID",
            amount: 100000,
        });
        expect(await occurrenceOn(saving.id, "2026-11-25")).toMatchObject({
            date: "2026-11-20",
            amount: 70000,
        });
        expect((await occurrenceOn(saving.id, "2026-12-25")).amount).toBe(120000);
    });
});

describe("pausing and deleting", () => {
    it("drops the coming occurrences on pause, and skips the dates that went by on resume", async () => {
        const saving = await createSaving(user.id, monthly());
        await pauseSaving(saving.id);
        expect(await occurrencesOf(saving.id)).toEqual([]);

        freezeClock("2026-11-30T15:00:00.000Z");
        await resumeSaving(saving.id);

        expect(await occurrenceOn(saving.id, "2026-10-25")).toMatchObject({ status: "SKIPPED" });
        expect(await occurrenceOn(saving.id, "2026-11-25")).toMatchObject({ status: "SKIPPED" });
        expect(await occurrenceOn(saving.id, "2026-12-25")).toMatchObject({ status: "PENDING" });
    });

    it("keeps executed occurrences when deleted, and takes the pending ones", async () => {
        const saving = await createSaving(user.id, monthly());
        const first = await occurrenceOn(saving.id, "2026-10-25");
        await executeSaving(first.id, moving(100000));

        await deleteSaving(saving.id);

        const left = await occurrencesOf(saving.id);
        expect(left.map((occurrence) => occurrence.status)).toEqual(["PAID"]);
    });

    it("skips and unskips one occurrence without touching the rest", async () => {
        const saving = await createSaving(user.id, monthly());
        const first = await occurrenceOn(saving.id, "2026-10-25");

        await skipSavingOccurrence(first.id);
        expect((await occurrenceOn(saving.id, "2026-10-25")).status).toBe("SKIPPED");
        expect((await occurrenceOn(saving.id, "2026-11-25")).status).toBe("PENDING");

        await unskipSavingOccurrence(first.id);
        expect((await occurrenceOn(saving.id, "2026-10-25")).status).toBe("PENDING");
    });

    it("lets a computed occurrence move its date and still be computed", async () => {
        const saving = await createSaving(
            user.id,
            monthly({ amountMode: "REMAINING_BUDGET", amount: null }),
        );
        const first = await occurrenceOn(saving.id, "2026-10-25");

        await editSavingOccurrence(first.id, { date: "2026-10-28", amount: 0 });

        expect(await occurrenceOn(saving.id, "2026-10-25")).toMatchObject({
            date: "2026-10-28",
            amount: 0,
            edited: true,
        });
        const fixed = await createSaving(user.id, monthly());
        await expect(
            editSavingOccurrence((await occurrenceOn(fixed.id, "2026-10-25")).id, {
                date: "2026-10-28",
                amount: 0,
            }),
        ).rejects.toThrow("El monto tiene que ser mayor que cero");
    });
});

describe("executeSaving", () => {
    it("moves the money as a transfer that knows its occurrence, which keeps what arrived", async () => {
        const saving = await createSaving(
            user.id,
            monthly({ amountMode: "REMAINING_BUDGET", amount: null }),
        );
        const first = await occurrenceOn(saving.id, "2026-10-25");

        const transfer = await executeSaving(first.id, moving(85000));

        expect(transfer).toMatchObject({
            fromAccountId: rut.id,
            toAccountId: ahorro.id,
            scheduledOccurrenceId: first.id,
        });
        const legs = await db.transactions.where("transferId").equals(transfer.id).toArray();
        expect(legs.map((leg) => [leg.accountId, leg.scheduledOccurrenceId]).sort()).toEqual(
            [
                [ahorro.id, null],
                [rut.id, null],
            ].sort(),
        );
        expect(await occurrenceOn(saving.id, "2026-10-25")).toMatchObject({
            status: "PAID",
            amount: 85000,
            baseAmount: 85000,
        });
    });

    it("executes only a pending occurrence", async () => {
        const saving = await createSaving(user.id, monthly());
        const first = await occurrenceOn(saving.id, "2026-10-25");
        await skipSavingOccurrence(first.id);

        await expect(executeSaving(first.id, moving(100000))).rejects.toThrow(
            "Solo se ejecuta una instancia pendiente",
        );
    });

    it("follows an edit of its transfer", async () => {
        const saving = await createSaving(user.id, monthly());
        const first = await occurrenceOn(saving.id, "2026-10-25");
        const transfer = await executeSaving(first.id, moving(100000));

        await updateTransfer(transfer.id, moving(90000));

        expect((await occurrenceOn(saving.id, "2026-10-25")).amount).toBe(90000);
    });

    it("is pending again when its transfer is deleted, back to being computed", async () => {
        const saving = await createSaving(
            user.id,
            monthly({ amountMode: "REMAINING_BUDGET", amount: null }),
        );
        const first = await occurrenceOn(saving.id, "2026-10-25");
        const transfer = await executeSaving(first.id, moving(85000));

        await deleteTransfer(transfer.id);

        expect(await occurrenceOn(saving.id, "2026-10-25")).toMatchObject({
            status: "PENDING",
            amount: 0,
        });
    });

    it("goes with its deleted saving when its transfer is deleted", async () => {
        const saving = await createSaving(user.id, monthly());
        const first = await occurrenceOn(saving.id, "2026-10-25");
        const transfer = await executeSaving(first.id, moving(100000));
        await deleteSaving(saving.id);

        await deleteTransfer(transfer.id);

        expect(await occurrencesOf(saving.id)).toEqual([]);
    });
});

describe("accounts of a saving", () => {
    it("pause it when either one is deleted, and it does not resume without another", async () => {
        const into = await createSaving(user.id, monthly());
        const other = await createAccount(user.id, { ...checking, name: "Otra" });
        const outOf = await createSaving(
            user.id,
            monthly({ accountId: other.id, sourceAccountId: ahorro.id }),
        );

        await deleteAccount(ahorro.id);

        expect((await db.savingSchedules.get(into.id))?.status).toBe("PAUSED");
        expect((await db.savingSchedules.get(outOf.id))?.status).toBe("PAUSED");
        await expect(resumeSaving(into.id)).rejects.toThrow(
            "Elige cuentas activas antes de reanudarlo",
        );
    });

    it("leave it without them when purged, still paused", async () => {
        const saving = await createSaving(user.id, monthly());
        await deleteAccount(ahorro.id);

        await purgeAccount(ahorro.id);

        expect(await db.savingSchedules.get(saving.id)).toMatchObject({
            accountId: null,
            sourceAccountId: rut.id,
            status: "PAUSED",
        });
    });
});
