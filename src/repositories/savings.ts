import Dexie from "dexie";
import { db } from "../lib/db";
import { derivedId, newId, now } from "../lib/id";
import { addDays, addMonths, calendar, HORIZON_MONTHS } from "../lib/recurrence";
import type { SavingSchedule, ScheduledOccurrence, Transfer, User } from "../types";
import { isDay, lastRate, requireUser, todayOf, type OccurrenceInput } from "./recurring";
import { createTransfer, type TransferInput } from "./transfers";

/**
 * Everything about a saving the user decides (RF10). The currency is not
 * here: it is the destination account's, as with a recurrence (RF7).
 */
export type SavingInput = Pick<
    SavingSchedule,
    | "accountId"
    | "sourceAccountId"
    | "name"
    | "recurrence"
    | "startDate"
    | "endDate"
    | "totalRepetitions"
    | "amountMode"
    | "amount"
    | "minAmount"
    | "maxAmount"
    | "referenceRate"
>;

/**
 * The user's savings that have not been deleted, by name.
 */
export async function listSavings(userId: string): Promise<SavingSchedule[]> {
    const savings = await db.savingSchedules.where("userId").equals(userId).toArray();
    return savings
        .filter((saving) => !saving.deletedAt)
        .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/**
 * The live occurrences of the user's savings, by due date. Executed ones of
 * deleted savings stay, with the transfers that executed them.
 */
export async function listSavingOccurrences(userId: string): Promise<ScheduledOccurrence[]> {
    const occurrences = await db.scheduledOccurrences.where("userId").equals(userId).toArray();
    return occurrences
        .filter((occurrence) => !occurrence.deletedAt && occurrence.savingScheduleId !== null)
        .sort(
            (a, b) =>
                a.date.localeCompare(b.date) || a.scheduledDate.localeCompare(b.scheduledDate),
        );
}

/**
 * Registers a saving and materializes its occurrences up to the horizon,
 * past ones included, like a recurrence's (RF7).
 */
export async function createSaving(userId: string, input: SavingInput): Promise<SavingSchedule> {
    return db.transaction("rw", writeTables(), async () => {
        const { currency, referenceRate } = await checkInput(userId, input, null);

        const timestamp = now();
        const saving: SavingSchedule = {
            ...input,
            id: newId(),
            userId,
            name: input.name.trim(),
            currency,
            referenceRate,
            status: "ACTIVE",
            createdAt: timestamp,
            updatedAt: timestamp,
            deletedAt: null,
        };
        await db.savingSchedules.add(saving);
        return syncOccurrences(saving);
    });
}

/**
 * The tables a write on savings may touch: the savings and their occurrences,
 * plus what checking and projecting them reads.
 */
function writeTables(): Dexie.Table[] {
    return [
        db.savingSchedules,
        db.scheduledOccurrences,
        db.accounts,
        db.transactionItems,
        db.users,
        db.creditStatements,
    ];
}

/**
 * Checks a saving before writing it, and resolves what the input leaves
 * implicit: the currency, from the destination account, and the reference
 * rate. `previous` is the stored version when editing: a deleted account it
 * already had stays valid, so editing anything else does not fail.
 */
async function checkInput(
    userId: string,
    input: SavingInput,
    previous: SavingSchedule | null,
): Promise<Pick<SavingSchedule, "currency" | "referenceRate">> {
    if (input.name.trim() === "") throw new Error("Ponle un nombre al ahorro");
    if (input.name.trim().length > 80) throw new Error("Máximo 80 caracteres");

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

    // The two accounts: active ones of the user, or the ones it already had,
    // and not the same.
    const destination = await checkAccount(userId, input.accountId, previous?.accountId, "destino");
    await checkAccount(userId, input.sourceAccountId, previous?.sourceAccountId, "origen");
    if (input.accountId !== null && input.accountId === input.sourceAccountId) {
        throw new Error("Elige cuentas de origen y destino distintas");
    }
    const currency = destination?.currency ?? previous?.currency;
    if (currency === undefined) throw new Error("Elige la cuenta de destino");

    // The amount: fixed in any currency, or computed in the base one only,
    // within bounds that make sense.
    const user = await requireUser(userId);
    if (input.amountMode === "FIXED") {
        if (input.amount === null || !Number.isFinite(input.amount) || input.amount <= 0) {
            throw new Error("El monto tiene que ser mayor que cero");
        }
        if (input.minAmount !== null || input.maxAmount !== null) {
            throw new Error("Un monto fijo no lleva mínimo ni tope");
        }
    } else {
        if (currency !== user.baseCurrency) {
            throw new Error(
                `Un ahorro calculado va en ${user.baseCurrency}: elige una cuenta en esa moneda`,
            );
        }
        if (input.amount !== null) throw new Error("Un ahorro calculado no lleva monto fijo");
        for (const bound of [input.minAmount, input.maxAmount]) {
            if (bound !== null && (!Number.isFinite(bound) || bound <= 0)) {
                throw new Error("El mínimo y el tope tienen que ser mayores que cero");
            }
        }
        if (
            input.minAmount !== null &&
            input.maxAmount !== null &&
            input.minAmount > input.maxAmount
        ) {
            throw new Error("El mínimo no puede pasar del tope");
        }
    }

    // The rate to project a fixed foreign amount with (decision 44).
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
 * One of a saving's accounts: an active one of the user, or the one it
 * already had. None is only valid where a purge left it empty.
 */
async function checkAccount(
    userId: string,
    accountId: string | null,
    kept: string | null | undefined,
    side: "origen" | "destino",
): Promise<{ currency: string } | null> {
    if (accountId === null) {
        if (kept !== null) throw new Error(`Elige la cuenta de ${side}`);
        return null;
    }
    const account = await db.accounts.get(accountId);
    if (account?.userId !== userId) throw new Error(`La cuenta de ${side} no existe`);
    if (account.deletedAt && accountId !== kept) {
        throw new Error(`La cuenta de ${side} está eliminada`);
    }
    return account;
}

/**
 * Brings a saving's occurrences in line with its calendar, up to 12 months
 * from today (decision 9), as `syncOccurrences` does for a recurrence. A
 * pending occurrence of a fixed saving carries its amount, projected at the
 * latest rate; one of a computed saving carries 0, since the month's figures
 * resolve it (`monthSavings`). What the user changed by hand stays.
 *
 * A paused or deleted saving is left as it is. Returns the saving with its
 * status updated. Runs inside the caller's transaction.
 */
async function syncOccurrences(saving: SavingSchedule): Promise<SavingSchedule> {
    if (saving.deletedAt || saving.status === "PAUSED") return saving;

    const user = await requireUser(saving.userId);
    const rate = await projectionRate(saving, user);
    const { slots, exhausted } = calendar(saving, addMonths(todayOf(user), HORIZON_MONTHS));
    const existing = await occurrencesOf(saving.id);
    const bySlot = new Map(existing.map((occurrence) => [occurrence.scheduledDate, occurrence]));
    const timestamp = now();
    const writes: ScheduledOccurrence[] = [];

    // Each date of the calendar, created if missing or brought up to date,
    // with an id derived from the saving and the date (decision 25).
    for (const slot of slots) {
        const current = bySlot.get(slot);
        if (!current || current.deletedAt) {
            writes.push(
                projected(saving, slot, rate, "PENDING", timestamp, {
                    id: current?.id ?? (await Dexie.waitFor(derivedId(saving.id, slot))),
                    createdAt: current?.createdAt ?? timestamp,
                }),
            );
            continue;
        }
        if (current.status !== "PENDING") continue;

        const date = current.edited ? current.date : slot;
        const amount = current.edited ? current.amount : (saving.amount ?? 0);
        const exchangeRate = current.edited ? current.exchangeRate : rate;
        if (
            date !== current.date ||
            amount !== current.amount ||
            exchangeRate !== current.exchangeRate
        ) {
            writes.push({
                ...current,
                date,
                amount,
                exchangeRate,
                baseAmount: amount * exchangeRate,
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

    // Finished once nothing else is coming and nothing is left to execute.
    const pending = (await occurrencesOf(saving.id)).some(
        (occurrence) => !occurrence.deletedAt && occurrence.status === "PENDING",
    );
    const status = exhausted && !pending ? "FINISHED" : "ACTIVE";
    if (status === saving.status) return saving;
    const updated: SavingSchedule = { ...saving, status, updatedAt: timestamp };
    await db.savingSchedules.put(updated);
    return updated;
}

/**
 * The rate an occurrence of the saving is projected with (decision 16): 1 in
 * the base currency, and always for a computed saving, which only exists in
 * it; otherwise the last one the user entered, or the saving's own reference
 * while there is none (decision 44).
 */
async function projectionRate(saving: SavingSchedule, user: User): Promise<number> {
    if (saving.currency === user.baseCurrency) return 1;
    return (await lastRate(user.id, saving.currency)) ?? saving.referenceRate ?? 1;
}

/**
 * Every occurrence of a saving, tombstones included.
 */
async function occurrencesOf(savingId: string): Promise<ScheduledOccurrence[]> {
    return db.scheduledOccurrences.where("savingScheduleId").equals(savingId).toArray();
}

/**
 * A fresh occurrence of the saving on its calendar date: the fixed amount, or
 * 0 for a computed one.
 */
function projected(
    saving: SavingSchedule,
    slot: string,
    rate: number,
    status: ScheduledOccurrence["status"],
    timestamp: string,
    identity: Pick<ScheduledOccurrence, "id" | "createdAt">,
): ScheduledOccurrence {
    const amount = saving.amount ?? 0;
    return {
        ...identity,
        userId: saving.userId,
        recurringTransactionId: null,
        savingScheduleId: saving.id,
        installmentPurchaseId: null,
        scheduledDate: slot,
        date: slot,
        amount,
        exchangeRate: rate,
        baseAmount: amount * rate,
        status,
        edited: false,
        updatedAt: timestamp,
        deletedAt: null,
    };
}

/**
 * Materializes what is missing of every active saving of the user, up to 12
 * months from today, and refreshes the projections of pending ones (decision
 * 9).
 */
export async function ensureSavingOccurrences(userId: string): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const savings = await db.savingSchedules.where("userId").equals(userId).toArray();
        for (const saving of savings) await syncOccurrences(saving);
    });
}

/**
 * Replaces what the user decides about a saving and regenerates its
 * occurrences: executed and skipped ones stay, and so do the date and amount
 * of those the user changed by hand, unless the currency changed, which
 * would leave those amounts in the old one.
 */
export async function updateSaving(id: string, input: SavingInput): Promise<SavingSchedule> {
    return db.transaction("rw", writeTables(), async () => {
        const current = await requireSaving(id);
        const { currency, referenceRate } = await checkInput(current.userId, input, current);

        const timestamp = now();
        const updated: SavingSchedule = {
            ...current,
            ...input,
            name: input.name.trim(),
            currency,
            referenceRate,
            updatedAt: timestamp,
        };
        await db.savingSchedules.put(updated);

        if (currency !== current.currency) {
            const edited = (await occurrencesOf(id)).filter(
                (occurrence) =>
                    !occurrence.deletedAt && occurrence.status === "PENDING" && occurrence.edited,
            );
            await db.scheduledOccurrences.bulkPut(
                edited.map((occurrence) => ({
                    ...occurrence,
                    edited: false,
                    updatedAt: timestamp,
                })),
            );
        }
        return syncOccurrences(updated);
    });
}

/**
 * Looks a live saving up, failing when it does not exist or was deleted.
 */
async function requireSaving(id: string): Promise<SavingSchedule> {
    const saving = await db.savingSchedules.get(id);
    if (!saving || saving.deletedAt) throw new Error(`No existe el ahorro ${id}`);
    return saving;
}

/**
 * Stops a saving from generating occurrences, like a recurrence (decision
 * 41): its pending ones from today on go away, except those the user changed
 * by hand; overdue ones stay to be executed or skipped.
 */
export async function pauseSaving(id: string): Promise<SavingSchedule> {
    return db.transaction("rw", writeTables(), async () => {
        const current = await requireSaving(id);
        if (current.status === "FINISHED") throw new Error("El ahorro ya terminó");
        return pause(current, now());
    });
}

/**
 * Pauses a saving, dropping its future pending occurrences. Runs inside the
 * caller's transaction.
 */
async function pause(saving: SavingSchedule, timestamp: string): Promise<SavingSchedule> {
    if (saving.status === "PAUSED") return saving;

    const today = todayOf(await requireUser(saving.userId));
    const dropped = (await occurrencesOf(saving.id)).filter(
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

    const paused: SavingSchedule = { ...saving, status: "PAUSED", updatedAt: timestamp };
    await db.savingSchedules.put(paused);
    return paused;
}

/**
 * Resumes a paused saving from today on, the dates that went by while paused
 * recorded as skipped (decision 41). It needs both accounts active.
 */
export async function resumeSaving(id: string): Promise<SavingSchedule> {
    return db.transaction("rw", writeTables(), async () => {
        const current = await requireSaving(id);
        if (current.status !== "PAUSED") return current;

        for (const accountId of [current.accountId, current.sourceAccountId]) {
            const account = accountId ? await db.accounts.get(accountId) : undefined;
            if (!account || account.deletedAt) {
                throw new Error("Elige cuentas activas antes de reanudarlo");
            }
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

        const resumed: SavingSchedule = { ...current, status: "ACTIVE", updatedAt: timestamp };
        await db.savingSchedules.put(resumed);
        return syncOccurrences(resumed);
    });
}

/**
 * Deletes a saving (RF10). Its pending occurrences go with it; executed ones
 * stay, with the transfers that executed them, and so do skipped ones.
 * `deletedAt` is the tombstone that carries the deletion to other devices.
 */
export async function deleteSaving(id: string): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const current = await requireSaving(id);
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
        await db.savingSchedules.put({ ...current, deletedAt: timestamp, updatedAt: timestamp });
    });
}

/**
 * Looks a live occurrence of a saving up, failing when it does not exist,
 * was deleted, or belongs to a recurrence.
 */
async function requireOccurrence(
    id: string,
): Promise<ScheduledOccurrence & { savingScheduleId: string }> {
    const occurrence = await db.scheduledOccurrences.get(id);
    if (!occurrence || occurrence.deletedAt || occurrence.savingScheduleId === null) {
        throw new Error(`No existe la instancia ${id}`);
    }
    return { ...occurrence, savingScheduleId: occurrence.savingScheduleId };
}

/**
 * Skips one occurrence without touching the rest of the series (RF7): it
 * still uses up its repetition, and the next one keeps its date. It is how an
 * occurrence that resolves to nothing is left behind.
 */
export async function skipSavingOccurrence(id: string): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const current = await requireOccurrence(id);
        if (current.status !== "PENDING") throw new Error("Solo se omite una instancia pendiente");

        await db.scheduledOccurrences.put({ ...current, status: "SKIPPED", updatedAt: now() });
        await syncOccurrences(await requireSaving(current.savingScheduleId));
    });
}

