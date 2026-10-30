import { cuotasOf, heldBy } from "./installments";
import { calendar } from "./recurrence";
import { timestampToDay, transactionTotal } from "./transactions";
import type {
    Account,
    AccountType,
    CreditStatement,
    Currency,
    InstallmentPurchase,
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
    account: Pick<Account, "id" | "creditLimit" | "installmentRelease">,
    shown: number,
    day: string,
    transactions: (Transaction & { items: TransactionItem[] })[],
    statements: CreditStatement[],
    holdings: Holdings,
    timezone: string,
): number {
    const fromZero = shownOn(
        { ...account, initialBalance: 0 },
        day,
        transactions,
        statements,
        holdings,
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
    account: Pick<Account, "id" | "initialBalance" | "creditLimit" | "installmentRelease">,
    day: string,
    transactions: (Transaction & { items: TransactionItem[] })[],
    statements: CreditStatement[],
    holdings: Holdings,
    timezone: string,
): number {
    const balance =
        currentBalance(account, splitAt(account.id, day, transactions, statements, timezone).upTo) +
        forgivenBy(account.id, holdings, day);
    return (
        availableCredit(account, balance, reservedInstallments(account, holdings, day, day)) ??
        balance
    );
}

/**
 * The balance the list of accounts shows on `day`: every movement registered,
 * those dated later included (decision 95), but for the cuotas confirmed for a
 * statement that has not closed yet. The bank bills them at the close, and
 * until then what they pay off of the purchase is still held by it (decision
 * 131). What the bank forgave of a paid statement is no longer owed (decision
 * 134).
 */
export function listedBalance(
    account: Pick<Account, "id" | "initialBalance">,
    transactions: (Transaction & { items: TransactionItem[] })[],
    holdings: Pick<Holdings, "closing" | "forgiven">,
    day: string,
): number {
    const balance = currentBalance(
        account,
        transactions.filter(
            (transaction) =>
                transaction.scheduledOccurrenceId === null ||
                (holdings.closing.get(transaction.scheduledOccurrenceId) ?? day) <= day,
        ),
    );
    return balance + forgivenBy(account.id, holdings, day);
}

/**
 * What the bank forgave of the account's paid statements closed by `day`
 * (decision 134), which the balance no longer owes.
 */
function forgivenBy(accountId: string, holdings: Pick<Holdings, "forgiven">, day: string): number {
    return holdings.forgiven
        .filter((rest) => rest.accountId === accountId && rest.endDate <= day)
        .reduce((sum, rest) => sum + rest.amount, 0);
}

/**
 * The account's live movements, split at the end of `day` where the user
 * lives: those its bank already shows on that day, and those after it, the
 * ones dated in the future among them (decision 95).
 *
 * A movement pinned to a statement that closed by `day` is shown whatever its
 * date (decision 108): a cuota billed there and dated later, so it weighs on
 * the next month's budget, was already charged by the bank.
 */
export function splitAt(
    accountId: string,
    day: string,
    transactions: (Transaction & { items: TransactionItem[] })[],
    statements: CreditStatement[],
    timezone: string,
): {
    upTo: (Transaction & { items: TransactionItem[] })[];
    after: (Transaction & { items: TransactionItem[] })[];
} {
    const own = transactions.filter(
        (transaction) => transaction.accountId === accountId && !transaction.deletedAt,
    );
    const closed = new Set(
        statements
            .filter((statement) => !statement.deletedAt && statement.endDate <= day)
            .map((statement) => statement.id),
    );
    const shown = (transaction: Transaction): boolean =>
        timestampToDay(transaction.timestamp, timezone) <= day ||
        (transaction.statementId !== null && closed.has(transaction.statementId));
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
 * What the accounts the user marked as surplus closed the month before
 * `yearMonth` with, in `timezone` (decision 127). Which accounts is the user's
 * call, not their type's. Like the shortfall it is read from the balances and
 * stores nothing, and it leaves out what would need a rate and what was
 * deleted before the month began. A marked account that closed owing adds
 * nothing: the shortfall already carries it if it is a checking or sight one.
 */
export function surplusBefore(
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
                account.countsInSurplus &&
                account.currency === baseCurrency &&
                !(account.deletedAt && timestampToDay(account.deletedAt, timezone) < start),
        )
        .reduce((sum, account) => sum + Math.max(0, currentBalance(account, before)), 0);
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
 * What the purchases in installments on the user's cards are: those of RF13,
 * and the recurrences marked as one before it (decision 104), with the
 * occurrences of both. `settled` are the confirmed cuotas whose statement was
 * paid in full (`settledCuotas`), and `closing` the day the statement billing
 * each confirmed cuota of RF13 closes (`cuotaClosings`). `forgiven` is what
 * the bank forgave of each paid statement (`forgivenRests`), which is not
 * about installments but weighs on the same credit.
 */
export interface Holdings {
    purchases: InstallmentPurchase[];
    recurring: RecurringTransaction[];
    occurrences: ScheduledOccurrence[];
    settled: ReadonlySet<string>;
    closing: ReadonlyMap<string, string>;
    forgiven: { accountId: string; endDate: string; amount: number }[];
}

/**
 * What a card holds for its purchases in installments: each purchase of RF13
 * as the card frees it (`heldBy`, decision 100), plus the recurrences marked
 * as one before it (decision 104). A deleted purchase holds nothing. With
 * `startedBy`, only the purchases made by that day count, as the bank shows
 * them then (decision 95). With `billedBy`, a cuota confirmed for a statement
 * that closes after that day still holds what it pays off, since the bank has
 * not billed it yet (decision 131).
 *
 * A recurrence holds every cuota still to come (decision 92), read from its
 * calendar past the 12 months of materialized occurrences: a pending
 * occurrence counts for its own amount, a paid or skipped one for nothing,
 * and a date not materialized yet for the recurrence's amount. A paused one
 * still holds, since the bank keeps charging it.
 */
export function reservedInstallments(
    card: Pick<Account, "id" | "installmentRelease">,
    holdings: Holdings,
    startedBy = "9999-12-31",
    billedBy = "9999-12-31",
): number {
    let reserved = 0;
    for (const purchase of holdings.purchases) {
        if (purchase.deletedAt || purchase.accountId !== card.id) continue;
        if (purchase.purchaseDate > startedBy) continue;
        reserved += heldBy(
            purchase,
            cuotasOf(purchase, holdings.occurrences),
            card.installmentRelease ?? "GRADUAL",
            holdings.settled,
            (cuota) =>
                cuota.status === "SKIPPED" ||
                (cuota.status === "PAID" &&
                    (holdings.closing.get(cuota.id) ?? billedBy) <= billedBy),
        );
    }

    for (const purchase of holdings.recurring) {
        if (
            !purchase.isInstallment ||
            purchase.deletedAt ||
            purchase.accountId !== card.id ||
            purchase.startDate > startedBy
        ) {
            continue;
        }

        // Each cuota of its calendar, as far as it goes: it always ends.
        const own = holdings.occurrences.filter(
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
