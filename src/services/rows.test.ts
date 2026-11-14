import { describe, expect, it } from "vitest";
import { REMOTE_TABLES, toLocalRow, toRemoteRow } from "./rows";
import type { SyncedTable } from "../lib/outbox";
import type {
    Account,
    Budget,
    BudgetRule,
    Contact,
    CreditStatement,
    Debt,
    DebtPaymentNotice,
    InstallmentPurchase,
    Notification,
    RecurringSplit,
    RecurringTransaction,
    SavingSchedule,
    ScheduledOccurrence,
    SharedOccurrence,
    SharedSeries,
    Transaction,
    TransactionItem,
    TransactionType,
    Transfer,
    User,
} from "../types";

/**
 * Pins the shape of every synced row, as `sync.test.ts` did for `users`.
 * Postgres ignores a field it does not have instead of failing, so a field
 * renamed on one side would simply never reach the cloud. The expected
 * columns are those of the migrations, without the generated ones and
 * `synced_at`; the rows are typed `Required`, so a field added to the model
 * fails to compile here until it is listed.
 */

interface Rows {
    users: User;
    accounts: Account;
    creditStatements: CreditStatement;
    transactionTypes: TransactionType;
    budgetRules: BudgetRule;
    budgets: Budget;
    contacts: Contact;
    recurringTransactions: RecurringTransaction;
    recurringSplits: RecurringSplit;
    savingSchedules: SavingSchedule;
    installmentPurchases: InstallmentPurchase;
    scheduledOccurrences: ScheduledOccurrence;
    transfers: Transfer;
    transactions: Transaction;
    transactionItems: TransactionItem;
    debts: Debt;
    notifications: Notification;
    debtPaymentNotices: DebtPaymentNotice;
    sharedSeries: SharedSeries;
    sharedOccurrences: SharedOccurrence;
}

const stamps = {
    id: "row-1",
    createdAt: "2026-10-14T12:00:00.000Z",
    updatedAt: "2026-10-14T12:00:00.000Z",
    deletedAt: null,
};

