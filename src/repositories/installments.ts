import Dexie from "dexie";
import { db } from "../lib/db";
import { derivedId, newId, now } from "../lib/id";
import {
    bearsInterest,
    cuotaDate,
    cuotaMonth,
    cuotaNumber,
    defaultCuotaValues,
    heldBy,
    statementClosingIn,
} from "../lib/installments";
import { timestampToDay, transactionTotal } from "../lib/transactions";
import type {
    Account,
    CreditStatement,
    InstallmentPurchase,
    RecurringSplit,
    ScheduledOccurrence,
} from "../types";
import { checkSplits, isDay, requireUser, writeSplits, type SplitInput } from "./recurring";
import {
    createTransaction,
    writeTables as transactionTables,
    type TransactionInput,
    type TransactionWithItems,
} from "./transactions";

/**
 * Everything about a purchase in installments the user decides (RF13). The
 * currency is not here: it is the card's.
 *
 * `values` are the value of each cuota, from the first, when they are not all
 * alike, null for one still unknown; null when they are, which `cuotaAmount`
 * then says, or when none is known yet. `keepAvailable`, on a purchase made
 * before the card was registered, says the credit the user registered for the
 * card already took it off (decision 102).
 */
export type InstallmentInput = Pick<
    InstallmentPurchase,
    | "accountId"
    | "typeId"
    | "name"
    | "amount"
    | "installments"
    | "priorInstallments"
    | "firstMonth"
    | "purchaseDate"
    | "cuotaAmount"
> & { values: (number | null)[] | null; splits: SplitInput[]; keepAvailable?: boolean };

/**
 * The user's purchases in installments that have not been deleted, newest
 * purchase first.
 */
export async function listInstallments(userId: string): Promise<InstallmentPurchase[]> {
    const purchases = await db.installmentPurchases.where("userId").equals(userId).toArray();
    return purchases
        .filter((purchase) => !purchase.deletedAt)
        .sort(
            (a, b) =>
                b.purchaseDate.localeCompare(a.purchaseDate) || a.name.localeCompare(b.name, "es"),
        );
}

/**
 * The live cuotas of the user's purchases in installments, by due date. Those
 * of recurrences and savings are read with them.
 */
export async function listCuotas(userId: string): Promise<ScheduledOccurrence[]> {
    const occurrences = await db.scheduledOccurrences.where("userId").equals(userId).toArray();
    return occurrences
        .filter((occurrence) => !occurrence.deletedAt && occurrence.installmentPurchaseId !== null)
        .sort(
            (a, b) =>
                a.date.localeCompare(b.date) || a.scheduledDate.localeCompare(b.scheduledDate),
        );
}

/**
 * The live splits of the user's purchases in installments.
 */
export async function listInstallmentSplits(userId: string): Promise<RecurringSplit[]> {
    const splits = await db.recurringSplits.where("userId").equals(userId).toArray();
    return splits.filter((split) => !split.deletedAt && split.installmentPurchaseId !== null);
}

/**
 * Registers a purchase in installments with its splits, and materializes every
 * cuota at once (decision 97): the first ones as billed before it was
 * registered, the rest pending.
 *
 * When the card's registered credit already took the purchase off, the card's
 * initial balance gives back what the purchase holds, so the credit available
 * stays what the bank showed (decision 102).
 */
export async function createInstallment(
    userId: string,
    input: InstallmentInput,
): Promise<InstallmentPurchase> {
    return db.transaction("rw", writeTables(), async () => {
        const card = await checkInput(userId, input, null);

        const timestamp = now();
        const purchase: InstallmentPurchase = {
            id: newId(),
            userId,
            accountId: card.id,
            typeId: input.typeId,
            name: input.name.trim(),
            currency: card.currency,
            amount: input.amount,
            installments: input.installments,
            priorInstallments: input.priorInstallments,
            firstMonth: input.firstMonth,
            purchaseDate: input.purchaseDate,
            cuotaAmount: input.cuotaAmount,
            createdAt: timestamp,
            updatedAt: timestamp,
            deletedAt: null,
        };
        await db.installmentPurchases.add(purchase);
        await writeSplits(purchase, "installmentPurchaseId", input.splits, timestamp);
        const cuotas = await syncCuotas(purchase, card, input.values, timestamp);

        // What the bank already took off when the card was registered.
        const user = await requireUser(userId);
        if (
            input.keepAvailable &&
            input.purchaseDate < timestampToDay(card.createdAt, user.timezone)
        ) {
            // A purchase with interest holds as much more as the card says (decision 136).
            const estimated = heldBy(
                purchase,
                cuotas,
                card.installmentRelease ?? "GRADUAL",
                new Set(),
            );
            const held = bearsInterest(purchase, cuotas)
                ? estimated * (1 + card.capitalFactor)
                : estimated;
            await db.accounts.put({
                ...card,
                initialBalance: card.initialBalance + held,
                updatedAt: timestamp,
            });
        }
        return purchase;
    });
}

