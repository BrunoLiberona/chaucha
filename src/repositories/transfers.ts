import { db } from "../lib/db";
import { newId, now } from "../lib/id";
import { transferLegs } from "../lib/transfers";
import {
    checkInput,
    toItem,
    type TransactionInput,
    type TransactionWithItems,
} from "./transactions";
import type { Transaction, Transfer } from "../types";
import { checkStatement } from "./statements";

/**
 * The card a transfer sets money aside for, and the days of its spending it
 * covers, `YYYY-MM-DD` and both included (decision 126).
 */
export interface SetAside {
    cardId: string;
    from: string;
    to: string;
}

/**
 * Everything about a transfer the user decides (RF5). `amount` is what leaves
 * the origin and `received` what reaches the destination, both positive and
 * each in its account's currency, so they differ only across currencies.
 * `baseRate` is how many units of the base currency one unit of the origin's
 * is worth, and is read only when neither account is in the base currency.
 *
 * `statementId` is the card statement it pays (RF2), one of the destination.
 * Left out, an edit keeps the one it had while the destination stays.
 * `setAside` is the card it sets money aside for (decision 126); left out, an
 * edit keeps it.
 */
export interface TransferInput {
    fromAccountId: string | null;
    toAccountId: string | null;
    name: string;
    timestamp: string;
    typeId: string;
    amount: number;
    received: number;
    baseRate: number;
    statementId?: string | null;
    setAside?: SetAside | null;
}

/**
 * Registers a transfer as its two legs (decision 3), all three written as one
 * unit. `scheduledOccurrenceId` is the occurrence of a saving it executes,
 * which only `executeSaving` sets (RF10).
 */
export async function createTransfer(
    userId: string,
    input: TransferInput,
    scheduledOccurrenceId: string | null = null,
): Promise<Transfer> {
    return db.transaction(
        "rw",
        [
            db.transfers,
            db.transactions,
            db.transactionItems,
            db.accounts,
            db.transactionTypes,
            db.users,
            db.creditStatements,
        ],
        async () => {
            const plan = await planLegs(userId, input, null);
            await checkStatement(input.statementId ?? null, input.toAccountId, null);
            const setAside = input.setAside ?? null;
            await checkSetAside(userId, setAside, null);

            const timestamp = now();
            const transfer: Transfer = {
                id: newId(),
                userId,
                fromAccountId: input.fromAccountId,
                toAccountId: input.toAccountId,
                timestamp: input.timestamp,
                exchangeRate: plan.exchangeRate,
                scheduledOccurrenceId,
                statementId: input.statementId ?? null,
                setAsideCardId: setAside?.cardId ?? null,
                setAsideFrom: setAside?.from ?? null,
                setAsideTo: setAside?.to ?? null,
                createdAt: timestamp,
                updatedAt: timestamp,
                deletedAt: null,
            };

            await db.transfers.add(transfer);
            await writeLeg(transfer, plan.from, undefined, timestamp);
            await writeLeg(transfer, plan.to, undefined, timestamp);
            return transfer;
        },
    );
}

/**
 * Checks a transfer and works out its two legs. `previous` holds the stored
 * legs when editing, which keeps valid a deleted account or category they
 * already had, like any transaction (RF4).
 *
 * Both legs weigh the same in the base currency, with opposite signs: the leg
 * in the base currency converts at 1 and the other one's rate follows from what
 * was sent and received (decision 36). Transfers stay out of every budget, but
 * that keeps the month's totals of money moved consistent.
 */
