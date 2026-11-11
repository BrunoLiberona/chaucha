import type Dexie from "dexie";
import { db } from "../lib/db";
import { newId, now } from "../lib/id";
import type { Transaction, TransactionItem } from "../types";
import {
    checkPayment,
    dropItemDebts,
    redateItemDebts,
    refreshPaid,
    writeItemShares,
    type ShareInput,
} from "./debts";
import { timestampToDay } from "../lib/transactions";
import { checkStatement } from "./statements";

/**
 * One line of the breakdown as the user decides it. `id` is set when editing
 * an item that already exists, so it keeps its identity across edits.
 * `shares` are the parts adjudicated to other people (RF4); left out, the
 * item's debts stay as they are.
 */
export type ItemInput = Pick<
    TransactionItem,
    "name" | "typeId" | "currency" | "quantity" | "amount" | "exchangeRate"
> & { id?: string; shares?: ShareInput[] };

/**
 * Where a transaction that is not manual comes from, set by the flow that
 * creates it: the occurrence it pays (RF7), or the debt (RF9).
 * `shareDueDate` is the due date of the debts born from its items: the
 * occurrence's date when its splits generate them.
 */
export interface OriginInput {
    scheduledOccurrenceId?: string;
    paidDebtId?: string;
    shareDueDate?: string | null;
}

/**
 * Everything about a manual transaction the user decides. The origin is not
 * here: a transaction created by hand is manual, and the other origins are
 * set by the flows that create them (RF5, RF7, RF9, RF10).
 *
 * `accountRate` converts the items' currency to the account's, and is left
 * out or null when they are the same (decision 55).
 *
 * `statementId` is the card statement the user moved it to by hand (RF2), or
 * null for the one its date falls in. Left out, an edit keeps the one it had
 * while the account stays the same.
 *
 * `fromSavings` takes it out of the month's budget, paid with money already
 * saved (decision 163). Left out, a new one is not and an edit keeps it.
 */
export interface TransactionInput {
    accountId: string | null;
    accountRate?: number | null;
    statementId?: string | null;
    fromSavings?: boolean;
    name: string;
    timestamp: string;
    items: ItemInput[];
}

/** A transaction with its live items, which is how it is read and resolved (RF12). */
export interface TransactionWithItems extends Transaction {
    items: TransactionItem[];
}

/**
 * The user's transactions that have not been deleted, each with its items,
 * newest first. Within the same instant the last one registered goes first.
 */
export async function listTransactions(userId: string): Promise<TransactionWithItems[]> {
    const transactions = await db.transactions.where("userId").equals(userId).toArray();
    const items = await db.transactionItems.where("userId").equals(userId).toArray();

    // Items grouped under their transaction, tombstones left out.
    const itemsOf = new Map<string, TransactionItem[]>();
    for (const item of items) {
        if (item.deletedAt) continue;
        itemsOf.set(item.transactionId, [...(itemsOf.get(item.transactionId) ?? []), item]);
    }

    return transactions
        .filter((transaction) => !transaction.deletedAt)
        .map((transaction) => ({
            ...transaction,
            // In the order they were written (decision 33); their ids are random.
            items: (itemsOf.get(transaction.id) ?? []).sort(
                (a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt),
            ),
        }))
        .sort(
            (a, b) =>
                b.timestamp.localeCompare(a.timestamp) || b.createdAt.localeCompare(a.createdAt),
        );
}

/**
 * Registers a transaction with its breakdown, as one write: the transaction
 * and its items are a single unit (MODEL.md § Sincronización). It is manual
 * unless it pays an occurrence of a recurrence, which only `payOccurrence`
 * does (RF7), or a debt (RF9). The parts of its items adjudicated to other
 * people are born with it, as debts owed to the user (RF4).
 */
