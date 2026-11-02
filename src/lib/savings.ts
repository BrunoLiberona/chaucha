import { monthFigures, type MonthFigures } from "./budget";
import { formatMoney } from "./money";
import { formatYearMonth, shiftYearMonth } from "./transactionTypes";
import type { SavingAmountMode, SavingSchedule, ScheduledOccurrence, YearMonth } from "../types";

export const SAVING_MODE_LABELS: Record<SavingAmountMode, string> = {
    FIXED: "Un monto fijo",
    UNBUDGETED_INCOME: "Lo que no voy a gastar este mes",
    REMAINING_BUDGET: "Lo que no gasté del presupuesto el mes pasado",
    REMAINING_INCOME: "Lo que me sobró del ingreso el mes pasado",
    SURPLUS: "Lo que quedó en la cuenta de origen el mes pasado",
};

/**
 * What each computed mode takes, and when it is best executed, as the form
 * explains it.
 */
export const SAVING_MODE_DESCRIPTIONS: Record<SavingAmountMode, string> = {
    FIXED: "Siempre lo mismo, en la moneda de la cuenta de destino. Prográmalo para cuando tengas la plata, como el día en que te llega el sueldo.",
    UNBUDGETED_INCOME:
        "Tu ingreso del mes menos tu presupuesto: la plata que no tienes pensado gastar. Prográmalo para el día en que te llega el sueldo y apártala apenas llegue. Solo baja si gastas más de lo presupuestado.",
    REMAINING_BUDGET:
        "Lo que presupuestaste el mes anterior y no gastaste. Prográmalo a inicios de mes, cuando el anterior ya cerró.",
    REMAINING_INCOME:
        "Lo que te quedó del ingreso del mes anterior después de lo que gastaste y de lo que ahorraste de él. Prográmalo a inicios de mes, cuando el anterior ya cerró.",
    SURPLUS:
        "El saldo con que la cuenta de origen cerró el mes anterior. Tiene que ser una de tus cuentas de excedentes. Prográmalo a inicios de mes.",
};

/**
 * The month's figures a computed saving is resolved from, in the base
 * currency (MODEL.md § Cifras a nivel mes).
 */
export interface MonthBasis {
    /** What the month's expected income leaves over its budget and the shortfall. */
    unbudgeted: number;
    /** What the month before left available of its budget. */
    budgetBefore: number;
    /** What the month before left of its income, before its own savings. */
    incomeBefore: number;
    /** What each account marked as surplus closed the month before with. */
    surplusOf: Map<string, number>;
}

/**
 * The month's savings (RF6, RF10), in the base currency: what was already
 * set aside, what is still to be, and what each occurrence comes to.
 * `ofMonth` is the part that comes out of the month's own income, fixed or
 * not budgeted; the rest comes from what the month before left.
 */
export interface MonthSavings {
    executed: number;
    pending: number;
    total: number;
    ofMonth: number;
    /** Each executed or pending occurrence of the month, by id. */
    resolved: Map<string, number>;
}

/**
 * Whether a saving's money comes out of the month before the one its
 * occurrence falls in (decision 138).
 */
export function takesMonthBefore(mode: SavingAmountMode): boolean {
    return mode === "REMAINING_BUDGET" || mode === "REMAINING_INCOME" || mode === "SURPLUS";
}

/**
 * Whether two savings count partly the same money, so that saving with both
 * could set it aside twice: what was not spent of the budget stays in the
 * accounts and is left of the income. Savings of the same mode share their
 * money and take it in turns, and two surpluses are two accounts' (decision
 * 140).
 */
export function overlapsWith(
    saving: Pick<SavingSchedule, "amountMode">,
    other: Pick<SavingSchedule, "amountMode">,
): boolean {
    return (
        takesMonthBefore(saving.amountMode) &&
        takesMonthBefore(other.amountMode) &&
        saving.amountMode !== other.amountMode
    );
}

/**
 * The month an occurrence falling in `yearMonth` takes its money from.
 */
export function fundingMonth(mode: SavingAmountMode, yearMonth: YearMonth): YearMonth {
    return takesMonthBefore(mode) ? shiftYearMonth(yearMonth, -1) : yearMonth;
}

