import { calendar } from "./recurrence";
import { timestampToDay, transactionTotal } from "./transactions";
import type {
    Account,
    AccountType,
    Currency,
    RecurringTransaction,
    SavingSchedule,
    ScheduledOccurrence,
    Transaction,
    TransactionItem,
    YearMonth,
} from "../types";

/** How each account type is named in the interface. */
export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
    CHECKING: "Cuenta Corriente",
    SIGHT: "Cuenta Vista",
    SAVINGS: "Cuenta de Ahorro",
    CREDIT_CARD: "Tarjeta de Crédito",
    CREDIT_LINE: "Línea de Crédito",
};

/**
 * Credit accounts have a limit instead of money of their own, and their balance
 * is what is owed on it.
 */
export function isCreditType(type: AccountType): boolean {
    return type === "CREDIT_CARD" || type === "CREDIT_LINE";
}

/**
 * Current balance: the initial balance plus the account's live transactions,
 * whose amounts are already signed from the account's side (decision 30). A
 * transaction in another currency counts for what reached the account, at its
 * `accountRate` (decision 55).
 *
 * On a credit account it is negative, and its magnitude is the debt.
 */
export function currentBalance(
    account: Account,
    transactions: (Transaction & { items: TransactionItem[] })[],
): number {
    return transactions
        .filter((transaction) => transaction.accountId === account.id && !transaction.deletedAt)
        .reduce(
            (balance, transaction) =>
                balance + transactionTotal(transaction.items) * (transaction.accountRate ?? 1),
            account.initialBalance,
        );
}

/**
 * What the checking and sight accounts in the base currency closed the month
 * before `yearMonth` owing, as a positive amount: the sum of the balances below
 * zero when it ended in `timezone` (decision 94). It is read from the balances
 * and stores nothing, so money that arrives later, a collected debt among it,
 * lowers it from the month after it arrives.
 *
 * Credit accounts live below zero and savings ones are not spent from; an
 * account in another currency would need a rate for it, and one deleted before
 * the month began is no longer the user's.
 */
export function shortfallBefore(
    yearMonth: YearMonth,
    accounts: Account[],
    transactions: (Transaction & { items: TransactionItem[] })[],
    timezone: string,
    baseCurrency: Currency,
): number {
    const start = `${yearMonth}-01`;
    const before = transactions.filter(
        (transaction) => timestampToDay(transaction.timestamp, timezone) < start,
    );
    return accounts
        .filter(
            (account) =>
                (account.type === "CHECKING" || account.type === "SIGHT") &&
                account.currency === baseCurrency &&
                !(account.deletedAt && timestampToDay(account.deletedAt, timezone) < start),
        )
        .reduce((sum, account) => sum + Math.max(0, -currentBalance(account, before)), 0);
}

/**
 * What is still available on a credit account: the limit minus the debt, and
 * minus what purchases in installments still hold of it (`reserved`). Null on
 * a debit account, which has no limit.
 */
export function availableCredit(account: Account, balance: number, reserved = 0): number | null {
    if (account.creditLimit === null) return null;
    return account.creditLimit + balance - reserved;
}

/**
 * What a card holds for its purchases in installments (decision 92): every
 * cuota still to come, as the bank reserves the whole purchase on day one
 * while the balance only takes each cuota as it is paid. Read from each
 * purchase's calendar, past the 12 months of materialized occurrences: a
 * pending occurrence counts for its own amount, a paid or skipped one for
 * nothing, and a date not materialized yet for the purchase's amount. A
 * deleted purchase holds nothing; a paused one still does, since the bank
 * keeps charging it.
 */
export function reservedInstallments(
    cardId: string,
    recurring: RecurringTransaction[],
    occurrences: ScheduledOccurrence[],
): number {
    let reserved = 0;
    for (const purchase of recurring) {
        if (!purchase.isInstallment || purchase.deletedAt || purchase.accountId !== cardId) {
            continue;
        }

        // Each cuota of its calendar, as far as it goes: it always ends.
        const own = occurrences.filter(
            (occurrence) =>
                occurrence.recurringTransactionId === purchase.id && !occurrence.deletedAt,
        );
        for (const slot of calendar(purchase, "9999-12-31").slots) {
            const occurrence = own.find((candidate) => candidate.scheduledDate === slot);
            if (!occurrence) reserved += purchase.amount;
            else if (occurrence.status === "PENDING") reserved += occurrence.amount;
        }
    }
    return reserved;
}

/**
 * Why an account's currency can no longer change, or null while it still can.
 * Its transactions, recurrences and the savings it receives hold amounts in
 * that currency, and switching it would silently turn them into amounts of
 * another one.
 */
export function currencyLock(
    accountId: string,
    transactions: Pick<Transaction, "accountId" | "deletedAt">[],
    recurring: Pick<RecurringTransaction, "accountId" | "deletedAt">[],
    savings: Pick<SavingSchedule, "accountId" | "deletedAt">[],
): string | null {
    const uses = (row: Pick<Transaction, "accountId" | "deletedAt">): boolean =>
        row.accountId === accountId && !row.deletedAt;

    if (transactions.some(uses)) return "Tiene movimientos registrados";
    if (recurring.some(uses)) return "Tiene transacciones recurrentes";
    if (savings.some(uses)) return "Recibe un ahorro";
    return null;
}
