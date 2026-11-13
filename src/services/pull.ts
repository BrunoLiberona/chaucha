import { db, writeFromCloud } from "../lib/db";
import { now } from "../lib/id";
import { SYNCED_TABLES, outboxKey, type SyncedTable } from "../lib/outbox";
import { requireSupabase } from "../lib/supabase";
import { purgeAccount } from "../repositories/accounts";
import { purgeContact } from "../repositories/contacts";
import { detachContact, refreshPaid } from "../repositories/debts";
import { recordDiscarded } from "../repositories/outbox";
import { purgeType } from "../repositories/transactionTypes";
import type { Entity, ScheduledOccurrence, Transaction, TransactionItem } from "../types";
import { OWNED_COLUMNS, REMOTE_TABLES, toLocalRow } from "./rows";

/**
 * RF12. Pulling what changed in the cloud since the last pull, walking the
 * `synced_at` the server stamps (decision 58), and replaying on this device
 * the purges done on another (decision 63).
 */

/** What a pull did. */
export interface PullResult {
    /** Rows written to the replica, plus purges replayed. */
    applied: number;
    /** Outbox keys of local edits a newer version in the cloud replaced. */
    discarded: string[];
}

type LocalRow = Entity & Record<string, unknown>;

/** A pulled row, already in replica form. */
interface Pulled {
    table: SyncedTable;
    row: LocalRow;
}

/** A purge recorded by `0014_purges.sql`. */
export interface Purge {
    table_name: "accounts" | "transaction_types" | "contacts";
    row_id: string;
}

/**
 * Pulls and applies everything new, in a single transaction of the replica
 * that leaves nothing in the outbox. Throws when the cloud cannot be reached,
 * leaving the replica and the markers as they were.
 *
 * Each row follows the last write by `updatedAt`, as on the server (decision
 * 17). A transaction with its items, and a transfer with its legs, follow
 * their newest row as a unit (decision 60): when this device has pending
 * changes on one, the cloud's version wins only if it is newer, and then it
 * replaces the local one whole.
 */
export async function pullChanges(): Promise<PullResult> {
    // What changed in the cloud, every table and the purges at once: one by
    // one, a pull with nothing new took a couple of seconds on a phone. They
    // are kept in the order of their tables, which references need.
    const [purged, ...fetched] = await Promise.all([
        fetchSince("purges", "pulled:purges"),
        ...SYNCED_TABLES.map((table) => fetchSince(REMOTE_TABLES[table], `pulled:${table}`)),
    ]);
    const pulled: Pulled[] = [];
    const markers: { key: string; value: string }[] = [];
    SYNCED_TABLES.forEach((table, at) => {
        const { rows, marker } = fetched[at];
        for (const row of rows) pulled.push({ table, row: toLocalRow(row) as LocalRow });
        if (marker) markers.push(marker);
    });
    const purges = purged.rows;
    if (purged.marker) markers.push(purged.marker);

    // Units this device also changed are fetched whole beforehand: if the
    // cloud's wins, it replaces the local one, items the cloud never got
    // included, and the pull alone does not bring the items that did not change.
    const units = groupUnits(pulled, await localTransactions(pulled));
    const contested = await contestedUnits(units);
    const whole = await fetchUnits(contested);

    return writeFromCloud(async () => {
        const result: PullResult = { applied: 0, discarded: [] };
        const pending = new Set(await db.outbox.toCollection().primaryKeys());

        // Rows outside the aggregates, each on its own.
        for (const { table, row } of pulled) {
            if (isAggregate(table)) continue;
            if (await applyRow(table, row, pending, result)) result.applied += 1;
        }

        // Transactions and transfers, each as a unit.
        for (const [root, rows] of units) {
            const local = await localUnit(root);
            if (!local.some(({ table, row }) => pending.has(outboxKey(table, row.id)))) {
                for (const { table, row } of rows) {
                    if (await applyRow(table, row, pending, result)) result.applied += 1;
                }
                continue;
            }
            if (newest(rows) <= newest(local)) continue;

            // A local edit became pending after the unit was fetched; it is
            // newer than the cloud's anyway, so it goes up next.
            const replacement = whole.get(root);
            if (!replacement) continue;
            await replaceUnit(local, replacement, pending, result);
        }

        // Purges done on another device, now on this one.
        for (const purge of purges as unknown as Purge[]) {
            if (await replayPurge(purge)) result.applied += 1;
        }

        // An occurrence is paid by what pays it, here as in the cloud: a
        // newer skip does not leave a payment without its occurrence.
        for (const occurrenceId of await touchedOccurrences(pulled)) {
            if (await derivePaid(occurrenceId)) result.applied += 1;
        }

        // What was paid of a debt follows its payments here too (decision 17),
        // including payments this device has not uploaded yet.
        for (const debtId of await touchedDebts(pulled)) {
            if (await db.debts.get(debtId)) await refreshPaid(debtId, now());
        }

        await db.syncState.bulkPut(markers);
        return result;
    });
}

