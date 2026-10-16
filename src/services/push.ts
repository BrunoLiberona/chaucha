import { db, writeFromCloud } from "../lib/db";
import { now, setClockOffset } from "../lib/id";
import { outboxKey, type OutboxEntry } from "../lib/outbox";
import { requireSupabase } from "../lib/supabase";
import { listPending, markRefused, recordDiscarded, settle } from "../repositories/outbox";
import { getCurrentUser } from "../repositories/users";
import type { Entity, Transaction } from "../types";
import { isPaidHere, localUnit, replayPurge, type Purge } from "./pull";
import { REMOTE_TABLES, toRemoteRow } from "./rows";

/**
 * RF12. Uploading the outbox through `push_changes` (0013_sync.sql and
 * 0015_conflicts.sql), which writes each batch in a single Postgres
 * transaction and decides conflicts by the client's `updatedAt` (decisions 17
 * and 59).
 */

/** What an upload did. */
export interface PushResult {
    /** Units the cloud received, whether they won or lost against a newer version. */
    pushed: number;
    /** Keys of the units that lost against a newer version in the cloud. */
    stale: string[];
    /** Units the cloud refused, left in the outbox with the reason. */
    refused: number;
    /** Units turned away for a clock too far ahead, stamped again. */
    ahead: number;
    /** Keys of the units a purge done meanwhile left meaningless. */
    purged: string[];
}

/** What `push_changes` answers. `ahead` and `purged` came with 0015. */
interface Answer {
    now: string;
    stale: string[];
    ahead?: string[];
    purged?: string[];
}

type RemoteRow = Record<string, unknown>;

/** A transaction with its whole breakdown, deleted items included. */
interface TransactionUnit {
    transaction: RemoteRow;
    items: RemoteRow[];
}

/**
 * What the cloud decides whole, with the outbox entries it settles. Its key
 * is the one `push_changes` answers with: `table:id` for a plain row,
 * `transaction:id` and `transfer:id` for the aggregates.
 */
type Unit = UnitRows & { root: Root; key: string; entries: OutboxEntry[] };

/** A unit's rows, as Postgres gets them. `size` counts rows, to cut batches. */
type UnitRows = { size: number } & (
    | { kind: "row"; table: string; row: RemoteRow }
    | { kind: "transaction"; unit: TransactionUnit }
    | { kind: "transfer"; transfer: RemoteRow; legs: TransactionUnit[] }
    | { kind: "delete"; table: string; id: string }
);

/** The batch `push_changes` receives. */
interface Changes {
    rows: Record<string, RemoteRow[]>;
    transactions: TransactionUnit[];
    transfers: { transfer: RemoteRow; legs: TransactionUnit[] }[];
    deletes: { table: string; id: string }[];
}

/**
 * Uploads what is pending, in batches. A refused unit does not hold back the
 * rest: the batch is retried unit by unit, and only the refused ones stay,
 * with the reason, until they change (or `retryRefused` asks for them).
 *
 * What the cloud turns away for a clock too far ahead of its own is stamped
 * again with the offset estimated from its answer, and goes up once more in
 * the same turn: by then the offset is known, so once is enough.
 *
 * Throws when the cloud cannot be reached, leaving everything pending for
 * the next attempt.
 */
export async function pushPending(retryRefused = false): Promise<PushResult> {
    const result: PushResult = { pushed: 0, stale: [], refused: 0, ahead: 0, purged: [] };

    // Only a user with an account has a cloud to upload to; a local one keeps
    // its outbox until it signs up.
    const user = await getCurrentUser();
    if (!user?.uid) return result;

    for (let attempt = 0; attempt < 2; attempt += 1) {
        const restamped = await pushBatches(retryRefused && attempt === 0, result);
        if (!restamped) break;
    }
    return result;
}

/**
 * One pass over the outbox, adding to `result`. True when something was
 * stamped again and has to go up once more.
 */