async function planLegs(
    userId: string,
    input: TransferInput,
    previous: { from: TransactionWithItems; to: TransactionWithItems } | null,
): Promise<{ from: TransactionInput; to: TransactionInput; exchangeRate: number | null }> {
    if (input.fromAccountId !== null && input.fromAccountId === input.toAccountId) {
        throw new Error("Elige dos cuentas distintas");
    }
    for (const amount of [input.amount, input.received]) {
        if (!Number.isFinite(amount) || amount <= 0) {
            throw new Error("El monto tiene que ser mayor que cero");
        }
    }

    // Each side is in its account's currency; a purged account leaves the one
    // its leg already had.
    const fromCurrency = await currencyOf(input.fromAccountId, previous?.from);
    const toCurrency = await currencyOf(input.toAccountId, previous?.to);
    if (fromCurrency === toCurrency && input.received !== input.amount) {
        throw new Error("Entre cuentas de la misma moneda llega lo mismo que sale");
    }

    // A category of kind Transfer, unless the transfer already had this one.
    const type = await db.transactionTypes.get(input.typeId);
    if (type && type.kind !== "TRANSFER" && type.id !== previous?.from.items[0].typeId) {
        throw new Error("Un traspaso va en una categoría de traspaso");
    }

    // The rates to the base currency that make both legs weigh the same.
    const user = await db.users.get(userId);
    if (!user) throw new Error("No existe el usuario");
    const fromRate =
        fromCurrency === user.baseCurrency
            ? 1
            : toCurrency === user.baseCurrency
              ? input.received / input.amount
              : input.baseRate;
    const toRate =
        toCurrency === user.baseCurrency ? 1 : (input.amount * fromRate) / input.received;

    // Each leg is a transaction with a single item, checked like any other.
    const from = legInput(input, input.fromAccountId, fromCurrency, -input.amount, fromRate);
    const to = legInput(input, input.toAccountId, toCurrency, input.received, toRate);
    if (previous) {
        from.items[0].id = previous.from.items[0].id;
        to.items[0].id = previous.to.items[0].id;
    }
    await checkInput(userId, from, previous?.from ?? null);
    await checkInput(userId, to, previous?.to ?? null);

    return {
        from,
        to,
        exchangeRate: fromCurrency === toCurrency ? null : input.received / input.amount,
    };
}

/**
 * The currency of one side of a transfer: its account's, or for a purged
 * account, the one its leg was already in.
 */
async function currencyOf(
    accountId: string | null,
    previous: TransactionWithItems | undefined,
): Promise<string> {
    const account = accountId === null ? undefined : await db.accounts.get(accountId);
    const currency = account?.currency ?? previous?.items[0].currency;
    if (currency === undefined) throw new Error("Elige las dos cuentas");
    return currency;
}

/**
 * One leg as a transaction of a single item, named after the transfer.
 */
function legInput(
    input: TransferInput,
    accountId: string | null,
    currency: string,
    amount: number,
    exchangeRate: number,
): TransactionInput {
    return {
        accountId,
        name: input.name,
        timestamp: input.timestamp,
        items: [
            {
                name: input.name,
                typeId: input.typeId,
                currency,
                quantity: 1,
                amount,
                exchangeRate,
            },
        ],
    };
}

/**
 * Writes one leg with its item, new or over the stored one. Runs inside the
 * caller's transaction.
 */
async function writeLeg(
    transfer: Transfer,
    input: TransactionInput,
    existing: TransactionWithItems | undefined,
    timestamp: string,
): Promise<void> {
    const leg: Transaction = {
        id: existing?.id ?? newId(),
        userId: transfer.userId,
        accountId: input.accountId,
        accountRate: null,
        name: input.name.trim(),
        timestamp: input.timestamp,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: transfer.id,
        fromSavings: false,
        createdAt: existing?.createdAt ?? timestamp,
        updatedAt: timestamp,
        deletedAt: null,
    };
    const items = input.items.map((item, position) =>
        toItem(leg, item, position, timestamp, existing?.items[position]),
    );

    await db.transactions.put(leg);
    await db.transactionItems.bulkPut(items);
}

/**
 * Replaces what the user decides about a transfer, rewriting both legs. The
 * transfer and its legs get the same `updatedAt`, since they change together.
 * The occurrence of a saving it executed keeps what now reaches the
 * destination (RF10).
 */