export async function createTransaction(
    userId: string,
    input: TransactionInput,
    origin: OriginInput = {},
): Promise<TransactionWithItems> {
    return db.transaction("rw", writeTables(), async () => {
        const paidDebtId = origin.paidDebtId ?? null;
        await checkInput(userId, input, null);
        await checkDebts(input, paidDebtId, null);

        const timestamp = now();
        const transaction: Transaction = {
            id: newId(),
            userId,
            accountId: input.accountId,
            accountRate: input.accountRate ?? null,
            name: input.name.trim(),
            timestamp: input.timestamp,
            statementId: input.statementId ?? null,
            paidDebtId,
            scheduledOccurrenceId: origin.scheduledOccurrenceId ?? null,
            transferId: null,
            fromSavings: input.fromSavings ?? false,
            createdAt: timestamp,
            updatedAt: timestamp,
            deletedAt: null,
        };
        const items = input.items.map((item, position) =>
            toItem(transaction, item, position, timestamp, undefined),
        );

        await db.transactions.add(transaction);
        await db.transactionItems.bulkAdd(items);
        await writeShares(transaction, input, items, [], origin.shareDueDate ?? null, timestamp);
        if (paidDebtId !== null) await refreshPaid(paidDebtId, timestamp);
        return { ...transaction, items };
    });
}

/**
 * The tables a write on a transaction may touch: the transaction and its
 * items, what checking them reads, and the debts born from its items or paid
 * by it (RF9).
 */
export function writeTables(): Dexie.Table[] {
    return [
        db.transactions,
        db.transactionItems,
        db.accounts,
        db.transactionTypes,
        db.users,
        db.debts,
        db.debtPaymentNotices,
        db.contacts,
        db.creditStatements,
    ];
}

/**
 * What a transaction says about debts (RF9): a payment moves money the way
 * its debt goes, in its currency. Paying one the user owes can still be
 * shared, like any expense leaving the account (decision 80). `previous` is
 * the debt the transaction already paid. Runs inside the caller's
 * transaction.
 */
async function checkDebts(
    input: TransactionInput,
    paidDebtId: string | null,
    previous: string | null,
): Promise<void> {
    if (paidDebtId === null) return;
    await checkPayment(paidDebtId, input.items, previous);
}

/**
 * Writes the parts of each item adjudicated to other people, for the lines
 * whose input says them (RF4). Each debt is named after its item and dated
 * on the transaction's day where the user lives (decision 141). Runs inside
 * the caller's transaction.
 */
async function writeShares(
    transaction: Transaction,
    input: TransactionInput,
    items: TransactionItem[],
    previousItems: TransactionItem[],
    dueDate: string | null,
    timestamp: string,
): Promise<void> {
    const day = await dayOf(transaction);
    for (const [index, line] of input.items.entries()) {
        if (line.shares === undefined) continue;
        const item = items[index];
        const previous = previousItems.find((old) => old.id === item.id);
        await writeItemShares(
            item,
            previous?.typeId ?? null,
            line.shares,
            item.name,
            day,
            dueDate,
            timestamp,
        );
    }
}

/**
 * The day a transaction falls on where its user lives.
 */
async function dayOf(transaction: Transaction): Promise<string> {
    const user = await db.users.get(transaction.userId);
    return timestampToDay(transaction.timestamp, user?.timezone ?? "UTC");
}

/**
 * Checks a transaction before writing it. `previous` is the stored version when
 * editing: a deleted account or type it already used stays valid, so editing
 * anything else does not fail because of it. Transfers check each of their
 * legs with it too (RF5).
 */
export async function checkInput(
    userId: string,
    input: TransactionInput,
    previous: Pick<TransactionWithItems, "accountId" | "items" | "statementId"> | null,
): Promise<void> {
    if (input.name.trim() === "") throw new Error("Ponle un nombre a la transacción");
    if (Number.isNaN(Date.parse(input.timestamp))) throw new Error("La fecha no es válida");

    // At least one item (decision 2), all in the same currency (RF4).
    if (input.items.length === 0) throw new Error("Una transacción tiene al menos un ítem");
    if (new Set(input.items.map((item) => item.currency)).size > 1) {
        throw new Error("Todos los ítems de una transacción van en la misma moneda");
    }

    // Each line on its own. The base currency converts at exactly 1.
    const user = await db.users.get(userId);
    if (!user) throw new Error("No existe el usuario");
    for (const item of input.items) {
        if (item.name.trim() === "") throw new Error("Ponle un nombre a cada ítem");
        if (!Number.isInteger(item.quantity) || item.quantity < 1) {
            throw new Error("La cantidad es un número entero mayor que cero");
        }
        if (!Number.isFinite(item.amount) || item.amount === 0) {
            throw new Error("El monto de cada ítem tiene que ser distinto de cero");
        }
        if (!Number.isFinite(item.exchangeRate) || item.exchangeRate <= 0) {
            throw new Error("El tipo de cambio tiene que ser mayor que cero");
        }
        if (item.currency === user.baseCurrency && item.exchangeRate !== 1) {
            throw new Error(`En ${user.baseCurrency} el tipo de cambio es 1`);
        }
        if (item.id !== undefined && !previous?.items.some((old) => old.id === item.id)) {
            throw new Error("El ítem no pertenece a esta transacción");
        }
    }

    await checkAccount(userId, input.accountId, previous);
    await checkAccountRate(input, user.baseCurrency);
    await checkStatement(
        input.statementId ?? null,
        input.accountId,
        previous?.accountId === input.accountId ? previous.statementId : null,
    );
    await checkTypes(userId, input.items, previous);
}

