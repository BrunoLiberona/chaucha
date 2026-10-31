import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pushPending, restoreClockOffset } from "./push";
import { db } from "../lib/db";
import { now, setClockOffset } from "../lib/id";
import { requireSupabase } from "../lib/supabase";
import { createAccount, updateAccount, type AccountInput } from "../repositories/accounts";
import { ensureDefaultTypes, listTypes } from "../repositories/transactionTypes";
import { createTransaction, updateTransaction } from "../repositories/transactions";
import { createTransfer } from "../repositories/transfers";
import { createRecurring, ensureOccurrences, listOccurrences } from "../repositories/recurring";
import { createUser, updateUser } from "../repositories/users";
import type { Account, TransactionType, User } from "../types";

/**
 * RF12 with the real replica and outbox, and Supabase replaced at its module
 * (CLAUDE.md § Testing): what is under test is which rows go up together, in
 * what order, and what stays pending, not the SDK. What Postgres does with a
 * batch is `sync_push.test.sql`'s.
 */
vi.mock("../lib/supabase", () => ({
    getSupabase: vi.fn(),
    requireSupabase: vi.fn(),
    isSupabaseConfigured: true,
}));

interface Changes {
    rows: Record<string, Record<string, unknown>[]>;
    transactions: { transaction: Record<string, unknown>; items: Record<string, unknown>[] }[];
    transfers: { transfer: Record<string, unknown>; legs: unknown[] }[];
    deletes: { table: string; id: string }[];
}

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

let rpc: Mock;
let user: User;

beforeEach(async () => {
    setClockOffset(0);
    rpc = vi.fn().mockResolvedValue({ data: { now: "", stale: [] }, error: null });
    vi.mocked(requireSupabase).mockReturnValue({ rpc } as unknown as SupabaseClient);

    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
});

/**
 * Gives the user an account in the cloud, as signing up does.
 */
async function signUp(): Promise<void> {
    user = await updateUser(user.id, { uid: "auth-uid", email: "bruno@correo.com" });
}

/**
 * The batches `push_changes` received.
 */
function sent(): Changes[] {
    return rpc.mock.calls.map(([, args]) => (args as { changes: Changes }).changes);
}

/**
 * The user's type with that name.
 */
async function typeNamed(name: string): Promise<TransactionType> {
    const type = (await listTypes(user.id)).find((t) => t.name === name);
    if (!type) throw new Error(`No type named ${name}`);
    return type;
}