/**
 * Undoes skipping an occurrence, which is pending again.
 */
export async function unskipSavingOccurrence(id: string): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const current = await requireOccurrence(id);
        if (current.status !== "SKIPPED") throw new Error("La instancia no está omitida");
        const saving = await requireSaving(current.savingScheduleId);

        await db.scheduledOccurrences.put({ ...current, status: "PENDING", updatedAt: now() });
        await syncOccurrences(saving);
    });
}

/**
 * Changes the date or amount of one pending occurrence, leaving its saving
 * as it is (RF7). It is marked as edited, so editing the saving later does
 * not undo it (decision 39). On a computed saving an amount set by hand is
 * kept as is instead of being resolved from the month, and 0 keeps it
 * computed, for when only the date moves.
 */
export async function editSavingOccurrence(id: string, input: OccurrenceInput): Promise<void> {
    await db.transaction("rw", writeTables(), async () => {
        const current = await requireOccurrence(id);
        if (current.status !== "PENDING") throw new Error("Solo se edita una instancia pendiente");
        if (!isDay(input.date)) throw new Error("La fecha no es válida");
        const saving = await requireSaving(current.savingScheduleId);
        const computed = saving.amountMode !== "FIXED";
        if (
            !Number.isFinite(input.amount) ||
            input.amount < 0 ||
            (!computed && input.amount === 0)
        ) {
            throw new Error("El monto tiene que ser mayor que cero");
        }

        await db.scheduledOccurrences.put({
            ...current,
            date: input.date,
            amount: input.amount,
            exchangeRate: current.exchangeRate,
            baseAmount: input.amount * current.exchangeRate,
            edited: true,
            updatedAt: now(),
        });
    });
}

