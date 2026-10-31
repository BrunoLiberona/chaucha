import { describe, expect, it, vi } from "vitest";
import { db, onSyncedWrite, writeFromCloud } from "./db";
import {
    createAccount,
    deleteAccount,
    purgeAccount,
    updateAccount,
    type AccountInput,
} from "../repositories/accounts";

/**
 * RF12 against a real IndexedDB. The outbox is what makes offline writes
 * reach the cloud at all: a write that does not leave its entry is lost for
 * every other device, silently. These tests go through the repositories, as
 * the app does, instead of writing entries by hand.
 */

const debit: AccountInput = {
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

describe("the outbox", () => {
    it("records a row written through a repository", async () => {
        const account = await createAccount("user-1", debit);

        expect(await db.outbox.toArray()).toEqual([
            expect.objectContaining({
                key: `accounts:${account.id}`,
                table: "accounts",
                rowId: account.id,
                op: "put",
                error: null,
            }),
        ]);
    });

    it("keeps one entry per row, in the order of its first pending write", async () => {
        // The order is what uploads an account before whatever was created on it.
        const first = await createAccount("user-1", debit);
        const second = await createAccount("user-1", { ...debit, name: "Ahorro" });
        const before = await db.outbox.get(`accounts:${first.id}`);
        await updateAccount(first.id, { ...debit, name: "Cuenta RUT personal" });

        const entries = await db.outbox.orderBy("seq").toArray();
        expect(entries.map((entry) => entry.rowId)).toEqual([first.id, second.id]);
        expect(entries[0].seq).toBe(before?.seq);
        expect(entries[0].version).toBeGreaterThan(before?.version ?? Infinity);
    });

    it("records a logical delete as one more write, and a purge as a removal", async () => {
        const account = await createAccount("user-1", debit);
        await deleteAccount(account.id);
        expect((await db.outbox.get(`accounts:${account.id}`))?.op).toBe("put");

        await purgeAccount(account.id);
        expect((await db.outbox.get(`accounts:${account.id}`))?.op).toBe("delete");
    });

    it("writes the entry in the write's own transaction, so it rolls back with it", async () => {
        // The repositories open transactions naming only their tables; the
        // outbox has to join them anyway.
        function account(id: string): Parameters<typeof db.accounts.put>[0] {
            return {
                ...debit,
                id,
                userId: "user-1",
                createdAt: "2026-10-14T12:00:00.000Z",
                updatedAt: "2026-10-14T12:00:00.000Z",
                deletedAt: null,
            };
        }

        await db.transaction("rw", db.accounts, async () => {
            await db.accounts.put(account("account-1"));
        });
        await expect(
            db.transaction("rw", db.accounts, async () => {
                await db.accounts.put(account("account-2"));
                throw new Error("falla a mitad de camino");
            }),
        ).rejects.toThrow("falla a mitad de camino");

        expect((await db.outbox.toArray()).map((entry) => entry.rowId)).toEqual(["account-1"]);
    });

    it("clears an earlier refusal once the row changes", async () => {
        // A refused row is not retried until it changes, so the change must
        // put it back in line.
        const account = await createAccount("user-1", debit);
        await db.outbox.update(`accounts:${account.id}`, { error: "rechazada" });

        await updateAccount(account.id, { ...debit, name: "Otra" });

        expect((await db.outbox.get(`accounts:${account.id}`))?.error).toBeNull();
    });

    it("leaves out emptying the replica and the device's own bookkeeping", async () => {
        const account = await createAccount("user-1", debit);
        const entry = await db.outbox.get(`accounts:${account.id}`);

        await db.accounts.clear();
        await db.syncState.put({ key: "algo", value: "x" });

        expect(await db.outbox.toArray()).toEqual([entry]);
    });

    it("tells its listeners about each write, to schedule the upload", async () => {
        const listener = vi.fn();
        const stop = onSyncedWrite(listener);

        await createAccount("user-1", debit);
        stop();
        await createAccount("user-1", debit);

        expect(listener).toHaveBeenCalledTimes(1);
    });
});

describe("writes from the cloud", () => {
    it("leave nothing in the outbox, also through repositories called inside", async () => {
        // What was pulled is already in the cloud; sending it back would only
        // lose against itself, and a purge replayed locally must not go up.
        const pending = await createAccount("user-1", debit);

        await writeFromCloud(async () => {
            await db.accounts.put({ ...pending, id: "pulled", name: "Bajada" });
            await updateAccount(pending.id, { ...debit, name: "Editada al bajar" });
        });

        expect((await db.outbox.toArray()).map((entry) => entry.rowId)).toEqual([pending.id]);
        expect(await db.accounts.get("pulled")).toBeDefined();
    });

    it("do not stop the writes around them from being recorded", async () => {
        await writeFromCloud(async () => {
            await db.accounts.put({
                ...debit,
                id: "pulled",
                userId: "user-1",
                createdAt: "2026-10-14T12:00:00.000Z",
                updatedAt: "2026-10-14T12:00:00.000Z",
                deletedAt: null,
            });
        });
        const local = await createAccount("user-1", debit);

        expect((await db.outbox.toArray()).map((entry) => entry.rowId)).toEqual([local.id]);
    });
});