/**
 * The account: an active one of the same user. No account is only valid on a
 * transaction whose account was purged, and a deleted one only if the
 * transaction already had it.
 */
async function checkAccount(
    userId: string,
    accountId: string | null,
    previous: Pick<TransactionWithItems, "accountId" | "items"> | null,
): Promise<void> {
    if (accountId === null) {
        if (previous?.accountId === null) return;
        throw new Error("Elige una cuenta");
    }

    const account = await db.accounts.get(accountId);
    if (account?.userId !== userId) throw new Error("La cuenta no existe");
    if (account.deletedAt && accountId !== previous?.accountId) {
        throw new Error("La cuenta está eliminada");
    }
}

/**
 * The conversion to the account's currency (decision 55): none when the items
 * are in it, and above zero when they are not. On an account in the base
 * currency it is the same conversion as the items' rate, so the balance and
 * the budget cannot disagree. A transaction left without account by a purge
 * keeps whatever it had.
 */
async function checkAccountRate(input: TransactionInput, baseCurrency: string): Promise<void> {
    const accountRate = input.accountRate ?? null;
    if (accountRate !== null && (!Number.isFinite(accountRate) || accountRate <= 0)) {
        throw new Error("Lo cargado a la cuenta tiene que ser mayor que cero");
    }

    const account = input.accountId === null ? undefined : await db.accounts.get(input.accountId);
    if (!account) return;
    if (input.items[0].currency === account.currency) {
        if (accountRate !== null) {
            throw new Error("En la moneda de la cuenta no hay nada que convertir");
        }
        return;
    }
    if (accountRate === null) {
        throw new Error(`Indica cuánto se cargó a la cuenta en ${account.currency}`);
    }
    if (
        account.currency === baseCurrency &&
        input.items.some((item) => item.exchangeRate !== accountRate)
    ) {
        throw new Error(`La cuenta está en ${baseCurrency}: el tipo de cambio es el de lo cargado`);
    }
}

/**
 * The types: active leaves of the same user. Items land on leaves only, since
 * the month's totals add up leaves (MODEL.md § Reglas de cálculo) and an item
 * on a parent would count nowhere. A type the transaction already used stays
 * valid even if it was deleted since.
 */
async function checkTypes(
    userId: string,
    items: ItemInput[],
    previous: Pick<TransactionWithItems, "accountId" | "items"> | null,
): Promise<void> {
    const kept = new Set(previous?.items.map((item) => item.typeId));
    for (const typeId of new Set(items.map((item) => item.typeId))) {
        const type = await db.transactionTypes.get(typeId);
        if (type?.userId !== userId) throw new Error("La categoría no existe");
        if (kept.has(typeId)) continue;

        if (type.deletedAt) throw new Error(`${type.name} está eliminada`);
        const children = await db.transactionTypes.where("parentId").equals(typeId).toArray();
        if (children.some((child) => !child.deletedAt)) {
            throw new Error(`Elige una subcategoría de ${type.name}`);
        }
    }
}

/**
 * The stored item for a line of the input, at its place in the breakdown.
 * `baseAmount` is frozen here, at the rate the user entered, so later rates
 * never change a closed month.
 */
