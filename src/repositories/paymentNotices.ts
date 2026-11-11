import { db } from "../lib/db";
import { newId, now } from "../lib/id";
import type { DebtPaymentNotice, Transaction, TransactionItem } from "../types";
import { refreshPaid } from "./debts";
import { writeTables } from "./transactions";

/**
 * RF12b. The payments the other side of a shared debt registered (decision
 * 118): the server writes them on the user's own row of the debt, they count
 * in what was paid, and the user may record one in an account of theirs.
 */

/**
 * Every notice of the user, removed ones included: a transaction that
 * recorded one still has to be told apart from a payment of the user's own.
 */
export async function listPaymentNotices(userId: string): Promise<DebtPaymentNotice[]> {
    const notices = await db.debtPaymentNotices.where("userId").equals(userId).toArray();
    return notices.sort((a, b) => a.paidAt.localeCompare(b.paidAt));
}

/**
 * Records a payment the other side registered in an account of the user's,
 * in the debt's currency: the money entered it on a debt owed to the user,
 * or left it on one the user owes. The transaction pays the debt but never
 * counts by itself, since the notice already does, and the cloud does not
 * tell it back to the other side. Both go up together.
 */
export async function recordPaymentNotice(id: string, accountId: string): Promise<Transaction> {
    return db.transaction("rw", writeTables(), async () => {
        const notice = await db.debtPaymentNotices.get(id);
        if (!notice || notice.deletedAt) throw new Error("Ese pago ya no existe");
        if (notice.transactionId !== null) {
            const recorded = await db.transactions.get(notice.transactionId);
            if (recorded && !recorded.deletedAt) throw new Error("Ese pago ya está anotado");
        }
        const debt = await db.debts.get(notice.debtId);
        if (!debt) throw new Error("La deuda ya no existe");
        const account = await db.accounts.get(accountId);
        if (account?.userId !== notice.userId || account.deletedAt) {
            throw new Error("La cuenta no existe");
        }
        if (account.currency !== debt.currency) {
            throw new Error(`Anótalo en una cuenta en ${debt.currency}`);
        }

        const timestamp = now();
        const transaction: Transaction = {
            id: newId(),
            userId: notice.userId,
            accountId,
            accountRate: null,
            name: debt.name,
            timestamp: notice.paidAt,
            statementId: null,
            paidDebtId: debt.id,
            scheduledOccurrenceId: null,
            transferId: null,
            fromSavings: false,
            createdAt: timestamp,
            updatedAt: timestamp,
            deletedAt: null,
        };
        const amount = (debt.direction === "PAYABLE" ? -1 : 1) * notice.amount;
        const item: TransactionItem = {
            id: newId(),
            userId: notice.userId,
            transactionId: transaction.id,
            typeId: debt.typeId,
            name: debt.name,
            currency: debt.currency,
            quantity: 1,
            amount,
            exchangeRate: debt.exchangeRate,
            baseAmount: amount * debt.exchangeRate,
            position: 0,
            createdAt: timestamp,
            updatedAt: timestamp,
            deletedAt: null,
        };

        await db.transactions.add(transaction);
        await db.transactionItems.add(item);
        await db.debtPaymentNotices.put({
            ...notice,
            transactionId: transaction.id,
            updatedAt: timestamp,
        });
        await refreshPaid(debt.id, timestamp);
        return transaction;
    });
}

/**
 * Sets a notice aside without recording it in an account (decision 145): it
 * stops waiting in the inbox and still counts in what was paid. Also how the
 * user says they saw that the other side deleted one they recorded.
 */
export async function dismissPaymentNotice(id: string): Promise<void> {
    const current = await db.debtPaymentNotices.get(id);
    if (!current || current.dismissedAt) return;

    const timestamp = now();
    await db.debtPaymentNotices.put({ ...current, dismissedAt: timestamp, updatedAt: timestamp });
}
