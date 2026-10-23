import Dexie from "dexie";
import { parseDay } from "../lib/dates";
import { db } from "../lib/db";
import { derivedId, newId, now } from "../lib/id";
import { addDays, addMonths, calendar, HORIZON_MONTHS } from "../lib/recurrence";
import { latestRate, timestampToDay } from "../lib/transactions";
import type { RecurringSplit, RecurringTransaction, ScheduledOccurrence, User } from "../types";
import {
    createTransaction,
    writeTables as transactionTables,
    type TransactionInput,
    type TransactionWithItems,
} from "./transactions";

/**
 * One person's part of a recurrence, as the user decides it (RF7, RF8).
 */
export type SplitInput = Pick<RecurringSplit, "contactId" | "mode" | "value">;

/**
 * Everything about a recurrence the user decides, its splits included. The
 * currency is not here: it is the account's, as in a transaction (RF4).
 * `isInstallment` left out is false on a new one, and what it was on an edit.
 */
export type RecurringInput = Pick<
    RecurringTransaction,
    | "accountId"
    | "typeId"
    | "name"
    | "amount"
    | "recurrence"
    | "startDate"
    | "endDate"
    | "totalRepetitions"
    | "referenceRate"
> & { splits: SplitInput[]; isInstallment?: boolean };

/**
 * What the user can change on a single occurrence without touching its
 * recurrence (RF7).
 */
export type OccurrenceInput = Pick<ScheduledOccurrence, "date" | "amount">;

/**
 * The user's recurrences that have not been deleted, by name.
 */