async function pushBatches(retryRefused: boolean, result: PushResult): Promise<boolean> {
    let restamped = false;

    // Each pending row, grouped into the units the cloud decides whole.
    const units = await buildUnits(await listPending(retryRefused));

    // In batches, so the first upload of a long-used replica is not one
    // enormous request.
    for (const batch of batches(units)) {
        try {
            const answer = await send(batch);
            result.pushed += batch.length;
            restamped = (await receive(batch, answer, result)) || restamped;
            continue;
        } catch (error) {
            if (!isRefusal(error)) throw error;
        }

        // Something in the batch was refused: find out what, one unit at a
        // time, in the same order, so what a unit points at goes up first.
        for (const unit of batch) {
            try {
                const answer = await send([unit]);
                result.pushed += 1;
                restamped = (await receive([unit], answer, result)) || restamped;
            } catch (error) {
                if (!isRefusal(error)) throw error;
                result.refused += 1;
                await markRefused(unit.entries, error.message);
            }
        }
    }
    return restamped;
}

/**
 * Settles a batch by what the cloud answered. What lost against a newer
 * version, or was left meaningless by a purge done meanwhile, is noted as
 * discarded for the user to be told; the purged rows go from here too. What
 * came too far ahead is stamped again, which keeps it pending. True when
 * something was.
 */
async function receive(batch: Unit[], answer: Answer, result: PushResult): Promise<boolean> {
    const stale = new Set(answer.stale);
    const ahead = new Set(answer.ahead ?? []);
    const purged = new Set(answer.purged ?? []);
    result.stale.push(...answer.stale);
    result.purged.push(...purged);
    result.ahead += ahead.size;

    // The local edits that lost, as they are here, unless they changed again
    // while going up: that newer edit still goes up. Paying an occurrence is
    // never lost while its payment exists.
    for (const unit of batch) {
        const reason = stale.has(unit.key) ? "stale" : purged.has(unit.key) ? "purged" : null;
        if (!reason) continue;
        const current = await db.outbox.bulkGet(unit.entries.map((entry) => entry.key));
        const lost = [];
        for (const [at, entry] of unit.entries.entries()) {
            if (entry.op !== "put" || current[at]?.version !== entry.version) continue;
            const row = (await db.table(entry.table).get(entry.rowId)) as
                Record<string, unknown> | undefined;
            if (!isPaidHere(entry.table, row)) {
                lost.push({ table: entry.table, rowId: entry.rowId, row: row ?? null });
            }
        }
        await recordDiscarded(lost, reason);
    }

    // Stamped again before settling, so the new version stays pending.
    for (const unit of batch) {
        if (ahead.has(unit.key)) await restamp(unit.root);
    }
    await settle(batch.flatMap((unit) => unit.entries));

    // What a purge left meaningless goes here as it went in the cloud.
    await writeFromCloud(async () => {
        for (const unit of batch) {
            if (purged.has(unit.key) && unit.root.kind === "row") await dropPurged(unit.root);
        }
    });
    return ahead.size > 0;
}

/**
 * Stamps a unit's rows again with the corrected clock, those stamped later
 * than it says it is now. A tombstone made in that same moment moves with
 * them.
 */
async function restamp(root: Root): Promise<void> {
    const tables =
        root.kind === "row"
            ? [db.table(root.table)]
            : [db.transfers, db.transactions, db.transactionItems];
    await db.transaction("rw", tables, async () => {
        const stamp = now();
        const rows =
            root.kind === "row"
                ? [{ table: root.table, row: await db.table<Entity>(root.table).get(root.id) }]
                : await localUnit(`${root.kind}:${root.id}`);
        for (const { table, row } of rows) {
            if (!row || Date.parse(row.updatedAt) <= Date.parse(stamp)) continue;
            await db.table<Entity>(table).put({
                ...row,
                updatedAt: stamp,
                deletedAt: row.deletedAt === row.updatedAt ? stamp : row.deletedAt,
            });
        }
    });
}

/**
 * Removes here a row the cloud did not take because of a purge: the purged
 * row itself, purged here with the same rules, or a budget or a split that
 * means nothing without what was purged. Runs inside `writeFromCloud`.
 */
async function dropPurged(root: Extract<Root, { kind: "row" }>): Promise<void> {
    const purgeable = ["accounts", "transactionTypes", "contacts"];
    if (purgeable.includes(root.table)) {
        const purge = { table_name: REMOTE_TABLES[root.table], row_id: root.id };
        await replayPurge(purge as Purge);
        return;
    }
    await db.table(root.table).delete(root.id);
    await db.outbox.delete(outboxKey(root.table, root.id));
}

/**
 * Groups outbox entries into units, in the order of their first entry, read
 * as the rows are now. An item or a leg goes up inside its transaction or
 * transfer, never alone.
 */