/**
 * What the month's savings come to (MODEL.md § Resolución del monto de un
 * ahorro). An occurrence belongs to the month of its due date. They are
 * resolved by `scheduledDate`, so moving one does not change what the others
 * get, each taking off what the ones before it already took from the same
 * money, executed or not (decision 138):
 *
 * - An executed one weighs what it moved, fixed when it was executed.
 * - A fixed one, or one whose amount the user set by hand, weighs its amount;
 *   a computed one edited with 0 is still computed.
 * - One not budgeted takes what the expected income leaves over the budget,
 *   sharing that money with the fixed ones (decision 139).
 * - One of the budget takes what the month before left available.
 * - One of the income takes what the month before left of its income, after
 *   what was executed in it out of its own income.
 * - One of the surplus takes what its source account closed the month before
 *   with, if it is marked as surplus (decision 140).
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
    const live = occurrences.filter(
        (occurrence) =>
            occurrence.savingScheduleId !== null &&
            !occurrence.deletedAt &&
            occurrence.status !== "SKIPPED",
    );
    const ofMonth = live
        .filter((occurrence) => occurrence.date.startsWith(yearMonth))
        .sort(
            (a, b) =>
                a.scheduledDate.localeCompare(b.scheduledDate) ||
                a.createdAt.localeCompare(b.createdAt) ||
                a.id.localeCompare(b.id),
        );

    // What the month before already set aside out of its own income, which
    // is no longer left of it.
    const before = fundingMonth("REMAINING_INCOME", yearMonth);
    const savedBefore = live
        .filter(
            (occurrence) =>
                occurrence.status === "PAID" &&
                occurrence.date.startsWith(before) &&
                poolOf(savingById.get(occurrence.savingScheduleId ?? "")) === "month",
        )
        .reduce((sum, occurrence) => sum + occurrence.baseAmount, 0);

    /**
     * What a computed saving's money comes to before any saving takes from it.
     */
    function available(saving: SavingSchedule): number {
        switch (saving.amountMode) {
            case "REMAINING_BUDGET":
                return basis.budgetBefore;
            case "REMAINING_INCOME":
                return basis.incomeBefore - savedBefore;
            case "SURPLUS":
                return basis.surplusOf.get(saving.sourceAccountId ?? "") ?? 0;
            default:
                return basis.unbudgeted;
        }
    }

    // Each occurrence in calendar order, after what the ones before took
    // from the same money.
    const resolved = new Map<string, number>();
    const taken = new Map<string, number>();
    let executed = 0;
    let pending = 0;
    let fromMonth = 0;
    for (const occurrence of ofMonth) {
        const saving = savingById.get(occurrence.savingScheduleId ?? "");
        const pool = poolOf(saving);
        let value: number;
        if (occurrence.status === "PAID") {
            value = occurrence.baseAmount;
            executed += value;
        } else if (!saving) {
            continue;
        } else {
            value =
                saving.amountMode === "FIXED" || (occurrence.edited && occurrence.amount > 0)
                    ? occurrence.baseAmount
                    : bounded(available(saving) - (taken.get(pool) ?? 0), saving);
            pending += value;
        }
        resolved.set(occurrence.id, value);
        taken.set(pool, (taken.get(pool) ?? 0) + value);
        if (pool === "month") fromMonth += value;
    }

    return { executed, pending, total: executed + pending, ofMonth: fromMonth, resolved };
}

/**
 * Which money a saving takes from: the month's own income, shared by the
 * fixed ones and the one not budgeted, or what the month before left of its
 * budget, of its income, or in one account. One whose saving is gone counts
 * as the month's.
 */
function poolOf(
    saving: Pick<SavingSchedule, "amountMode" | "sourceAccountId"> | undefined,
): string {
    switch (saving?.amountMode) {
        case "REMAINING_BUDGET":
            return "budget";
        case "REMAINING_INCOME":
            return "income";
        case "SURPLUS":
            return `surplus:${saving.sourceAccountId ?? ""}`;
        default:
            return "month";
    }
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
 * The month's savings resolved against its figures and the month before's,
 * as `monthFigures` gives them, which is where every screen takes them from.
 */
export function savingsOfMonth(
    figures: Pick<MonthFigures, "expectedIncome" | "reserved" | "shortfall" | "surplusOf">,
    before: Pick<MonthFigures, "available" | "incomeLeft">,
    yearMonth: YearMonth,
    savings: SavingSchedule[],
    occurrences: ScheduledOccurrence[],
): MonthSavings {
    return monthSavings(yearMonth, savings, occurrences, {
        unbudgeted: figures.expectedIncome - figures.reserved - figures.shortfall,
        budgetBefore: before.available,
        incomeBefore: before.incomeLeft,
        surplusOf: figures.surplusOf,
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
 * figures and the month before's.
 */
export function savingsByMonth(
    months: YearMonth[],
    data: SavingsData,
): Map<YearMonth, MonthSavings> {
    const figuresOf = new Map<YearMonth, MonthFigures>();

    /**
     * A month's figures, worked out once however many months need them.
     */
    function figures(month: YearMonth): MonthFigures {
        const known = figuresOf.get(month);
        if (known) return known;
        const worked = monthFigures(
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
        figuresOf.set(month, worked);
        return worked;
    }

    const byMonth = new Map<YearMonth, MonthSavings>();
    for (const month of new Set(months)) {
        byMonth.set(
            month,
            savingsOfMonth(
                figures(month),
                figures(fundingMonth("REMAINING_BUDGET", month)),
                month,
                data.savings,
                data.occurrences,
            ),
        );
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

/**
 * Which month a computed occurrence falling in `yearMonth` takes its money
 * from, as the screens say it: "Sale de octubre 2026".
 */
export function describeFunding(mode: SavingAmountMode, yearMonth: YearMonth): string {
    return `Sale de ${formatYearMonth(fundingMonth(mode, yearMonth)).toLowerCase()}`;
}