export async function listRecurring(userId: string): Promise<RecurringTransaction[]> {
    const recurring = await db.recurringTransactions.where("userId").equals(userId).toArray();
    return recurring
        .filter((candidate) => !candidate.deletedAt)
        .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/**
 * The user's occurrences of recurrences that have not been deleted, by due
 * date. Those of savings are read with their savings (RF10).
 */
export async function listOccurrences(userId: string): Promise<ScheduledOccurrence[]> {
    const occurrences = await db.scheduledOccurrences.where("userId").equals(userId).toArray();
    return occurrences
        .filter((occurrence) => !occurrence.deletedAt && occurrence.recurringTransactionId !== null)
        .sort(
            (a, b) =>
                a.date.localeCompare(b.date) || a.scheduledDate.localeCompare(b.scheduledDate),
        );
}

/** An occurrence that more than one live payment pays (decision 68). */
export interface PaidTwice {
    occurrence: ScheduledOccurrence;
    /** Its recurrence's or its saving's. */
    name: string;
    /** What paid it: transactions for a recurrence, transfers for a saving. */
    transactionIds: string[];
    transferIds: string[];
}

/**
 * The occurrences, of recurrences and savings alike, that two devices paid
 * offline. Both payments are kept, since both moved money; the user decides
 * which one goes.
 */
export async function listPaidTwice(userId: string): Promise<PaidTwice[]> {
    const payers = new Map<string, { transactionIds: string[]; transferIds: string[] }>();
    /** The payments of an occurrence found so far. */
    function of(occurrenceId: string): { transactionIds: string[]; transferIds: string[] } {
        const found = payers.get(occurrenceId) ?? { transactionIds: [], transferIds: [] };
        payers.set(occurrenceId, found);
        return found;
    }
    for (const payment of await db.transactions.where("userId").equals(userId).toArray()) {
        if (payment.scheduledOccurrenceId && !payment.deletedAt) {
            of(payment.scheduledOccurrenceId).transactionIds.push(payment.id);
        }
    }
    for (const transfer of await db.transfers.where("userId").equals(userId).toArray()) {
        if (transfer.scheduledOccurrenceId && !transfer.deletedAt) {
            of(transfer.scheduledOccurrenceId).transferIds.push(transfer.id);
        }
    }

    const twice: PaidTwice[] = [];
    for (const [id, { transactionIds, transferIds }] of payers) {
        if (transactionIds.length + transferIds.length < 2) continue;
        const occurrence = await db.scheduledOccurrences.get(id);
        if (!occurrence || occurrence.deletedAt) continue;
        const parent = occurrence.recurringTransactionId
            ? await db.recurringTransactions.get(occurrence.recurringTransactionId)
            : await db.savingSchedules.get(occurrence.savingScheduleId ?? "");
        twice.push({ occurrence, name: parent?.name ?? "", transactionIds, transferIds });
    }
    return twice.sort((a, b) => a.occurrence.date.localeCompare(b.occurrence.date));
}

/**
 * The live splits of the user's recurrences. Those of purchases in
 * installments are read with them (RF13).
 */
export async function listSplits(userId: string): Promise<RecurringSplit[]> {
    const splits = await db.recurringSplits.where("userId").equals(userId).toArray();
    return splits.filter((split) => !split.deletedAt && split.recurringTransactionId !== null);
}

/**
 * Registers a recurrence with its splits, and materializes its occurrences up
 * to the horizon, past ones included: an occurrence before today is overdue,
 * not gone.
 */
export async function createRecurring(
    userId: string,
    input: RecurringInput,
): Promise<RecurringTransaction> {
    return db.transaction("rw", writeTables(), async () => {
        const { currency, referenceRate } = await checkInput(userId, input, null, []);

        const { splits, ...fields } = input;
        const timestamp = now();
        const recurring: RecurringTransaction = {
            ...fields,
            id: newId(),
            userId,
            name: input.name.trim(),
            currency,
            referenceRate,
            status: "ACTIVE",
            isInstallment: input.isInstallment ?? false,
            createdAt: timestamp,
            updatedAt: timestamp,
            deletedAt: null,
        };
        await db.recurringTransactions.add(recurring);
        await writeSplits(recurring, "recurringTransactionId", splits, timestamp);
        return syncOccurrences(recurring);
    });
}

/**
 * The tables a write on recurrences may touch: the recurrences, their
 * occurrences and splits, plus what checking and projecting them reads.
 */
function writeTables(): Dexie.Table[] {
    return [
        db.recurringTransactions,
        db.scheduledOccurrences,
        db.recurringSplits,
        db.contacts,
        db.accounts,
        db.transactionTypes,
        db.transactionItems,
        db.users,
    ];
}

/**
 * Checks a recurrence before writing it, and resolves what the input leaves
 * implicit: the currency, from the account, and the reference rate.
 * `previous` is the stored version when editing, with the people it already
 * shared with: a deleted account, type or person it already had stays valid,
 * so editing anything else does not fail because of it.
 */
async function checkInput(
    userId: string,
    input: RecurringInput,
    previous: RecurringTransaction | null,
    previousContactIds: string[],
): Promise<Pick<RecurringTransaction, "currency" | "referenceRate">> {
    if (input.name.trim() === "") throw new Error("Ponle un nombre a la recurrencia");
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
        throw new Error("El monto tiene que ser mayor que cero");
    }

    // The calendar: a start, and at most one way to end after it.
    if (!isDay(input.startDate)) throw new Error("La fecha de inicio no es válida");
    if (input.endDate !== null && input.totalRepetitions !== null) {
        throw new Error("Termina en una fecha o tras un número de repeticiones, no ambas");
    }
    if (input.endDate !== null && (!isDay(input.endDate) || input.endDate < input.startDate)) {
        throw new Error("La fecha de término tiene que ser posterior al inicio");
    }
    if (
        input.totalRepetitions !== null &&
        (!Number.isInteger(input.totalRepetitions) || input.totalRepetitions < 1)
    ) {
        throw new Error("Las repeticiones son un número entero mayor que cero");
    }

    // The account: an active one of the user, or the one it already had.
    let currency = previous?.currency;
    if (input.accountId === null) {
        if (previous?.accountId !== null) throw new Error("Elige una cuenta");
    } else {
        const account = await db.accounts.get(input.accountId);
        if (account?.userId !== userId) throw new Error("La cuenta no existe");
        if (account.deletedAt && input.accountId !== previous?.accountId) {
            throw new Error("La cuenta está eliminada");
        }
        currency = account.currency;
    }
    if (currency === undefined) throw new Error("Elige una cuenta");

    // A purchase in installments: an expense that ends, on a credit card
    // unless it already had a card that was purged since (decision 92).
    if (input.isInstallment ?? previous?.isInstallment) {
        if (input.endDate === null && input.totalRepetitions === null) {
            throw new Error("Una compra en cuotas termina: indica cuántas cuotas son");
        }
        const card = input.accountId === null ? null : await db.accounts.get(input.accountId);
        if (card ? card.type !== "CREDIT_CARD" : previous?.isInstallment !== true) {
            throw new Error("Solo una compra con tarjeta de crédito va en cuotas");
        }
    }

    // The type: an expense or income leaf of the user (decision 43), or the
    // one it already had.
    const type = await db.transactionTypes.get(input.typeId);
    if (type?.userId !== userId) throw new Error("La categoría no existe");
    if (type.kind === "TRANSFER") {
        throw new Error("Una recurrencia es un gasto o un ingreso, no un traspaso");
    }
    if (input.typeId !== previous?.typeId) {
        if (type.deletedAt) throw new Error(`${type.name} está eliminada`);
        const children = await db.transactionTypes.where("parentId").equals(type.id).toArray();
        if (children.some((child) => !child.deletedAt)) {
            throw new Error(`Elige una subcategoría de ${type.name}`);
        }
    }

    // The splits: only of an expense, once per person of the user, and never
    // more than the whole in percentages (MODEL.md § RecurringSplit).
    if (input.splits.length > 0 && type.kind !== "EXPENSE") {
        throw new Error("Solo un gasto se reparte con otras personas");
    }
    if ((input.isInstallment ?? previous?.isInstallment) && type.kind !== "EXPENSE") {
        throw new Error("Solo un gasto va en cuotas");
    }
    await checkSplits(userId, input.splits, previousContactIds);

    // The rate to project a foreign currency with, kept even once a rate is
    // known, so the projection never runs out of one (decision 44).
    const user = await requireUser(userId);
    if (currency === user.baseCurrency) return { currency, referenceRate: null };
    if (input.referenceRate !== null) {
        if (!Number.isFinite(input.referenceRate) || input.referenceRate <= 0) {
            throw new Error("El tipo de cambio tiene que ser mayor que cero");
        }
        return { currency, referenceRate: input.referenceRate };
    }
    const known = await lastRate(userId, currency);
    if (known === null) throw new Error(`Indica el tipo de cambio de ${currency}`);
    return { currency, referenceRate: known };
}

