import { shortfallBefore, surplusByAccount } from "./accounts";
import { weighs } from "./debts";
import { occurrenceShares } from "./recurrence";
import { isImplicit, leafBudget } from "./transactionTypes";
import { timestampToDay } from "./transactions";
import type {
    Account,
    Budget,
    BudgetRule,
    Currency,
    Debt,
    InstallmentPurchase,
    RecurringSplit,
    RecurringTransaction,
    ScheduledOccurrence,
    SharedOccurrence,
    SharedSeries,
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
    /** The user's own part: what was adjudicated to other people is already out. */
    spent: number;
    /** What the month's movements gave other people, taken out of `spent` (RF9). */
    adjudicated: number;
    /** The part of `adjudicated` not collected yet from debts still open; `spent` ignores it. */
    collectable: number;
    /**
     * Pending occurrences of recurrences (RF7), payable debts due in the month
     * (RF9) and pending cuotas of purchases in installments billed in it (RF13).
     */
    committed: number;
    /** The part of `committed` that is payable debts. */
    committedDebts: number;
    /** The part of `committed` that is cuotas of purchases in installments. */
    committedCuotas: number;
    /** The part of `committed` that is the user's part of what others split with them. */
    committedShared: number;
    available: number;
    /** Spent plus committed beyond the budget, a missing budget counting as zero. */
    over: boolean;
    children: CategoryFigures[];
}

/**
 * How the month's spending is read: only the user's own part (decision 15),
 * or what left their pocket, counting what they paid for others and was not
 * given back yet (decision 124).
 */
export type SpendingView = "own" | "pocket";

/** The month as a whole, with its categories. Totals add up each type once. */
export interface MonthFigures {
    planned: number;
    spent: number;
    adjudicated: number;
    /** The part of `adjudicated` not collected yet from debts still open. */
    collectable: number;
    /** What came in during the month for receivable debts of any month, in no budget. */
    collected: number;
    /** The user's own part of what the month paid with savings, in no budget (decision 163). */
    fromSavings: number;
    committed: number;
    available: number;
    /** Income registered in the month. */
    income: number;
    /** Income still expected from pending occurrences of recurrences (RF7). */
    pendingIncome: number;
    /** What was received plus what is still expected, which does not jump when it arrives. */
    expectedIncome: number;
    /** What the checking and sight accounts closed the month before owing (decision 94). */
    shortfall: number;
    /** What the expected income leaves after what was spent and committed, and the shortfall. */
    incomeLeft: number;
    /** What the accounts marked as surplus closed the month before with (decision 127). */
    surplus: number;
    /** The same, account by account. */
    surplusOf: Map<string, number>;
    /**
     * What the month's budget holds of the income: each category's budget, or
     * what it spent and has committed when that is more (decision 139).
     */
    reserved: number;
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
 * income. So do the pending cuotas of purchases in installments, in the month
 * of their statement (RF13), estimated while their value is not known (decision
 * 99). Paid ones count through their transaction instead, and skipped ones
 * not at all. An expense commits only the user's own part: what its splits
 * give other people is left out (decision 15), so the figure does not change
 * once it is paid and their debts are born (RF9).
 *
 * Debts weigh by their direction (RF9). A payable one still owed commits
 * what is left of it in the month it is due, never below zero when it was
 * overpaid; one without a due date weighs on no month. A receivable one born
 * from an item takes its amount out of what that item spent, in the item's
 * month: cancelled or deleted, only what was collected stays out (decision
 * 50). That is why collecting a receivable debt counts in no budget, though
 * it does move the account's balance; what is still to collect shows apart,
 * as `collectable`. `debts` holds deleted ones too, to recognize their
 * payments.
 *
 * What another user splits with this one weighs the same way once accepted
 * (decision 119): the user's part of each occurrence still to pay commits the
 * month it is due, in the category the user chose for the series, until the
 * occurrence is paid and its debt arrives instead.
 *
 * What the checking and sight accounts closed the previous month owing is paid
 * with this month's income, so it comes off what the income leaves, and so
 * off what a saving can take from it, but off no category (decision 94).
 *
 * What the user paid with money already saved is no month's spending (decision
 * 163): it counts in no category, nor in what the income leaves, and its own
 * part only shows apart, as `fromSavings`. Its adjudicated parts leave with it,
 * so they are not taken out twice; its balance moves like any other.
 *
 * The pocket view adds back to what each type spent what it paid for others
 * and is still to collect, and so to what the month spent and what the income
 * leaves (decision 124). Savings resolve on the own view only.
 */
