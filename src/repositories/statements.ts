import Dexie from "dexie";
import { parseDay } from "../lib/dates";
import { db } from "../lib/db";
import { derivedId, now } from "../lib/id";
import { cuotaMonth } from "../lib/installments";
import { addDays } from "../lib/recurrence";
import { closingDate, dueAfter, nextMonth } from "../lib/statements";
import { timestampToDay } from "../lib/transactions";
import type { Account, CreditStatement, Transfer } from "../types";

/**
 * The dates of a statement as the user decides them (RF2).
 */
export type StatementInput = Pick<CreditStatement, "startDate" | "endDate" | "dueDate">;

/**
 * The live statements of every card of the user, by card and then by date.
 */
export async function listStatements(userId: string): Promise<CreditStatement[]> {
    const statements = await db.creditStatements.where("userId").equals(userId).toArray();
    return statements
        .filter((statement) => !statement.deletedAt)
        .sort(
            (a, b) =>
                a.accountId.localeCompare(b.accountId) || a.startDate.localeCompare(b.startDate),
        );
}

/**
 * The live transfers of the user that pay a statement, which is what a
 * statement's paid amount is derived from.
 */
export async function listStatementPayments(userId: string): Promise<Transfer[]> {
    const transfers = await db.transfers.where("userId").equals(userId).toArray();
    return transfers.filter((transfer) => transfer.statementId !== null && !transfer.deletedAt);
}

/**
 * The live transfers of the user that set money aside for a card, which a
 * statement's weeks weigh against what it spent (decision 126).
 */
export async function listSetAsides(userId: string): Promise<Transfer[]> {
    const transfers = await db.transfers.where("userId").equals(userId).toArray();
    return transfers.filter((transfer) => transfer.setAsideCardId !== null && !transfer.deletedAt);
}

/**
 * Materializes the statements of every active card with a closing day, from
 * the period of its oldest movement, or of its creation, or of the start of a
 * purchase in installments on it, up to the one open today. It is lazy, like
 * the occurrences (decision 9): it runs whenever the statements are loaded, so
 * a new period appears once the previous closes.
 *
 * Closed periods are never touched. The open one follows the card's closing
 * and payment days unless the user edited its dates, so changing them on the
 * card moves it too.
 */
export async function ensureStatements(userId: string): Promise<void> {
    const tables = [
        db.creditStatements,
        db.accounts,
        db.transactions,
        db.recurringTransactions,
        db.installmentPurchases,
        db.users,
    ];
    await db.transaction("rw", tables, async () => {
        const user = await db.users.get(userId);
        if (!user) return;
        const today = timestampToDay(now(), user.timezone);

        const cards = await db.accounts.where("userId").equals(userId).toArray();
        for (const card of cards) {
            if (card.type !== "CREDIT_CARD" || card.deletedAt) continue;
            if (card.statementClosingDay === null) continue;
            await ensureCard(card, card.statementClosingDay, user.timezone, today);
        }
    });
}

/**
 * Brings one card's statements up to today. Runs inside the caller's
 * transaction.
 */
async function ensureCard(
    card: Account,
    closingDay: number,
    timezone: string,
    today: string,
): Promise<void> {
    const existing = (await statementsOf(card.id)).filter((statement) => !statement.deletedAt);
    const writes: CreditStatement[] = [];

    // The open period follows the card, unless its dates were set by hand.
    const last = existing.at(-1);
    if (last && !last.edited && last.endDate >= today) {
        const previous = existing.at(-2);
        const startDate = previous ? addDays(previous.endDate, 1) : last.startDate;
        const endDate = closingDate(last.endDate.slice(0, 7), closingDay);
        const dueDate = card.paymentDueDay === null ? null : dueAfter(endDate, card.paymentDueDay);
        if (
            endDate >= startDate &&
            (startDate !== last.startDate || endDate !== last.endDate || dueDate !== last.dueDate)
        ) {
            const updated = { ...last, startDate, endDate, dueDate, updatedAt: now() };
            existing[existing.length - 1] = updated;
            writes.push(updated);
        }
    }

    // Where the calendar starts: the period after the last one, or the one
    // holding the card's oldest movement.
    const first = await firstDay(card, timezone);
    let startDate: string;
    let month: string;
    const latest = existing.at(-1);
    if (latest) {
        startDate = addDays(latest.endDate, 1);
        month = latest.endDate.slice(0, 7);
    } else {
        month = first.slice(0, 7);
        if (closingDate(month, closingDay) < first) month = nextMonth(month);
        startDate = addDays(closingDate(previousMonth(month), closingDay), 1);
        month = previousMonth(month);
    }

    // Each period up to the one open today.
    while (startDate <= today) {
        month = nextMonth(month);
        const endDate = closingDate(month, closingDay);
        if (endDate < startDate) continue;
        writes.push(await materialized(card, month, startDate, endDate));
        startDate = addDays(endDate, 1);
    }

    // And back to a movement registered before the first period, each one
    // closing in the latest month whose closing day it reaches.
    let endDate = existing.length > 0 ? addDays(existing[0].startDate, -1) : "";
    while (existing.length > 0 && first <= endDate) {
        month = endDate.slice(0, 7);
        if (closingDate(month, closingDay) > endDate) month = previousMonth(month);
        const start = addDays(closingDate(previousMonth(month), closingDay), 1);
        writes.push(await materialized(card, month, start, endDate));
        endDate = addDays(start, -1);
    }

    await db.creditStatements.bulkPut(writes);
}

/**
 * A period of a card as the closing day proposes it. The id comes from the
 * card and the month it closes in, so two devices create the same row
 * (decision 25), and it is stamped as of its start: any edit made anywhere is
 * newer and wins over a materialization that arrives later. Runs inside the
 * caller's transaction.
 */