/**
 * Checks the splits of a recurrence or a purchase in installments: once per
 * person of the user, never a person deleted since unless it already shared,
 * and never more than the whole in percentages (MODEL.md § RecurringSplit).
 */
export async function checkSplits(
    userId: string,
    splits: SplitInput[],
    previousContactIds: string[],
): Promise<void> {
    if (new Set(splits.map((split) => split.contactId)).size < splits.length) {
        throw new Error("Cada persona aparece una sola vez en el reparto");
    }
    for (const split of splits) {
        const contact = await db.contacts.get(split.contactId);
        if (contact?.userId !== userId) throw new Error("La persona no existe");
        if (contact.deletedAt && !previousContactIds.includes(contact.id)) {
            throw new Error(`${contact.name} está eliminada`);
        }
        if (!Number.isFinite(split.value) || split.value <= 0) {
            throw new Error("La parte de cada persona tiene que ser mayor que cero");
        }
        if (split.mode === "PERCENT" && split.value > 100) {
            throw new Error("Un porcentaje no puede pasar de 100");
        }
    }
    const percent = splits
        .filter((split) => split.mode === "PERCENT")
        .reduce((sum, split) => sum + split.value, 0);
    if (percent > 100) throw new Error("Los porcentajes del reparto suman más de 100");
}