export function monthFigures(
    yearMonth: YearMonth,
    types: TransactionType[],
    rules: BudgetRule[],
    monthBudgets: Budget[],
    transactions: (Transaction & { items: TransactionItem[] })[],
    scheduled: {
        recurring: RecurringTransaction[];
        purchases?: InstallmentPurchase[];
        occurrences: ScheduledOccurrence[];
        splits: RecurringSplit[];
        shared?: { series: SharedSeries[]; occurrences: SharedOccurrence[] };
    },
    debts: Debt[],
    accounts: Account[],
    timezone: string,
    baseCurrency: Currency,
    view: SpendingView = "own",
): MonthFigures {
    const kindOf = new Map(types.map((type) => [type.id, type.kind]));
    const debtById = new Map(debts.map((debt) => [debt.id, debt]));
    const debtsOfItem = new Map<string, Debt[]>();
    for (const debt of debts) {
        if (debt.originId === null) continue;
        debtsOfItem.set(debt.originId, [...(debtsOfItem.get(debt.originId) ?? []), debt]);
    }

    // What each type spent and received in the month, from live movements
    // that neither are transfer legs nor collect a receivable debt, and what
    // their items gave other people. What collected a receivable debt is only
    // added up apart.
    const spentOf = new Map<string, number>();
    const adjudicatedOf = new Map<string, number>();
    const collectableOf = new Map<string, number>();
    let income = 0;
    let collected = 0;
    let fromSavings = 0;
    for (const transaction of transactions) {
        if (transaction.deletedAt || transaction.transferId !== null) continue;
        if (!timestampToDay(transaction.timestamp, timezone).startsWith(yearMonth)) continue;
        if (
            transaction.paidDebtId !== null &&
            debtById.get(transaction.paidDebtId)?.direction === "RECEIVABLE"
        ) {
            for (const item of transaction.items) {
                if (!item.deletedAt) collected += item.baseAmount;
            }
            continue;
        }

        // What was paid with savings is only added up apart, the user's own
        // part of it: what it gave other people stays theirs.
        if (transaction.fromSavings) {
            for (const item of transaction.items) {
                if (item.deletedAt) continue;
                const kind = kindOf.get(item.typeId);
                if (kind === "EXPENSE") fromSavings -= item.baseAmount;
                else if (kind === "INCOME") income += item.baseAmount;
                for (const debt of debtsOfItem.get(item.id) ?? []) {
                    if (debt.direction !== "RECEIVABLE" || kindOf.get(debt.typeId) !== "EXPENSE") {
                        continue;
                    }
                    if (!weighs(debt)) continue;
                    fromSavings -=
                        debt.deletedAt || debt.status === "CANCELLED"
                            ? debt.paidBaseAmount
                            : debt.baseAmount;
                }
            }
            continue;
        }

        for (const item of transaction.items) {
            if (item.deletedAt) continue;
            const kind = kindOf.get(item.typeId);
            if (kind === "EXPENSE") {
                spentOf.set(item.typeId, (spentOf.get(item.typeId) ?? 0) - item.baseAmount);
            } else if (kind === "INCOME") {
                income += item.baseAmount;
            }

            for (const debt of debtsOfItem.get(item.id) ?? []) {
                if (debt.direction !== "RECEIVABLE" || kindOf.get(debt.typeId) !== "EXPENSE") {
                    continue;
                }
                if (!weighs(debt)) continue;
                const share =
                    debt.deletedAt || debt.status === "CANCELLED"
                        ? debt.paidBaseAmount
                        : debt.baseAmount;
                spentOf.set(debt.typeId, (spentOf.get(debt.typeId) ?? 0) - share);
                adjudicatedOf.set(debt.typeId, (adjudicatedOf.get(debt.typeId) ?? 0) + share);

                // What of it is still owed, only shown: collecting it moves no budget.
                if (
                    !debt.deletedAt &&
                    (debt.status === "OPEN" || debt.status === "PARTIALLY_PAID")
                ) {
                    collectableOf.set(
                        debt.typeId,
                        (collectableOf.get(debt.typeId) ?? 0) +
                            Math.max(0, debt.baseAmount - debt.paidBaseAmount),
                    );
                }
            }
        }
    }

    // What each type owes in the month: the payable debts still open that
    // are due in it, and not pending approval.
    const committedDebtsOf = new Map<string, number>();
    for (const debt of debts) {
        if (debt.deletedAt || debt.direction !== "PAYABLE") continue;
        if (debt.status !== "OPEN" && debt.status !== "PARTIALLY_PAID") continue;
        if (!weighs(debt)) continue;
        if (!debt.dueDate?.startsWith(yearMonth)) continue;
        if (kindOf.get(debt.typeId) !== "EXPENSE") continue;
        committedDebtsOf.set(
            debt.typeId,
            (committedDebtsOf.get(debt.typeId) ?? 0) +
                Math.max(0, debt.baseAmount - debt.paidBaseAmount),
        );
    }

    // What each type has committed in the month, and the income still
    // expected, from the pending occurrences due in it.
    const committedOf = new Map<string, number>();
    const committedCuotasOf = new Map<string, number>();
    let pendingIncome = 0;
    const parentById = new Map<string, { id: string; typeId: string }>(
        [...scheduled.recurring, ...(scheduled.purchases ?? [])].map((parent) => [
            parent.id,
            parent,
        ]),
    );
    for (const occurrence of scheduled.occurrences) {
        if (occurrence.deletedAt || occurrence.status !== "PENDING") continue;
        if (!occurrence.date.startsWith(yearMonth)) continue;
        const recurring = parentById.get(
            occurrence.recurringTransactionId ?? occurrence.installmentPurchaseId ?? "",
        );
        if (!recurring) continue;
        const kind = kindOf.get(recurring.typeId);
        if (kind === "EXPENSE") {
            const splits = scheduled.splits.filter(
                (split) =>
                    (split.recurringTransactionId ?? split.installmentPurchaseId) === recurring.id,
            );
            const shared = occurrenceShares(occurrence, splits).reduce(
                (sum, share) => sum + share.baseAmount,
                0,
            );
            const own = occurrence.baseAmount - shared;
            committedOf.set(recurring.typeId, (committedOf.get(recurring.typeId) ?? 0) + own);
            if (occurrence.installmentPurchaseId !== null) {
                committedCuotasOf.set(
                    recurring.typeId,
                    (committedCuotasOf.get(recurring.typeId) ?? 0) + own,
                );
            }
        } else if (kind === "INCOME") {
            pendingIncome += occurrence.baseAmount;
        }
    }

    // What each type has committed of what other users split with this one,
    // accepted, from the parts still to pay that fall due in the month.
    const committedSharedOf = new Map<string, number>();
    const seriesById = new Map((scheduled.shared?.series ?? []).map((one) => [one.id, one]));
    for (const occurrence of scheduled.shared?.occurrences ?? []) {
        if (occurrence.deletedAt || occurrence.status !== "PENDING") continue;
        if (!occurrence.date.startsWith(yearMonth)) continue;
        const series = seriesById.get(occurrence.seriesId);
        if (!series || series.deletedAt || series.approvalStatus !== "ACCEPTED") continue;
        if (kindOf.get(series.typeId) !== "EXPENSE") continue;
        committedSharedOf.set(
            series.typeId,
            (committedSharedOf.get(series.typeId) ?? 0) + occurrence.amount * series.exchangeRate,
        );
    }

    // Each expense type's own figures. A deleted type keeps its budget up to
    // the month it was deleted in, and not after (decision 37), and a hidden
    // "Otros" keeps what its siblings leave of the general one (decision 165).
    const own = new Map<
        string,
        {
            planned: number | null;
            spent: number;
            adjudicated: number;
            collectable: number;
            committed: number;
            committedDebts: number;
            committedCuotas: number;
            committedShared: number;
        }
    >();
    for (const type of types) {
        if (type.kind !== "EXPENSE") continue;
        const planned = leafBudget(type, yearMonth, types, rules, monthBudgets, timezone);
        const committedDebts = committedDebtsOf.get(type.id) ?? 0;
        const committedShared = committedSharedOf.get(type.id) ?? 0;
        const collectable = collectableOf.get(type.id) ?? 0;
        own.set(type.id, {
            planned,
            spent: (spentOf.get(type.id) ?? 0) + (view === "pocket" ? collectable : 0),
            adjudicated: adjudicatedOf.get(type.id) ?? 0,
            collectable,
            committed: (committedOf.get(type.id) ?? 0) + committedDebts + committedShared,
            committedDebts,
            committedCuotas: committedCuotasOf.get(type.id) ?? 0,
            committedShared,
        });
    }

    // A hidden "Otros" is its parent itself, so its figures count as the
    // parent's own instead of a child's.
    for (const type of types) {
        const mine = own.get(type.id);
        const parent = own.get(type.parentId ?? "");
        if (!isImplicit(type) || !mine || !parent) continue;
        own.set(type.parentId ?? "", {
            planned:
                mine.planned === null && parent.planned === null
                    ? null
                    : (mine.planned ?? 0) + (parent.planned ?? 0),
            spent: mine.spent + parent.spent,
            adjudicated: mine.adjudicated + parent.adjudicated,
            collectable: mine.collectable + parent.collectable,
            committed: mine.committed + parent.committed,
            committedDebts: mine.committedDebts + parent.committedDebts,
            committedCuotas: mine.committedCuotas + parent.committedCuotas,
            committedShared: mine.committedShared + parent.committedShared,
        });
        own.delete(type.id);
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
        const mine = own.get(type.id) ?? {
            planned: null,
            spent: 0,
            adjudicated: 0,
            collectable: 0,
            committed: 0,
            committedDebts: 0,
            committedCuotas: 0,
            committedShared: 0,
        };
        if (
            mine.planned === null &&
            mine.spent === 0 &&
            mine.adjudicated === 0 &&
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
        const adjudicated = children.reduce(
            (sum, child) => sum + child.adjudicated,
            mine.adjudicated,
        );
        const collectable = children.reduce(
            (sum, child) => sum + child.collectable,
            mine.collectable,
        );
        const committed = children.reduce((sum, child) => sum + child.committed, mine.committed);
        const committedDebts = children.reduce(
            (sum, child) => sum + child.committedDebts,
            mine.committedDebts,
        );
        const committedCuotas = children.reduce(
            (sum, child) => sum + child.committedCuotas,
            mine.committedCuotas,
        );
        const committedShared = children.reduce(
            (sum, child) => sum + child.committedShared,
            mine.committedShared,
        );
        return {
            type,
            planned,
            spent,
            adjudicated,
            collectable,
            committed,
            committedDebts,
            committedCuotas,
            committedShared,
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
    let adjudicated = 0;
    let collectable = 0;
    let committed = 0;
    let reserved = 0;
    for (const figures of own.values()) {
        planned += figures.planned ?? 0;
        spent += figures.spent;
        adjudicated += figures.adjudicated;
        collectable += figures.collectable;
        committed += figures.committed;
        reserved += Math.max(figures.planned ?? 0, figures.spent + figures.committed);
    }
    const expectedIncome = income + pendingIncome;
    const shortfall = shortfallBefore(yearMonth, accounts, transactions, timezone, baseCurrency);
    const surplusOf = surplusByAccount(yearMonth, accounts, transactions, timezone, baseCurrency);
    return {
        planned,
        spent,
        adjudicated,
        collectable,
        collected,
        fromSavings,
        committed,
        available: planned - spent - committed,
        income,
        pendingIncome,
        expectedIncome,
        shortfall,
        incomeLeft: expectedIncome - spent - committed - shortfall,
        surplus: [...surplusOf.values()].reduce((sum, amount) => sum + amount, 0),
        surplusOf,
        reserved,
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