async function materialized(
    card: Account,
    month: string,
    startDate: string,
    endDate: string,
): Promise<CreditStatement> {
    const stamp = `${startDate}T00:00:00.000Z`;
    return {
        id: await Dexie.waitFor(derivedId(card.id, "statement", month)),
        userId: card.userId,
        accountId: card.id,
        startDate,
        endDate,
        dueDate: card.paymentDueDay === null ? null : dueAfter(endDate, card.paymentDueDay),
        edited: false,
        createdAt: stamp,
        updatedAt: stamp,
        deletedAt: null,
    };
}

/**
 * Every statement of a card, tombstones included, by date.
 */
async function statementsOf(accountId: string): Promise<CreditStatement[]> {
    const statements = await db.creditStatements.where("accountId").equals(accountId).toArray();
    return statements.sort((a, b) => a.startDate.localeCompare(b.startDate));
}

/**
 * The first day a card has anything on it: its oldest movement, the start of
 * a recurrence marked as a purchase in installments on it, whose first cuotas
 * the bank billed before they were registered here (decision 92), the month
 * of the first cuota of a purchase in installments still to be billed here
 * (decision 98), or the day it was registered if that is earlier than all.
 * Cuotas billed before a purchase was registered need no statement.
 */
async function firstDay(card: Account, timezone: string): Promise<string> {
    const transactions = await db.transactions.where("accountId").equals(card.id).toArray();
    const recurring = await db.recurringTransactions.where("accountId").equals(card.id).toArray();
    const purchases = await db.installmentPurchases.where("accountId").equals(card.id).toArray();
    return [
        ...transactions
            .filter((transaction) => !transaction.deletedAt)
            .map((transaction) => timestampToDay(transaction.timestamp, timezone)),
        ...recurring
            .filter((purchase) => purchase.isInstallment && !purchase.deletedAt)
            .map((purchase) => purchase.startDate),
        ...purchases
            .filter((purchase) => !purchase.deletedAt)
            .map(
                (purchase) =>
                    `${cuotaMonth(purchase.firstMonth, purchase.priorInstallments + 1)}-01`,
            ),
    ].reduce((first, day) => (day < first ? day : first), timestampToDay(card.createdAt, timezone));
}

/**
 * The month before a `YYYY-MM` month.
 */
function previousMonth(yearMonth: string): string {
    return addDays(`${yearMonth}-01`, -1).slice(0, 7);
}

/**
 * Changes the dates of a statement by hand (RF2), which marks it as edited so
 * the card's days no longer move it. Periods stay contiguous: the previous one
 * now ends the day before, and the next one starts the day after.
 */
export async function updateStatement(id: string, input: StatementInput): Promise<void> {
    await db.transaction("rw", [db.creditStatements], async () => {
        const current = await db.creditStatements.get(id);
        if (!current || current.deletedAt) throw new Error("La facturación no existe");

        for (const day of [input.startDate, input.endDate, input.dueDate]) {
            if (day !== null && !isDay(day)) throw new Error("La fecha no es válida");
        }
        if (input.startDate > input.endDate) {
            throw new Error("El período termina antes de empezar");
        }
        if (input.dueDate !== null && input.dueDate < input.endDate) {
            throw new Error("El pago vence antes de que cierre el período");
        }

        // The neighbours, each still at least a day long.
        const siblings = (await statementsOf(current.accountId)).filter(
            (statement) => !statement.deletedAt,
        );
        const at = siblings.findIndex((statement) => statement.id === id);
        const previous = siblings[at - 1] as CreditStatement | undefined;
        const next = siblings[at + 1] as CreditStatement | undefined;
        const previousEnd = addDays(input.startDate, -1);
        const nextStart = addDays(input.endDate, 1);
        if (previous && previousEnd < previous.startDate) {
            throw new Error("El período anterior quedaría vacío");
        }
        if (next && nextStart > next.endDate) {
            throw new Error("El período siguiente quedaría vacío");
        }

        const timestamp = now();
        const writes: CreditStatement[] = [
            { ...current, ...input, edited: true, updatedAt: timestamp },
        ];
        if (previous && previous.endDate !== previousEnd) {
            writes.push({ ...previous, endDate: previousEnd, edited: true, updatedAt: timestamp });
        }
        if (next && next.startDate !== nextStart) {
            writes.push({ ...next, startDate: nextStart, updatedAt: timestamp });
        }
        await db.creditStatements.bulkPut(writes);
    });
}

/**
 * Whether a text is a `YYYY-MM-DD` day that exists.
 */
function isDay(text: string): boolean {
    const [year, month, day] = text.split("-");
    return /^\d{4}-\d{2}-\d{2}$/.test(text) && "value" in parseDay(`${day}/${month}/${year}`);
}

/**
 * Checks the statement a transaction is moved to, or a transfer pays: a live
 * one of the given card. The one it already had stays valid. Runs inside the
 * caller's transaction.
 */
export async function checkStatement(
    statementId: string | null,
    accountId: string | null,
    previous: string | null,
): Promise<void> {
    if (statementId === null || statementId === previous) return;
    const statement = await db.creditStatements.get(statementId);
    if (!statement || statement.deletedAt) throw new Error("La facturación no existe");
    if (statement.accountId !== accountId) {
        throw new Error("La facturación es de otra tarjeta");
    }
}

/**
 * Removes a purged card's statements for good: a statement without its card
 * means nothing (MODEL.md § Borrado lógico y purgado). Whatever pointed at
 * them is left without by the caller. Runs inside the caller's transaction.
 */
export async function purgeStatementsOf(accountId: string): Promise<void> {
    await db.creditStatements.where("accountId").equals(accountId).delete();
}
