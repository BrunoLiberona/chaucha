import type { SyncedTable } from "../lib/outbox";

/**
 * RF12. The Postgres table behind each synced table of the replica.
 */
export const REMOTE_TABLES: Record<SyncedTable, string> = {
    users: "users",
    accounts: "accounts",
    creditStatements: "credit_statements",
    transactionTypes: "transaction_types",
    budgetRules: "budget_rules",
    budgets: "budgets",
    contacts: "contacts",
    recurringTransactions: "recurring_transactions",
    recurringSplits: "recurring_splits",
    savingSchedules: "saving_schedules",
    installmentPurchases: "installment_purchases",
    scheduledOccurrences: "scheduled_occurrences",
    transfers: "transfers",
    transactions: "transactions",
    transactionItems: "transaction_items",
    debts: "debts",
    notifications: "notifications",
    debtPaymentNotices: "debt_payment_notices",
    sharedSeries: "shared_series",
    sharedOccurrences: "shared_occurrences",
};

/**
 * RF12b. Columns of a synced row that another writer owns, so they do not
 * follow the row's `updatedAt` (decision 111). A group with a `stamp` follows
 * its own stamp instead; one without is the server's, and the cloud's value
 * always stands, as the cloud keeps it whatever a device uploads.
 */
export const OWNED_COLUMNS: Partial<
    Record<SyncedTable, { columns: string[]; stamp: string | null }[]>
> = {
    contacts: [{ columns: ["linkedUserId", "status"], stamp: null }],
    // A shared debt (decision 114): who created it and what it mirrors are
    // the server's, its terms the creator's, and its answer the other side's.
    // Neither moves the row's `updatedAt` when the server writes it onto the
    // other side's row.
    debts: [
        { columns: ["createdByUserId", "sharedId"], stamp: null },
        {
            columns: [
                "name",
                "amount",
                "currency",
                "date",
                "dueDate",
                "direction",
                "deletedAt",
                "status",
            ],
            stamp: "termsAt",
        },
        { columns: ["approvalStatus"], stamp: "decisionAt" },
    ],
    // A notice is the server's but for the transaction that records it
    // (decision 118).
    debtPaymentNotices: [
        {
            columns: ["debtId", "sourceId", "amount", "paidAt", "deletedAt", "createdAt"],
            stamp: null,
        },
    ],
    // A shared series is the creator's but for what the user decides of it,
    // and its parts only the server's (decision 119).
    sharedSeries: [
        {
            columns: ["contactId", "sourceId", "name", "currency", "deletedAt", "createdAt"],
            stamp: null,
        },
        { columns: ["approvalStatus", "exchangeRate"], stamp: "decisionAt" },
    ],
    sharedOccurrences: [
        {
            columns: ["seriesId", "sourceId", "date", "amount", "status", "deletedAt", "createdAt"],
            stamp: null,
        },
    ],
};

/**
 * Translates a replica row into its Postgres row: the same fields in
 * snake_case, without the columns Postgres generates. A field the row lacks
 * reaches Postgres as null, as `jsonb_populate_record` reads it.
 *
 * The translation is mechanical on purpose, so a new field cannot be
 * forgotten in a hand-written list. What keeps the replica and Postgres in
 * agreement is the test that pins the columns of every table, since Postgres
 * ignores a field it does not have instead of failing.
 */
export function toRemoteRow(row: object): Record<string, unknown> {
    const generated = new Set(["baseAmount", "paidBaseAmount"]);
    const remote: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(row)) {
        if (generated.has(field)) continue;
        remote[field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)] = value;
    }
    return remote;
}

/**
 * Translates a Postgres row into its replica row: the same fields in
 * camelCase, generated columns included, since the replica stores what
 * Postgres derives, and without `synced_at`, which only the pull reads.
 *
 * Instants come back as the client writes them, `toISOString()` with
 * milliseconds: Postgres answers `+00:00` and microseconds, and the replica
 * compares and sorts them as text.
 */
export function toLocalRow(row: Record<string, unknown>): Record<string, unknown> {
    const instants = new Set(["created_at", "updated_at", "deleted_at", "timestamp", "paid_at"]);
    const local: Record<string, unknown> = {};
    for (const [column, value] of Object.entries(row)) {
        if (column === "synced_at") continue;
        const field = column.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
        local[field] =
            instants.has(column) && typeof value === "string"
                ? new Date(value).toISOString()
                : value;
    }
    return local;
}
