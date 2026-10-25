import { db } from "../lib/db";
import { now } from "../lib/id";
import type { SharedOccurrence, SharedSeries } from "../types";

/**
 * RF12b. What another user splits with this one (decision 119): the server
 * writes each series and the user's part of each of its occurrences, and the
 * user answers it, picks the category it counts in and its rate.
 */

/**
 * The series shared with the user and their parts, removed ones included,
 * as the pull wrote them.
 */
export async function listShared(
    userId: string,
): Promise<{ series: SharedSeries[]; occurrences: SharedOccurrence[] }> {
    const series = await db.sharedSeries.where("userId").equals(userId).toArray();
    const occurrences = await db.sharedOccurrences.where("userId").equals(userId).toArray();
    return {
        series: series.sort((a, b) => a.name.localeCompare(b.name, "es")),
        occurrences: occurrences.sort((a, b) => a.date.localeCompare(b.date)),
    };
}

/**
 * Accepts or rejects a shared series. Accepted, each part still to pay
 * commits its month, and the debt of each paid occurrence arrives accepted
 * as long as it asks for no more than was projected. A series in another
 * currency than the user's base one takes the user's rate here.
 */
export async function answerSeries(
    id: string,
    answer: "ACCEPTED" | "REJECTED",
    exchangeRate: number,
): Promise<SharedSeries> {
    return db.transaction("rw", [db.sharedSeries, db.users], async () => {
        const current = await requireSeries(id);
        const user = await db.users.get(current.userId);
        if (!user) throw new Error("No existe el usuario");
        const rate = current.currency === user.baseCurrency ? 1 : exchangeRate;
        if (!Number.isFinite(rate) || rate <= 0) {
            throw new Error("El tipo de cambio tiene que ser mayor que cero");
        }

        const timestamp = now();
        const answered: SharedSeries = {
            ...current,
            approvalStatus: answer,
            exchangeRate: rate,
            decisionAt: timestamp,
            updatedAt: timestamp,
        };
        await db.sharedSeries.put(answered);
        return answered;
    });
}

/**
 * Looks a live series up, failing when it does not exist or was removed.
 */
async function requireSeries(id: string): Promise<SharedSeries> {
    const series = await db.sharedSeries.get(id);
    if (!series || series.deletedAt) throw new Error("Ya no te comparten eso");
    return series;
}

/**
 * Moves a shared series to another expense leaf of the user's.
 */
export async function setSeriesType(id: string, typeId: string): Promise<SharedSeries> {
    return db.transaction("rw", [db.sharedSeries, db.transactionTypes], async () => {
        const current = await requireSeries(id);
        const type = await db.transactionTypes.get(typeId);
        if (type?.userId !== current.userId || type.deletedAt || type.kind !== "EXPENSE") {
            throw new Error("Elige una categoría de gasto");
        }
        const children = await db.transactionTypes.where("parentId").equals(typeId).toArray();
        if (children.some((child) => !child.deletedAt)) {
            throw new Error(`Elige una subcategoría de ${type.name}`);
        }

        const updated: SharedSeries = { ...current, typeId, updatedAt: now() };
        await db.sharedSeries.put(updated);
        return updated;
    });
}

/**
 * Sets aside the warning that a recurrence of the user's own looks like a
 * shared series, so it is not shown for that series again.
 */
export async function dismissOverlap(id: string): Promise<void> {
    const current = await requireSeries(id);
    await db.sharedSeries.put({ ...current, overlapDismissed: true, updatedAt: now() });
}

/**
 * Moves the series in a category to another, when the category is purged or
 * receives its first subcategory (decisions 13 and 31), as everything else
 * in it. Runs inside the caller's transaction.
 */
export async function retypeSharedSeries(
    fromTypeId: string,
    toTypeId: string,
    timestamp: string,
): Promise<void> {
    const series = await db.sharedSeries.where("typeId").equals(fromTypeId).toArray();
    await db.sharedSeries.bulkPut(
        series.map((one) => ({ ...one, typeId: toTypeId, updatedAt: timestamp })),
    );
}