describe("pushPending", () => {
    it("uploads nothing for a local user, and keeps its outbox for when it signs up", async () => {
        await createAccount(user.id, sight);

        expect(await pushPending()).toEqual({
            pushed: 0,
            stale: [],
            refused: 0,
            ahead: 0,
            purged: [],
        });
        expect(rpc).not.toHaveBeenCalled();
        expect(await db.outbox.count()).toBe(2);
    });

    it("uploads every pending row and empties the outbox", async () => {
        await signUp();
        const account = await createAccount(user.id, sight);

        const result = await pushPending();

        expect(result).toMatchObject({ pushed: 2, refused: 0 });
        expect(sent()[0].rows.users).toEqual([expect.objectContaining({ uid: "auth-uid" })]);
        expect(sent()[0].rows.accounts).toEqual([
            expect.objectContaining({ id: account.id, user_id: user.id, name: "Cuenta RUT" }),
        ]);
        expect(await db.outbox.count()).toBe(0);
    });

    it("uploads a transaction with its whole breakdown, deleted items included", async () => {
        // Postgres decides the unit whole, so it needs every item to know
        // which ones the winning version no longer has.
        await signUp();
        await ensureDefaultTypes(user.id);
        const rut = await createAccount(user.id, sight);
        const supermercado = await typeNamed("Supermercado");
        const line = {
            typeId: supermercado.id,
            currency: "CLP",
            quantity: 1,
            exchangeRate: 1,
        };
        const purchase = await createTransaction(user.id, {
            accountId: rut.id,
            name: "Líder",
            timestamp: "2026-10-14T15:00:00.000Z",
            items: [
                { ...line, name: "Pan", amount: -2000 },
                { ...line, name: "Leche", amount: -1500 },
            ],
        });
        await pushPending();
        rpc.mockClear();

        await updateTransaction(purchase.id, {
            accountId: rut.id,
            name: "Líder",
            timestamp: "2026-10-14T15:00:00.000Z",
            items: [{ ...line, name: "Pan", amount: -2000 }],
        });
        await pushPending();

        const [unit] = sent()[0].transactions;
        expect(unit.transaction).toMatchObject({ id: purchase.id });
        const stored = await db.transactionItems
            .where("transactionId")
            .equals(purchase.id)
            .toArray();
        expect(unit.items.map((item) => item.id).sort()).toEqual(
            stored.map((item) => item.id).sort(),
        );
        expect(unit.items.some((item) => item.deleted_at)).toBe(true);
        expect(unit.items[0]).not.toHaveProperty("base_amount");
    });

    it("uploads a transfer with its legs and their items, never a leg alone", async () => {
        await signUp();
        await ensureDefaultTypes(user.id);
        const rut = await createAccount(user.id, sight);
        const ahorro = await createAccount(user.id, { ...sight, name: "Ahorro", type: "SAVINGS" });
        const traspaso = await typeNamed("Traspaso");
        await db.outbox.clear();

        const transfer = await createTransfer(user.id, {
            fromAccountId: rut.id,
            toAccountId: ahorro.id,
            name: "Traspaso",
            timestamp: "2026-10-14T15:00:00.000Z",
            typeId: traspaso.id,
            amount: 50000,
            received: 50000,
            baseRate: 1,
        });
        await pushPending();

        const [batch] = sent();
        expect(batch.transactions).toEqual([]);
        expect(batch.transfers).toEqual([
            {
                transfer: expect.objectContaining({ id: transfer.id }) as unknown,
                legs: [
                    expect.objectContaining({ items: [expect.anything()] }),
                    expect.objectContaining({ items: [expect.anything()] }),
                ],
            },
        ]);
        expect(await db.outbox.count()).toBe(0);
    });

    it("keeps a row pending when it is written again while its upload is in flight", async () => {
        await signUp();
        const account = await createAccount(user.id, sight);
        rpc.mockImplementationOnce(async () => {
            await updateAccount(account.id, { ...sight, name: "Editada mientras subía" });
            return { data: { now: "", stale: [] }, error: null };
        });

        await pushPending();

        expect(await db.outbox.get(`accounts:${account.id}`)).toBeDefined();
        expect(await db.outbox.get(`users:${user.id}`)).toBeUndefined();
    });

    it("reports what lost against a newer version in the cloud, and stops sending it", async () => {
        await signUp();
        const account = await createAccount(user.id, sight);
        rpc.mockResolvedValueOnce({
            data: { now: "", stale: [`accounts:${account.id}`] },
            error: null,
        });

        const result = await pushPending();

        expect(result.stale).toEqual([`accounts:${account.id}`]);
        expect(await db.outbox.count()).toBe(0);
    });

    it("sets aside what the cloud refuses, and uploads the rest", async () => {
        await signUp();
        const refused = await createAccount(user.id, { ...sight, name: "Rechazada" });
        const accepted = await createAccount(user.id, { ...sight, name: "Aceptada" });
        rpc.mockImplementation((_name: string, { changes }: { changes: Changes }) => {
            const names = Object.values(changes.rows)
                .flat()
                .map((row) => row.name);
            return Promise.resolve(
                names.includes("Rechazada")
                    ? { data: null, error: { code: "23514", message: "check violation" } }
                    : { data: { now: "", stale: [] }, error: null },
            );
        });

        const result = await pushPending();

        expect(result).toMatchObject({ pushed: 2, refused: 1 });
        expect(await db.outbox.get(`accounts:${refused.id}`)).toMatchObject({
            error: "check violation",
        });
        expect(await db.outbox.get(`accounts:${accepted.id}`)).toBeUndefined();

        // Not retried on every upload until it changes, but on request.
        rpc.mockClear();
        await pushPending();
        expect(rpc).not.toHaveBeenCalled();
        await pushPending(true);
        expect(rpc).toHaveBeenCalled();
    });

    it("leaves everything pending when the cloud cannot be reached", async () => {
        await signUp();
        await createAccount(user.id, sight);
        rpc.mockResolvedValue({ data: null, error: { code: "", message: "Failed to fetch" } });

        await expect(pushPending()).rejects.toMatchObject({ message: "Failed to fetch" });

        expect(await db.outbox.count()).toBe(2);
        expect((await db.outbox.toArray()).every((entry) => entry.error === null)).toBe(true);
    });

    it("sends a row after the row of the same batch it points at", async () => {
        // A card created first and set to pay from a newer account keeps its
        // place in the outbox, but Postgres checks that key row by row.
        await signUp();
        let card: Account = await createAccount(user.id, {
            ...sight,
            name: "Visa",
            type: "CREDIT_CARD",
            creditLimit: 1000000,
        });
        const paying = await createAccount(user.id, sight);
        card = await updateAccount(card.id, {
            ...sight,
            name: "Visa",
            type: "CREDIT_CARD",
            creditLimit: 1000000,
            paymentAccountId: paying.id,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
            capitalFactor: 0,
        });

        await pushPending();

        expect(sent()[0].rows.accounts.map((row) => row.id)).toEqual([paying.id, card.id]);
    });

    describe("what the cloud did not take", () => {
        /**
         * Answers the next upload as `push_changes` would.
         */
        function answerOnce(answer: Record<string, unknown>): void {
            rpc.mockResolvedValueOnce({
                data: {
                    now: new Date().toISOString(),
                    stale: [],
                    ahead: [],
                    purged: [],
                    ...answer,
                },
                error: null,
            });
        }

        it("notes as discarded a local edit that lost against a newer one in the cloud", async () => {
            // Stage 4 tells the user; until then nothing else would remember it.
            await signUp();
            const account = await createAccount(user.id, sight);
            answerOnce({ stale: [`accounts:${account.id}`] });

            await pushPending();

            expect(await db.discarded.toArray()).toMatchObject([
                { table: "accounts", rowId: account.id, reason: "stale", row: account },
            ]);
            expect(await db.outbox.count()).toBe(0);
        });

        it("removes here a row a purge done meanwhile left out, and says so", async () => {
            await signUp();
            await ensureDefaultTypes(user.id);
            const account = await createAccount(user.id, sight);
            const bought = await createTransaction(user.id, {
                accountId: account.id,
                name: "Líder",
                timestamp: "2026-10-14T15:00:00.000Z",
                items: [
                    {
                        name: "Compra",
                        typeId: (await typeNamed("Supermercado")).id,
                        currency: "CLP",
                        quantity: 1,
                        amount: -1000,
                        exchangeRate: 1,
                    },
                ],
            });
            answerOnce({ purged: [`accounts:${account.id}`] });

            const result = await pushPending();

            expect(result.purged).toEqual([`accounts:${account.id}`]);
            expect(await db.accounts.get(account.id)).toBeUndefined();
            expect((await db.transactions.get(bought.id))?.accountId).toBeNull();
            expect(await db.discarded.toArray()).toMatchObject([
                { table: "accounts", rowId: account.id, reason: "purged" },
            ]);
            expect(await db.outbox.count()).toBe(0);
        });

        it("stamps again what came too far ahead, and sends it once more in the same turn", async () => {
            // This device's clock is ten minutes ahead of the server's.
            await signUp();
            const account = await createAccount(user.id, sight);
            await db.outbox.clear();
            const edited = await updateAccount(account.id, { ...sight, name: "Otra" });
            const server = Date.now() - 10 * 60_000;
            answerOnce({ now: new Date(server).toISOString(), ahead: [`accounts:${account.id}`] });

            const result = await pushPending();

            expect(result.ahead).toBe(1);
            expect(rpc).toHaveBeenCalledTimes(2);
            const [resent] = sent()[1].rows.accounts;
            expect(Date.parse(resent.updated_at as string)).toBeLessThan(
                Date.parse(edited.updatedAt) - 9 * 60_000,
            );
            expect(await db.outbox.count()).toBe(0);
            expect(await db.discarded.count()).toBe(0);

            // What it writes from now on is stamped by the corrected clock.
            expect(Number((await db.syncState.get("clockOffset"))?.value)).toBeCloseTo(
                -10 * 60_000,
                -3,
            );
            expect(Date.parse(now())).toBeLessThan(Date.now() - 9 * 60_000);
        });

        it("moves a tombstone made in that same moment along with its stamp", async () => {
            await signUp();
            const account = await createAccount(user.id, sight);
            const stamp = new Date(Date.now() + 10 * 60_000).toISOString();
            await db.accounts.put({ ...account, updatedAt: stamp, deletedAt: stamp });
            answerOnce({ ahead: [`accounts:${account.id}`] });

            await pushPending();

            const restamped = await db.accounts.get(account.id);
            expect(restamped?.deletedAt).toBe(restamped?.updatedAt);
            expect(Date.parse(restamped?.updatedAt ?? "")).toBeLessThan(Date.parse(stamp));
        });

        it("does not correct a clock the server still takes", async () => {
            // A few minutes off is within the tolerance; correcting it would
            // stamp the next edit of a row before the last one.
            await signUp();
            await createAccount(user.id, sight);
            answerOnce({ now: new Date(Date.now() - 3 * 60_000).toISOString() });

            await pushPending();

            expect(await db.syncState.get("clockOffset")).toBeUndefined();
            expect(Math.abs(Date.parse(now()) - Date.now())).toBeLessThan(1000);
        });

        it("keeps refining the correction once it started, and brings it back later", async () => {
            await signUp();
            await createAccount(user.id, sight);
            await db.syncState.put({ key: "clockOffset", value: String(-10 * 60_000) });
            answerOnce({ now: new Date(Date.now() + 60_000).toISOString() });

            await pushPending();

            expect(Number((await db.syncState.get("clockOffset"))?.value)).toBeCloseTo(60_000, -3);
            setClockOffset(0);
            await restoreClockOffset();
            expect(Date.parse(now()) - Date.now()).toBeGreaterThan(59_000);

            // Signing out empties the replica, and the correction with it.
            await db.syncState.clear();
            await restoreClockOffset();
            expect(Math.abs(Date.parse(now()) - Date.now())).toBeLessThan(1000);
        });

        it("does not note as discarded paying an occurrence, which a newer skip does not undo", async () => {
            await signUp();
            await ensureDefaultTypes(user.id);
            const account = await createAccount(user.id, sight);
            await createRecurring(user.id, {
                accountId: account.id,
                typeId: (await typeNamed("Supermercado")).id,
                name: "Feria",
                amount: 20000,
                recurrence: "MONTHLY",
                startDate: "2026-10-05",
                endDate: null,
                totalRepetitions: null,
                referenceRate: null,
                splits: [],
            });
            await ensureOccurrences(user.id);
            const [occurrence] = await listOccurrences(user.id);
            await db.scheduledOccurrences.put({ ...occurrence, status: "PAID" });
            answerOnce({ stale: [`scheduled_occurrences:${occurrence.id}`] });

            await pushPending();

            expect(await db.discarded.count()).toBe(0);
        });
    });
});
