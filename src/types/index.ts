/**
 * Data model types. The source of truth is MODEL.md.
 *
 * Entities are added as their RF is implemented; today `User` (RF1), `Account`
 * (RF2) and `TransactionType` with its budgets (RF3) exist. The enumerations are
 * complete because they are the shared vocabulary of the whole model.
 */

// Conventions (MODEL.md § Convenciones)

/**
 * Fields carried by every entity.
 *
 * `deletedAt` is a logical delete: a physical one cannot be propagated to a
 * device that was offline when it happened (RF12).
 */
export interface Entity {
    id: string;
    createdAt: string;
    updatedAt: string;
    deletedAt?: string | null;
}

// Enumerations (MODEL.md § Enumeraciones)

export type TypeKind = "EXPENSE" | "INCOME" | "TRANSFER";

export type ConnectionStatus = "NONE" | "PENDING" | "ACCEPTED" | "REJECTED";

export type DebtPermission = "NONE" | "MANUAL_REVIEW" | "AUTOMATIC";

/** RECEIVABLE = owed to the user, PAYABLE = owed by the user. */
export type DebtDirection = "RECEIVABLE" | "PAYABLE";

export type DebtStatus = "OPEN" | "PARTIALLY_PAID" | "PAID" | "CANCELLED";

export type ApprovalStatus = "AUTO" | "PENDING" | "ACCEPTED" | "REJECTED";

export type ScheduleStatus = "ACTIVE" | "PAUSED" | "FINISHED";

export type OccurrenceStatus = "PENDING" | "PAID" | "SKIPPED";

export type SavingAmountMode = "FIXED" | "REMAINING_BUDGET" | "REMAINING_INCOME";

export type SplitMode = "FIXED" | "PERCENT";

export type AccountType = "CHECKING" | "SIGHT" | "SAVINGS" | "CREDIT_CARD" | "CREDIT_LINE";

export type StatementStatus = "OPEN" | "CLOSED" | "PAID";

export type Recurrence = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

/** ISO 4217. Open catalogue: the code is stored, not a closed enum. */
export type Currency = string;

/** A calendar month as `YYYY-MM`, which also sorts chronologically as text. */
export type YearMonth = string;

// Entities

/**
 * RF1. `uid` and `email` are optional (decision 18): the user exists as a local
 * row from first use, well before there is a cloud account to point at.
 *
 * On sign-up this row keeps its `id` and only gets `uid` and `email` filled in.
 * That is what allows migrating local data without reassigning the `userId` of
 * everything already created.
 */
export interface User extends Entity {
    uid?: string | null;
    name: string;
    email?: string | null;
    baseCurrency: Currency;
    timezone: string;
}

/**
 * RF2. Which fields apply depends on `type`:
 *
 * - `initialBalance` applies to every type (decision 21). On a debit account it
 *   is the money in it; on a credit account it is minus what was already used,
 *   so a card registered mid-life starts with its real available credit.
 * - `creditLimit` applies to both credit types.
 * - The statement fields apply only to credit cards (decision 22): a credit line
 *   has no statement to pay, it simply replenishes as it is paid down.
 *
 * The current balance is derived from `initialBalance` plus the account's
 * transactions; it is never stored.
 */
export interface Account extends Entity {
    userId: string;
    name: string;
    institution: string;
    type: AccountType;
    currency: Currency;
    initialBalance: number;
    creditLimit: number | null;
    statementClosingDay: number | null;
    paymentDueDay: number | null;
    paymentAccountId: string | null;
}

/**
 * RF3. The tree is one level deep: a type is either a root or the child of a
 * root, and a child always has its parent's `kind`, since a parent's figures
 * are the sum of its children's.
 *
 * `isSystem` marks the three wildcards, one per `kind` (decision 13): Otros,
 * Otros ingresos and Traspaso. Purging a type reassigns its references to the
 * wildcard of its kind, so a wildcard can never be deleted, nested, or become a
 * parent.
 *
 * `icon` is an emoji, stored as is.
 */
export interface TransactionType extends Entity {
    userId: string;
    parentId: string | null;
    name: string;
    icon: string;
    color: string;
    kind: TypeKind;
    isSystem: boolean;
}

/**
 * RF3. The constant budget of a type, in force from `validFrom` until the next
 * rule (decision 11). Editing the constant inserts a rule for the current month
 * instead of changing an earlier one, so past months keep the budget they had.
 *
 * Always in `User.baseCurrency`.
 */
export interface BudgetRule extends Entity {
    typeId: string;
    validFrom: YearMonth;
    amount: number;
}

/**
 * RF3. The budget of one specific month, which beats the rule in force. No row
 * means "use the constant"; a row with 0 means "nothing this month".
 *
 * Always in `User.baseCurrency`.
 */
export interface Budget extends Entity {
    typeId: string;
    year: number;
    month: number;
    amount: number;
}

/** The user is local-only until there is a cloud account behind it. */
export function isLocalOnly(user: User): boolean {
    return !user.uid;
}
