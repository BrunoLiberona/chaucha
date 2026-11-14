import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { pullChanges } from "./pull";
import { toRemoteRow } from "./rows";
import { db } from "../lib/db";
import { SYNCED_TABLES } from "../lib/outbox";
import { requireSupabase } from "../lib/supabase";
import { fakeCloud, type CloudTables } from "../test/cloud";
import { createAccount, updateAccount, type AccountInput } from "../repositories/accounts";
import { createContact, updateContact } from "../repositories/contacts";
import { createDebt } from "../repositories/debts";
import { ensureDefaultTypes, listTypes } from "../repositories/transactionTypes";
import {
    createRecurring,
    ensureOccurrences,
    listOccurrences,
    payOccurrence,
} from "../repositories/recurring";
import {
    createSaving,
    ensureSavingOccurrences,
    listSavingOccurrences,
    skipSavingOccurrence,
} from "../repositories/savings";
import { confirmCuota, createInstallment, listCuotas } from "../repositories/installments";
import { ensureStatements, listStatements, updateStatement } from "../repositories/statements";
import { createTransaction, type TransactionInput } from "../repositories/transactions";
import { createUser } from "../repositories/users";
import type { Account, ScheduledOccurrence, TransactionType, User } from "../types";

/**
 * RF12 with the real replica and outbox, and the cloud as rows in memory
 * behind the mocked `src/lib/supabase.ts` (CLAUDE.md § Testing). What is
 * under test is what a pull does to this device: what it brings, what local
 * edit it keeps or replaces, and the purges it replays.
 */
vi.mock("../lib/supabase", () => ({
    getSupabase: vi.fn(),
    requireSupabase: vi.fn(),
    isSupabaseConfigured: true,
}));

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

let tables: CloudTables;
let failWith: (message: string | null) => void;
let user: User;

beforeEach(async () => {
    tables = {};
    const cloud = fakeCloud(tables, vi.fn());
    failWith = cloud.failWith;
    vi.mocked(requireSupabase).mockReturnValue(cloud.client);

    user = await createUser({
        name: "Bruno",
        baseCurrency: "CLP",
        timezone: "America/Santiago",
        uid: "auth-uid",
    });
});

/**
 * Puts a row in the cloud as Postgres would answer it, stamped `syncedAt`.
 */
function inCloud(table: string, row: object, syncedAt: string): void {
    const remote: Record<string, unknown> = { ...toRemoteRow(row), synced_at: syncedAt };
    if ("baseAmount" in row) remote.base_amount = row.baseAmount;
    if ("paidBaseAmount" in row) remote.paid_base_amount = row.paidBaseAmount;
    (tables[table] ??= []).push(remote);
}

/**
 * Records in the cloud a purge done on another device.
 */
function purgedInCloud(table: string, rowId: string, syncedAt: string): void {
    (tables.purges ??= []).push({
        id: crypto.randomUUID(),
        user_id: user.id,
        table_name: table,
        row_id: rowId,
        replacement_id: null,
        purged_at: syncedAt,
        synced_at: syncedAt,
    });
}

/**
 * An account as another device would have written it.
 */
function anAccount(overrides: Partial<Account> = {}): Account {
    return {
        ...sight,
        id: crypto.randomUUID(),
        userId: user.id,
        createdAt: "2026-10-14T10:00:00.000Z",
        updatedAt: "2026-10-14T10:00:00.000Z",
        deletedAt: null,
        ...overrides,
    };
}

/**
 * The user's type with that name.
 */
async function typeNamed(name: string): Promise<TransactionType> {
    const type = (await listTypes(user.id)).find((t) => t.name === name);
    if (!type) throw new Error(`No type named ${name}`);
    return type;
}