/**
 * The rows of a table stamped since its marker, minus 30 seconds: a write
 * stamped just before the last pull may commit just after it, and pulling a
 * row twice is harmless. Returns the new marker, the newest `synced_at` seen.
 */
async function fetchSince(
    table: string,
    markerKey: string,
): Promise<{ rows: Record<string, unknown>[]; marker: { key: string; value: string } | null }> {
    const pageSize = 1000;
    const marker = (await db.syncState.get(markerKey))?.value;
    const since = marker
        ? new Date(Date.parse(marker) - 30_000).toISOString()
        : "1970-01-01T00:00:00Z";

    const rows: Record<string, unknown>[] = [];
    for (let from = 0; ; from += pageSize) {
        // Without generated database types the answer is `any`.
        const response = await requireSupabase()
            .from(table)
            .select("*")
            .gte("synced_at", since)
            .order("synced_at")
            .order("id")
            .range(from, from + pageSize - 1);
        if (response.error) throw response.error;
        const page = response.data as Record<string, unknown>[];
        rows.push(...page);
        if (page.length < pageSize) break;
    }

    const newest = rows.at(-1)?.synced_at;
    return {
        rows,
        marker: typeof newest === "string" ? { key: markerKey, value: newest } : null,
    };
}

/**
 * Whether a table's rows sync as part of a transaction or a transfer.
 */
function isAggregate(table: SyncedTable): boolean {
    return table === "transactions" || table === "transactionItems" || table === "transfers";
}

/**
 * The transactions the pulled items belong to, from the pull or the replica,
 * which say whether an item is part of a transfer.
 */
async function localTransactions(pulled: Pulled[]): Promise<Map<string, Transaction>> {
    const byId = new Map<string, Transaction>();
    for (const { table, row } of pulled) {
        if (table === "transactions") byId.set(row.id, row as unknown as Transaction);
    }
    for (const { table, row } of pulled) {
        if (table !== "transactionItems") continue;
        const transactionId = row.transactionId as string;
        if (byId.has(transactionId)) continue;
        const transaction = await db.transactions.get(transactionId);
        if (transaction) byId.set(transactionId, transaction);
    }
    return byId;
}

/**
 * The pulled rows of transactions, items and transfers, by the unit they
 * belong to: `transaction:id` or `transfer:id`.
 */
function groupUnits(
    pulled: Pulled[],
    transactions: Map<string, Transaction>,
): Map<string, Pulled[]> {
    const units = new Map<string, Pulled[]>();
    for (const entry of pulled) {
        const root = rootOf(entry, transactions);
        if (!root) continue;
        units.set(root, [...(units.get(root) ?? []), entry]);
    }
    return units;
}

/**
 * The unit a pulled row belongs to, or null for any other table.
 */
function rootOf({ table, row }: Pulled, transactions: Map<string, Transaction>): string | null {
    switch (table) {
        case "transfers":
            return `transfer:${row.id}`;
        case "transactions":
            return row.transferId
                ? `transfer:${row.transferId as string}`
                : `transaction:${row.id}`;
        case "transactionItems": {
            const transactionId = row.transactionId as string;
            const transferId = transactions.get(transactionId)?.transferId;
            return transferId ? `transfer:${transferId}` : `transaction:${transactionId}`;
        }
        default:
            return null;
    }
}

/**
 * The units this device has pending changes on, and the cloud a newer
 * version of.
 */
async function contestedUnits(units: Map<string, Pulled[]>): Promise<string[]> {
    const pending = new Set(await db.outbox.toCollection().primaryKeys());
    const contested: string[] = [];
    for (const [root, rows] of units) {
        const local = await localUnit(root);
        const changed = local.some(({ table, row }) => pending.has(outboxKey(table, row.id)));
        if (changed && newest(rows) > newest(local)) contested.push(root);
    }
    return contested;
}

/**
 * A unit's rows on this device: the transaction and its items, or the
 * transfer, its legs and their items. Deleted ones included.
 */