export async function updateTransfer(id: string, input: TransferInput): Promise<Transfer> {
    return db.transaction(
        "rw",
        [
            db.transfers,
            db.transactions,
            db.transactionItems,
            db.accounts,
            db.transactionTypes,
            db.users,
            db.scheduledOccurrences,
            db.creditStatements,
        ],
        async () => {
            const { transfer: current, from, to } = await requireTransfer(id);
            const plan = await planLegs(current.userId, input, { from, to });
            const sameCard = input.toAccountId === current.toAccountId;
            const statementId =
                input.statementId !== undefined
                    ? input.statementId
                    : sameCard
                      ? current.statementId
                      : null;
            await checkStatement(
                statementId,
                input.toAccountId,
                sameCard ? current.statementId : null,
            );
            const setAside =
                input.setAside === undefined ? storedSetAside(current) : input.setAside;
            await checkSetAside(current.userId, setAside, current.setAsideCardId);

            const timestamp = now();
            const updated: Transfer = {
                ...current,
                fromAccountId: input.fromAccountId,
                toAccountId: input.toAccountId,
                timestamp: input.timestamp,
                exchangeRate: plan.exchangeRate,
                statementId,
                setAsideCardId: setAside?.cardId ?? null,
                setAsideFrom: setAside?.from ?? null,
                setAsideTo: setAside?.to ?? null,
                updatedAt: timestamp,
            };

            await db.transfers.put(updated);
            await writeLeg(updated, plan.from, from, timestamp);
            await writeLeg(updated, plan.to, to, timestamp);

            // What the saving it executed moved, now.
            const occurrence = current.scheduledOccurrenceId
                ? await db.scheduledOccurrences.get(current.scheduledOccurrenceId)
                : undefined;
            if (occurrence && !occurrence.deletedAt && occurrence.status === "PAID") {
                const [arriving] = plan.to.items;
                await db.scheduledOccurrences.put({
                    ...occurrence,
                    amount: arriving.amount,
                    exchangeRate: arriving.exchangeRate,
                    baseAmount: arriving.amount * arriving.exchangeRate,
                    updatedAt: timestamp,
                });
            }
            return updated;
        },
    );
}

/**
 * A set-aside must be for a credit card of the user and cover a range of days
 * in order (decision 126). The card it already had stays valid if deleted
 * since, so an unrelated edit does not fail because of it.
 */
async function checkSetAside(
    userId: string,
    setAside: SetAside | null,
    previous: string | null,
): Promise<void> {
    if (setAside === null) return;
    const card = await db.accounts.get(setAside.cardId);
    if (card?.userId !== userId || card.type !== "CREDIT_CARD") {
        throw new Error("Un abono aparta para una tarjeta de crédito");
    }
    if (card.deletedAt && card.id !== previous) throw new Error("La tarjeta está eliminada");
    const day = /^\d{4}-\d{2}-\d{2}$/;
    if (!day.test(setAside.from) || !day.test(setAside.to) || setAside.from > setAside.to) {
        throw new Error("Los días que cubre el abono no están en orden");
    }
}

/**
 * The set-aside a stored transfer is, or null.
 */
function storedSetAside(transfer: Transfer): SetAside | null {
    const { setAsideCardId: cardId, setAsideFrom: from, setAsideTo: to } = transfer;
    return cardId !== null && from !== null && to !== null ? { cardId, from, to } : null;
}

/**
 * Looks a live transfer up with its two live legs, failing when it does not
 * exist, was deleted, or its legs do not form a pair.
 */
