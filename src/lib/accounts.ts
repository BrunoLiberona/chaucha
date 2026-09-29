import type { Account, AccountType } from "../types";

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
 * Current balance: the initial balance plus the account's transactions.
 * Transactions arrive with RF4; until then the balance is the initial one.
 *
 * On a credit account it is negative, and its magnitude is the debt.
 */
export function currentBalance(account: Account): number {
    return account.initialBalance;
}

/**
 * What is still available on a credit account: the limit minus the debt. Null
 * on a debit account, which has no limit.
 */
export function availableCredit(account: Account): number | null {
    if (account.creditLimit === null) return null;
    return account.creditLimit + currentBalance(account);
}
