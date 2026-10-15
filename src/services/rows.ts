import type { SyncedTable } from "../lib/outbox";

/**
 * RF12. The Postgres table behind each synced table of the replica.
 */
export const REMOTE_TABLES: Record<SyncedTable, string> = {
    users: "users",
    accounts: "accounts",
    transactionTypes: "transaction_types",
    budgetRules: "budget_rules",
    budgets: "budgets",
    contacts: "contacts",
    recurringTransactions: "recurring_transactions",
    recurringSplits: "recurring_splits",
    savingSchedules: "saving_schedules",
    scheduledOccurrences: "scheduled_occurrences",
    transfers: "transfers",
    transactions: "transactions",
    transactionItems: "transaction_items",
    debts: "debts",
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
