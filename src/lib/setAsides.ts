import { addDays } from "./recurrence";
import { timestampToDay, transactionTotal } from "./transactions";
import { transferLegs } from "./transfers";
import type { CreditStatement, Transaction, TransactionItem, Transfer } from "../types";

/**
 * One week of a statement, from Monday to Sunday clipped to its period
 * (decision 126), in the card's currency:
 *
 * - `spent`: what the card's movements of these days owe, positive for
 *   purchases, with refunds taken from it.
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
 * The weeks of a statement. `movements` are the ones it holds, as
 * `statementFigures` gives them; `transfers` the live set-asides of the user,
 * and `transactions` their legs among others.
 *
 * A movement moved by hand into the statement from outside its days counts in
 * the week nearest its day, and a set-aside counts in the week holding the day
 * it starts covering, so one made before the bank moved the closing stays in
 * its week. A set-aside starting outside the period belongs to another one.
 */
export function setAsideWeeks(
    statement: CreditStatement,
    movements: (Transaction & { items: TransactionItem[] })[],
    transfers: Transfer[],
    transactions: (Transaction & { items: TransactionItem[] })[],
    timezone: string,
): SetAsideWeek[] {
    // The weeks: each one ends on the Sunday after its start, or on the closing.
    const weeks: SetAsideWeek[] = [];
    for (let from = statement.startDate; from <= statement.endDate;) {
        const weekday = new Date(`${from}T00:00:00Z`).getUTCDay();
        const sunday = addDays(from, (7 - weekday) % 7);
        const to = sunday < statement.endDate ? sunday : statement.endDate;
        weeks.push({ from, to, spent: 0, setAside: 0, transfers: [] });
        from = addDays(to, 1);
    }

    /**
     * The week holding a day, or the nearest one for a day outside the period.
     */
    function weekOf(day: string): SetAsideWeek {
        return weeks.find((week) => day <= week.to) ?? weeks[weeks.length - 1];
    }

    // What the card spent, by the day each movement falls on where the user lives.
    for (const movement of movements) {
        weekOf(timestampToDay(movement.timestamp, timezone)).spent -=
            transactionTotal(movement.items) * (movement.accountRate ?? 1);
    }

    // What was set aside for this card in this period, as it arrived.
    for (const transfer of transfers) {
        const from = transfer.setAsideFrom;
        if (
            transfer.setAsideCardId !== statement.accountId ||
            from === null ||
            from < statement.startDate ||
            from > statement.endDate
        ) {
            continue;
        }
        const pair = transferLegs(
            transactions.filter((transaction) => transaction.transferId === transfer.id),
        );
        const week = weekOf(from);
        week.transfers.push(transfer);
        week.setAside += pair ? transactionTotal(pair.to.items) : 0;
    }
    return weeks;
}