/**
 * Whether a text is a `YYYY-MM-DD` day that exists.
 */
export function isDay(text: string): boolean {
    const [year, month, day] = text.split("-");
    return /^\d{4}-\d{2}-\d{2}$/.test(text) && "value" in parseDay(`${day}/${month}/${year}`);
}

/**
 * Looks the user up, failing when there is none.
 */
export async function requireUser(userId: string): Promise<User> {
    const user = await db.users.get(userId);
    if (!user) throw new Error("No existe el usuario");
    return user;
}

/**
 * The last rate the user entered for a currency, in any transaction, or null
 * if there is none yet (see `latestRate`).
 */
export async function lastRate(userId: string, currency: string): Promise<number | null> {
    return latestRate(await db.transactionItems.where("userId").equals(userId).toArray(), currency);
}

/**
 * Brings a recurrence's occurrences in line with its calendar, up to 12
 * months from today (decision 9). Missing dates are materialized as pending,
 * and pending ones follow the recurrence's amount and the latest rate, except
 * for what the user changed by hand (decision 39). Pending occurrences off
 * the calendar go away, while paid and skipped ones stay whatever happens.
 *
 * A paused or deleted recurrence is left as it is. Returns the recurrence with
 * its status updated: finished once the calendar ended and nothing is
 * pending, active again if something is. Runs inside the caller's transaction.
 */
async function syncOccurrences(recurring: RecurringTransaction): Promise<RecurringTransaction> {
    if (recurring.deletedAt || recurring.status === "PAUSED") return recurring;

    const user = await requireUser(recurring.userId);
    const rate = await projectionRate(recurring, user);
    const { slots, exhausted } = calendar(recurring, addMonths(todayOf(user), HORIZON_MONTHS));
    const existing = await occurrencesOf(recurring.id);
    const bySlot = new Map(existing.map((occurrence) => [occurrence.scheduledDate, occurrence]));
    const timestamp = now();
    const writes: ScheduledOccurrence[] = [];

    // Each date of the calendar, created if missing or brought up to date.
    // The id comes from the recurrence and the date, so two devices create the
    // same row (decision 25).
    for (const slot of slots) {
        const current = bySlot.get(slot);
        if (!current || current.deletedAt) {
            writes.push(
                projected(recurring, slot, rate, "PENDING", timestamp, {
                    id: current?.id ?? (await Dexie.waitFor(derivedId(recurring.id, slot))),
                    createdAt: current?.createdAt ?? timestamp,
                }),
            );
            continue;
        }
        if (current.status !== "PENDING") continue;

        const date = current.edited ? current.date : slot;
        const amount = current.edited ? current.amount : recurring.amount;
        if (date !== current.date || amount !== current.amount || rate !== current.exchangeRate) {
            writes.push({
                ...current,
                date,
                amount,
                exchangeRate: rate,
                baseAmount: amount * rate,
                updatedAt: timestamp,
            });
        }
    }

    // Pending occurrences the calendar no longer has, after an edit.
    const inCalendar = new Set(slots);
    for (const occurrence of existing) {
        if (occurrence.deletedAt || occurrence.status !== "PENDING") continue;
        if (inCalendar.has(occurrence.scheduledDate)) continue;
        writes.push({ ...occurrence, deletedAt: timestamp, updatedAt: timestamp });
    }
    await db.scheduledOccurrences.bulkPut(writes);

    // Finished once nothing else is coming and nothing is left to pay.
    const pending = (await occurrencesOf(recurring.id)).some(
        (occurrence) => !occurrence.deletedAt && occurrence.status === "PENDING",
    );
    const status = exhausted && !pending ? "FINISHED" : "ACTIVE";
    if (status === recurring.status) return recurring;
    const updated: RecurringTransaction = { ...recurring, status, updatedAt: timestamp };
    await db.recurringTransactions.put(updated);
    return updated;
}

