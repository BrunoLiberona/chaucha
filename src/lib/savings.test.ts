import { describe, expect, it } from "vitest";
import { bounded, monthSavings, overlapsWith, type MonthBasis } from "./savings";
import type { SavingSchedule, ScheduledOccurrence } from "../types";

/**
 * What a month's savings come to (RF10): fixed ones weigh their amount, and
 * computed ones take what the month or the one before leaves, in calendar
 * order, each after the ones before it that take the same money, within
 * their bounds.
 */

const stamps = {
    createdAt: "2026-10-01T12:00:00.000Z",
    updatedAt: "2026-10-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * A monthly saving in CLP, of what the income leaves over the budget unless
 * told otherwise.
 */
function aSaving(id: string, overrides: Partial<SavingSchedule> = {}): SavingSchedule {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "ahorro",
        sourceAccountId: "rut",
        name: id,
        currency: "CLP",
        recurrence: "MONTHLY",
        startDate: "2026-10-01",
        endDate: null,
        totalRepetitions: null,
        status: "ACTIVE",
        amountMode: "UNBUDGETED_INCOME",
        amount: null,
        minAmount: null,
        maxAmount: null,
        referenceRate: null,
        ...overrides,
    };
}

/**
 * An occurrence of a saving on a day, pending unless told otherwise.
 */
function anOccurrence(
    savingId: string,
    date: string,
    amount = 0,
    overrides: Partial<ScheduledOccurrence> = {},
): ScheduledOccurrence {
    return {
        ...stamps,
        id: `${savingId}-${date}`,
        userId: "user-1",
        recurringTransactionId: null,
        savingScheduleId: savingId,
        installmentPurchaseId: null,
        scheduledDate: date,
        date,
        amount,
        exchangeRate: 1,
        baseAmount: amount,
        status: "PENDING",
        edited: false,
        ...overrides,
    };
}

// 900.000 expected income over 750.000 budgeted: 150.000 not to be spent.
// The month before left 80.000 of its budget and 400.000 of its income, and
// the account "rut" closed it with 120.000.
const basis: MonthBasis = {
    unbudgeted: 150000,
    budgetBefore: 80000,
    incomeBefore: 400000,
    surplusOf: new Map([["rut", 120000]]),
};

