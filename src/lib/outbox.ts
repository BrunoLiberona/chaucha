import type { DBCore, DBCoreMutateRequest, DBCoreTable, Middleware } from "dexie";

/**
 * RF12. The replica's tables that sync with the cloud, by their Dexie name.
 * Everything else (the outbox itself, the sync bookkeeping) stays on the
 * device.
 */
export const SYNCED_TABLES = [
    "users",
    "accounts",
    "creditStatements",
    "transactionTypes",
    "budgetRules",
    "budgets",
    "contacts",
    "recurringTransactions",
    "recurringSplits",
    "savingSchedules",
    "installmentPurchases",
    "scheduledOccurrences",
    "transfers",
    "transactions",
    "transactionItems",
    "debts",
    "notifications",
    "debtPaymentNotices",
    "sharedSeries",
    "sharedOccurrences",
] as const;

export type SyncedTable = (typeof SYNCED_TABLES)[number];

/**
 * A row with changes the cloud has not received yet (decision 61). There is
 * one per row, not one per write: uploading reads the row as it is now, so
 * three edits made offline go up as one.
 *
 * `seq` orders the upload by the row's first pending write, which keeps a
 * row after the ones it was created pointing at. `version` changes on every
 * write, so a row edited while its upload was in flight stays pending.
 * `put` covers creating, editing and tombstoning; `delete` is a row removed
 * for good, which only purging does. `error` is why the cloud refused it,
 * and keeps it from being retried until it changes again.
 */
export interface OutboxEntry {
    key: string;
    table: SyncedTable;
    rowId: string;
    op: "put" | "delete";
    seq: number;
    version: number;
    error: string | null;
}

/**
 * A local edit the cloud's version won over before it went up, kept for the
 * user to be told (RF12). `row` is the local version that lost, as it was;
 * `reason` says how: the cloud had a newer one when uploading (`stale`) or
 * when pulling (`replaced`), or the row was purged on another device
 * (`purged`). It stays on the device until the user acknowledges it, or the
 * replica is emptied.
 */
export interface DiscardedEdit {
    id?: number;
    table: SyncedTable;
    rowId: string;
    reason: "stale" | "replaced" | "purged";
    row: Record<string, unknown> | null;
    at: string;
}

/** Device-side sync bookkeeping, by name. */
export interface SyncStateEntry {
    key: string;
    value: string;
}

/**
 * Key of a row's outbox entry.
 */
export function outboxKey(table: SyncedTable, rowId: string): string {
    return `${table}:${rowId}`;
}

let lastStamp = 0;

/**
 * Increasing number for `seq` and `version`, unique even within the same
 * millisecond and across reloads.
 */
export function nextStamp(): number {
    lastStamp = Math.max(Date.now() * 1000, lastStamp + 1);
    return lastStamp;
}

/**
 * Dexie middleware that records every write to a synced table in the outbox,
 * inside the same transaction (decision 61). Repositories keep writing as
 * they always did: no write path can forget to enqueue itself, and a write
 * that rolls back takes its entry with it.
 *
 * Read-write transactions on synced tables get the outbox added to their
 * scope, since IndexedDB only lets a transaction touch the stores it opened
 * with. Clearing a whole table is not recorded: it only happens when the
 * replica is emptied, which is never a change for the cloud. Nor are the
 * writes of a schema upgrade, which reshape the replica rather than change
 * it, and run before the outbox exists on a device that predates it.
 *
 * Nor what `fromCloud` says came from the cloud: it is already there.
 *
 * `onWrite` runs after each recorded write, to schedule an upload.
 */
export function outboxMiddleware(
    onWrite: () => void,
    fromCloud: (trans: IDBTransaction) => boolean,
): Middleware<DBCore> {
    const synced = new Set<string>(SYNCED_TABLES);

    return {
        stack: "dbcore",
        name: "outbox",
        create(down) {
            return {
                ...down,
                transaction(stores, mode, options) {
                    const tracks = mode === "readwrite" && stores.some((name) => synced.has(name));
                    const scope =
                        tracks && !stores.includes("outbox") ? [...stores, "outbox"] : stores;
                    return down.transaction(scope, mode, options);
                },
                table(name) {
                    const table = down.table(name);
                    if (!synced.has(name)) return table;
                    return {
                        ...table,
                        async mutate(req) {
                            const result = await table.mutate(req);
                            // The core hands over the IndexedDB transaction itself.
                            const trans = req.trans as unknown as IDBTransaction;
                            const skip = trans.mode === "versionchange" || fromCloud(trans);
                            const rowIds = (skip ? [] : writtenIds(req)).filter(
                                (_, at) => !(at in result.failures),
                            );
                            if (rowIds.length > 0) {
                                await record(
                                    down.table("outbox"),
                                    req,
                                    name as SyncedTable,
                                    rowIds,
                                );
                                onWrite();
                            }
                            return result;
                        },
                    };
                },
            };
        },
    };
}

/**
 * The ids of the rows a write touched, in the order of its request. Every
 * synced table is keyed by `id`.
 */
function writtenIds(req: DBCoreMutateRequest): string[] {
    switch (req.type) {
        case "add":
        case "put":
            return req.values.map((value: { id: string }) => value.id);
        case "delete":
            return req.keys as string[];
        case "deleteRange":
            return [];
    }
}

/**
 * Writes the outbox entries of a write, keeping the `seq` of a row that was
 * already pending and clearing any earlier refusal, since the row changed.
 */
async function record(
    outbox: DBCoreTable,
    req: DBCoreMutateRequest,
    table: SyncedTable,
    rowIds: string[],
): Promise<void> {
    const op = req.type === "delete" ? "delete" : "put";
    const keys = rowIds.map((rowId) => outboxKey(table, rowId));
    const existing = (await outbox.getMany({ trans: req.trans, keys })) as (
        OutboxEntry | undefined
    )[];

    const entries: OutboxEntry[] = rowIds.map((rowId, at) => {
        const version = nextStamp();
        return {
            key: keys[at],
            table,
            rowId,
            op,
            seq: existing[at]?.seq ?? version,
            version,
            error: null,
        };
    });
    await outbox.mutate({ type: "put", trans: req.trans, values: entries });
}