export function toItem(
    transaction: Transaction,
    input: ItemInput,
    position: number,
    timestamp: string,
    existing: TransactionItem | undefined,
): TransactionItem {
    return {
        id: existing?.id ?? newId(),
        userId: transaction.userId,
        transactionId: transaction.id,
        typeId: input.typeId,
        name: input.name.trim(),
        currency: input.currency,
        quantity: input.quantity,
        amount: input.amount,
        exchangeRate: input.exchangeRate,
        baseAmount: input.amount * input.exchangeRate,
        position,
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
        deletedAt: null,
    };
}

/**
 * Replaces what the user decides about a transaction, breakdown included.
 * Items still present keep their id, dropped ones stay as tombstones for other
 * devices (RF12), and the whole unit gets the same `updatedAt`.
 */
export async function updateTransaction(
    id: string,
    input: TransactionInput,
): Promise<TransactionWithItems> {
    return db.transaction("rw", writeTables(), async () => {
        const { transaction: current, items: currentItems } = await requireTransaction(id);
        refuseLeg(current);
        await checkInput(current.userId, input, { ...current, items: currentItems });
        await checkDebts(input, current.paidDebtId, current.paidDebtId);

        const timestamp = now();
        const updated: Transaction = {
            ...current,
            accountId: input.accountId,
            accountRate: input.accountRate ?? null,
            statementId:
                input.statementId !== undefined
                    ? input.statementId
                    : input.accountId === current.accountId
                      ? current.statementId
                      : null,
            name: input.name.trim(),
            timestamp: input.timestamp,
            fromSavings: input.fromSavings ?? current.fromSavings,
            updatedAt: timestamp,
        };
        const items = input.items.map((item, position) =>
            toItem(
                updated,
                item,
                position,
                timestamp,
                currentItems.find((old) => old.id === item.id),
            ),
        );
        const dropped = currentItems
            .filter((old) => !items.some((item) => item.id === old.id))
            .map((old) => ({ ...old, deletedAt: timestamp, updatedAt: timestamp }));

        await db.transactions.put(updated);
        await db.transactionItems.bulkPut([...items, ...dropped]);

        // The debts of its items, those of dropped items going with them, and
        // the debt it pays, which owes what the new amount leaves. Its debts
        // follow it to a new day.
        await writeShares(updated, input, items, currentItems, null, timestamp);
        await dropItemDebts(
            dropped.map((item) => item.id),
            timestamp,
        );
        if (updated.timestamp !== current.timestamp) {
            await redateItemDebts(
                items.map((item) => item.id),
                await dayOf(updated),
                timestamp,
            );
        }
        if (current.paidDebtId !== null) await refreshPaid(current.paidDebtId, timestamp);
        return { ...updated, items };
    });
}

/**
 * A leg of a transfer is edited and deleted only through its transfer, so the
 * two legs never disagree and neither is left alone (RF5).
 */
function refuseLeg(transaction: Transaction): void {
    if (transaction.transferId !== null) {
        throw new Error("Es parte de un traspaso: edítalo o elimínalo desde el traspaso");
    }
}

/**
 * Looks a live transaction up with its live items, failing when it does not
 * exist or was deleted.
 */
async function requireTransaction(
    id: string,
): Promise<{ transaction: Transaction; items: TransactionItem[] }> {
    const transaction = await db.transactions.get(id);
    if (!transaction || transaction.deletedAt) throw new Error(`No existe la transacción ${id}`);

    const items = await db.transactionItems.where("transactionId").equals(id).toArray();
    return { transaction, items: items.filter((item) => !item.deletedAt) };
}

/**
 * Deletes a transaction with its breakdown (RF4). Transactions have no logical
 * deletion to undo: `deletedAt` is only the tombstone that carries the
 * deletion to other devices (RF12). The debts adjudicated from its items go
 * with it (RF4), their payments kept, and the debt it paid owes again what it
 * covered.
 *
 * The occurrence it paid is pending again, since nothing pays it any more
 * (decision 42), unless its recurrence or its purchase in installments was
 * deleted, which takes it along.
 */