const rows: { [T in SyncedTable]: Required<Rows[T]> } = {
    users: {
        ...stamps,
        uid: "auth-uid",
        name: "Bruno",
        email: "bruno@correo.com",
        baseCurrency: "CLP",
        timezone: "America/Santiago",
    },
    accounts: {
        ...stamps,
        userId: "user-1",
        name: "Visa",
        institution: "Banco de Chile",
        type: "CREDIT_CARD",
        currency: "CLP",
        initialBalance: -300000,
        creditLimit: 1500000,
        statementClosingDay: 25,
        paymentDueDay: 5,
        paymentAccountId: "account-2",
        installmentRelease: null,
        setAsideAccountId: "account-3",
        countsInSurplus: false,
        capitalFactor: 0,
    },
    creditStatements: {
        ...stamps,
        userId: "user-1",
        accountId: "account-1",
        startDate: "2026-09-26",
        endDate: "2026-10-25",
        dueDate: "2026-11-05",
        edited: false,
    },
    transactionTypes: {
        ...stamps,
        userId: "user-1",
        parentId: null,
        name: "Mascotas",
        icon: "🐶",
        color: "#64748b",
        kind: "EXPENSE",
        isSystem: false,
        isImplicit: false,
    },
    budgetRules: { ...stamps, typeId: "type-1", validFrom: "2026-10", amount: 50000 },
    budgets: { ...stamps, typeId: "type-1", year: 2026, month: 10, amount: 0 },
    contacts: {
        ...stamps,
        userId: "user-1",
        linkedUserId: null,
        name: "Ana",
        status: "NONE",
        debtPermission: "NONE",
    },
    recurringTransactions: {
        ...stamps,
        userId: "user-1",
        accountId: "account-1",
        typeId: "type-1",
        name: "Arriendo",
        currency: "CLP",
        amount: 400000,
        recurrence: "MONTHLY",
        startDate: "2026-10-01",
        endDate: null,
        totalRepetitions: 12,
        referenceRate: null,
        status: "ACTIVE",
        isInstallment: true,
    },
    recurringSplits: {
        ...stamps,
        userId: "user-1",
        recurringTransactionId: "recurring-1",
        installmentPurchaseId: null,
        contactId: "contact-1",
        mode: "PERCENT",
        value: 50,
    },
    savingSchedules: {
        ...stamps,
        userId: "user-1",
        accountId: "account-2",
        sourceAccountId: "account-1",
        name: "Vacaciones",
        currency: "CLP",
        recurrence: "MONTHLY",
        startDate: "2026-10-01",
        endDate: null,
        totalRepetitions: null,
        status: "ACTIVE",
        amountMode: "FIXED",
        amount: 50000,
        minAmount: null,
        maxAmount: null,
        referenceRate: null,
    },
    installmentPurchases: {
        ...stamps,
        userId: "user-1",
        accountId: "account-1",
        typeId: "type-1",
        name: "Notebook",
        currency: "CLP",
        amount: 900000,
        installments: 12,
        priorInstallments: 2,
        firstMonth: "2026-08",
        purchaseDate: "2026-07-20",
        cuotaAmount: null,
    },
    scheduledOccurrences: {
        ...stamps,
        userId: "user-1",
        recurringTransactionId: "recurring-1",
        savingScheduleId: null,
        installmentPurchaseId: null,
        scheduledDate: "2026-11-01",
        date: "2026-11-03",
        amount: 400000,
        exchangeRate: 1,
        baseAmount: 400000,
        status: "PENDING",
        edited: true,
    },
    transfers: {
        ...stamps,
        userId: "user-1",
        fromAccountId: "account-1",
        toAccountId: "account-2",
        timestamp: "2026-10-14T15:00:00.000Z",
        exchangeRate: null,
        scheduledOccurrenceId: null,
        statementId: "statement-1",
        setAsideCardId: "account-3",
        setAsideFrom: "2026-10-12",
        setAsideTo: "2026-10-18",
    },
    transactions: {
        ...stamps,
        userId: "user-1",
        accountId: "account-1",
        accountRate: 950,
        name: "Libro",
        timestamp: "2026-10-14T15:00:00.000Z",
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
        fromSavings: false,
    },
    transactionItems: {
        ...stamps,
        userId: "user-1",
        transactionId: "transaction-1",
        typeId: "type-1",
        name: "Libro",
        currency: "USD",
        quantity: 1,
        amount: -20,
        exchangeRate: 950,
        baseAmount: -19000,
        position: 0,
    },
    debts: {
        ...stamps,
        userId: "user-1",
        createdByUserId: "user-1",
        contactId: "contact-1",
        sharedId: null,
        direction: "RECEIVABLE",
        typeId: "type-1",
        name: "Farmacia",
        currency: "CLP",
        amount: 10000,
        paidAmount: 4000,
        exchangeRate: 1,
        baseAmount: 10000,
        paidBaseAmount: 4000,
        status: "PARTIALLY_PAID",
        approvalStatus: "AUTO",
        date: "2026-10-12",
        dueDate: "2026-10-31",
        paidAt: null,
        originId: "item-1",
        originDebtId: null,
        lines: [],
        termsAt: null,
        decisionAt: null,
    },
    notifications: {
        ...stamps,
        userId: "user-1",
        kind: "DEBT_SETTLED",
        contactId: "contact-1",
        name: "Pauly",
        debtId: "debt-1",
        subject: "Asado",
    },
    debtPaymentNotices: {
        ...stamps,
        userId: "user-1",
        debtId: "debt-1",
        sourceId: "payment-of-pauly",
        amount: 3000,
        paidAt: "2026-10-14T12:00:00.000Z",
        transactionId: null,
        dismissedAt: "2026-10-15T09:00:00.000Z",
    },
    sharedSeries: {
        ...stamps,
        userId: "user-1",
        contactId: "contact-1",
        sourceId: "recurrence-of-pauly",
        name: "Spotify",
        currency: "CLP",
        typeId: "type-1",
        exchangeRate: 1,
        approvalStatus: "ACCEPTED",
        decisionAt: null,
        overlapDismissed: false,
    },
    sharedOccurrences: {
        ...stamps,
        userId: "user-1",
        seriesId: "series-1",
        sourceId: "occurrence-of-pauly",
        date: "2026-11-05",
        amount: 3000,
        status: "PENDING",
    },
};

const stampColumns = ["created_at", "deleted_at", "id", "updated_at"];