/**
 * The rate an occurrence of the recurrence is projected with (decision 16):
 * 1 in the base currency; otherwise the last one the user entered for that
 * currency, or the recurrence's own reference while there is none (decision
 * 44).
 */
async function projectionRate(recurring: RecurringTransaction, user: User): Promise<number> {
    if (recurring.currency === user.baseCurrency) return 1;
    return (await lastRate(user.id, recurring.currency)) ?? recurring.referenceRate ?? 1;
}

/**
 * The day it is now where the user lives, as `YYYY-MM-DD`.
 */
export function todayOf(user: User): string {
    return timestampToDay(now(), user.timezone);
}

/**
 * Every occurrence of a recurrence, tombstones included.
 */
async function occurrencesOf(recurringId: string): Promise<ScheduledOccurrence[]> {
    return db.scheduledOccurrences.where("recurringTransactionId").equals(recurringId).toArray();
}

/**
 * A fresh occurrence of the recurrence on its calendar date, with the
 * recurrence's amount.
 */
function projected(
    recurring: RecurringTransaction,
    slot: string,
    rate: number,
    status: ScheduledOccurrence["status"],
    timestamp: string,
    identity: Pick<ScheduledOccurrence, "id" | "createdAt">,
): ScheduledOccurrence {
    return {
        ...identity,
        userId: recurring.userId,
        recurringTransactionId: recurring.id,
        savingScheduleId: null,
        installmentPurchaseId: null,
        scheduledDate: slot,
        date: slot,
        amount: recurring.amount,
        exchangeRate: rate,
        baseAmount: recurring.amount * rate,
        status,
        edited: false,
        updatedAt: timestamp,
        deletedAt: null,
    };
}

/**
 * Materializes what is missing of every active recurrence of the user, up to
 * 12 months from today, and refreshes the projections of pending ones. It is
 * lazy (decision 9): it runs when the application opens and after each write,
 * so the horizon moves with the calendar.
 */
export async function ensureOccurrences(userId: string): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const recurring = await db.recurringTransactions.where("userId").equals(userId).toArray();
        for (const candidate of recurring) await syncOccurrences(candidate);
    });
}

/**
 * Replaces what the user decides about a recurrence and regenerates its
 * occurrences: paid and skipped ones stay, and so do the date and amount of
 * those the user changed by hand. A new account in another currency resets
 * those amounts, which would otherwise be in the old one.
 */
export async function updateRecurring(
    id: string,
    input: RecurringInput,
): Promise<RecurringTransaction> {
    return db.transaction("rw", writeTables(), async () => {
        const current = await requireRecurring(id);
        const previousContactIds = (await splitsOf(id)).map((split) => split.contactId);
        const { currency, referenceRate } = await checkInput(
            current.userId,
            input,
            current,
            previousContactIds,
        );

        const { splits, ...fields } = input;
        const timestamp = now();
        const updated: RecurringTransaction = {
            ...current,
            ...fields,
            name: input.name.trim(),
            currency,
            referenceRate,
            isInstallment: input.isInstallment ?? current.isInstallment,
            updatedAt: timestamp,
        };
        await db.recurringTransactions.put(updated);
        await writeSplits(updated, "recurringTransactionId", splits, timestamp);

        if (currency !== current.currency) {
            const edited = (await occurrencesOf(id)).filter(
                (occurrence) =>
                    !occurrence.deletedAt && occurrence.status === "PENDING" && occurrence.edited,
            );
            await db.scheduledOccurrences.bulkPut(
                edited.map((occurrence) => ({
                    ...occurrence,
                    amount: updated.amount,
                    baseAmount: updated.amount * occurrence.exchangeRate,
                    updatedAt: timestamp,
                })),
            );
        }
        return syncOccurrences(updated);
    });
}

/**
 * The live splits of a recurrence.
 */
async function splitsOf(recurringId: string): Promise<RecurringSplit[]> {
    const splits = await db.recurringSplits
        .where("recurringTransactionId")
        .equals(recurringId)
        .toArray();
    return splits.filter((split) => !split.deletedAt);
}