describe("monthSavings", () => {
    it("takes what each mode says: the income over the budget, or what the month before left", () => {
        const savings = [
            aSaving("no gastar"),
            aSaving("presupuesto", { amountMode: "REMAINING_BUDGET" }),
            aSaving("ingreso", { amountMode: "REMAINING_INCOME" }),
            aSaving("excedente", { amountMode: "SURPLUS" }),
        ];
        const alone = (id: string): number =>
            monthSavings("2026-10", savings, [anOccurrence(id, "2026-10-01")], basis).total;

        expect(alone("no gastar")).toBe(150000);
        expect(alone("presupuesto")).toBe(80000);
        expect(alone("ingreso")).toBe(400000);
        expect(alone("excedente")).toBe(120000);
    });

    it("lets savings of different money each take theirs, so a fixed one leaves the month before's alone", () => {
        const savings = [
            aSaving("fijo", { amountMode: "FIXED", amount: 50000 }),
            aSaving("presupuesto", { amountMode: "REMAINING_BUDGET" }),
            aSaving("no gastar"),
        ];
        const occurrences = [
            anOccurrence("fijo", "2026-10-01", 50000),
            anOccurrence("presupuesto", "2026-10-02"),
            anOccurrence("no gastar", "2026-10-03"),
        ];

        const month = monthSavings("2026-10", savings, occurrences, basis);

        expect(month.resolved.get("presupuesto-2026-10-02")).toBe(80000);
        expect(month.resolved.get("no gastar-2026-10-03")).toBe(100000);
        expect(month.total).toBe(230000);
        expect(month.ofMonth).toBe(150000);
    });

    it("takes off what the month before already saved out of its own income, not what it saved of the one before", () => {
        const savings = [
            aSaving("fijo", { amountMode: "FIXED", amount: 30000 }),
            aSaving("presupuesto", { amountMode: "REMAINING_BUDGET" }),
            aSaving("ingreso", { amountMode: "REMAINING_INCOME" }),
        ];
        const occurrences = [
            anOccurrence("fijo", "2026-09-05", 30000, { status: "PAID" }),
            anOccurrence("presupuesto", "2026-09-02", 20000, { status: "PAID" }),
            anOccurrence("fijo", "2026-09-20", 30000),
            anOccurrence("ingreso", "2026-10-01"),
        ];

        expect(monthSavings("2026-10", savings, occurrences, basis).total).toBe(370000);
    });

    it("takes the surplus of the saving's own source, and nothing from an account not marked", () => {
        const savings = [
            aSaving("rut", { amountMode: "SURPLUS" }),
            aSaving("otra", { amountMode: "SURPLUS", sourceAccountId: "corriente" }),
        ];
        const occurrences = [anOccurrence("rut", "2026-10-01"), anOccurrence("otra", "2026-10-01")];

        const month = monthSavings("2026-10", savings, occurrences, basis);

        expect(month.resolved.get("rut-2026-10-01")).toBe(120000);
        expect(month.resolved.get("otra-2026-10-01")).toBe(0);
    });

    it("resolves the month in calendar order, each taking off what the ones before took", () => {
        const savings = [
            aSaving("fijo", { amountMode: "FIXED", amount: 50000 }),
            aSaving("primero"),
            aSaving("segundo"),
        ];
        const occurrences = [
            anOccurrence("segundo", "2026-10-25"),
            anOccurrence("primero", "2026-10-15"),
            anOccurrence("fijo", "2026-10-05", 50000),
        ];

        const month = monthSavings("2026-10", savings, occurrences, basis);

        expect(month.resolved.get("fijo-2026-10-05")).toBe(50000);
        expect(month.resolved.get("primero-2026-10-15")).toBe(100000);
        expect(month.resolved.get("segundo-2026-10-25")).toBe(0);
        expect(month.total).toBe(150000);
    });

    it("orders by the calendar, not by a due date moved by hand", () => {
        const savings = [aSaving("primero", { maxAmount: 40000 }), aSaving("segundo")];
        const occurrences = [
            anOccurrence("primero", "2026-10-05", 0, { date: "2026-10-28", edited: true }),
            anOccurrence("segundo", "2026-10-20"),
        ];

        const month = monthSavings("2026-10", savings, occurrences, basis);

        expect(month.resolved.get("primero-2026-10-05")).toBe(40000);
        expect(month.resolved.get("segundo-2026-10-20")).toBe(110000);
    });

    it("counts executed ones as they were, both in the total and for the ones after", () => {
        const savings = [aSaving("primero"), aSaving("segundo")];
        const occurrences = [
            anOccurrence("primero", "2026-10-05", 60000, { status: "PAID" }),
            anOccurrence("segundo", "2026-10-20"),
        ];

        const month = monthSavings("2026-10", savings, occurrences, basis);

        expect(month).toMatchObject({ executed: 60000, pending: 90000, total: 150000 });
    });

    it("keeps an amount set by hand, and a computed one edited with 0 still computed", () => {
        const savings = [aSaving("a mano"), aSaving("movida")];
        const occurrences = [
            anOccurrence("a mano", "2026-10-05", 20000, { edited: true }),
            anOccurrence("movida", "2026-10-10", 0, { edited: true, date: "2026-10-12" }),
        ];

        const month = monthSavings("2026-10", savings, occurrences, basis);

        expect(month.resolved.get("a mano-2026-10-05")).toBe(20000);
        expect(month.resolved.get("movida-2026-10-10")).toBe(130000);
    });

    it("leaves out skipped and deleted occurrences, and those of other months", () => {
        const savings = [aSaving("ahorro")];
        const occurrences = [
            anOccurrence("ahorro", "2026-10-05", 0, { status: "SKIPPED" }),
            anOccurrence("ahorro", "2026-10-06", 0, { deletedAt: "2026-10-02T12:00:00.000Z" }),
            anOccurrence("ahorro", "2026-11-05"),
        ];

        expect(monthSavings("2026-10", savings, occurrences, basis).total).toBe(0);
    });

    it("weighs a foreign fixed saving in the base currency, at its projected rate", () => {
        const savings = [aSaving("dolares", { amountMode: "FIXED", amount: 100, currency: "USD" })];
        const occurrences = [
            anOccurrence("dolares", "2026-10-05", 100, { exchangeRate: 950, baseAmount: 95000 }),
        ];

        expect(monthSavings("2026-10", savings, occurrences, basis).total).toBe(95000);
    });
});

describe("bounded", () => {
    it("never goes below zero, stops at the top, and keeps the minimum even with nothing left", () => {
        expect(bounded(-5000, { minAmount: null, maxAmount: null })).toBe(0);
        expect(bounded(80000, { minAmount: null, maxAmount: 50000 })).toBe(50000);
        expect(bounded(-5000, { minAmount: 10000, maxAmount: 50000 })).toBe(10000);
        expect(bounded(30000, { minAmount: 10000, maxAmount: 50000 })).toBe(30000);
    });
});

describe("overlapsWith", () => {
    it("warns between the month before's budget, income and surplus, which count partly the same money", () => {
        const of = (
            amountMode: SavingSchedule["amountMode"],
        ): Pick<SavingSchedule, "amountMode"> => ({
            amountMode,
        });

        expect(overlapsWith(of("REMAINING_BUDGET"), of("SURPLUS"))).toBe(true);
        expect(overlapsWith(of("REMAINING_BUDGET"), of("REMAINING_INCOME"))).toBe(true);
        expect(overlapsWith(of("REMAINING_INCOME"), of("SURPLUS"))).toBe(true);
        expect(overlapsWith(of("REMAINING_BUDGET"), of("REMAINING_BUDGET"))).toBe(false);
        expect(overlapsWith(of("UNBUDGETED_INCOME"), of("REMAINING_BUDGET"))).toBe(false);
        expect(overlapsWith(of("FIXED"), of("SURPLUS"))).toBe(false);
    });
});