async function requireTransfer(
    id: string,
): Promise<{ transfer: Transfer; from: TransactionWithItems; to: TransactionWithItems }> {
    const transfer = await db.transfers.get(id);
    if (!transfer || transfer.deletedAt) throw new Error(`No existe el traspaso ${id}`);

    const transactions = await db.transactions.where("transferId").equals(id).toArray();
    const legs = await Promise.all(
        transactions
            .filter((transaction) => !transaction.deletedAt)
            .map(async (transaction) => ({
                ...transaction,
                items: (
                    await db.transactionItems
                        .where("transactionId")
                        .equals(transaction.id)
                        .toArray()
                ).filter((item) => !item.deletedAt),
            })),
    );
    const pair = transferLegs(legs);
    if (!pair) throw new Error(`El traspaso ${id} no tiene sus dos patas`);
    return { transfer, ...pair };
}

/**
 * Deletes a transfer with both legs and their items: neither leg can be
 * deleted alone (RF5). Like a transaction's, `deletedAt` is only the tombstone
 * that carries the deletion to other devices (RF12).
 *
 * The occurrence of a saving it executed is pending again, as an occurrence
 * whose payment is deleted (decision 42): back to the saving's fixed amount,
 * or to being computed from the month, unless the user had set it by hand.
 * If the saving was deleted, the occurrence goes with it.
 */
export async function deleteTransfer(id: string): Promise<void> {
    const tables = [
        db.transfers,
        db.transactions,
        db.transactionItems,
        db.scheduledOccurrences,
        db.savingSchedules,
    ];
    await db.transaction("rw", tables, async () => {
        const { transfer, from, to } = await requireTransfer(id);
        const timestamp = now();
        const tombstone = { deletedAt: timestamp, updatedAt: timestamp };

        // The occurrence it executed, reopened.
        const occurrence = transfer.scheduledOccurrenceId
            ? await db.scheduledOccurrences.get(transfer.scheduledOccurrenceId)
            : undefined;
        if (occurrence && !occurrence.deletedAt && occurrence.status === "PAID") {
            const saving = await db.savingSchedules.get(occurrence.savingScheduleId ?? "");
            if (!saving || saving.deletedAt) {
                await db.scheduledOccurrences.put({ ...occurrence, ...tombstone });
            } else {
                const amount = occurrence.edited ? occurrence.amount : (saving.amount ?? 0);
                await db.scheduledOccurrences.put({
                    ...occurrence,
                    status: "PENDING",
                    amount,
                    baseAmount: amount * occurrence.exchangeRate,
                    updatedAt: timestamp,
                });
            }
        }

        await db.transfers.put({ ...transfer, ...tombstone });
        for (const { items, ...leg } of [from, to]) {
            await db.transactions.put({ ...leg, ...tombstone });
            await db.transactionItems.bulkPut(items.map((item) => ({ ...item, ...tombstone })));
        }
    });
}

/**
 * Leaves the transfers of a purged account without it, on whichever side it
 * was. The transfer survives with that leg orphaned (MODEL.md § Transfer);
 * the leg itself loses its account with the rest of the account's
 * transactions. The set-asides for a purged card stay as plain transfers
 * (decision 126). Runs inside the caller's transaction.
 */
export async function detachAccountFromTransfers(
    accountId: string,
    timestamp: string,
): Promise<void> {
    const leaving = await db.transfers.where("fromAccountId").equals(accountId).toArray();
    const entering = await db.transfers.where("toAccountId").equals(accountId).toArray();
    await db.transfers.bulkPut([
        ...leaving.map((transfer) => ({ ...transfer, fromAccountId: null, updatedAt: timestamp })),
        ...entering.map((transfer) => ({
            ...transfer,
            toAccountId: null,
            statementId: null,
            updatedAt: timestamp,
        })),
    ]);

    // Read after the write above, so a set-aside that also lost its
    // destination keeps that change.
    const setAsides = await db.transfers.where("setAsideCardId").equals(accountId).toArray();
    await db.transfers.bulkPut(
        setAsides.map((transfer) => ({
            ...transfer,
            setAsideCardId: null,
            setAsideFrom: null,
            setAsideTo: null,
            updatedAt: timestamp,
        })),
    );
}
