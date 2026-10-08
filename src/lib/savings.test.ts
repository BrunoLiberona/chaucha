import { describe, expect, it } from "vitest";
import { bounded, monthSavings, type MonthBasis } from "./savings";
import type { SavingSchedule, ScheduledOccurrence } from "../types";

/**
 * What a month's savings come to (RF10): fixed ones weigh their amount, and
 * computed ones take what the month leaves, in calendar order, each after the
 * ones before it, within their bounds.
 */

const stamps = {
    createdAt: "2026-10-01T12:00:00.000Z",
    updatedAt: "2026-10-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * A monthly saving in CLP, computed from the budget unless told otherwise.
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
        amountMode: "REMAINING_BUDGET",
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

// 300.000 budgeted, 120.000 spent and 30.000 committed: 150.000 available.
// 900.000 expected income: 750.000 left of it.
const basis: MonthBasis = {
    available: 150000,
    expectedIncome: 900000,
    spent: 120000,
    committed: 30000,
};

describe("monthSavings", () => {
    it("takes what is left of the budget, or of the expected income", () => {
        const savings = [
            aSaving("presupuesto"),
            aSaving("ingreso", { amountMode: "REMAINING_INCOME" }),
        ];

        expect(
            monthSavings("2026-10", savings, [anOccurrence("presupuesto", "2026-10-30")], basis)
                .total,
        ).toBe(150000);
        expect(
            monthSavings("2026-10", savings, [anOccurrence("ingreso", "2026-10-30")], basis).total,
        ).toBe(750000);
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