const columns: Record<string, string[]> = {
    users: ["base_currency", "email", "name", "timezone", "uid"],
    accounts: [
        "capital_factor",
        "counts_in_surplus",
        "credit_limit",
        "currency",
        "initial_balance",
        "institution",
        "name",
        "installment_release",
        "payment_account_id",
        "payment_due_day",
        "set_aside_account_id",
        "statement_closing_day",
        "type",
        "user_id",
    ],
    credit_statements: ["account_id", "due_date", "edited", "end_date", "start_date", "user_id"],
    transaction_types: [
        "color",
        "icon",
        "is_implicit",
        "is_system",
        "kind",
        "name",
        "parent_id",
        "user_id",
    ],
    budget_rules: ["amount", "type_id", "valid_from"],
    budgets: ["amount", "month", "type_id", "year"],
    contacts: ["debt_permission", "linked_user_id", "name", "status", "user_id"],
    recurring_transactions: [
        "account_id",
        "amount",
        "currency",
        "end_date",
        "is_installment",
        "name",
        "recurrence",
        "reference_rate",
        "start_date",
        "status",
        "total_repetitions",
        "type_id",
        "user_id",
    ],
    recurring_splits: [
        "contact_id",
        "installment_purchase_id",
        "mode",
        "recurring_transaction_id",
        "user_id",
        "value",
    ],
    installment_purchases: [
        "account_id",
        "amount",
        "cuota_amount",
        "currency",
        "first_month",
        "installments",
        "name",
        "prior_installments",
        "purchase_date",
        "type_id",
        "user_id",
    ],
    saving_schedules: [
        "account_id",
        "amount",
        "amount_mode",
        "currency",
        "end_date",
        "max_amount",
        "min_amount",
        "name",
        "recurrence",
        "reference_rate",
        "source_account_id",
        "start_date",
        "status",
        "total_repetitions",
        "user_id",
    ],
    scheduled_occurrences: [
        "amount",
        "date",
        "edited",
        "exchange_rate",
        "installment_purchase_id",
        "recurring_transaction_id",
        "saving_schedule_id",
        "scheduled_date",
        "status",
        "user_id",
    ],
    transfers: [
        "exchange_rate",
        "from_account_id",
        "scheduled_occurrence_id",
        "set_aside_card_id",
        "set_aside_from",
        "set_aside_to",
        "statement_id",
        "timestamp",
        "to_account_id",
        "user_id",
    ],
    transactions: [
        "account_id",
        "account_rate",
        "from_savings",
        "name",
        "paid_debt_id",
        "scheduled_occurrence_id",
        "statement_id",
        "timestamp",
        "transfer_id",
        "user_id",
    ],
    transaction_items: [
        "amount",
        "currency",
        "exchange_rate",
        "name",
        "position",
        "quantity",
        "transaction_id",
        "type_id",
        "user_id",
    ],
    debts: [
        "amount",
        "approval_status",
        "contact_id",
        "created_by_user_id",
        "currency",
        "date",
        "decision_at",
        "direction",
        "due_date",
        "exchange_rate",
        "lines",
        "name",
        "origin_debt_id",
        "origin_id",
        "paid_amount",
        "paid_at",
        "shared_id",
        "status",
        "terms_at",
        "type_id",
        "user_id",
    ],
    notifications: ["contact_id", "debt_id", "kind", "name", "subject", "user_id"],
    debt_payment_notices: [
        "amount",
        "debt_id",
        "dismissed_at",
        "paid_at",
        "source_id",
        "transaction_id",
        "user_id",
    ],
    shared_series: [
        "approval_status",
        "contact_id",
        "currency",
        "decision_at",
        "exchange_rate",
        "name",
        "overlap_dismissed",
        "source_id",
        "type_id",
        "user_id",
    ],
    shared_occurrences: ["amount", "date", "series_id", "source_id", "status", "user_id"],
};

describe("toRemoteRow", () => {
    it.each(Object.keys(REMOTE_TABLES) as SyncedTable[])(
        "sends a %s row as exactly the columns of its Postgres table",
        (table) => {
            const remote = toRemoteRow(rows[table]);

            expect(Object.keys(remote).sort()).toEqual(
                [...stampColumns, ...columns[REMOTE_TABLES[table]]].sort(),
            );
        },
    );

    it("keeps the values, and leaves out what Postgres generates", () => {
        expect(toRemoteRow(rows.transactionItems)).toMatchObject({
            transaction_id: "transaction-1",
            exchange_rate: 950,
            amount: -20,
        });
        expect(toRemoteRow(rows.debts)).not.toHaveProperty("paid_base_amount");
    });
});

describe("toLocalRow", () => {
    it.each(Object.keys(REMOTE_TABLES) as SyncedTable[])(
        "brings a %s row back exactly as the replica wrote it",
        (table) => {
            // Postgres answers with its generated columns and `synced_at` too.
            const generated: Record<string, unknown> = {};
            for (const field of ["baseAmount", "paidBaseAmount"]) {
                if (field in rows[table]) {
                    generated[field === "baseAmount" ? "base_amount" : "paid_base_amount"] =
                        rows[table][field as keyof (typeof rows)[typeof table]];
                }
            }
            const remote = {
                ...toRemoteRow(rows[table]),
                ...generated,
                synced_at: "2026-10-14T12:00:01.123456+00:00",
            };

            expect(toLocalRow(remote)).toEqual(rows[table]);
        },
    );

    it("writes instants as the client does, so they compare and sort as text", () => {
        const local = toLocalRow({
            id: "row-1",
            created_at: "2026-10-14T12:00:00+00:00",
            updated_at: "2026-10-14T12:00:00.123456+00:00",
            deleted_at: null,
            timestamp: "2026-10-14T15:00:00-03:00",
            start_date: "2026-10-01",
        });

        expect(local).toEqual({
            id: "row-1",
            createdAt: "2026-10-14T12:00:00.000Z",
            updatedAt: "2026-10-14T12:00:00.123Z",
            deletedAt: null,
            timestamp: "2026-10-14T18:00:00.000Z",
            startDate: "2026-10-01",
        });
    });
});
