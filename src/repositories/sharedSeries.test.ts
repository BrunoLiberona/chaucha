import { beforeEach, describe, expect, it } from "vitest";
import { answerSeries, dismissOverlap, listShared, setSeriesType } from "./sharedSeries";
import {
    createType,
    deleteType,
    ensureDefaultTypes,
    listTypes,
    purgeType,
} from "./transactionTypes";
import { createUser } from "./users";
import { db, writeFromCloud } from "../lib/db";
import type { SharedSeries, TransactionType, User } from "../types";

/**
 * RF12b against a real IndexedDB: what another user splits with this one
 * arrives from the cloud, and the user answers it, picks its category and
 * rate, and sets a lookalike warning aside; purging the category moves it
 * like everything else in it (decision 119).
 */

let user: User;
let otros: TransactionType;

beforeEach(async () => {
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    await ensureDefaultTypes(user.id);
    const wildcard = (await listTypes(user.id)).find((t) => t.isSystem && t.kind === "EXPENSE");
    if (!wildcard) throw new Error("No default types");
    otros = wildcard;
});

/**
 * Pauly's Spotify as the pull writes it.
 */
async function pulled(overrides: Partial<SharedSeries> = {}): Promise<SharedSeries> {
    const series: SharedSeries = {
        id: "spotify",
        userId: user.id,
        contactId: "pauly",
        sourceId: "recurrence-of-pauly",
        name: "Spotify",
        currency: "CLP",
        typeId: otros.id,
        exchangeRate: 1,
        approvalStatus: "PENDING",
        decisionAt: "2026-10-01T12:00:00.000Z",
        overlapDismissed: false,
        createdAt: "2026-10-01T12:00:00.000Z",
        updatedAt: "2026-10-01T12:00:00.000Z",
        deletedAt: null,
        ...overrides,
    };
    await writeFromCloud(() => db.sharedSeries.put(series));
    return series;
}

describe("a shared series", () => {
    it("is answered here and goes up, stamped for the cloud", async () => {
        const series = await pulled();

        const answered = await answerSeries(series.id, "ACCEPTED", 1);

        expect(answered.approvalStatus).toBe("ACCEPTED");
        expect(answered.decisionAt).not.toBe(series.decisionAt);
        expect(await db.outbox.get(`sharedSeries:${series.id}`)).toBeDefined();
        expect((await listShared(user.id)).series).toEqual([answered]);
    });

    it("takes the user's rate when it is in another currency", async () => {
        const series = await pulled({ currency: "USD" });

        expect((await answerSeries(series.id, "ACCEPTED", 950)).exchangeRate).toBe(950);
        await expect(answerSeries(series.id, "ACCEPTED", 0)).rejects.toThrow("mayor que cero");
    });

    it("counts only in an expense leaf of the user's", async () => {
        const series = await pulled();
        const sueldo = (await listTypes(user.id)).find((type) => type.kind === "INCOME");
        const casa = (await listTypes(user.id)).find((type) => type.name === "Casa");
        if (!sueldo || !casa) throw new Error("No default types");

        await expect(setSeriesType(series.id, sueldo.id)).rejects.toThrow("categoría de gasto");
        await expect(setSeriesType(series.id, casa.id)).rejects.toThrow("subcategoría de Casa");
    });

    it("keeps the lookalike warning aside once the user said it is not the same", async () => {
        const series = await pulled();

        await dismissOverlap(series.id);

        expect((await db.sharedSeries.get(series.id))?.overlapDismissed).toBe(true);
    });

    it("moves to the wildcard when its category is purged (decision 13)", async () => {
        const musica = await createType(user.id, {
            name: "Música",
            icon: "🎵",
            color: "#64748b",
            kind: "EXPENSE",
            parentId: null,
        });
        const series = await pulled();
        await setSeriesType(series.id, musica.id);

        await deleteType(musica.id);
        await purgeType(musica.id);

        expect((await db.sharedSeries.get(series.id))?.typeId).toBe(otros.id);
    });

    it("cannot be answered once the other side stopped sharing it", async () => {
        const series = await pulled({ deletedAt: "2026-10-02T12:00:00.000Z" });

        await expect(answerSeries(series.id, "ACCEPTED", 1)).rejects.toThrow("Ya no te comparten");
    });
});