/**
 * Executes a pending occurrence (RF10): the money moves as a transfer to the
 * destination (RF5), which the user may have changed from what the saving
 * planned, and the occurrence keeps what reached the destination, in its
 * currency and at the rate of the transfer. The transfer knows which
 * occurrence it executed (decision 51). Everything is written as one.
 */
export async function executeSaving(id: string, input: TransferInput): Promise<Transfer> {
    const tables = [...writeTables(), db.transfers, db.transactions, db.transactionTypes];
    return db.transaction("rw", tables, async () => {
        const current = await requireOccurrence(id);
        if (current.status !== "PENDING")
            throw new Error("Solo se ejecuta una instancia pendiente");
        const saving = await requireSaving(current.savingScheduleId);

        const transfer = await createTransfer(saving.userId, input, id);
        const legs = await db.transactions.where("transferId").equals(transfer.id).toArray();
        const arriving = legs.find((leg) => leg.accountId === input.toAccountId);
        const item = (
            arriving
                ? await db.transactionItems.where("transactionId").equals(arriving.id).toArray()
                : []
        ).at(0);
        if (!item) throw new Error("El traspaso no llegó a la cuenta de destino");
        await db.scheduledOccurrences.put({
            ...current,
            status: "PAID",
            amount: item.amount,
            exchangeRate: item.exchangeRate,
            baseAmount: item.baseAmount,
            updatedAt: now(),
        });
        await syncOccurrences(saving);
        return transfer;
    });
}

/**
 * Pauses the savings that move money into or out of an account being deleted
 * or purged (RF2): they need another account before resuming. Purging also
 * leaves them without it. Runs inside the caller's transaction, which must
 * include the savings, their occurrences and the users.
 */
export async function pauseSavingsOfAccount(
    accountId: string,
    timestamp: string,
    detach: boolean,
): Promise<void> {
    const into = await db.savingSchedules.where("accountId").equals(accountId).toArray();
    const outOf = await db.savingSchedules.where("sourceAccountId").equals(accountId).toArray();
    for (const candidate of [...into, ...outOf]) {
        const latest = (await db.savingSchedules.get(candidate.id)) ?? candidate;
        const paused = latest.deletedAt ? latest : await pause(latest, timestamp);
        if (!detach) continue;
        await db.savingSchedules.put({
            ...paused,
            accountId: paused.accountId === accountId ? null : paused.accountId,
            sourceAccountId: paused.sourceAccountId === accountId ? null : paused.sourceAccountId,
            updatedAt: timestamp,
        });
    }
}
