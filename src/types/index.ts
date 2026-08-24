/**
 * Data model types. The source of truth is MODEL.md.
 *
 * Entities are added as their RF is implemented; today only `User` exists
 * (RF1). The enumerations are complete because they are the shared vocabulary
 * of the whole model.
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

/** The user is local-only until there is a cloud account behind it. */
export function isLocalOnly(user: User): boolean {
    return !user.uid;
}
