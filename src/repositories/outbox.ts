import { db } from "../lib/db";
import { now } from "../lib/id";
import {
    SYNCED_TABLES,
    type DiscardedEdit,
    nextStamp,
    outboxKey,
    type OutboxEntry,
    type SyncedTable,
} from "../lib/outbox";
import type { Entity } from "../types";

/**
 * The rows waiting to be uploaded, in the order they go up. Those the cloud
 * refused are left out unless asked for: retrying them on every sync would
 * only refuse them again until they change.
 */
export async function listPending(includeRefused: boolean): Promise<OutboxEntry[]> {
    const entries = await db.outbox.orderBy("seq").toArray();
    return includeRefused ? entries : entries.filter((entry) => !entry.error);
}

/**
 * Takes uploaded rows off the outbox. A row written again while its upload
 * was in flight has a newer version, and stays to go up again.
 */
export async function settle(entries: OutboxEntry[]): Promise<void> {
    await db.transaction("rw", db.outbox, async () => {
        const current = await db.outbox.bulkGet(entries.map((entry) => entry.key));
        await db.outbox.bulkDelete(
            entries
                .filter((entry, at) => current[at]?.version === entry.version)
                .map((entry) => entry.key),
        );
    });
}

/**
 * Notes why the cloud refused some rows, which keeps them off the next
 * uploads until they change. Same versioning as `settle`.
 */
export async function markRefused(entries: OutboxEntry[], error: string): Promise<void> {
    await db.transaction("rw", db.outbox, async () => {
        const current = await db.outbox.bulkGet(entries.map((entry) => entry.key));
        await db.outbox.bulkPut(
            entries
                .filter((entry, at) => current[at]?.version === entry.version)
                .map((entry) => ({ ...entry, error })),
        );
    });
}

/**
 * Puts the whole replica in the outbox, once per user: what was written
 * before the outbox existed, or before the account did, has to reach the
 * cloud too (RF1, decision 18). Rows already pending keep their entry.
 *
 * They go up in the order they were created, ahead of anything already
 * pending, which may point at them.
 */
export async function enqueueReplica(userId: string): Promise<void> {
    const tables = [...SYNCED_TABLES.map((name) => db.table(name)), db.outbox, db.syncState];
    await db.transaction("rw", tables, async () => {
        if ((await db.syncState.get("enqueuedReplica"))?.value === userId) return;

        // Every row, oldest first; rows created together go in the order of
        // their tables, which is the order their references need.
        const rows: { table: SyncedTable; row: Entity }[] = [];
        for (const table of SYNCED_TABLES) {
            for (const row of await db.table<Entity>(table).toArray()) rows.push({ table, row });
        }
        rows.sort((a, b) => a.row.createdAt.localeCompare(b.row.createdAt));

        // Those not pending yet, numbered to go before the first pending one.
        const pending = new Set(await db.outbox.toCollection().primaryKeys());
        const missing = rows.filter(({ table, row }) => !pending.has(outboxKey(table, row.id)));
        const first = (await db.outbox.orderBy("seq").first())?.seq ?? nextStamp();
        await db.outbox.bulkAdd(
            missing.map(({ table, row }, at) => ({
                key: outboxKey(table, row.id),
                table,
                rowId: row.id,
                op: "put" as const,
                seq: first - missing.length + at,
                version: nextStamp(),
                error: null,
            })),
        );
        await db.syncState.put({ key: "enqueuedReplica", value: userId });
    });
}

/**
 * Records that a user's replica needs no enqueuing: it came from the cloud.
 */
export async function markReplicaEnqueued(userId: string): Promise<void> {
    await db.syncState.put({ key: "enqueuedReplica", value: userId });
}

/**
 * Notes local edits a newer version in the cloud won over, for the user to
 * be told (RF12). Runs inside the caller's transaction when there is one.
 */
export async function recordDiscarded(
    edits: Pick<DiscardedEdit, "table" | "rowId" | "row">[],
    reason: DiscardedEdit["reason"],
): Promise<void> {
    if (edits.length === 0) return;
    const at = now();
    await db.discarded.bulkAdd(edits.map((edit) => ({ ...edit, reason, at, seen: false })));
}
