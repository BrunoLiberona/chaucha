import Dexie, { type EntityTable } from "dexie";
import {
    outboxMiddleware,
    type DiscardedEdit,
    type OutboxEntry,
    type SyncStateEntry,
} from "./outbox";
import { timestampToDay } from "./transactions";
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
 * Local replica. This is the source of truth the interface works against: every
 * write lands here first and syncs afterwards (RF12), so that everything keeps
 * working offline.
 *
 * Tables are added as their RF is implemented. Each schema change goes in as an
 * additional `.version()`, never by editing the previous one.
 */
class AppDatabase extends Dexie {
    users!: EntityTable<User, "id">;
    accounts!: EntityTable<Account, "id">;
    transactionTypes!: EntityTable<TransactionType, "id">;
    budgetRules!: EntityTable<BudgetRule, "id">;
    budgets!: EntityTable<Budget, "id">;
    transactions!: EntityTable<Transaction, "id">;
    transactionItems!: EntityTable<TransactionItem, "id">;
    transfers!: EntityTable<Transfer, "id">;
    recurringTransactions!: EntityTable<RecurringTransaction, "id">;
    scheduledOccurrences!: EntityTable<ScheduledOccurrence, "id">;
    contacts!: EntityTable<Contact, "id">;
    recurringSplits!: EntityTable<RecurringSplit, "id">;
    debts!: EntityTable<Debt, "id">;
    savingSchedules!: EntityTable<SavingSchedule, "id">;
    creditStatements!: EntityTable<CreditStatement, "id">;
    installmentPurchases!: EntityTable<InstallmentPurchase, "id">;
    notifications!: EntityTable<Notification, "id">;
    debtPaymentNotices!: EntityTable<DebtPaymentNotice, "id">;
    sharedSeries!: EntityTable<SharedSeries, "id">;
    sharedOccurrences!: EntityTable<SharedOccurrence, "id">;
    outbox!: EntityTable<OutboxEntry, "key">;
    syncState!: EntityTable<SyncStateEntry, "key">;
    discarded!: EntityTable<DiscardedEdit, "id">;