export async function deleteTransaction(id: string): Promise<void> {
    const tables = [
        ...writeTables(),
        db.scheduledOccurrences,
        db.recurringTransactions,
        db.installmentPurchases,
    ];
    await db.transaction("rw", tables, async () => {
        const { transaction: current, items } = await requireTransaction(id);
        refuseLeg(current);
        const timestamp = now();

        // The occurrence it paid, reopened.
        const occurrence = current.scheduledOccurrenceId
            ? await db.scheduledOccurrences.get(current.scheduledOccurrenceId)
            : undefined;
        if (occurrence && !occurrence.deletedAt && occurrence.status === "PAID") {
            const parent = occurrence.installmentPurchaseId
                ? await db.installmentPurchases.get(occurrence.installmentPurchaseId)
                : await db.recurringTransactions.get(occurrence.recurringTransactionId ?? "");
            await db.scheduledOccurrences.put(
                parent && !parent.deletedAt
                    ? { ...occurrence, status: "PENDING", updatedAt: timestamp }
                    : { ...occurrence, deletedAt: timestamp, updatedAt: timestamp },
            );
        }

        await db.transactions.put({
            ...current,
            deletedAt: timestamp,
            updatedAt: timestamp,
        });
        await db.transactionItems.bulkPut(
            items.map((item) => ({ ...item, deletedAt: timestamp, updatedAt: timestamp })),
        );

        // Its debts: born from its items, or paid by it.
        await dropItemDebts(
            items.map((item) => item.id),
            timestamp,
        );
        if (current.paidDebtId !== null) await refreshPaid(current.paidDebtId, timestamp);

        // A notice it recorded waits to be recorded again, or, if the other
        // side deleted that payment, has nothing left to ask for.
        const notices = await db.debtPaymentNotices.where("transactionId").equals(id).toArray();
        await db.debtPaymentNotices.bulkPut(
            notices.map((notice) => ({ ...notice, transactionId: null, updatedAt: timestamp })),
        );
    });
}

/**
 * How many live transactions have an item of any of these types. It is what
 * purging a type reassigns, and what changing its kind reclassifies.
 */
export async function countTransactionsOfTypes(typeIds: string[]): Promise<number> {
    const items = await db.transactionItems.where("typeId").anyOf(typeIds).toArray();
    const transactionIds = new Set(
        items.filter((item) => !item.deletedAt).map((item) => item.transactionId),
    );
    const transactions = await db.transactions.bulkGet([...transactionIds]);
    return transactions.filter((transaction) => transaction && !transaction.deletedAt).length;
}

/**
 * Whether a type has live items of its own.
 */
export async function hasOwnItems(typeId: string): Promise<boolean> {
    const items = await db.transactionItems.where("typeId").equals(typeId).toArray();
    return items.some((item) => !item.deletedAt);
}

/**
 * Moves every item of a type to another one: to the wildcard when the type is
 * purged, or to a leaf's first child when it gets one (decisions 13 and 31).
 * Tombstones move too, so nothing is left pointing at a purged type. Runs
 * inside the caller's transaction.
 *
 * Each transaction touched is stamped as edited, since the transaction and its
 * items are resolved as one unit (RF12).
 */
export async function retypeItems(
    fromTypeId: string,
    toTypeId: string,
    timestamp: string,
): Promise<void> {
    const items = await db.transactionItems.where("typeId").equals(fromTypeId).toArray();
    await db.transactionItems.bulkPut(
        items.map((item) => ({ ...item, typeId: toTypeId, updatedAt: timestamp })),
    );
    await touchTransactions(new Set(items.map((item) => item.transactionId)), timestamp);
}

/**
 * Stamps transactions as edited, so the unit they form with their items wins
 * over an older version on another device. Runs inside the caller's
 * transaction.
 */
async function touchTransactions(ids: Set<string>, timestamp: string): Promise<void> {
    const transactions = await db.transactions.bulkGet([...ids]);
    await db.transactions.bulkPut(
        transactions
            .filter((transaction) => transaction !== undefined)
            .map((transaction) => ({ ...transaction, updatedAt: timestamp })),
    );
}

/**
 * Leaves the transactions of a purged account without one, keeping them and
 * their place in every budget (MODEL.md § Borrado lógico y purgado). Runs
 * inside the caller's transaction.
 */
export async function detachAccount(accountId: string, timestamp: string): Promise<void> {
    const transactions = await db.transactions.where("accountId").equals(accountId).toArray();
    await db.transactions.bulkPut(
        transactions.map((transaction) => ({
            ...transaction,
            accountId: null,
            statementId: null,
            updatedAt: timestamp,
        })),
    );
}