export async function localUnit(root: string): Promise<Pulled[]> {
    const [kind, id] = root.split(":");
    const rows: Pulled[] = [];

    let transactions: Transaction[];
    if (kind === "transfer") {
        const transfer = await db.transfers.get(id);
        if (transfer) rows.push({ table: "transfers", row: transfer as unknown as LocalRow });
        transactions = await db.transactions.where("transferId").equals(id).toArray();
    } else {
        const transaction = await db.transactions.get(id);
        transactions = transaction ? [transaction] : [];
    }

    for (const transaction of transactions) {
        rows.push({ table: "transactions", row: transaction as unknown as LocalRow });
        const items = await db.transactionItems
            .where("transactionId")
            .equals(transaction.id)
            .toArray();
        for (const item of items) {
            rows.push({ table: "transactionItems", row: item as unknown as LocalRow });
        }
    }
    return rows;
}

/**
 * The cloud's whole version of some units.
 */
async function fetchUnits(roots: string[]): Promise<Map<string, Pulled[]>> {
    const units = new Map<string, Pulled[]>();
    if (roots.length === 0) return units;

    /** The ids of the units of one kind. */
    function ids(kind: string): string[] {
        return roots
            .filter((root) => root.startsWith(`${kind}:`))
            .map((root) => root.split(":")[1]);
    }
    const transfers = await select("transfers", "id", ids("transfer"));
    const legs = await select("transactions", "transfer_id", ids("transfer"));
    const plain = await select("transactions", "id", ids("transaction"));
    const items = await select(
        "transaction_items",
        "transaction_id",
        [...legs, ...plain].map((row) => row.id as string),
    );

    // Each row under its unit, in replica form.
    const transferOf = new Map(legs.map((leg) => [leg.id as string, leg.transfer_id as string]));
    /** Adds a row to its unit. */
    function add(root: string, table: SyncedTable, row: Record<string, unknown>): void {
        units.set(root, [...(units.get(root) ?? []), { table, row: toLocalRow(row) as LocalRow }]);
    }
    for (const row of transfers) add(`transfer:${String(row.id)}`, "transfers", row);
    for (const row of legs) add(`transfer:${String(row.transfer_id)}`, "transactions", row);
    for (const row of plain) add(`transaction:${String(row.id)}`, "transactions", row);
    for (const row of items) {
        const transactionId = row.transaction_id as string;
        const transferId = transferOf.get(transactionId);
        add(
            transferId ? `transfer:${transferId}` : `transaction:${transactionId}`,
            "transactionItems",
            row,
        );
    }
    return units;
}

/**
 * The rows of a table whose `column` is one of `values`.
 */
async function select(
    table: string,
    column: string,
    values: string[],
): Promise<Record<string, unknown>[]> {
    if (values.length === 0) return [];
    const response = await requireSupabase().from(table).select("*").in(column, values);
    if (response.error) throw response.error;
    return response.data as Record<string, unknown>[];
}

/**
 * Writes a pulled row if it is newer than the local one, or there is none.
 * A local edit it replaces leaves the outbox and is counted as discarded,
 * save an occurrence paid here: its status follows the payment after the
 * pull, and paying was all the edit did.
 * A row this device purged and has not uploaded yet stays purged.
 *
 * Columns another writer owns follow their own rule either way (decision
 * 111), so a local edit that keeps the row still takes them from the cloud.
 */
async function applyRow(
    table: SyncedTable,
    row: LocalRow,
    pending: Set<string>,
    result: PullResult,
): Promise<boolean> {
    const key = outboxKey(table, row.id);
    const local = await db.table<LocalRow>(table).get(row.id);
    if (local ? Date.parse(row.updatedAt) <= Date.parse(local.updatedAt) : pending.has(key)) {
        if (!local) return false;
        const merged = withOwned(table, local, local, row);
        if (merged === local) return false;
        await db.table<LocalRow>(table).put(merged);
        return true;
    }

    await db.table<LocalRow>(table).put(local ? withOwned(table, row, local, row) : row);
    if (pending.has(key)) {
        await db.outbox.delete(key);
        if (!isPaidHere(table, local)) {
            await recordDiscarded([{ table, rowId: row.id, row: local ?? null }], "replaced");
            result.discarded.push(key);
        }
    }
    return true;
}

/**
 * The winning version of a row with the columns other writers own taken from
 * whichever side they belong to: the cloud's for the server's, and the newer
 * by its own stamp for the rest, or the winner's when neither is newer. The
 * same object when nothing changes.
 */
function withOwned(
    table: SyncedTable,
    winner: LocalRow,
    local: LocalRow,
    cloud: LocalRow,
): LocalRow {
    let merged = winner;
    for (const { columns, stamp } of OWNED_COLUMNS[table] ?? []) {
        const ahead = stamp === null ? 1 : stampOf(cloud, stamp) - stampOf(local, stamp);
        const source = ahead > 0 ? cloud : ahead < 0 ? local : winner;
        const fields = stamp === null ? columns : [...columns, stamp];
        if (fields.every((field) => merged[field] === source[field])) continue;
        merged = { ...merged };
        for (const field of fields) merged[field] = source[field];
    }
    return merged;
}