/**
 * The tables a write on purchases in installments may touch: the purchases,
 * their cuotas and splits, plus what checking and placing them reads.
 */
function writeTables(): Dexie.Table[] {
    return [
        db.installmentPurchases,
        db.scheduledOccurrences,
        db.recurringSplits,
        db.contacts,
        db.accounts,
        db.transactionTypes,
        db.creditStatements,
        db.users,
    ];
}

/**
 * Checks a purchase in installments before writing it, and returns its card.
 * `previous` is the stored version when editing, with its live cuotas: a
 * deleted card, type or person it already had stays valid, and what was
 * already confirmed cannot change under it.
 */
async function checkInput(
    userId: string,
    input: InstallmentInput,
    previous: { purchase: InstallmentPurchase; cuotas: ScheduledOccurrence[] } | null,
): Promise<Account> {
    if (input.name.trim() === "") throw new Error("Ponle un nombre a la compra");
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
        throw new Error("El monto de la compra tiene que ser mayor que cero");
    }
    if (
        !Number.isInteger(input.installments) ||
        input.installments < 1 ||
        input.installments > 99
    ) {
        throw new Error("El número de cuotas es un entero entre 1 y 99");
    }
    if (
        !Number.isInteger(input.priorInstallments) ||
        input.priorInstallments < 0 ||
        input.priorInstallments >= input.installments
    ) {
        throw new Error("Las cuotas ya cobradas tienen que ser menos que el total");
    }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.firstMonth)) {
        throw new Error("Elige la facturación de la cuota");
    }
    if (!isDay(input.purchaseDate)) throw new Error("La fecha de compra no es válida");
    if (
        input.cuotaAmount !== null &&
        (!Number.isFinite(input.cuotaAmount) || input.cuotaAmount <= 0)
    ) {
        throw new Error("El valor de la cuota tiene que ser mayor que cero");
    }
    if (input.values !== null) {
        if (input.values.length !== input.installments) {
            throw new Error("Falta el valor de alguna cuota");
        }
        if (
            input.values.some((value) => value !== null && (!Number.isFinite(value) || value <= 0))
        ) {
            throw new Error("El valor de cada cuota tiene que ser mayor que cero");
        }
    }

    // What was confirmed stays where it is: its card, its statement, and
    // its place among the cuotas.
    const confirmed = previous?.cuotas.filter((cuota) => cuota.status === "PAID") ?? [];
    if (previous && confirmed.length > 0) {
        if (input.accountId !== previous.purchase.accountId) {
            throw new Error("Ya hay cuotas confirmadas: la tarjeta no se puede cambiar");
        }
        if (input.firstMonth !== previous.purchase.firstMonth) {
            throw new Error("Ya hay cuotas confirmadas: sus facturaciones no se pueden cambiar");
        }
        const numbers = confirmed.map((cuota) => cuotaNumber(previous.purchase, cuota));
        if (Math.max(...numbers) > input.installments) {
            throw new Error("Ya hay cuotas confirmadas después de la última que indicas");
        }
        if (Math.min(...numbers) <= input.priorInstallments) {
            throw new Error("Una cuota confirmada aquí no puede contar como cobrada antes");
        }
    }

    // The card: a credit card of the user with a closing day, whose
    // statements bill the cuotas, or the one it already had.
    const card = await db.accounts.get(input.accountId);
    if (card?.userId !== userId) throw new Error("La tarjeta no existe");
    if (card.type !== "CREDIT_CARD")
        throw new Error("Una compra en cuotas va en una tarjeta de crédito");
    if (card.deletedAt && input.accountId !== previous?.purchase.accountId) {
        throw new Error("La tarjeta está eliminada");
    }
    if (card.statementClosingDay === null) {
        throw new Error(`Indica primero el día de facturación de ${card.name}`);
    }
    const user = await requireUser(userId);
    if (card.currency !== user.baseCurrency) {
        throw new Error(`Una compra en cuotas va en ${user.baseCurrency}`);
    }

    // The type: an expense leaf of the user, or the one it already had.
    const type = await db.transactionTypes.get(input.typeId);
    if (type?.userId !== userId) throw new Error("La categoría no existe");
    if (type.kind !== "EXPENSE") throw new Error("Una compra en cuotas es un gasto");
    if (input.typeId !== previous?.purchase.typeId) {
        if (type.deletedAt) throw new Error(`${type.name} está eliminada`);
        const children = await db.transactionTypes.where("parentId").equals(type.id).toArray();
        if (children.some((child) => !child.deletedAt)) {
            throw new Error(`Elige una subcategoría de ${type.name}`);
        }
    }

    const previousContactIds = previous
        ? (await splitsOf(previous.purchase.id)).map((split) => split.contactId)
        : [];
    await checkSplits(userId, input.splits, previousContactIds);
    return card;
}