/**
 * Replaces the splits of a recurrence, or of a purchase in installments
 * (decision 101), with the ones given. A person who stays keeps the same row,
 * whose id comes from the parent and the person (decision 48); one who leaves
 * stays as a tombstone for other devices. Editing a split only changes the
 * occurrences paid from now on (RF7). Runs inside the caller's transaction.
 */
export async function writeSplits(
    parent: { id: string; userId: string },
    field: "recurringTransactionId" | "installmentPurchaseId",
    splits: SplitInput[],
    timestamp: string,
): Promise<void> {
    const existing = await db.recurringSplits.where(field).equals(parent.id).toArray();
    const writes: RecurringSplit[] = [];
    for (const split of splits) {
        const current = existing.find((candidate) => candidate.contactId === split.contactId);
        writes.push({
            ...split,
            id: current?.id ?? (await Dexie.waitFor(derivedId(parent.id, split.contactId))),
            userId: parent.userId,
            recurringTransactionId: field === "recurringTransactionId" ? parent.id : null,
            installmentPurchaseId: field === "installmentPurchaseId" ? parent.id : null,
            createdAt: current?.createdAt ?? timestamp,
            updatedAt: timestamp,
            deletedAt: null,
        });
    }
    for (const current of existing) {
        if (current.deletedAt || splits.some((split) => split.contactId === current.contactId)) {
            continue;
        }
        writes.push({ ...current, deletedAt: timestamp, updatedAt: timestamp });
    }
    await db.recurringSplits.bulkPut(writes);
}

/**
 * Looks a live recurrence up, failing when it does not exist or was deleted.
 */
async function requireRecurring(id: string): Promise<RecurringTransaction> {
    const recurring = await db.recurringTransactions.get(id);
    if (!recurring || recurring.deletedAt) throw new Error(`No existe la recurrencia ${id}`);
    return recurring;
}

/**
 * Stops a recurrence from generating occurrences (RF7). Its pending ones from
 * today on go away, so they no longer count as committed, except those the
 * user changed by hand; overdue ones stay to be paid or skipped.
 */
export async function pauseRecurring(id: string): Promise<RecurringTransaction> {
    return db.transaction("rw", writeTables(), async () => {
        const current = await requireRecurring(id);
        if (current.status === "FINISHED") throw new Error("La recurrencia ya terminó");
        return pause(current, now());
    });
}

/**
 * Pauses a recurrence, dropping its future pending occurrences. Runs inside
 * the caller's transaction.
 */
async function pause(
    recurring: RecurringTransaction,
    timestamp: string,
): Promise<RecurringTransaction> {
    if (recurring.status === "PAUSED") return recurring;

    const today = todayOf(await requireUser(recurring.userId));
    const dropped = (await occurrencesOf(recurring.id)).filter(
        (occurrence) =>
            !occurrence.deletedAt &&
            occurrence.status === "PENDING" &&
            !occurrence.edited &&
            occurrence.date >= today,
    );
    await db.scheduledOccurrences.bulkPut(
        dropped.map((occurrence) => ({
            ...occurrence,
            deletedAt: timestamp,
            updatedAt: timestamp,
        })),
    );

    const paused: RecurringTransaction = { ...recurring, status: "PAUSED", updatedAt: timestamp };
    await db.recurringTransactions.put(paused);
    return paused;
}

/**
 * Resumes a paused recurrence from today on. The dates that went by while it
 * was paused are recorded as skipped, so they still use up repetitions and
 * the series ends where it would have (decision 41). It needs an active
 * account to resume on.
 */
