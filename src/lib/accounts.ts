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
    account: Pick<Account, "id" | "initialBalance">,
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
 * The initial balance that makes an account show `shown` on `day`, which is
 * what the user types instead of it (decision 95): the balance a debit account
 * has, or the credit a card still has available. What the bank shows is
 * linear in the initial balance, so it is what it shows minus what the account
 * would show starting from zero.
 */
export function initialBalanceFor(
    account: Pick<Account, "id" | "creditLimit">,
    shown: number,
    day: string,
    transactions: (Transaction & { items: TransactionItem[] })[],
    recurring: RecurringTransaction[],
    occurrences: ScheduledOccurrence[],
    timezone: string,
): number {
    const fromZero = shownOn(
        { ...account, initialBalance: 0 },
        day,
        transactions,
        recurring,
        occurrences,
        timezone,
    );
    return shown - fromZero;
}

/**
 * What the bank shows for an account on `day` (decision 95): its balance with
 * only the movements dated up to then, and on a credit account the credit
 * still available, held by the purchases in installments started by then.
 */
export function shownOn(
    account: Pick<Account, "id" | "initialBalance" | "creditLimit">,
    day: string,
    transactions: (Transaction & { items: TransactionItem[] })[],
    recurring: RecurringTransaction[],
    occurrences: ScheduledOccurrence[],
    timezone: string,
): number {
    const balance = currentBalance(account, splitAt(account.id, day, transactions, timezone).upTo);
    return (
        availableCredit(
            account,
            balance,
            reservedInstallments(account.id, recurring, occurrences, day),
        ) ?? balance
    );
}

/**
 * The account's live movements, split at the end of `day` where the user
 * lives: those its bank already shows on that day, and those after it, the
 * ones dated in the future among them (decision 95).
 */
export function splitAt(
    accountId: string,
    day: string,
    transactions: (Transaction & { items: TransactionItem[] })[],
    timezone: string,
): {
    upTo: (Transaction & { items: TransactionItem[] })[];
    after: (Transaction & { items: TransactionItem[] })[];
} {
    const own = transactions.filter(
        (transaction) => transaction.accountId === accountId && !transaction.deletedAt,
    );
    const shown = (transaction: Transaction): boolean =>
        timestampToDay(transaction.timestamp, timezone) <= day;
    return { upTo: own.filter(shown), after: own.filter((transaction) => !shown(transaction)) };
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
export function availableCredit(
    account: Pick<Account, "creditLimit">,
    balance: number,
    reserved = 0,
): number | null {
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
 * keeps charging it. With `startedBy`, only the purchases started by that day
 * count, as the bank shows them then (decision 95).
 */
export function reservedInstallments(
    cardId: string,
    recurring: RecurringTransaction[],
    occurrences: ScheduledOccurrence[],
    startedBy = "9999-12-31",
): number {
    let reserved = 0;
    for (const purchase of recurring) {
        if (
            !purchase.isInstallment ||
            purchase.deletedAt ||
            purchase.accountId !== cardId ||
            purchase.startDate > startedBy
        ) {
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