/**
 * Brings a purchase's cuotas in line with it (decisions 97, 98 and 109): one
 * per month from `firstMonth`, due on the day the statement that closes in
 * it is paid, the first `priorInstallments` billed before the purchase was
 * registered and the rest pending, unless confirmed. Confirmed cuotas are
 * never touched but for their date; cuotas past the last one go away.
 *
 * `values`, when given, are what the user typed for each cuota: a cuota with
 * one is edited, and one without goes back to the purchase's value or the
 * estimate. Left out, each cuota keeps what it had. Returns the live cuotas,
 * by number. Runs inside the caller's transaction.
 */
async function syncCuotas(
    purchase: InstallmentPurchase,
    card: Account,
    values: (number | null)[] | null | undefined,
    timestamp: string,
): Promise<ScheduledOccurrence[]> {
    const statements = await liveStatements(card.id);
    const existing = await cuotasOfPurchase(purchase.id);
    const bySlot = new Map(existing.map((cuota) => [cuota.scheduledDate, cuota]));
    const defaults = defaultCuotaValues(purchase);
    const writes: ScheduledOccurrence[] = [];
    const live: ScheduledOccurrence[] = [];

    // Each cuota, created if missing or brought up to date. The id comes from
    // the purchase and the month, so two devices create the same row
    // (decision 25).
    for (let number = 1; number <= purchase.installments; number++) {
        const month = cuotaMonth(purchase.firstMonth, number);
        const slot = `${month}-01`;
        const current = bySlot.get(slot);
        const date = cuotaDate(card, month, statements);
        const typed = values?.[number - 1] ?? null;
        const edited = values === undefined ? (current?.edited ?? false) : typed !== null;
        const amount =
            typed ??
            (values === undefined && current?.edited ? current.amount : defaults[number - 1]);

        if (current && !current.deletedAt && current.status === "PAID") {
            // Only its value, when the user corrects it, and its date.
            const next = {
                ...current,
                date,
                ...(typed !== null && { amount: typed, baseAmount: typed, edited: true }),
            };
            if (next.date !== current.date || next.amount !== current.amount) {
                writes.push({ ...next, updatedAt: timestamp });
            }
            live.push(next);
            continue;
        }

        const status = number <= purchase.priorInstallments ? "SKIPPED" : "PENDING";
        const next: ScheduledOccurrence = {
            id: current?.id ?? (await Dexie.waitFor(derivedId(purchase.id, slot))),
            userId: purchase.userId,
            recurringTransactionId: null,
            savingScheduleId: null,
            installmentPurchaseId: purchase.id,
            scheduledDate: slot,
            date,
            amount,
            exchangeRate: 1,
            baseAmount: amount,
            status,
            edited,
            createdAt: current?.createdAt ?? timestamp,
            updatedAt: timestamp,
            deletedAt: null,
        };
        if (
            !current ||
            current.deletedAt ||
            current.date !== date ||
            current.amount !== amount ||
            current.status !== status ||
            current.edited !== edited
        ) {
            writes.push(next);
            live.push(next);
        } else {
            live.push(current);
        }
    }

    // Cuotas the purchase no longer has, after an edit.
    const slots = new Set(live.map((cuota) => cuota.scheduledDate));
    for (const cuota of existing) {
        if (cuota.deletedAt || slots.has(cuota.scheduledDate)) continue;
        writes.push({ ...cuota, deletedAt: timestamp, updatedAt: timestamp });
    }
    await db.scheduledOccurrences.bulkPut(writes);
    return live;
}

/**
 * The live statements of a card. Runs inside the caller's transaction.
 */
async function liveStatements(cardId: string): Promise<CreditStatement[]> {
    const statements = await db.creditStatements.where("accountId").equals(cardId).toArray();
    return statements.filter((statement) => !statement.deletedAt);
}

