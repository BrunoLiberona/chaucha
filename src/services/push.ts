import { db } from "../lib/db";
import type { OutboxEntry } from "../lib/outbox";
import { requireSupabase } from "../lib/supabase";
import { listPending, markRefused, settle } from "../repositories/outbox";
import { getCurrentUser } from "../repositories/users";
import type { Entity, Transaction } from "../types";
import { REMOTE_TABLES, toRemoteRow } from "./rows";

/**
 * RF12. Uploading the outbox through `push_changes` (0013_sync.sql), which
 * writes each batch in a single Postgres transaction and decides conflicts by
 * the client's `updatedAt` (decisions 17 and 59).
 */

/** What an upload did. */
export interface PushResult {
    /** Units the cloud received, whether they won or lost against a newer version. */
    pushed: number;
    /** Keys of the units that lost against a newer version in the cloud. */
    stale: string[];
    /** Units the cloud refused, left in the outbox with the reason. */
    refused: number;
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
type Unit = UnitRows & { key: string; entries: OutboxEntry[] };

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
 * Throws when the cloud cannot be reached, leaving everything pending for
 * the next attempt.
 */
export async function pushPending(retryRefused = false): Promise<PushResult> {
    const result: PushResult = { pushed: 0, stale: [], refused: 0 };

    // Only a user with an account has a cloud to upload to; a local one keeps
    // its outbox until it signs up.
    const user = await getCurrentUser();
    if (!user?.uid) return result;

    // Each pending row, grouped into the units the cloud decides whole.
    const units = await buildUnits(await listPending(retryRefused));

    // In batches, so the first upload of a long-used replica is not one
    // enormous request.
    for (const batch of batches(units)) {
        try {
            result.stale.push(...(await send(batch)));
            result.pushed += batch.length;
            await settle(batch.flatMap((unit) => unit.entries));
            continue;
        } catch (error) {
            if (!isRefusal(error)) throw error;
        }

        // Something in the batch was refused: find out what, one unit at a
        // time, in the same order, so what a unit points at goes up first.
        for (const unit of batch) {
            try {
                result.stale.push(...(await send([unit])));
                result.pushed += 1;
                await settle(unit.entries);
            } catch (error) {
                if (!isRefusal(error)) throw error;
                result.refused += 1;
                await markRefused(unit.entries, error.message);
            }
        }
    }
    return result;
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
        units.push({ ...(await load(root)), key, entries: covered });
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
 * Sends a batch, returning the keys of the units that lost against a newer
 * version.
 */
async function send(batch: Unit[]): Promise<string[]> {
    // Without generated database types the answer is `any`; this is where it
    // gets its shape back.
    const response = await requireSupabase().rpc("push_changes", { changes: toChanges(batch) });
    if (response.error) throw response.error;
    return (response.data as { now: string; stale: string[] }).stale;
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
