import { monthFigures, type MonthFigures } from "./budget";
import { formatMoney } from "./money";
import type { SavingAmountMode, SavingSchedule, ScheduledOccurrence, YearMonth } from "../types";

export const SAVING_MODE_LABELS: Record<SavingAmountMode, string> = {
    FIXED: "Monto fijo",
    REMAINING_BUDGET: "Lo que sobre del presupuesto",
    REMAINING_INCOME: "Lo que sobre del ingreso",
};

/**
 * The month's figures a computed saving is resolved from, in the base
 * currency (MODEL.md § Cifras a nivel mes).
 */
export interface MonthBasis {
    available: number;
    incomeLeft: number;
}

/**
 * The month's savings (RF6, RF10), in the base currency: what was already
 * set aside, what is still to be, and what each occurrence comes to.
 */
export interface MonthSavings {
    executed: number;
    pending: number;
    total: number;
    /** Each executed or pending occurrence of the month, by id. */
    resolved: Map<string, number>;
}

/**
 * What the month's savings come to (MODEL.md § Resolución del monto de un
 * ahorro). An occurrence belongs to the month of its due date. They are
 * resolved by `scheduledDate`, so moving one does not change what the others
 * get, each taking off what the ones before it already took, executed or not:
 *
 * - An executed one weighs what it moved, fixed when it was executed.
 * - A fixed one, or one whose amount the user set by hand, weighs its amount;
 *   a computed one edited with 0 is still computed.
 * - One computed from the budget takes what is left available.
 * - One computed from the income takes what the expected income leaves after
 *   what was spent and is committed, and what the accounts closed the month
 *   before owing (decision 94).
 *
 * A computed amount never goes below zero, stops at `maxAmount`, and is at
 * least `minAmount`, even when nothing is left. Skipped occurrences weigh
 * nothing.
 */
export function monthSavings(
    yearMonth: YearMonth,
    savings: SavingSchedule[],
    occurrences: ScheduledOccurrence[],
    basis: MonthBasis,
): MonthSavings {
    const savingById = new Map(savings.map((saving) => [saving.id, saving]));
    const ofMonth = occurrences
        .filter(
            (occurrence) =>
                occurrence.savingScheduleId !== null &&
                !occurrence.deletedAt &&
                occurrence.status !== "SKIPPED" &&
                occurrence.date.startsWith(yearMonth),
        )
        .sort(
            (a, b) =>
                a.scheduledDate.localeCompare(b.scheduledDate) ||
                a.createdAt.localeCompare(b.createdAt) ||
                a.id.localeCompare(b.id),
        );

    const resolved = new Map<string, number>();
    let executed = 0;
    let pending = 0;
    for (const occurrence of ofMonth) {
        const saving = savingById.get(occurrence.savingScheduleId ?? "");
        if (occurrence.status === "PAID") {
            resolved.set(occurrence.id, occurrence.baseAmount);
            executed += occurrence.baseAmount;
            continue;
        }
        if (!saving) continue;

        const taken = executed + pending;
        const value =
            saving.amountMode === "FIXED" || (occurrence.edited && occurrence.amount > 0)
                ? occurrence.baseAmount
                : bounded(
                      (saving.amountMode === "REMAINING_BUDGET"
                          ? basis.available
                          : basis.incomeLeft) - taken,
                      saving,
                  );
        resolved.set(occurrence.id, value);
        pending += value;
    }

    return { executed, pending, total: executed + pending, resolved };
}

/**
 * A computed amount within the saving's bounds: never below zero, at most
 * the maximum, and at least the minimum.
 */
export function bounded(
    amount: number,
    saving: Pick<SavingSchedule, "minAmount" | "maxAmount">,
): number {
    let value = Math.max(0, amount);
    if (saving.maxAmount !== null) value = Math.min(value, saving.maxAmount);
    if (saving.minAmount !== null) value = Math.max(value, saving.minAmount);
    return value;
}

/**
 * The month's savings resolved against its figures as `monthFigures` gives
 * them, which is where every screen takes them from.
 */
export function savingsOfMonth(
    figures: Pick<MonthFigures, "available" | "incomeLeft">,
    yearMonth: YearMonth,
    savings: SavingSchedule[],
    occurrences: ScheduledOccurrence[],
): MonthSavings {
    return monthSavings(yearMonth, savings, occurrences, {
        available: figures.available,
        incomeLeft: figures.incomeLeft,
    });
}

/**
 * What one occurrence comes to in the saving's own currency: its amount when
 * fixed, set by hand or already executed, or what the month resolves for it
 * otherwise, which is in the base currency, the only one computed savings
 * exist in.
 */
export function occurrenceAmount(
    occurrence: ScheduledOccurrence,
    saving: Pick<SavingSchedule, "amountMode"> | undefined,
    month: MonthSavings,
): number {
    if (
        occurrence.status === "PAID" ||
        saving?.amountMode === "FIXED" ||
        (occurrence.edited && occurrence.amount > 0)
    ) {
        return occurrence.amount;
    }
    return month.resolved.get(occurrence.id) ?? 0;
}

/**
 * What the screens hold that a month's figures are worked out from, as
 * `monthFigures` takes it, plus the savings themselves.
 */
export interface SavingsData {
    types: Parameters<typeof monthFigures>[1];
    rules: Parameters<typeof monthFigures>[2];
    monthBudgets: Parameters<typeof monthFigures>[3];
    transactions: Parameters<typeof monthFigures>[4];
    scheduled: Parameters<typeof monthFigures>[5];
    debts: Parameters<typeof monthFigures>[6];
    accounts: Parameters<typeof monthFigures>[7];
    timezone: string;
    baseCurrency: Parameters<typeof monthFigures>[9];
    savings: SavingSchedule[];
    occurrences: ScheduledOccurrence[];
}

/**
 * The savings of each month asked for, each resolved against that month's
 * figures.
 */
export function savingsByMonth(
    months: YearMonth[],
    data: SavingsData,
): Map<YearMonth, MonthSavings> {
    const byMonth = new Map<YearMonth, MonthSavings>();
    for (const month of new Set(months)) {
        const figures = monthFigures(
            month,
            data.types,
            data.rules,
            data.monthBudgets,
            data.transactions,
            data.scheduled,
            data.debts,
            data.accounts,
            data.timezone,
            data.baseCurrency,
        );
        byMonth.set(month, savingsOfMonth(figures, month, data.savings, data.occurrences));
    }
    return byMonth;
}

/**
 * How much a saving moves, as the list says it: the fixed amount, or what it
 * takes and within which bounds.
 */
export function describeAmount(
    saving: Pick<SavingSchedule, "amountMode" | "amount" | "minAmount" | "maxAmount" | "currency">,
): string {
    if (saving.amountMode === "FIXED") return formatMoney(saving.amount ?? 0, saving.currency);
    const bounds = [
        saving.minAmount !== null ? `mínimo ${formatMoney(saving.minAmount, saving.currency)}` : "",
        saving.maxAmount !== null ? `tope ${formatMoney(saving.maxAmount, saving.currency)}` : "",
    ].filter((bound) => bound !== "");
    return `${SAVING_MODE_LABELS[saving.amountMode]}${bounds.length > 0 ? ` (${bounds.join(", ")})` : ""}`;
}