    constructor() {
        super("payments-app");

        // Only fields queried or sorted on are indexed; Dexie stores the whole
        // object either way.
        this.version(1).stores({
            users: "id, uid, updatedAt",
        });

        // RF2. `paymentAccountId` is indexed for purging, which has to find the
        // cards that pay from the account being removed.
        this.version(2).stores({
            accounts: "id, userId, paymentAccountId, updatedAt",
        });

        // RF3. `parentId` is indexed to find a type's children, and `typeId` to
        // find a type's budgets, which purging deletes and nesting moves.
        this.version(3).stores({
            transactionTypes: "id, userId, parentId, updatedAt",
            budgetRules: "id, typeId, updatedAt",
            budgets: "id, typeId, updatedAt",
        });

        // RF4. `accountId` is indexed for purging an account, and `typeId` for
        // purging or nesting a type, which move the items that use it.
        this.version(4).stores({
            transactions: "id, userId, accountId, updatedAt",
            transactionItems: "id, userId, transactionId, typeId, updatedAt",
        });

        // RF4. Items gain `position` (decision 33), which is not indexed. Items
        // written before it had no order to recover, so they all start at 0 and
        // fall back to their creation time.
        this.version(5)
            .stores({})
            .upgrade(async (transaction) => {
                await transaction
                    .table<TransactionItem>("transactionItems")
                    .toCollection()
                    .modify((item) => {
                        item.position = 0;
                    });
            });

        // RF5. A transfer's accounts are indexed for purging an account, which
        // leaves the transfer without it, and a transaction's `transferId` to
        // find the two legs of a transfer.
        this.version(6).stores({
            transfers: "id, userId, fromAccountId, toAccountId, updatedAt",
            transactions: "id, userId, accountId, transferId, updatedAt",
        });

        // RF7. A recurrence's account and type are indexed for purging them,
        // its occurrences by recurrence, and a transaction's
        // `scheduledOccurrenceId` to find what paid an occurrence.
        this.version(7).stores({
            recurringTransactions: "id, userId, accountId, typeId, updatedAt",
            scheduledOccurrences: "id, userId, recurringTransactionId, updatedAt",
            transactions: "id, userId, accountId, transferId, scheduledOccurrenceId, updatedAt",
        });

        // RF8. The splits of a recurrence are indexed by recurrence, to read
        // and replace them with it, and by person, to purge a person's.
        this.version(8).stores({
            contacts: "id, userId, updatedAt",
            recurringSplits: "id, userId, recurringTransactionId, contactId, updatedAt",
        });

        // RF9. A debt's person and type are indexed for purging them, its
        // origin to find the debts adjudicated from an item, and the debt it
        // reverses to find its inverse. A transaction's `paidDebtId` finds the
        // payments a debt's paid amount is derived from (decision 17).
        this.version(9).stores({
            debts: "id, userId, contactId, typeId, originId, originDebtId, updatedAt",
            transactions:
                "id, userId, accountId, transferId, scheduledOccurrenceId, paidDebtId, updatedAt",
        });

        // RF10. A saving's two accounts are indexed for deleting and purging
        // them, which pauses it; occurrences by saving, like by recurrence;
        // and a transfer's `scheduledOccurrenceId` to find what executed an
        // occurrence (decision 51). Existing occurrences belong to recurrences
        // and existing transfers executed nothing, which the upgrade writes
        // down so both fields are always there.
        this.version(10)
            .stores({
                savingSchedules: "id, userId, accountId, sourceAccountId, updatedAt",
                scheduledOccurrences:
                    "id, userId, recurringTransactionId, savingScheduleId, updatedAt",
                transfers:
                    "id, userId, fromAccountId, toAccountId, scheduledOccurrenceId, updatedAt",
            })
            .upgrade(async (transaction) => {
                await transaction
                    .table<ScheduledOccurrence>("scheduledOccurrences")
                    .toCollection()
                    .modify((occurrence) => {
                        occurrence.savingScheduleId = null;
                    });
                await transaction
                    .table<Transfer>("transfers")
                    .toCollection()
                    .modify((transfer) => {
                        transfer.scheduledOccurrenceId = null;
                    });
            });

        // RF11. A transaction may be in a currency other than its account's,
        // and `accountRate` converts it to the account's for the balance.
        // Until now every transaction was in its account's currency, which
        // the upgrade writes down as null so the field is always there.
        this.version(11)
            .stores({})
            .upgrade(async (transaction) => {
                await transaction
                    .table<Transaction>("transactions")
                    .toCollection()
                    .modify((row) => {
                        row.accountRate = null;
                    });
            });

        // RF12. Each synced row with changes the cloud has not received has
        // an outbox entry, uploaded in the order of `seq` (decision 61).
        // `syncState` keeps the device's sync bookkeeping by name.
        this.version(12).stores({
            outbox: "key, seq",
            syncState: "key",
        });

        // RF12. The local edits a newer version in the cloud won over, for
        // the user to be told.
        this.version(13).stores({
            discarded: "++id, at",
        });

        // RF2. A card's statements are indexed by card, to materialize and
        // purge them, and the transactions and transfers by the statement
        // they were moved to or pay. No transaction had a statement yet, and
        // no transfer paid one, which the upgrade writes down for transfers
        // so the field is always there.
        this.version(14)
            .stores({
                creditStatements: "id, userId, accountId, updatedAt",
                transactions:
                    "id, userId, accountId, transferId, scheduledOccurrenceId, paidDebtId, statementId, updatedAt",
                transfers:
                    "id, userId, fromAccountId, toAccountId, scheduledOccurrenceId, statementId, updatedAt",
            })
            .upgrade(async (transaction) => {
                await transaction
                    .table<Transfer>("transfers")
                    .toCollection()
                    .modify((transfer) => {
                        transfer.statementId = null;
                    });
            });

        // RF2. A recurrence may be a purchase in installments on a card
        // (decision 92). None was until now, which the upgrade writes down.
        this.version(15)
            .stores({})
            .upgrade(async (transaction) => {
                await transaction
                    .table<RecurringTransaction>("recurringTransactions")
                    .toCollection()
                    .modify((recurring) => {
                        recurring.isInstallment = false;
                    });
            });

        // RF13. Purchases in installments are indexed by card and type, to
        // delete, purge and retype them with those, and their cuotas and
        // splits by purchase, like a recurrence's. Every existing occurrence
        // and split belongs to a recurrence or a saving, and every card frees
        // its credit bit by bit, as the user's banks do (decision 100).
        this.version(16)
            .stores({
                installmentPurchases: "id, userId, accountId, typeId, updatedAt",
                scheduledOccurrences:
                    "id, userId, recurringTransactionId, savingScheduleId, installmentPurchaseId, updatedAt",
                recurringSplits:
                    "id, userId, recurringTransactionId, installmentPurchaseId, contactId, updatedAt",
            })
            .upgrade(async (transaction) => {
                await transaction
                    .table<ScheduledOccurrence>("scheduledOccurrences")
                    .toCollection()
                    .modify((occurrence) => {
                        occurrence.installmentPurchaseId = null;
                    });
                await transaction
                    .table<RecurringSplit>("recurringSplits")
                    .toCollection()
                    .modify((split) => {
                        split.installmentPurchaseId = null;
                    });
                await transaction
                    .table<Account>("accounts")
                    .toCollection()
                    .modify((account) => {
                        account.installmentRelease =
                            account.type === "CREDIT_CARD" ? "GRADUAL" : null;
                    });
            });

        // RF12b. What happened on the other side of a connection, which the
        // server writes and the pull brings (decision 113).
        this.version(17).stores({
            notifications: "id, userId, updatedAt",
        });

        // RF12b. The payments the other side of a shared debt registered, by
        // debt, to derive what was paid, and by the transaction that records
        // one, which never counts by itself (decision 118).
        this.version(18).stores({
            debtPaymentNotices: "id, userId, debtId, transactionId, updatedAt",
        });

        // RF12b. What another user splits with this one, by category to move
        // it when one is purged or nested, and its parts by series
        // (decision 119).
        this.version(19).stores({
            sharedSeries: "id, userId, typeId, updatedAt",
            sharedOccurrences: "id, userId, seriesId, updatedAt",
        });

        // RF2. A card may set money aside in another account, and a transfer
        // may be a set-aside for a card (decision 126), both indexed to let go
        // of a purged account. None was until now, which the upgrade writes
        // down so the fields are always there.
        this.version(20)
            .stores({
                accounts: "id, userId, paymentAccountId, setAsideAccountId, updatedAt",
                transfers:
                    "id, userId, fromAccountId, toAccountId, scheduledOccurrenceId, statementId, setAsideCardId, updatedAt",
            })
            .upgrade(async (transaction) => {
                await transaction
                    .table<Account>("accounts")
                    .toCollection()
                    .modify((account) => {
                        account.setAsideAccountId = null;
                    });
                await transaction
                    .table<Transfer>("transfers")
                    .toCollection()
                    .modify((transfer) => {
                        transfer.setAsideCardId = null;
                        transfer.setAsideFrom = null;
                        transfer.setAsideTo = null;
                    });
            });

        // RF6. The user marks by hand the accounts whose close counts as
        // surplus (decision 127). None is until then; no index, since the
        // summary reads every account anyway.
        this.version(21)
            .stores({})
            .upgrade(async (transaction) => {
                await transaction
                    .table<Account>("accounts")
                    .toCollection()
                    .modify((account) => {
                        account.countsInSurplus = false;
                    });
            });

        // RF13. What the bank holds beyond the estimate of the purchases in
        // installments with interest (decision 136). Nothing until the user
        // types the card's available again.
        this.version(22)
            .stores({})
            .upgrade(async (transaction) => {
                await transaction
                    .table<Account>("accounts")
                    .toCollection()
                    .modify((account) => {
                        account.capitalFactor = 0;
                    });
            });

        // RF9. The day each debt arose, stored so a mirror carries it from
        // the other side (decision 141): that of its transaction for an
        // adjudicated one, and the day it was registered for the rest. A
        // mirror cannot see its creator's transaction, so it forgets when its
        // terms were stamped and takes them, date included, from the cloud;
        // the debts are pulled again from the start for that.
        this.version(23)
            .stores({})
            .upgrade(async (transaction) => {
                const users = await transaction.table<User>("users").toArray();
                const transactions = new Map(
                    (await transaction.table<Transaction>("transactions").toArray()).map((row) => [
                        row.id,
                        row.timestamp,
                    ]),
                );
                const timestampOfItem = new Map(
                    (await transaction.table<TransactionItem>("transactionItems").toArray()).map(
                        (item) => [item.id, transactions.get(item.transactionId)],
                    ),
                );
                await transaction
                    .table<Debt>("debts")
                    .toCollection()
                    .modify((debt) => {
                        const timezone =
                            users.find((user) => user.id === debt.userId)?.timezone ??
                            Intl.DateTimeFormat().resolvedOptions().timeZone;
                        const timestamp =
                            (debt.originId === null
                                ? undefined
                                : timestampOfItem.get(debt.originId)) ?? debt.createdAt;
                        debt.date = timestampToDay(timestamp, timezone);
                        if (debt.userId !== debt.createdByUserId) debt.termsAt = null;
                    });
                await transaction.table<SyncStateEntry>("syncState").delete("pulled:debts");
            });

        // RF6. What the user paid with money already saved stays out of the
        // month's budget (decision 163). Nothing was, until they mark it.
        this.version(24)
            .stores({})
            .upgrade(async (transaction) => {
                await transaction
                    .table<Transaction>("transactions")
                    .toCollection()
                    .modify((row) => {
                        row.fromSavings = false;
                    });
            });

        // RF3. A parent's hidden "Otros" (decision 165). None is hidden until
        // the types load, where the visible "Otros" from before become one.
        this.version(25)
            .stores({})
            .upgrade(async (transaction) => {
                await transaction
                    .table<TransactionType>("transactionTypes")
                    .toCollection()
                    .modify((row) => {
                        row.isImplicit = false;
                    });
            });

        // RF9. What a debt is made of (decision 166). None had a detail.
        this.version(26)
            .stores({})
            .upgrade(async (transaction) => {
                await transaction
                    .table<Debt>("debts")
                    .toCollection()
                    .modify((row) => {
                        row.lines = [];
                    });
            });

        this.use(
            outboxMiddleware(
                () => {
                    for (const listener of writeListeners) listener();
                },
                (trans) => cloudTransactions.has(trans),
            ),
        );
    }
}

const writeListeners = new Set<() => void>();
const cloudTransactions = new WeakSet<IDBTransaction>();

export const db = new AppDatabase();

/**
 * Runs `listener` after every write that leaves something for the cloud, so
 * the upload can be scheduled. Returns the function that stops it.
 */
export function onSyncedWrite(listener: () => void): () => void {
    writeListeners.add(listener);
    return () => {
        writeListeners.delete(listener);
    };
}

/**
 * Writes to the replica what came from the cloud, in one transaction over
 * every table, without putting it in the outbox: sending it back would only
 * lose against itself. Repositories called inside join this transaction, so
 * their writes are left out too.
 */
export async function writeFromCloud<T>(write: () => Promise<T>): Promise<T> {
    return db.transaction("rw", db.tables, async () => {
        const current = Dexie.currentTransaction as unknown as { idbtrans: IDBTransaction };
        cloudTransactions.add(current.idbtrans);
        return write();
    });
}

/**
 * Wipes the local replica. Used on sign-out: cloud data is pulled again on the
 * next sign-in, and leaving it on the device would mix one account's data with
 * the next one's.
 */
export async function clearLocalData(): Promise<void> {
    await db.delete();
    await db.open();
}
