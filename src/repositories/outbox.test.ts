import { describe, expect, it } from "vitest";
import {
    clearDiscarded,
    enqueueReplica,
    listDiscarded,
    listPending,
    listRefused,
    markRefused,
    markReplicaEnqueued,
    recordDiscarded,
    syncSummary,
} from "./outbox";
import { createAccount, type AccountInput } from "./accounts";
import { createUser } from "./users";
import { db } from "../lib/db";

/**
 * RF12 against a real IndexedDB. Enqueuing the replica is what takes what was
 * created before the outbox existed, or in local mode before an account did,
 * to the cloud (RF1: "migrando todos sus datos locales existentes a la nube
 * sin pérdida").
 */

const sight: AccountInput = {
    name: "Cuenta RUT",
    institution: "BancoEstado",
    type: "SIGHT",
    currency: "CLP",
    initialBalance: 0,
    creditLimit: null,
    statementClosingDay: null,
    paymentDueDay: null,
    paymentAccountId: null,
    installmentRelease: null,
    setAsideAccountId: null,
    countsInSurplus: false,
    capitalFactor: 0,
};

/**
 * A replica written before RF12: the rows are there, the outbox is empty.
 */
async function replicaBeforeTheOutbox(): Promise<string[]> {
    const user = await createUser({
        name: "Bruno",
        baseCurrency: "CLP",
        timezone: "America/Santiago",
    });
    const account = await createAccount(user.id, sight);
    await db.outbox.clear();
    return [user.id, account.id];
}

describe("enqueueReplica", () => {
    it("enqueues every row the outbox did not have, oldest first", async () => {
        const [userId, accountId] = await replicaBeforeTheOutbox();

        await enqueueReplica(userId);

        const entries = await db.outbox.orderBy("seq").toArray();
        expect(entries.map((entry) => entry.key)).toEqual([
            `users:${userId}`,
            `accounts:${accountId}`,
        ]);
        expect(entries.every((entry) => entry.op === "put" && entry.error === null)).toBe(true);
    });

    it("runs once per user, so what was uploaded is not enqueued again", async () => {
        const [userId] = await replicaBeforeTheOutbox();
        await enqueueReplica(userId);
        await db.outbox.clear();

        await enqueueReplica(userId);

        expect(await db.outbox.count()).toBe(0);
    });

    it("puts the old rows ahead of what is already pending, which may point at them", async () => {
        const [userId, accountId] = await replicaBeforeTheOutbox();
        const newer = await createAccount(userId, { ...sight, name: "Ahorro" });
        const pending = await db.outbox.get(`accounts:${newer.id}`);

        await enqueueReplica(userId);

        const entries = await db.outbox.orderBy("seq").toArray();
        expect(entries.map((entry) => entry.rowId)).toEqual([userId, accountId, newer.id]);
        expect(await db.outbox.get(`accounts:${newer.id}`)).toEqual(pending);
    });

    it("enqueues nothing for a replica that came from the cloud", async () => {
        const [userId] = await replicaBeforeTheOutbox();
        await markReplicaEnqueued(userId);

        await enqueueReplica(userId);

        expect(await db.outbox.count()).toBe(0);
    });
});

describe("what the sync screen reads", () => {
    it("counts what is pending, refused and discarded, and when a turn last went through", async () => {
        const [userId] = await replicaBeforeTheOutbox();
        const refused = await createAccount(userId, sight);
        await markRefused(
            (await listPending(false)).filter((entry) => entry.rowId === refused.id),
            "violates check constraint",
        );
        await createAccount(userId, { ...sight, name: "Ahorro" });
        await recordDiscarded([{ table: "accounts", rowId: refused.id, row: null }], "stale");
        await db.syncState.put({ key: "lastSynced", value: "2026-10-16T12:00:00.000Z" });

        expect(await syncSummary()).toEqual({
            pending: 1,
            refused: 1,
            discarded: 1,
            lastSynced: "2026-10-16T12:00:00.000Z",
        });
        expect(await listRefused()).toEqual([
            {
                table: "accounts",
                rowId: refused.id,
                row: refused,
                error: "violates check constraint",
            },
        ]);
    });

    it("lists what was discarded newest first, and forgets it once acknowledged", async () => {
        await recordDiscarded([{ table: "accounts", rowId: "a", row: null }], "stale");
        await new Promise((resolve) => setTimeout(resolve, 5));
        await recordDiscarded([{ table: "contacts", rowId: "b", row: null }], "purged");

        expect((await listDiscarded()).map((edit) => edit.rowId)).toEqual(["b", "a"]);

        await clearDiscarded();
        expect(await listDiscarded()).toEqual([]);
    });
});
