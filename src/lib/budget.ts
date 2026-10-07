import { occurrenceShares } from "./recurrence";
import { plannedBudget } from "./transactionTypes";
import { timestampToDay } from "./transactions";
import type {
    Budget,
    BudgetRule,
    RecurringSplit,
    RecurringTransaction,
    ScheduledOccurrence,
    Transaction,
    TransactionItem,
    TransactionType,
    YearMonth,
} from "../types";

/**
 * The figures of one expense category in a month (MODEL.md § Reglas de
 * cálculo), all in the base currency. A parent's are the sum of its children's.
 */
export interface CategoryFigures {
    type: TransactionType;
    /** Null when neither it nor any child has a budget that month. */
    planned: number | null;
    spent: number;
    /** Pending occurrences of recurrences (RF7); payable debts join with RF9. */
    committed: number;
    available: number;
    /** Spent plus committed beyond the budget, a missing budget counting as zero. */
    over: boolean;
    children: CategoryFigures[];
}

/** The month as a whole, with its categories. Totals add up each type once. */
export interface MonthFigures {
    planned: number;
    spent: number;
    committed: number;
    available: number;
    /** Income registered in the month. */
    income: number;
    /** Income still expected from pending occurrences of recurrences (RF7). */
    pendingIncome: number;
    /** What was received plus what is still expected, which does not jump when it arrives. */
    expectedIncome: number;
    /** What the expected income leaves after what was spent and committed. */
    incomeLeft: number;
    /** Root categories with a budget or movement that month. */
    categories: CategoryFigures[];
}

/**
 * The month's budget against its spending (RF6). Only expense types count:
 * income and transfer kinds stay out, and so do the legs of a transfer even if
 * their category was turned into an expense since. A transaction belongs to
 * the month it falls on in `timezone`, whatever account it was on, deleted or
 * purged included.
 *
 * Each type adds up only its own items and budget, and a parent adds its
 * children on top: items and budgets live on leaves (decisions 1 and 31), so
 * nothing is counted twice.
 *
 * Pending occurrences of recurrences weigh in their month by their due date
 * (RF7): an expense's as committed to its category, an income's as expected
 * income. Paid ones count through their transaction instead, and skipped ones
 * not at all. An expense commits only the user's own part: what its splits
 * give other people is left out (decision 15), so the figure does not change
 * once it is paid and their debts are born (RF9).
 */
export function monthFigures(
    yearMonth: YearMonth,
    types: TransactionType[],
    rules: BudgetRule[],
    monthBudgets: Budget[],
    transactions: (Transaction & { items: TransactionItem[] })[],
    scheduled: {
        recurring: RecurringTransaction[];
        occurrences: ScheduledOccurrence[];
        splits: RecurringSplit[];
    },
    timezone: string,
): MonthFigures {
    // What each type spent and received in the month, from live movements
    // that are not transfer legs.
    const spentOf = new Map<string, number>();
    let income = 0;
    const kindOf = new Map(types.map((type) => [type.id, type.kind]));
    for (const transaction of transactions) {
        if (transaction.deletedAt || transaction.transferId !== null) continue;
        if (!timestampToDay(transaction.timestamp, timezone).startsWith(yearMonth)) continue;
        for (const item of transaction.items) {
            if (item.deletedAt) continue;
            const kind = kindOf.get(item.typeId);
            if (kind === "EXPENSE") {
                spentOf.set(item.typeId, (spentOf.get(item.typeId) ?? 0) - item.baseAmount);
            } else if (kind === "INCOME") {
                income += item.baseAmount;
            }
        }
    }

    // What each type has committed in the month, and the income still
    // expected, from the pending occurrences due in it.
    const committedOf = new Map<string, number>();
    let pendingIncome = 0;
    const recurringById = new Map(
        scheduled.recurring.map((recurring) => [recurring.id, recurring]),
    );
    for (const occurrence of scheduled.occurrences) {
        if (occurrence.deletedAt || occurrence.status !== "PENDING") continue;
        if (!occurrence.date.startsWith(yearMonth)) continue;
        const recurring = recurringById.get(occurrence.recurringTransactionId);
        if (!recurring) continue;
        const kind = kindOf.get(recurring.typeId);
        if (kind === "EXPENSE") {
            const splits = scheduled.splits.filter(
                (split) => split.recurringTransactionId === recurring.id,
            );
            const shared = occurrenceShares(occurrence, splits).reduce(
                (sum, share) => sum + share.baseAmount,
                0,
            );
            committedOf.set(
                recurring.typeId,
                (committedOf.get(recurring.typeId) ?? 0) + occurrence.baseAmount - shared,
            );
        } else if (kind === "INCOME") {
            pendingIncome += occurrence.baseAmount;
        }
    }

    // Each expense type's own figures. A deleted type keeps its budget up to
    // the month it was deleted in, and not after (decision 37).
    const own = new Map<string, { planned: number | null; spent: number; committed: number }>();
    for (const type of types) {
        if (type.kind !== "EXPENSE") continue;
        const deletedIn = type.deletedAt
            ? timestampToDay(type.deletedAt, timezone).slice(0, 7)
            : null;
        const planned =
            deletedIn !== null && deletedIn < yearMonth
                ? null
                : plannedBudget(type.id, yearMonth, rules, monthBudgets);
        own.set(type.id, {
            planned,
            spent: spentOf.get(type.id) ?? 0,
            committed: committedOf.get(type.id) ?? 0,
        });
    }

    /**
     * A type's figures with its children's added, or null when it has
     * nothing that month and neither do they.
     */
    function figuresOf(type: TransactionType): CategoryFigures | null {
        const children = types
            .filter((child) => child.parentId === type.id && own.has(child.id))
            .map(figuresOf)
            .filter((child) => child !== null);
        const mine = own.get(type.id) ?? { planned: null, spent: 0, committed: 0 };
        if (
            mine.planned === null &&
            mine.spent === 0 &&
            mine.committed === 0 &&
            children.length === 0
        ) {
            return null;
        }

        const budgets = [mine.planned, ...children.map((child) => child.planned)];
        const planned = budgets.every((value) => value === null)
            ? null
            : budgets.reduce<number>((sum, value) => sum + (value ?? 0), 0);
        const spent = children.reduce((sum, child) => sum + child.spent, mine.spent);
        const committed = children.reduce((sum, child) => sum + child.committed, mine.committed);
        return {
            type,
            planned,
            spent,
            committed,
            available: (planned ?? 0) - spent - committed,
            over: spent + committed > (planned ?? 0),
            children: children.sort(byLargest),
        };
    }

    const categories = types
        .filter((type) => type.parentId === null && own.has(type.id))
        .map(figuresOf)
        .filter((category) => category !== null)
        .sort(byLargest);

    // The month's totals, each type counted once through its own figures.
    let planned = 0;
    let spent = 0;
    let committed = 0;
    for (const figures of own.values()) {
        planned += figures.planned ?? 0;
        spent += figures.spent;
        committed += figures.committed;
    }
    const expectedIncome = income + pendingIncome;
    return {
        planned,
        spent,
        committed,
        available: planned - spent - committed,
        income,
        pendingIncome,
        expectedIncome,
        incomeLeft: expectedIncome - spent - committed,
        categories,
    };
}

/**
 * Orders categories by how much they spent and have committed, then by
 * budget, then by name, so where the money goes shows first.
 */
function byLargest(a: CategoryFigures, b: CategoryFigures): number {
    return (
        b.spent + b.committed - (a.spent + a.committed) ||
        (b.planned ?? 0) - (a.planned ?? 0) ||
        a.type.name.localeCompare(b.type.name, "es")
    );
}
