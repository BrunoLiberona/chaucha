import { addDays, addMonths } from "./recurrence";
import { timestampToDay, transactionTotal } from "./transactions";
import { transferLegs } from "./transfers";
import type {
    CreditStatement,
    ScheduledOccurrence,
    Transaction,
    TransactionItem,
    Transfer,
} from "../types";

/**
 * Days of a statement to set aside for, in the card's currency: a week from
 * Monday to Sunday clipped to its period (decision 126) and to its month
 * (decision 129), or its cuotas, which span the whole period (decision 128).
 *
 * - `spent`: what the card's movements of these days owe, positive for
 *   purchases, with refunds taken from it. For the cuotas, those confirmed
 *   and those still to confirm, which the bank bills anyway.
 * - `setAside`: what reached the set-aside account through the transfers
 *   covering these days, which are `transfers`.
 *
 * What is left to set aside is `spent - setAside`, negative when more was
 * set aside than spent.
 */
export interface SetAsideWeek {
    from: string;
    to: string;
    spent: number;
    setAside: number;
    transfers: Transfer[];
}

/**
 * A statement split for setting it aside: its weeks, and its cuotas apart
 * (decision 128).
 */
export interface SetAsidePlan {
    weeks: SetAsideWeek[];
    cuotas: SetAsideWeek;
}

/**
 * How a statement is set aside. `movements` are the ones it holds, as
 * `statementFigures` gives them; `cuotas` the ids of the occurrences that are
 * cuotas, as `cuotaIds` gives them, and the ones it bills still to confirm,
 * as `pendingCuotas` does; `transfers` the live set-asides of the user, and
 * `transactions` their legs among others.
 *
 * A movement moved by hand into the statement from outside its days counts in
 * the week nearest its day, and a set-aside counts in the week holding the day
 * it starts covering, so one made before the bank moved the closing stays in
 * its week. A set-aside starting outside the period belongs to another one.
 * A movement confirming a cuota, and a set-aside covering more than one week,
 * count in the cuotas instead.
 */
export function setAsidePlan(
    statement: CreditStatement,
    movements: (Transaction & { items: TransactionItem[] })[],
    cuotas: { ids: Set<string>; pending: ScheduledOccurrence[] },
    transfers: Transfer[],
    transactions: (Transaction & { items: TransactionItem[] })[],
    timezone: string,
): SetAsidePlan {
    // The weeks: each one ends on the Sunday after its start, on the last day of
    // its month, or on the closing, whichever comes first, so no set-aside
    // covers two months (decision 129).
    const weeks: SetAsideWeek[] = [];
    for (let from = statement.startDate; from <= statement.endDate;) {
        const monthEnd = addDays(addMonths(`${from.slice(0, 7)}-01`, 1), -1);
        const to = [sundayOf(from), monthEnd, statement.endDate].sort()[0];
        weeks.push({ from, to, spent: 0, setAside: 0, transfers: [] });
        from = addDays(to, 1);
    }
    const plan: SetAsidePlan = {
        weeks,
        cuotas: {
            from: statement.startDate,
            to: statement.endDate,
            spent: cuotas.pending.reduce((sum, occurrence) => sum + occurrence.amount, 0),
            setAside: 0,
            transfers: [],
        },
    };

    /**
     * The week holding a day, or the nearest one for a day outside the period.
     */
    function weekOf(day: string): SetAsideWeek {
        return weeks.find((week) => day <= week.to) ?? weeks[weeks.length - 1];
    }

    // What the card spent, by the day each movement falls on where the user lives.
    for (const movement of movements) {
        const isCuota =
            movement.scheduledOccurrenceId !== null &&
            cuotas.ids.has(movement.scheduledOccurrenceId);
        const days = isCuota ? plan.cuotas : weekOf(timestampToDay(movement.timestamp, timezone));
        days.spent -= transactionTotal(movement.items) * (movement.accountRate ?? 1);
    }

    // What was set aside for this card in this period, as it arrived.
    for (const { transfer, amount } of setAsidesOf(statement, transfers, transactions)) {
        const days = isCuotaSetAside(transfer) ? plan.cuotas : weekOf(transfer.setAsideFrom ?? "");
        days.transfers.push(transfer);
        days.setAside += amount;
    }
    return plan;
}

/**
 * The Sunday ending the week that holds a day.
 */
function sundayOf(day: string): string {
    return addDays(day, (7 - new Date(`${day}T00:00:00Z`).getUTCDay()) % 7);
}

/**
 * The set-asides belonging to a statement, each with what reached the
 * set-aside account through it: those for its card starting in its period.
 */
function setAsidesOf(
    statement: CreditStatement,
    transfers: Transfer[],
    transactions: (Transaction & { items: TransactionItem[] })[],
): { transfer: Transfer; amount: number }[] {
    return transfers
        .filter(
            (transfer) =>
                transfer.setAsideCardId === statement.accountId &&
                transfer.setAsideFrom !== null &&
                statement.startDate <= transfer.setAsideFrom &&
                transfer.setAsideFrom <= statement.endDate,
        )
        .map((transfer) => {
            const pair = transferLegs(
                transactions.filter((transaction) => transaction.transferId === transfer.id),
            );
            return { transfer, amount: pair ? transactionTotal(pair.to.items) : 0 };
        });
}

/**
 * Whether a set-aside is for a statement's cuotas rather than for one of its
 * weeks: the days it covers go past a Sunday, which no week does (decision
 * 128).
 */
export function isCuotaSetAside(transfer: Pick<Transfer, "setAsideFrom" | "setAsideTo">): boolean {
    const { setAsideFrom: from, setAsideTo: to } = transfer;
    return from !== null && to !== null && to > sundayOf(from);
}

/**
 * Everything set aside for a statement, its weeks and its cuotas together.
 */
export function setAsideTotal(
    statement: CreditStatement,
    transfers: Transfer[],
    transactions: (Transaction & { items: TransactionItem[] })[],
): number {
    return setAsidesOf(statement, transfers, transactions).reduce(
        (sum, { amount }) => sum + amount,
        0,
    );
}
