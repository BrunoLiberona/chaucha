import { transactionTotal } from "./transactions";
import type { Account, AccountType, Transaction, TransactionItem } from "../types";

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
 * whose amounts are already signed from the account's side (decision 30).
 *
 * Items are added as they are: in RF4 they are always in the account's
 * currency. Transactions in another currency arrive with RF11.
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
            (balance, transaction) => balance + transactionTotal(transaction.items),
            account.initialBalance,
        );
}

/**
 * What is still available on a credit account: the limit minus the debt. Null
 * on a debit account, which has no limit.
 */
export function availableCredit(account: Account, balance: number): number | null {
    if (account.creditLimit === null) return null;
    return account.creditLimit + balance;
}