async function buildUnits(entries: OutboxEntry[]): Promise<Unit[]> {
    const grouped = new Map<string, { root: Root; entries: OutboxEntry[] }>();
    const vanished: OutboxEntry[] = [];

    for (const entry of entries) {
        const root = await rootOf(entry);
        if (root === "skip") continue;
        if (root === "vanished") {
            vanished.push(entry);
            continue;
        }
        const key = keyOf(root);
        const group = grouped.get(key) ?? { root, entries: [] };
        group.entries.push(entry);
        grouped.set(key, group);
    }

    // A row that is no longer there was replaced by a full reload of the
    // replica; there is nothing left of it to upload.
    if (vanished.length > 0) await settle(vanished);

    const units: Unit[] = [];
    for (const [key, { root, entries: covered }] of grouped) {
        units.push({ ...(await load(root)), root, key, entries: covered });
    }
    return units;
}

/** What a unit is built from, before reading its rows. */
type Root =
    | { kind: "row"; table: OutboxEntry["table"]; id: string }
    | { kind: "transaction"; id: string }
    | { kind: "transfer"; id: string }
    | { kind: "delete"; table: OutboxEntry["table"]; id: string };

/**
 * The unit an entry belongs to. `skip` leaves it pending: a user row without
 * an account cannot go up yet.
 */
async function rootOf(entry: OutboxEntry): Promise<Root | "skip" | "vanished"> {
    if (entry.op === "delete") return { kind: "delete", table: entry.table, id: entry.rowId };

    switch (entry.table) {
        case "transactionItems": {
            const item = await db.transactionItems.get(entry.rowId);
            if (!item) return "vanished";
            return aggregateOf(await db.transactions.get(item.transactionId));
        }
        case "transactions":
            return aggregateOf(await db.transactions.get(entry.rowId));
        case "transfers":
            return { kind: "transfer", id: entry.rowId };
        case "users": {
            const user = await db.users.get(entry.rowId);
            if (!user) return "vanished";
            return user.uid ? { kind: "row", table: "users", id: user.id } : "skip";
        }
        default:
            return (await db.table<Entity>(entry.table).get(entry.rowId))
                ? { kind: "row", table: entry.table, id: entry.rowId }
                : "vanished";
    }
}

/**
 * A transaction goes up with its transfer when it is a leg of one, and on its
 * own otherwise.
 */
function aggregateOf(transaction: Transaction | undefined): Root | "vanished" {
    if (!transaction) return "vanished";
    return transaction.transferId
        ? { kind: "transfer", id: transaction.transferId }
        : { kind: "transaction", id: transaction.id };
}

/**
 * The key `push_changes` answers with for a unit.
 */
function keyOf(root: Root): string {
    switch (root.kind) {
        case "row":
            return `${REMOTE_TABLES[root.table]}:${root.id}`;
        case "delete":
            return `delete:${REMOTE_TABLES[root.table]}:${root.id}`;
        default:
            return `${root.kind}:${root.id}`;
    }
}

/**
 * Reads a unit's rows and translates them for Postgres.
 */
async function load(root: Root): Promise<UnitRows> {
    switch (root.kind) {
        case "row": {
            const row = await db.table<Entity>(root.table).get(root.id);
            return {
                kind: "row",
                table: REMOTE_TABLES[root.table],
                row: toRemoteRow(row ?? {}),
                size: 1,
            };
        }
        case "delete":
            return { kind: "delete", table: REMOTE_TABLES[root.table], id: root.id, size: 1 };
        case "transaction": {
            const transaction = await db.transactions.get(root.id);
            const unit = await withItems(transaction ?? {});
            return { kind: "transaction", unit, size: 1 + unit.items.length };
        }
        case "transfer": {
            const transfer = await db.transfers.get(root.id);
            const legs = await Promise.all(
                (await db.transactions.where("transferId").equals(root.id).toArray()).map(
                    withItems,
                ),
            );
            return {
                kind: "transfer",
                transfer: toRemoteRow(transfer ?? {}),
                legs,
                size: 1 + legs.reduce((sum, leg) => sum + 1 + leg.items.length, 0),
            };
        }
    }
}

/**
 * A transaction with all its items, deleted ones included, so the cloud ends
 * up with exactly this breakdown.
 */
async function withItems(transaction: Partial<Transaction>): Promise<TransactionUnit> {
    const items = transaction.id
        ? await db.transactionItems.where("transactionId").equals(transaction.id).toArray()
        : [];
    return { transaction: toRemoteRow(transaction), items: items.map(toRemoteRow) };
}