/**
 * A row's time in one of its stamps, the earliest possible when it has none.
 */
function stampOf(row: LocalRow, stamp: string): number {
    return typeof row[stamp] === "string" ? Date.parse(row[stamp]) : -Infinity;
}

/**
 * Whether losing a local row to a newer version loses nothing the user did,
 * so there is nothing to tell them. An occurrence this device paid keeps its
 * status by the payment (MODEL.md § Sincronización, exception 3), and nothing
 * else of a paid occurrence is edited. A statement whose dates nobody edited
 * here was only materialized from the card's days (RF2).
 */
export function isPaidHere(table: SyncedTable, row: Record<string, unknown> | undefined): boolean {
    return (
        (table === "scheduledOccurrences" && row?.status === "PAID") ||
        (table === "creditStatements" && row?.edited === false)
    );
}

/**
 * The time of a unit's newest row, as a number.
 */
function newest(rows: Pulled[]): number {
    return Math.max(...rows.map(({ row }) => Date.parse(row.updatedAt)));
}

/**
 * Replaces a unit on this device with the cloud's version of it. Local rows
 * the cloud does not have never left this device, and go: the breakdown ends
 * up exactly as the winning one, as on the server.
 */
async function replaceUnit(
    local: Pulled[],
    cloud: Pulled[],
    pending: Set<string>,
    result: PullResult,
): Promise<void> {
    const kept = new Set(cloud.map(({ table, row }) => outboxKey(table, row.id)));
    for (const { table, row } of local) {
        const key = outboxKey(table, row.id);
        if (!kept.has(key)) await db.table(table).delete(row.id);
        if (pending.has(key)) {
            await db.outbox.delete(key);
            await recordDiscarded([{ table, rowId: row.id, row }], "replaced");
            result.discarded.push(key);
        }
    }
    for (const { table, row } of cloud) await db.table<LocalRow>(table).put(row);
    result.applied += cloud.length;
}

/**
 * Purges here a row another device purged, with the same rules: references
 * to an account or a person are left without it, and a type's go to the
 * wildcard of its kind. The row may not be deleted here yet, and a person may
 * still have open debts created on this device: those stay without person
 * (decision 47). An edit of the row itself still waiting to go up is dropped
 * instead of bringing it back, and noted as discarded. False when the row is
 * not on this device.
 *
 * Runs inside `writeFromCloud`.
 */
export async function replayPurge(purge: Purge): Promise<boolean> {
    const id = purge.row_id;

    // Its own pending edit, which the cloud would not take anyway.
    const table = SYNCED_TABLES.find((name) => REMOTE_TABLES[name] === purge.table_name);
    if (table && (await db.outbox.get(outboxKey(table, id)))) {
        const row = await db.table<LocalRow>(table).get(id);
        await db.outbox.delete(outboxKey(table, id));
        await recordDiscarded([{ table, rowId: id, row: row ?? null }], "purged");
    }

    switch (purge.table_name) {
        case "accounts": {
            const account = await db.accounts.get(id);
            if (!account) return false;
            await db.accounts.put({ ...account, deletedAt: account.deletedAt ?? now() });
            await purgeAccount(id);
            return true;
        }
        case "transaction_types": {
            const type = await db.transactionTypes.get(id);
            if (!type || type.isSystem) return false;
            await db.transactionTypes.put({ ...type, deletedAt: type.deletedAt ?? now() });
            await purgeType(id);
            return true;
        }
        case "contacts": {
            const contact = await db.contacts.get(id);
            if (!contact) return false;
            await db.contacts.put({ ...contact, deletedAt: contact.deletedAt ?? now() });
            await detachContact(id, now());
            await purgeContact(id);
            return true;
        }
    }
}

/**
 * The debts whose paid amount a pull may have changed: those pulled, and
 * those the pulled transactions pay, as they are now.
 */
async function touchedDebts(pulled: Pulled[]): Promise<Set<string>> {
    const debts = new Set<string>();
    const transactionIds = new Set<string>();
    for (const { table, row } of pulled) {
        if (table === "debts") debts.add(row.id);
        if (table === "debtPaymentNotices") debts.add(row.debtId as string);
        if (table === "transactions") transactionIds.add(row.id);
        if (table === "transactionItems") transactionIds.add(row.transactionId as string);
    }
    for (const transaction of await db.transactions.bulkGet([...transactionIds])) {
        if (transaction?.paidDebtId) debts.add(transaction.paidDebtId);
    }
    return debts;
}