export async function resumeRecurring(id: string): Promise<RecurringTransaction> {
    return db.transaction("rw", writeTables(), async () => {
        const current = await requireRecurring(id);
        if (current.status !== "PAUSED") return current;

        const account = current.accountId ? await db.accounts.get(current.accountId) : undefined;
        if (!account || account.deletedAt) {
            throw new Error("Elige una cuenta activa antes de reanudarla");
        }

        // The dates that went by during the pause, skipped.
        const user = await requireUser(current.userId);
        const rate = await projectionRate(current, user);
        const { slots } = calendar(current, addDays(todayOf(user), -1));
        const bySlot = new Map(
            (await occurrencesOf(id)).map((occurrence) => [occurrence.scheduledDate, occurrence]),
        );
        const timestamp = now();
        const skipped: ScheduledOccurrence[] = [];
        for (const slot of slots) {
            const existing = bySlot.get(slot);
            if (existing && !existing.deletedAt) continue;
            skipped.push(
                projected(current, slot, rate, "SKIPPED", timestamp, {
                    id: existing?.id ?? (await Dexie.waitFor(derivedId(id, slot))),
                    createdAt: existing?.createdAt ?? timestamp,
                }),
            );
        }
        await db.scheduledOccurrences.bulkPut(skipped);

        const resumed: RecurringTransaction = {
            ...current,
            status: "ACTIVE",
            updatedAt: timestamp,
        };
        await db.recurringTransactions.put(resumed);
        return syncOccurrences(resumed);
    });
}

/**
 * Deletes a recurrence (RF7). Like a transaction, it is not restored:
 * `deletedAt` is the tombstone that carries the deletion to other devices.
 * Its pending occurrences and its splits go with it; paid ones stay, with the
 * transactions that paid them, and so do skipped ones.
 */
export async function deleteRecurring(id: string): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const current = await requireRecurring(id);
        const timestamp = now();

        const pending = (await occurrencesOf(id)).filter(
            (occurrence) => !occurrence.deletedAt && occurrence.status === "PENDING",
        );
        await db.scheduledOccurrences.bulkPut(
            pending.map((occurrence) => ({
                ...occurrence,
                deletedAt: timestamp,
                updatedAt: timestamp,
            })),
        );
        await db.recurringSplits.bulkPut(
            (await splitsOf(id)).map((split) => ({
                ...split,
                deletedAt: timestamp,
                updatedAt: timestamp,
            })),
        );
        await db.recurringTransactions.put({
            ...current,
            deletedAt: timestamp,
            updatedAt: timestamp,
        });
    });
}

/**
 * Skips one occurrence without touching the rest of the series (RF7): it
 * still uses up its repetition, and the next one keeps its date.
 */
export async function skipOccurrence(id: string): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const current = await requireOccurrence(id);
        if (current.status !== "PENDING") throw new Error("Solo se omite una instancia pendiente");

        await db.scheduledOccurrences.put({ ...current, status: "SKIPPED", updatedAt: now() });
        await syncOccurrences(await requireRecurring(current.recurringTransactionId));
    });
}

/**
 * Looks a live occurrence of a recurrence up, failing when it does not exist,
 * was deleted, or belongs to a saving (RF10).
 */
async function requireOccurrence(
    id: string,
): Promise<ScheduledOccurrence & { recurringTransactionId: string }> {
    const occurrence = await db.scheduledOccurrences.get(id);
    if (!occurrence || occurrence.deletedAt || occurrence.recurringTransactionId === null) {
        throw new Error(`No existe la instancia ${id}`);
    }
    return { ...occurrence, recurringTransactionId: occurrence.recurringTransactionId };
}

/**
 * Undoes skipping an occurrence, which is pending again.
 */
export async function unskipOccurrence(id: string): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const current = await requireOccurrence(id);
        if (current.status !== "SKIPPED") throw new Error("La instancia no está omitida");
        const recurring = await requireRecurring(current.recurringTransactionId);

        await db.scheduledOccurrences.put({ ...current, status: "PENDING", updatedAt: now() });
        await syncOccurrences(recurring);
    });
}

/**
 * Changes the date or amount of one pending occurrence, leaving its
 * recurrence as it is (RF7). It is marked as edited, so changing the
 * recurrence later does not undo it (decision 39).
 */