describe("pullChanges", () => {
    it("brings what another device wrote, without sending it back", async () => {
        const account = anAccount({ name: "Desde el otro teléfono" });
        inCloud("accounts", account, "2026-10-14T10:00:01.000001+00:00");
        await db.outbox.clear();

        const result = await pullChanges();

        expect(result.applied).toBe(1);
        expect(await db.accounts.get(account.id)).toEqual(account);
        expect(await db.outbox.count()).toBe(0);
    });

    it("asks every table at once, so a turn with nothing new costs one round trip", async () => {
        // One after another, a pull on a phone took a couple of seconds even
        // with nothing new, and the screens wait for it (decision 154).
        const asked: string[] = [];
        const answers: (() => void)[] = [];
        const page = (table: string): Promise<{ data: never[]; error: null }> =>
            new Promise((resolve) => {
                asked.push(table);
                answers.push(() => {
                    resolve({ data: [], error: null });
                });
            });
        const chain = (table: string): object => ({
            select: () => ({
                gte: () => ({ order: () => ({ order: () => ({ range: () => page(table) }) }) }),
            }),
        });
        vi.mocked(requireSupabase).mockReturnValue({ from: chain } as unknown as SupabaseClient);

        const pulling = pullChanges();

        await vi.waitFor(() => {
            expect(asked).toHaveLength(SYNCED_TABLES.length + 1);
        });
        for (const answer of answers) answer();
        await pulling;
    });

    it("asks only for what is new since the last pull, with a margin", async () => {
        // A row stamped just before the last pull may commit just after it.
        inCloud("accounts", anAccount(), "2026-10-14T10:00:00.000000+00:00");
        await pullChanges();
        const late = anAccount({ name: "Llegó tarde" });
        const old = anAccount({ name: "Ya pasó" });
        inCloud("accounts", late, "2026-10-14T09:59:50.000000+00:00");
        inCloud("accounts", old, "2026-10-14T09:58:00.000000+00:00");

        await pullChanges();

        expect(await db.accounts.get(late.id)).toBeDefined();
        expect(await db.accounts.get(old.id)).toBeUndefined();
    });

    it("keeps a pending local edit newer than the cloud's, to upload it", async () => {
        const account = await createAccount(user.id, sight);
        const edited = await updateAccount(account.id, { ...sight, name: "Editada aquí" });
        inCloud(
            "accounts",
            { ...account, name: "Más vieja", updatedAt: "2000-01-01T00:00:00.000Z" },
            "2026-10-14T10:00:00.000000+00:00",
        );

        const result = await pullChanges();

        expect(await db.accounts.get(account.id)).toEqual(edited);
        expect(await db.outbox.get(`accounts:${account.id}`)).toBeDefined();
        expect(result.discarded).toEqual([]);
    });

    it("replaces a pending local edit with a newer one from the cloud, and says so", async () => {
        // Last write wins by when it was made (decision 17); the pending one
        // must not go up afterwards and undo the newer.
        const account = await createAccount(user.id, sight);
        const newer = {
            ...account,
            name: "Editada en el otro",
            updatedAt: "2099-01-01T00:00:00.000Z",
        };
        inCloud("accounts", newer, "2026-10-14T10:00:00.000000+00:00");

        const result = await pullChanges();

        expect(await db.accounts.get(account.id)).toEqual(newer);
        expect(await db.outbox.get(`accounts:${account.id}`)).toBeUndefined();
        expect(result.discarded).toEqual([`accounts:${account.id}`]);
        expect(await db.discarded.toArray()).toMatchObject([
            { table: "accounts", rowId: account.id, reason: "replaced", row: account },
        ]);
    });

    describe("connections", () => {
        it("takes the link the server wrote even when a newer local edit of the person stays", async () => {
            // Who a person is linked to is the server's (decision 111): the
            // cloud keeps its link whatever goes up, so this device must too.
            const contact = await createContact(user.id, { name: "Pauly" });
            const renamed = await updateContact(contact.id, { name: "Paulina" });
            inCloud(
                "contacts",
                { ...contact, linkedUserId: "user-pauly", status: "ACCEPTED" },
                "2026-10-14T10:00:00.000000+00:00",
            );

            const result = await pullChanges();

            expect(await db.contacts.get(contact.id)).toEqual({
                ...renamed,
                linkedUserId: "user-pauly",
                status: "ACCEPTED",
            });
            expect(await db.outbox.get(`contacts:${contact.id}`)).toBeDefined();
            expect(result.discarded).toEqual([]);
        });

        it("takes a mirror's new terms while keeping the category chosen here", async () => {
            // Each group of a shared debt has one writer (decision 114): the
            // creator's terms come down even when this side's own edit stays.
            await ensureDefaultTypes(user.id);
            const [otros, salud] = await Promise.all([
                listTypes(user.id).then((types) =>
                    types.find((t) => t.isSystem && t.kind === "EXPENSE"),
                ),
                listTypes(user.id).then((types) => types.find((t) => t.name === "Salud")),
            ]);
            if (!otros || !salud) throw new Error("No default types");
            const pauly = await createContact(user.id, { name: "Pauly" });
            const created = await createDebt(user.id, {
                direction: "PAYABLE",
                contactId: pauly.id,
                typeId: otros.id,
                name: "Spotify",
                currency: "CLP",
                amount: 3000,
                exchangeRate: 1,
                date: "2026-10-01",
                dueDate: null,
                lines: [],
            });
            const mirror = {
                ...created,
                createdByUserId: "user-pauly",
                sharedId: "pauly-debt",
                approvalStatus: "ACCEPTED" as const,
                termsAt: "2026-10-01T00:00:00.000Z",
                decisionAt: "2026-10-02T00:00:00.000Z",
            };
            await db.debts.put({
                ...mirror,
                typeId: salud.id,
                updatedAt: "2099-01-01T00:00:00.000Z",
            });
            inCloud(
                "debts",
                {
                    ...mirror,
                    amount: 4000,
                    baseAmount: 4000,
                    approvalStatus: "PENDING",
                    termsAt: "2026-10-03T00:00:00.000Z",
                    decisionAt: "2026-10-03T00:00:00.000Z",
                },
                "2026-10-14T10:00:00.000000+00:00",
            );

            const result = await pullChanges();

            expect(await db.debts.get(created.id)).toMatchObject({
                typeId: salud.id,
                amount: 4000,
                approvalStatus: "PENDING",
                termsAt: "2026-10-03T00:00:00.000Z",
            });
            expect(await db.outbox.get(`debts:${created.id}`)).toBeDefined();
            expect(result.discarded).toEqual([]);
        });

        it("keeps an answer given here after the terms it answers, to upload it", async () => {
            const pauly = await createContact(user.id, { name: "Pauly" });
            await ensureDefaultTypes(user.id);
            const otros = (await listTypes(user.id)).find(
                (t) => t.isSystem && t.kind === "EXPENSE",
            );
            if (!otros) throw new Error("No default types");
            const created = await createDebt(user.id, {
                direction: "PAYABLE",
                contactId: pauly.id,
                typeId: otros.id,
                name: "Spotify",
                currency: "CLP",
                amount: 3000,
                exchangeRate: 1,
                date: "2026-10-01",
                dueDate: null,
                lines: [],
            });
            const mirror = {
                ...created,
                createdByUserId: "user-pauly",
                sharedId: "pauly-debt",
                termsAt: "2026-10-03T00:00:00.000Z",
            };
            await db.debts.put({
                ...mirror,
                approvalStatus: "ACCEPTED",
                decisionAt: "2026-10-05T00:00:00.000Z",
                updatedAt: "2099-01-01T00:00:00.000Z",
            });
            inCloud(
                "debts",
                { ...mirror, approvalStatus: "PENDING", decisionAt: "2026-10-03T00:00:00.000Z" },
                "2026-10-14T10:00:00.000000+00:00",
            );

            await pullChanges();

            expect((await db.debts.get(created.id))?.approvalStatus).toBe("ACCEPTED");
        });

        it("counts what the other side paid as soon as its notice comes down", async () => {
            // A payment counts on both sides of a shared debt (decision 118).
            await ensureDefaultTypes(user.id);
            const salud = (await listTypes(user.id)).find((t) => t.name === "Salud");
            if (!salud) throw new Error("No default types");
            const pauly = await createContact(user.id, { name: "Pauly" });
            const debt = await createDebt(user.id, {
                direction: "RECEIVABLE",
                contactId: pauly.id,
                typeId: salud.id,
                name: "Asado",
                currency: "CLP",
                amount: 30000,
                exchangeRate: 1,
                date: "2026-10-01",
                dueDate: null,
                lines: [],
            });
            await db.outbox.clear();
            inCloud(
                "debt_payment_notices",
                {
                    id: "notice-1",
                    userId: user.id,
                    debtId: debt.id,
                    sourceId: "payment-of-pauly",
                    amount: 10000,
                    paidAt: "2026-10-12T15:00:00.000Z",
                    transactionId: null,
                    createdAt: "2026-10-12T15:00:01.000Z",
                    updatedAt: "2026-10-12T15:00:01.000Z",
                    deletedAt: null,
                },
                "2026-10-14T10:00:00.000000+00:00",
            );

            await pullChanges();

            expect(await db.debts.get(debt.id)).toMatchObject({
                paidAmount: 10000,
                status: "PARTIALLY_PAID",
            });
        });

        it("takes a link written without moving the person's stamp", async () => {
            // Linking does not change `updatedAt`, so it never beats an edit.
            const contact = await createContact(user.id, { name: "Pauly" });
            await db.outbox.clear();
            inCloud(
                "contacts",
                { ...contact, linkedUserId: "user-pauly", status: "ACCEPTED" },
                "2026-10-14T10:00:00.000000+00:00",
            );

            const result = await pullChanges();

            expect(result.applied).toBe(1);
            expect(await db.contacts.get(contact.id)).toMatchObject({
                linkedUserId: "user-pauly",
                status: "ACCEPTED",
            });
            expect(await db.outbox.count()).toBe(0);
        });
    });

    describe("statements", () => {
        it("takes the dates another device set over a period only materialized here, without a notice", async () => {
            // Both devices materialize the same row from the card's days
            // (decision 25); only an edit by hand is something to lose.
            const visa = await createAccount(user.id, {
                ...sight,
                name: "Visa",
                type: "CREDIT_CARD",
                creditLimit: 1000000,
                statementClosingDay: 22,
                paymentDueDay: 5,
            });
            await ensureStatements(user.id);
            const [open] = await listStatements(user.id);
            const edited = {
                ...open,
                endDate: "2099-12-23",
                edited: true,
                updatedAt: "2099-01-01T00:00:00.000Z",
            };
            inCloud("credit_statements", edited, "2026-10-14T10:00:00.000000+00:00");

            const result = await pullChanges();

            expect(open.accountId).toBe(visa.id);
            expect(await db.creditStatements.get(open.id)).toEqual(edited);
            expect(result.discarded).toEqual([]);
            expect(await db.discarded.count()).toBe(0);
        });

        it("still says so when the dates replaced were set by hand here", async () => {
            await createAccount(user.id, {
                ...sight,
                name: "Visa",
                type: "CREDIT_CARD",
                creditLimit: 1000000,
                statementClosingDay: 22,
                paymentDueDay: null,
            });
            await ensureStatements(user.id);
            const [open] = await listStatements(user.id);
            await updateStatement(open.id, { ...open, endDate: "2099-12-21" });
            inCloud(
                "credit_statements",
                {
                    ...open,
                    endDate: "2099-12-23",
                    edited: true,
                    updatedAt: "2099-01-01T00:00:00.000Z",
                },
                "2026-10-14T10:00:00.000000+00:00",
            );

            const result = await pullChanges();

            expect(result.discarded).toEqual([`creditStatements:${open.id}`]);
        });
    });

    describe("transactions", () => {
        let rut: Account;
        let supermercado: TransactionType;

        beforeEach(async () => {
            await ensureDefaultTypes(user.id);
            rut = await createAccount(user.id, sight);
            supermercado = await typeNamed("Supermercado");
        });

        /**
         * A purchase on the account with one line per amount.
         */
        function purchase(...amounts: number[]): TransactionInput {
            return {
                accountId: rut.id,
                name: "Líder",
                timestamp: "2026-10-14T15:00:00.000Z",
                items: amounts.map((amount) => ({
                    name: "Compra",
                    typeId: supermercado.id,
                    currency: "CLP",
                    quantity: 1,
                    amount,
                    exchangeRate: 1,
                })),
            };
        }

        it("replaces a transaction whole when another device edited it later", async () => {
            // The breakdown never mixes two versions (decision 60): the line
            // only this device added, never uploaded, goes with its version.
            const created = await createTransaction(user.id, purchase(-1000, -2000));
            const [first, second] = await db.transactionItems
                .where("transactionId")
                .equals(created.id)
                .sortBy("position");
            await db.outbox.clear();
            const added = {
                ...first,
                id: crypto.randomUUID(),
                amount: -9000,
                baseAmount: -9000,
                updatedAt: "2026-10-14T16:00:00.000Z",
            };
            await db.transactionItems.put(added);

            // In the cloud, the other device changed the first line later; the
            // second did not change, so the pull does not bring it.
            const transaction = await db.transactions.get(created.id);
            if (!transaction) throw new Error("missing transaction");
            const later = "2099-01-01T00:00:00.000Z";
            inCloud(
                "transactions",
                { ...transaction, updatedAt: later },
                "2026-10-14T17:00:01+00:00",
            );
            inCloud(
                "transaction_items",
                { ...first, amount: -1500, baseAmount: -1500, updatedAt: later },
                "2026-10-14T17:00:01+00:00",
            );
            (tables.transaction_items ??= []).push({
                ...toRemoteRow(second),
                base_amount: second.baseAmount,
                synced_at: "2026-10-14T12:00:00+00:00",
            });
            await db.syncState.put({
                key: "pulled:transaction_items",
                value: "2026-10-14T13:00:00+00:00",
            });

            const result = await pullChanges();

            const items = await db.transactionItems
                .where("transactionId")
                .equals(created.id)
                .toArray();
            expect(items.map((item) => item.amount).sort()).toEqual([-1500, -2000]);
            expect(await db.transactionItems.get(added.id)).toBeUndefined();
            expect(await db.outbox.count()).toBe(0);
            expect(result.discarded).toEqual([`transactionItems:${added.id}`]);
        });

        it("keeps a transaction whole when this device edited it later", async () => {
            const created = await createTransaction(user.id, purchase(-1000));
            const [line] = await db.transactionItems
                .where("transactionId")
                .equals(created.id)
                .toArray();
            const transaction = await db.transactions.get(created.id);
            if (!transaction) throw new Error("missing transaction");
            const older = "2000-01-01T00:00:00.000Z";
            inCloud(
                "transactions",
                { ...transaction, name: "Vieja", updatedAt: older },
                "2026-10-14T17:00:00+00:00",
            );
            inCloud(
                "transaction_items",
                { ...line, amount: -5, baseAmount: -5, updatedAt: older },
                "2026-10-14T17:00:00+00:00",
            );

            await pullChanges();

            expect((await db.transactions.get(created.id))?.name).toBe("Líder");
            expect((await db.transactionItems.get(line.id))?.amount).toBe(-1000);
            expect(await db.outbox.get(`transactions:${created.id}`)).toBeDefined();
        });

        it("derives what was paid of a debt again, counting payments not uploaded yet", async () => {
            // Two payments made offline on two devices both count (decision 17).
            const ana = await createContact(user.id, { name: "Ana" });
            const debt = await createDebt(user.id, {
                direction: "PAYABLE",
                contactId: ana.id,
                typeId: supermercado.id,
                name: "Almuerzo",
                currency: "CLP",
                amount: 10000,
                exchangeRate: 1,
                date: "2026-10-01",
                dueDate: null,
                lines: [],
            });
            await createTransaction(user.id, purchase(-3000), { paidDebtId: debt.id });

            const elsewhere = {
                id: crypto.randomUUID(),
                userId: user.id,
                accountId: rut.id,
                accountRate: null,
                name: "Pago desde el otro",
                timestamp: "2026-10-14T18:00:00.000Z",
                statementId: null,
                paidDebtId: debt.id,
                scheduledOccurrenceId: null,
                transferId: null,
                createdAt: "2026-10-14T18:00:00.000Z",
                updatedAt: "2026-10-14T18:00:00.000Z",
                deletedAt: null,
            };
            inCloud("transactions", elsewhere, "2026-10-14T18:00:01+00:00");
            inCloud(
                "transaction_items",
                {
                    id: crypto.randomUUID(),
                    userId: user.id,
                    transactionId: elsewhere.id,
                    typeId: supermercado.id,
                    name: "Pago",
                    currency: "CLP",
                    quantity: 1,
                    amount: -4000,
                    exchangeRate: 1,
                    baseAmount: -4000,
                    position: 0,
                    createdAt: elsewhere.createdAt,
                    updatedAt: elsewhere.updatedAt,
                    deletedAt: null,
                },
                "2026-10-14T18:00:01+00:00",
            );

            await pullChanges();

            expect(await db.debts.get(debt.id)).toMatchObject({
                paidAmount: 7000,
                status: "PARTIALLY_PAID",
            });
        });
    });

    describe("paid occurrences", () => {
        let rut: Account;
        let supermercado: TransactionType;

        beforeEach(async () => {
            await ensureDefaultTypes(user.id);
            rut = await createAccount(user.id, sight);
            supermercado = await typeNamed("Supermercado");
        });

        /**
         * The first occurrence of a monthly purchase starting in October.
         */
        async function firstOccurrence(): Promise<ScheduledOccurrence> {
            await createRecurring(user.id, {
                accountId: rut.id,
                typeId: supermercado.id,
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
            const [first] = (await listOccurrences(user.id)).sort((a, b) =>
                a.scheduledDate.localeCompare(b.scheduledDate),
            );
            return first;
        }

        /**
         * What pays it.
         */
        function payment(): TransactionInput {
            return {
                accountId: rut.id,
                name: "Feria",
                timestamp: "2026-10-05T15:00:00.000Z",
                items: [
                    {
                        name: "Feria",
                        typeId: supermercado.id,
                        currency: "CLP",
                        quantity: 1,
                        amount: -20000,
                        exchangeRate: 1,
                    },
                ],
            };
        }

        it("keeps paid an occurrence paid here when the cloud brings a newer skip of it", async () => {
            // Keeping the skip for being newer would leave the payment
            // counting in the budget with no occurrence behind it.
            const occurrence = await firstOccurrence();
            await payOccurrence(occurrence.id, payment());
            inCloud(
                "scheduled_occurrences",
                {
                    ...occurrence,
                    status: "SKIPPED",
                    date: "2026-10-07",
                    edited: true,
                    updatedAt: "2099-01-01T00:00:00.000Z",
                },
                "2026-10-15T10:00:00+00:00",
            );

            const result = await pullChanges();

            expect(await db.scheduledOccurrences.get(occurrence.id)).toMatchObject({
                status: "PAID",
                date: "2026-10-07",
                updatedAt: "2099-01-01T00:00:00.000Z",
            });
            expect(result.discarded).toEqual([]);
            expect(await db.discarded.count()).toBe(0);
        });

        it("reopens an occurrence whose payment another device deleted (decision 42)", async () => {
            const occurrence = await firstOccurrence();
            const { items, ...paid } = await payOccurrence(occurrence.id, payment());
            const before = await db.scheduledOccurrences.get(occurrence.id);
            await db.outbox.clear();
            const deletedAt = new Date(Date.now() + 60_000).toISOString();
            inCloud(
                "transactions",
                { ...paid, deletedAt, updatedAt: deletedAt },
                "2026-10-15T10:00:01+00:00",
            );
            for (const item of items) {
                inCloud(
                    "transaction_items",
                    { ...item, deletedAt, updatedAt: deletedAt },
                    "2026-10-15T10:00:01+00:00",
                );
            }

            await pullChanges();

            expect(await db.scheduledOccurrences.get(occurrence.id)).toEqual({
                ...before,
                status: "PENDING",
            });
            expect(await db.outbox.count()).toBe(0);
        });

        it("marks paid a cuota another device confirmed (RF13)", async () => {
            const visa = await createAccount(user.id, {
                ...sight,
                name: "Visa",
                type: "CREDIT_CARD",
                creditLimit: 1000000,
                statementClosingDay: 22,
                installmentRelease: "GRADUAL",
                setAsideAccountId: null,
                countsInSurplus: false,
                capitalFactor: 0,
            });
            const purchase = await createInstallment(user.id, {
                accountId: visa.id,
                typeId: supermercado.id,
                name: "Refrigerador",
                amount: 300000,
                installments: 3,
                priorInstallments: 0,
                firstMonth: "2026-10",
                purchaseDate: "2026-10-01",
                cuotaAmount: 100000,
                values: null,
                splits: [],
            });
            await ensureStatements(user.id);
            const cuota = (await listCuotas(user.id)).find(
                (candidate) => candidate.installmentPurchaseId === purchase.id,
            );
            if (!cuota) throw new Error("No cuota");

            // What the other device wrote when it confirmed it.
            const { items, ...confirmed } = await confirmCuota(cuota.id, {
                ...payment(),
                accountId: visa.id,
                items: payment().items.map((item) => ({ ...item, amount: -100000 })),
            });
            await db.transactions.delete(confirmed.id);
            await db.transactionItems.bulkDelete(items.map((item) => item.id));
            await db.scheduledOccurrences.put(cuota);
            await db.outbox.clear();
            inCloud("transactions", confirmed, "2026-10-15T10:00:01+00:00");
            for (const item of items) {
                inCloud("transaction_items", item, "2026-10-15T10:00:01+00:00");
            }

            await pullChanges();

            expect((await db.scheduledOccurrences.get(cuota.id))?.status).toBe("PAID");
        });

        it("marks paid a saving executed on another device, with what arrived", async () => {
            const ahorro = await createAccount(user.id, { ...sight, name: "Ahorro" });
            await createSaving(user.id, {
                accountId: ahorro.id,
                sourceAccountId: rut.id,
                name: "Ahorro",
                recurrence: "MONTHLY",
                startDate: "2026-10-31",
                endDate: null,
                totalRepetitions: null,
                amountMode: "FIXED",
                amount: 50000,
                minAmount: null,
                maxAmount: null,
                referenceRate: null,
            });
            await ensureSavingOccurrences(user.id);
            const [occurrence] = (await listSavingOccurrences(user.id)).sort((a, b) =>
                a.scheduledDate.localeCompare(b.scheduledDate),
            );
            await skipSavingOccurrence(occurrence.id);

            // The other device moved 45.000 instead, and its skip lost.
            const traspaso = (await listTypes(user.id)).find((type) => type.kind === "TRANSFER");
            const stamp = "2026-10-15T10:00:00.000Z";
            const synced = "2026-10-15T10:00:01+00:00";
            const transfer = {
                id: crypto.randomUUID(),
                userId: user.id,
                fromAccountId: rut.id,
                toAccountId: ahorro.id,
                timestamp: stamp,
                exchangeRate: null,
                scheduledOccurrenceId: occurrence.id,
                createdAt: stamp,
                updatedAt: stamp,
                deletedAt: null,
            };
            inCloud("transfers", transfer, synced);
            for (const [account, amount] of [
                [rut.id, -45000],
                [ahorro.id, 45000],
            ] as const) {
                const leg = {
                    id: crypto.randomUUID(),
                    userId: user.id,
                    accountId: account,
                    name: "Ahorro",
                    timestamp: stamp,
                    statementId: null,
                    paidDebtId: null,
                    scheduledOccurrenceId: null,
                    transferId: transfer.id,
                    accountRate: null,
                    createdAt: stamp,
                    updatedAt: stamp,
                    deletedAt: null,
                };
                inCloud("transactions", leg, synced);
                inCloud(
                    "transaction_items",
                    {
                        id: crypto.randomUUID(),
                        userId: user.id,
                        transactionId: leg.id,
                        typeId: traspaso?.id,
                        name: "Ahorro",
                        currency: "CLP",
                        quantity: 1,
                        amount,
                        exchangeRate: 1,
                        baseAmount: amount,
                        position: 0,
                        createdAt: stamp,
                        updatedAt: stamp,
                        deletedAt: null,
                    },
                    synced,
                );
            }

            await pullChanges();

            expect(await db.scheduledOccurrences.get(occurrence.id)).toMatchObject({
                status: "PAID",
                amount: 45000,
                baseAmount: 45000,
            });
        });
    });

    describe("purges done on another device", () => {
        it("drop a pending edit of the purged row instead of bringing it back, and say so", async () => {
            const rut = await createAccount(user.id, sight);
            const edited = await updateAccount(rut.id, { ...sight, name: "Renombrada aquí" });
            purgedInCloud("accounts", rut.id, "2026-10-14T18:00:00+00:00");

            await pullChanges();

            expect(await db.accounts.get(rut.id)).toBeUndefined();
            expect(await db.outbox.get(`accounts:${rut.id}`)).toBeUndefined();
            expect(await db.discarded.toArray()).toMatchObject([
                { table: "accounts", rowId: rut.id, reason: "purged", row: edited },
            ]);
        });

        it("leave an account's transactions here without it, as purging did there", async () => {
            await ensureDefaultTypes(user.id);
            const rut = await createAccount(user.id, sight);
            const supermercado = await typeNamed("Supermercado");
            const bought = await createTransaction(user.id, {
                accountId: rut.id,
                name: "Líder",
                timestamp: "2026-10-14T15:00:00.000Z",
                items: [
                    {
                        name: "Compra",
                        typeId: supermercado.id,
                        currency: "CLP",
                        quantity: 1,
                        amount: -1000,
                        exchangeRate: 1,
                    },
                ],
            });
            await db.outbox.clear();
            purgedInCloud("accounts", rut.id, "2026-10-14T18:00:00+00:00");

            const result = await pullChanges();

            expect(result.applied).toBe(1);
            expect(await db.accounts.get(rut.id)).toBeUndefined();
            expect((await db.transactions.get(bought.id))?.accountId).toBeNull();
            expect(await db.outbox.count()).toBe(0);
        });

        it("send a type's references here to the wildcard of its kind (decision 13)", async () => {
            await ensureDefaultTypes(user.id);
            const mascotas = await typeNamed("Mascotas");
            const otros = (await listTypes(user.id)).find(
                (type) => type.isSystem && type.kind === "EXPENSE",
            );
            const rut = await createAccount(user.id, sight);
            const vet = await createTransaction(user.id, {
                accountId: rut.id,
                name: "Veterinario",
                timestamp: "2026-10-14T15:00:00.000Z",
                items: [
                    {
                        name: "Consulta",
                        typeId: mascotas.id,
                        currency: "CLP",
                        quantity: 1,
                        amount: -20000,
                        exchangeRate: 1,
                    },
                ],
            });
            purgedInCloud("transaction_types", mascotas.id, "2026-10-14T18:00:00+00:00");

            await pullChanges();

            expect(await db.transactionTypes.get(mascotas.id)).toBeUndefined();
            const [item] = await db.transactionItems
                .where("transactionId")
                .equals(vet.id)
                .toArray();
            expect(item.typeId).toBe(otros?.id);
        });

        it("leave without person an open debt created here, still to go up (decision 47)", async () => {
            await ensureDefaultTypes(user.id);
            const ana = await createContact(user.id, { name: "Ana" });
            const debt = await createDebt(user.id, {
                direction: "PAYABLE",
                contactId: ana.id,
                typeId: (await typeNamed("Salud")).id,
                name: "Dentista",
                currency: "CLP",
                amount: 20000,
                exchangeRate: 1,
                date: "2026-10-01",
                dueDate: null,
                lines: [],
            });
            purgedInCloud("contacts", ana.id, "2026-10-14T18:00:00+00:00");

            await pullChanges();

            expect(await db.contacts.get(ana.id)).toBeUndefined();
            expect((await db.debts.get(debt.id))?.contactId).toBeNull();
            expect(await db.outbox.get(`debts:${debt.id}`)).toBeDefined();
        });
    });

    it("leaves the replica and its markers as they were when the cloud cannot be reached", async () => {
        inCloud("accounts", anAccount(), "2026-10-14T10:00:00+00:00");
        failWith("Failed to fetch");

        await expect(pullChanges()).rejects.toMatchObject({ message: "Failed to fetch" });

        expect(await db.accounts.count()).toBe(0);
        expect(await db.syncState.count()).toBe(0);
    });
});