/**
 * The occurrences whose payment a pull may have changed: those pulled, and
 * those the pulled transactions and transfers pay, as they are now. An item
 * counts through its leg's transfer, which says what a saving moved.
 */
async function touchedOccurrences(pulled: Pulled[]): Promise<Set<string>> {
    const occurrences = new Set<string>();
    const transactionIds = new Set<string>();
    const transferIds = new Set<string>();
    for (const { table, row } of pulled) {
        if (table === "scheduledOccurrences") occurrences.add(row.id);
        if (table === "transactions") transactionIds.add(row.id);
        if (table === "transfers") transferIds.add(row.id);
        if (table === "transactionItems") transactionIds.add(row.transactionId as string);
    }
    for (const transaction of await db.transactions.bulkGet([...transactionIds])) {
        if (transaction?.scheduledOccurrenceId) {
            occurrences.add(transaction.scheduledOccurrenceId);
        }
        if (transaction?.transferId) transferIds.add(transaction.transferId);
    }
    for (const transfer of await db.transfers.bulkGet([...transferIds])) {
        if (transfer?.scheduledOccurrenceId) occurrences.add(transfer.scheduledOccurrenceId);
    }
    return occurrences;
}

/**
 * Sets an occurrence's status from what pays it, as `0015_conflicts.sql`
 * does in the cloud (MODEL.md § Sincronización, exception 3): PAID while a
 * live transaction pays it or a live transfer executed it, with the amount
 * that arrived for a saving. Paid by nothing, a PAID one is pending again, or
 * goes with its parent when that was deleted (decision 42). `updatedAt` does
 * not move: every device derives the same status from the same payments.
 * True when it changed.
 */
async function derivePaid(id: string): Promise<boolean> {
    const occurrence = await db.scheduledOccurrences.get(id);
    if (!occurrence || occurrence.deletedAt) return false;

    // What pays it, if anything.
    let paid: boolean;
    let arriving: TransactionItem | undefined;
    if (occurrence.recurringTransactionId || occurrence.installmentPurchaseId) {
        const payments = await db.transactions.where("scheduledOccurrenceId").equals(id).toArray();
        paid = payments.some((payment) => !payment.deletedAt);
    } else {
        const transfers = (await db.transfers.where("scheduledOccurrenceId").equals(id).toArray())
            .filter((transfer) => !transfer.deletedAt)
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
        for (const transfer of transfers) {
            const legs = await db.transactions.where("transferId").equals(transfer.id).toArray();
            const items = await db.transactionItems
                .where("transactionId")
                .anyOf(legs.filter((leg) => !leg.deletedAt).map((leg) => leg.id))
                .toArray();
            arriving = items.find((item) => !item.deletedAt && item.amount > 0);
            if (arriving) break;
        }
        paid = arriving !== undefined;
    }

    // Paid: a saving's occurrence also says what arrived.
    if (paid) {
        const amount = arriving?.amount ?? occurrence.amount;
        const exchangeRate = arriving?.exchangeRate ?? occurrence.exchangeRate;
        if (
            occurrence.status === "PAID" &&
            amount === occurrence.amount &&
            exchangeRate === occurrence.exchangeRate
        ) {
            return false;
        }
        await db.scheduledOccurrences.put({
            ...occurrence,
            status: "PAID",
            amount,
            exchangeRate,
            baseAmount: amount * exchangeRate,
        });
        return true;
    }
    if (occurrence.status !== "PAID") return false;

    // Paid by nothing: pending again, unless its parent is gone.
    let reopened: ScheduledOccurrence = { ...occurrence, status: "PENDING" };
    if (occurrence.recurringTransactionId || occurrence.installmentPurchaseId) {
        const parent = occurrence.installmentPurchaseId
            ? await db.installmentPurchases.get(occurrence.installmentPurchaseId)
            : await db.recurringTransactions.get(occurrence.recurringTransactionId ?? "");
        if (!parent || parent.deletedAt) reopened = { ...occurrence, deletedAt: now() };
    } else {
        const saving = await db.savingSchedules.get(occurrence.savingScheduleId ?? "");
        if (!saving || saving.deletedAt) {
            reopened = { ...occurrence, deletedAt: now() };
        } else if (!occurrence.edited) {
            // Back to the saving's fixed amount, or to being computed from the month.
            const amount = saving.amount ?? 0;
            reopened = { ...reopened, amount, baseAmount: amount * occurrence.exchangeRate };
        }
    }
    await db.scheduledOccurrences.put(reopened);
    return true;
}