/**
 * Every cuota of a purchase, tombstones included.
 */
async function cuotasOfPurchase(purchaseId: string): Promise<ScheduledOccurrence[]> {
    return db.scheduledOccurrences.where("installmentPurchaseId").equals(purchaseId).toArray();
}

/**
 * The live splits of a purchase.
 */
async function splitsOf(purchaseId: string): Promise<RecurringSplit[]> {
    const splits = await db.recurringSplits
        .where("installmentPurchaseId")
        .equals(purchaseId)
        .toArray();
    return splits.filter((split) => !split.deletedAt);
}

/**
 * Moves the cuotas of every live purchase to the payment day of their
 * statements, which the user or the card may have moved since (decisions 98
 * and 109). It runs whenever the purchases are loaded, after the
 * statements are materialized.
 */
export async function ensureCuotas(userId: string): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const purchases = await db.installmentPurchases.where("userId").equals(userId).toArray();
        for (const purchase of purchases) {
            if (purchase.deletedAt) continue;
            const card = await db.accounts.get(purchase.accountId);
            if (!card) continue;
            await syncCuotas(purchase, card, undefined, now());
        }
    });
}

/**
 * Replaces what the user decides about a purchase in installments, affecting
 * only the cuotas not confirmed yet (RF13).
 */
export async function updateInstallment(
    id: string,
    input: InstallmentInput,
): Promise<InstallmentPurchase> {
    return db.transaction("rw", writeTables(), async () => {
        const current = await requireInstallment(id);
        const cuotas = (await cuotasOfPurchase(id)).filter((cuota) => !cuota.deletedAt);
        const card = await checkInput(current.userId, input, { purchase: current, cuotas });

        const timestamp = now();
        const updated: InstallmentPurchase = {
            ...current,
            accountId: card.id,
            typeId: input.typeId,
            name: input.name.trim(),
            currency: card.currency,
            amount: input.amount,
            installments: input.installments,
            priorInstallments: input.priorInstallments,
            firstMonth: input.firstMonth,
            purchaseDate: input.purchaseDate,
            cuotaAmount: input.cuotaAmount,
            updatedAt: timestamp,
        };
        await db.installmentPurchases.put(updated);
        await writeSplits(updated, "installmentPurchaseId", input.splits, timestamp);
        await syncCuotas(updated, card, input.values, timestamp);
        return updated;
    });
}

/**
 * Sets the value of some cuotas, by number, leaving the rest as they are: the
 * ones asked before paying the first statement with a cuota, or a correction
 * later (RF13). The part of the purchase each one pays off follows from them
 * (decision 103).
 */
export async function setCuotaValues(id: string, values: Map<number, number>): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const purchase = await requireInstallment(id);
        for (const value of values.values()) {
            if (!Number.isFinite(value) || value <= 0) {
                throw new Error("El valor de cada cuota tiene que ser mayor que cero");
            }
        }
        const card = await db.accounts.get(purchase.accountId);
        if (!card) throw new Error("La tarjeta no existe");

        // What every cuota has now, with the new values on top.
        const cuotas = (await cuotasOfPurchase(id)).filter((cuota) => !cuota.deletedAt);
        const typed = Array.from({ length: purchase.installments }, (_, index) => {
            const number = index + 1;
            const cuota = cuotas.find((candidate) => cuotaNumber(purchase, candidate) === number);
            return values.get(number) ?? (cuota?.edited ? cuota.amount : null);
        });
        await syncCuotas(purchase, card, typed, now());
    });
}

/**
 * Looks a live purchase in installments up, failing when it does not exist
 * or was deleted.
 */
async function requireInstallment(id: string): Promise<InstallmentPurchase> {
    const purchase = await db.installmentPurchases.get(id);
    if (!purchase || purchase.deletedAt) throw new Error(`No existe la compra en cuotas ${id}`);
    return purchase;
}

/**
 * Deletes a purchase in installments (RF13), which gives the card back the
 * credit it held. Like a recurrence, it is not restored. Its pending cuotas,
 * those billed before it was registered and its splits go with it; confirmed
 * ones stay, with the transactions that confirmed them.
 */