/**
 * Cuts the units into batches of about 500 rows, never splitting a unit.
 */
function batches(units: Unit[]): Unit[][] {
    const limit = 500;
    const result: Unit[][] = [];
    let current: Unit[] = [];
    let size = 0;
    for (const unit of units) {
        if (current.length > 0 && size + unit.size > limit) {
            result.push(current);
            current = [];
            size = 0;
        }
        current.push(unit);
        size += unit.size;
    }
    if (current.length > 0) result.push(current);
    return result;
}

/**
 * Sends a batch, returning what the cloud answered, and notes the server's
 * time it came with.
 */
async function send(batch: Unit[]): Promise<Answer> {
    const sentAt = Date.now();
    // Without generated database types the answer is `any`; this is where it
    // gets its shape back.
    const response = await requireSupabase().rpc("push_changes", { changes: toChanges(batch) });
    if (response.error) throw response.error;
    const answer = response.data as Answer;
    await noteServerTime(answer, sentAt, Date.now());
    return answer;
}

/**
 * Estimates how far this device's clock is from the server's, taking the
 * server's time as that of the middle of the request. Only once the server
 * turned something away as too far ahead does the estimate start correcting
 * `now`, and from then on each answer refines it: a clock a little off, which
 * the server takes, would otherwise start stamping a few minutes earlier, and
 * its own last edit of a row would beat the next one.
 */
async function noteServerTime(answer: Answer, sentAt: number, receivedAt: number): Promise<void> {
    const server = Date.parse(answer.now);
    if (Number.isNaN(server)) return;
    const correcting = (await db.syncState.get("clockOffset")) !== undefined;
    if (!correcting && (answer.ahead ?? []).length === 0) return;

    const offset = Math.round(server - (sentAt + receivedAt) / 2);
    await db.syncState.put({ key: "clockOffset", value: String(offset) });
    setClockOffset(offset);
}

/**
 * Brings back the clock correction this device had estimated, or clears it
 * when there is none, as after signing out.
 */
export async function restoreClockOffset(): Promise<void> {
    setClockOffset(Number((await db.syncState.get("clockOffset"))?.value ?? 0));
}

/**
 * Lays a batch out as `push_changes` expects it.
 */
function toChanges(batch: Unit[]): Changes {
    const changes: Changes = { rows: {}, transactions: [], transfers: [], deletes: [] };
    for (const unit of batch) {
        switch (unit.kind) {
            case "row":
                (changes.rows[unit.table] ??= []).push(unit.row);
                break;
            case "transaction":
                changes.transactions.push(unit.unit);
                break;
            case "transfer":
                changes.transfers.push({ transfer: unit.transfer, legs: unit.legs });
                break;
            case "delete":
                changes.deletes.push({ table: unit.table, id: unit.id });
                break;
        }
    }

    // The keys a table has onto itself are checked row by row, so a row goes
    // after the one it points at when both go up together.
    const selfReferences = {
        accounts: "payment_account_id",
        transaction_types: "parent_id",
        debts: "origin_debt_id",
    };
    for (const [table, field] of Object.entries(selfReferences)) {
        const rows = changes.rows[table] as RemoteRow[] | undefined;
        if (rows) changes.rows[table] = referencedFirst(rows, field);
    }
    return changes;
}

/**
 * Orders rows so each comes after the row of the same batch its `field`
 * points at.
 */
function referencedFirst(rows: RemoteRow[], field: string): RemoteRow[] {
    const byId = new Map(rows.map((row) => [row.id, row]));
    const ordered: RemoteRow[] = [];
    const placed = new Set<unknown>();

    /** Places a row, after the one it points at. */
    function place(row: RemoteRow): void {
        if (placed.has(row.id)) return;
        placed.add(row.id);
        const referenced = byId.get(row[field]);
        if (referenced) place(referenced);
        ordered.push(row);
    }

    rows.forEach(place);
    return ordered;
}

/**
 * Whether the cloud refused the data, as opposed to not being reachable: a
 * constraint, a check, or a policy that rejected a row. Only those are worth
 * setting aside; anything else is retried as it is.
 */
function isRefusal(error: unknown): error is { code: string; message: string } {
    // supabase-js hands back the error as a plain object, not an instance.
    return (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        typeof error.code === "string" &&
        /^(22|23|42|P0)/.test(error.code)
    );
}