export async function editOccurrence(id: string, input: OccurrenceInput): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const current = await requireOccurrence(id);
        if (current.status !== "PENDING") throw new Error("Solo se edita una instancia pendiente");
        if (!isDay(input.date)) throw new Error("La fecha no es válida");
        if (!Number.isFinite(input.amount) || input.amount <= 0) {
            throw new Error("El monto tiene que ser mayor que cero");
        }

        await db.scheduledOccurrences.put({
            ...current,
            date: input.date,
            amount: input.amount,
            baseAmount: input.amount * current.exchangeRate,
            edited: true,
            updatedAt: now(),
        });
    });
}

/**
 * Pays a pending occurrence with a transaction, which the user may have
 * changed from what the occurrence projected (RF7). The transaction and the
 * occurrence's new status are written as one.
 *
 * The parts of the payment adjudicated to other people become debts owed to
 * the user, due on the occurrence's date (MODEL.md § RecurringSplit). The
 * editor starts them from the recurrence's splits, resolved on what is
 * actually paid, and the user may adjust them for this payment only.
 */
export async function payOccurrence(
    id: string,
    input: TransactionInput,
): Promise<TransactionWithItems> {
    return db.transaction("rw", [...writeTables(), ...transactionTables()], async () => {
        const current = await requireOccurrence(id);
        if (current.status !== "PENDING") throw new Error("Solo se paga una instancia pendiente");
        const recurring = await requireRecurring(current.recurringTransactionId);

        const transaction = await createTransaction(recurring.userId, input, {
            scheduledOccurrenceId: id,
            shareDueDate: current.date,
        });
        await db.scheduledOccurrences.put({ ...current, status: "PAID", updatedAt: now() });
        await syncOccurrences(recurring);
        return transaction;
    });
}

/**
 * Pauses the recurrences on an account that is being deleted (RF2): they need
 * another account before resuming. Purging also leaves them without one.
 * Runs inside the caller's transaction, which must include the recurrence
 * tables and the users.
 */
export async function pauseRecurringOfAccount(
    accountId: string,
    timestamp: string,
    detach: boolean,
): Promise<void> {
    const recurring = await db.recurringTransactions.where("accountId").equals(accountId).toArray();
    for (const candidate of recurring) {
        const paused = candidate.deletedAt ? candidate : await pause(candidate, timestamp);
        if (detach) {
            await db.recurringTransactions.put({
                ...paused,
                accountId: null,
                updatedAt: timestamp,
            });
        }
    }
}

/**
 * How many live recurrences of any of these types share with other people,
 * which keeps the types from stopping being expenses.
 */
export async function countSharedRecurringOfTypes(typeIds: string[]): Promise<number> {
    const recurring = await db.recurringTransactions.where("typeId").anyOf(typeIds).toArray();
    let shared = 0;
    for (const candidate of recurring) {
        if (!candidate.deletedAt && (await splitsOf(candidate.id)).length > 0) shared++;
    }
    return shared;
}

/**
 * How many live recurrences use any of these types. It is what purging a
 * type reassigns, and what keeps it from becoming a transfer.
 */
export async function countRecurringOfTypes(typeIds: string[]): Promise<number> {
    const recurring = await db.recurringTransactions.where("typeId").anyOf(typeIds).toArray();
    return recurring.filter((candidate) => !candidate.deletedAt).length;
}

/**
 * Moves every recurrence of a type to another one: to the wildcard when the
 * type is purged, or to a leaf's first child when it gets one, like its items
 * (decisions 13 and 31). Deleted ones move too, so nothing is left pointing at
 * a purged type. Runs inside the caller's transaction.
 */
export async function retypeRecurring(
    fromTypeId: string,
    toTypeId: string,
    timestamp: string,
): Promise<void> {
    const recurring = await db.recurringTransactions.where("typeId").equals(fromTypeId).toArray();
    await db.recurringTransactions.bulkPut(
        recurring.map((candidate) => ({ ...candidate, typeId: toTypeId, updatedAt: timestamp })),
    );
}