export async function deleteInstallment(id: string): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const current = await requireInstallment(id);
        const timestamp = now();

        const unconfirmed = (await cuotasOfPurchase(id)).filter(
            (cuota) => !cuota.deletedAt && cuota.status !== "PAID",
        );
        await db.scheduledOccurrences.bulkPut(
            unconfirmed.map((cuota) => ({ ...cuota, deletedAt: timestamp, updatedAt: timestamp })),
        );
        await db.recurringSplits.bulkPut(
            (await splitsOf(id)).map((split) => ({
                ...split,
                deletedAt: timestamp,
                updatedAt: timestamp,
            })),
        );
        await db.installmentPurchases.put({
            ...current,
            deletedAt: timestamp,
            updatedAt: timestamp,
        });
    });
}

/**
 * Confirms a pending cuota with the card transaction that bills it (RF13),
 * which the user may have changed from what the cuota said. The transaction
 * goes to the cuota's statement, whatever its date says, and the cuota keeps
 * the value it was billed for (decision 99). The parts adjudicated to other
 * people become debts owed to the user, due on the cuota's date, as when an
 * occurrence of a recurrence is paid (RF7).
 */
export async function confirmCuota(
    id: string,
    input: TransactionInput,
): Promise<TransactionWithItems> {
    return db.transaction("rw", [...writeTables(), ...transactionTables()], async () => {
        const cuota = await db.scheduledOccurrences.get(id);
        if (!cuota || cuota.deletedAt || cuota.installmentPurchaseId === null) {
            throw new Error(`No existe la cuota ${id}`);
        }
        if (cuota.status !== "PENDING") throw new Error("Solo se confirma una cuota pendiente");
        const purchase = await requireInstallment(cuota.installmentPurchaseId);
        if (input.accountId !== purchase.accountId) {
            throw new Error("La cuota se cobra en la tarjeta de la compra");
        }

        const statement = statementClosingIn(
            purchase.accountId,
            cuota.scheduledDate.slice(0, 7),
            await liveStatements(purchase.accountId),
        );
        if (!statement) throw new Error("La facturación de esta cuota todavía no empieza");

        const transaction = await createTransaction(
            purchase.userId,
            { ...input, statementId: statement.id },
            { scheduledOccurrenceId: id, shareDueDate: cuota.date },
        );
        const billed = Math.abs(transactionTotal(transaction.items));
        await db.scheduledOccurrences.put({
            ...cuota,
            status: "PAID",
            ...(billed !== cuota.amount && { amount: billed, baseAmount: billed, edited: true }),
            updatedAt: now(),
        });
        return transaction;
    });
}

/**
 * How many live purchases in installments use any of these types. It is what
 * purging a type reassigns, and what keeps it an expense.
 */
export async function countInstallmentsOfTypes(typeIds: string[]): Promise<number> {
    const purchases = await db.installmentPurchases.where("typeId").anyOf(typeIds).toArray();
    return purchases.filter((purchase) => !purchase.deletedAt).length;
}

/**
 * How many live purchases in installments of any of these types share with
 * other people, which keeps the types from stopping being expenses.
 */
export async function countSharedInstallmentsOfTypes(typeIds: string[]): Promise<number> {
    const purchases = await db.installmentPurchases.where("typeId").anyOf(typeIds).toArray();
    let shared = 0;
    for (const purchase of purchases) {
        if (!purchase.deletedAt && (await splitsOf(purchase.id)).length > 0) shared++;
    }
    return shared;
}

/**
 * Moves every purchase in installments of a type to another one: to the
 * wildcard when the type is purged, or to a leaf's first child when it gets
 * one (decisions 13 and 31). Deleted ones move too. Runs inside the caller's
 * transaction.
 */
export async function retypeInstallments(
    fromTypeId: string,
    toTypeId: string,
    timestamp: string,
): Promise<void> {
    const purchases = await db.installmentPurchases.where("typeId").equals(fromTypeId).toArray();
    await db.installmentPurchases.bulkPut(
        purchases.map((purchase) => ({ ...purchase, typeId: toTypeId, updatedAt: timestamp })),
    );
}

/**
 * Removes for good the purchases in installments of a card being purged, with
 * their cuotas and splits, as its statements (decision 106): without the card
 * they bill nowhere. The transactions that confirmed cuotas stay, without the
 * card. Runs inside the caller's transaction.
 */
export async function purgeInstallmentsOf(cardId: string): Promise<void> {
    const purchases = await db.installmentPurchases.where("accountId").equals(cardId).toArray();
    for (const purchase of purchases) {
        await db.scheduledOccurrences.where("installmentPurchaseId").equals(purchase.id).delete();
        await db.recurringSplits.where("installmentPurchaseId").equals(purchase.id).delete();
    }
    await db.installmentPurchases.bulkDelete(purchases.map((purchase) => purchase.id));
}
