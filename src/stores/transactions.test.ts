import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTransactions } from "./transactions";
import { useSession } from "./session";
import { createAccount } from "../repositories/accounts";
import type { TransactionInput } from "../repositories/transactions";
import type { TransferInput } from "../repositories/transfers";
import { ensureDefaultTypes, listTypes } from "../repositories/transactionTypes";
import { createUser } from "../repositories/users";
import { db } from "../lib/db";
import type { User } from "../types";

/**
 * The transactions store over the real repositories and replica: what the
 * screens see after each action has to match what is stored on the device.
 */

const initialTransactions = useTransactions.getState();
const initialSession = useSession.getState();

let user: User;
let purchase: TransactionInput;
let move: TransferInput;

beforeEach(async () => {
    useTransactions.setState(initialTransactions, true);
    useSession.setState(initialSession, true);

    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    useSession.setState({ status: "ready", user });

    const debit = {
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
    } as const;
    const account = await createAccount(user.id, { ...debit, name: "Cuenta RUT" });
    const savings = await createAccount(user.id, { ...debit, name: "Cuenta de ahorro" });
    await ensureDefaultTypes(user.id);
    const types = await listTypes(user.id);
    const supermercado = types.find((type) => type.name === "Supermercado");
    const traspaso = types.find((type) => type.name === "Traspaso");
    if (!supermercado || !traspaso) throw new Error("No default types");

    purchase = {
        accountId: account.id,
        name: "Líder",
        timestamp: "2026-09-29T15:00:00.000Z",
        items: [
            {
                name: "Líder",
                typeId: supermercado.id,
                currency: "CLP",
                quantity: 1,
                amount: -25990,
                exchangeRate: 1,
            },
        ],
    };
    move = {
        fromAccountId: account.id,
        toAccountId: savings.id,
        name: "Traspaso",
        timestamp: "2026-10-02T15:00:00.000Z",
        typeId: traspaso.id,
        amount: 100000,
        received: 100000,
        baseRate: 1,
    };
});

describe("load", () => {
    it("drops the previous user's list before reading, so it never flashes", async () => {
        const stale = await useTransactions.getState().create(purchase);
        useSession.setState({ user: { ...user, id: "someone-else" } });

        const loading = useTransactions.getState().load();
        expect(useTransactions.getState()).toMatchObject({ status: "loading", transactions: [] });
        await loading;

        expect(useTransactions.getState().transactions.map((t) => t.id)).not.toContain(stale.id);
    });

    it("keeps the list on screen when reloading for the same user, so an open form is not reset", async () => {
        const created = await useTransactions.getState().create(purchase);
        await useTransactions.getState().load();

        const reloading = useTransactions.getState().load();
        expect(useTransactions.getState()).toMatchObject({
            status: "ready",
            transactions: [created],
        });
        await reloading;
    });

    it("keeps the newest list when an older read finishes after it, so it cannot put back what changed", async () => {
        // A screen's load that straddles a pull, or a write, may finish after
        // the reload that followed it, and used to replace the newer list.
        const byUser = db.transactions.where("userId");
        const slow = {
            equals: (value: string) => ({
                toArray: async () => {
                    const rows = await byUser.equals(value).toArray();
                    await new Promise((resolve) => setTimeout(resolve, 50));
                    return rows;
                },
            }),
        };
        vi.spyOn(db.transactions, "where").mockReturnValueOnce(slow as never);

        const loading = useTransactions.getState().load();
        const created = await useTransactions.getState().create(purchase);
        await loading;

        expect(useTransactions.getState().transactions.map((t) => t.id)).toContain(created.id);
    });
});

describe("writes", () => {
    it("shows a new transaction with its items as soon as it is stored", async () => {
        const created = await useTransactions.getState().create(purchase);

        const { status, transactions } = useTransactions.getState();
        expect(status).toBe("ready");
        expect(transactions).toEqual([created]);
        expect(await db.transactions.get(created.id)).toBeDefined();
    });

    it("shows an edit in place", async () => {
        const created = await useTransactions.getState().create(purchase);

        await useTransactions.getState().update(created.id, { ...purchase, name: "Jumbo" });

        expect(useTransactions.getState().transactions.map((t) => t.name)).toEqual(["Jumbo"]);
    });

    it("takes a deleted transaction off the list", async () => {
        const created = await useTransactions.getState().create(purchase);

        await useTransactions.getState().remove(created.id);

        expect(useTransactions.getState().transactions).toEqual([]);
    });

    it("shows a new transfer as its two legs as soon as it is stored", async () => {
        const transfer = await useTransactions.getState().createTransfer(move);

        const { transactions } = useTransactions.getState();
        expect(transactions.map((t) => t.transferId)).toEqual([transfer.id, transfer.id]);
    });

    it("shows an edited transfer in place", async () => {
        const transfer = await useTransactions.getState().createTransfer(move);

        await useTransactions.getState().updateTransfer(transfer.id, { ...move, name: "Ahorro" });

        expect(useTransactions.getState().transactions.map((t) => t.name)).toEqual([
            "Ahorro",
            "Ahorro",
        ]);
    });

    it("takes both legs of a deleted transfer off the list", async () => {
        const transfer = await useTransactions.getState().createTransfer(move);

        await useTransactions.getState().removeTransfer(transfer.id);

        expect(useTransactions.getState().transactions).toEqual([]);
    });

    it("refuses to write without a user on the device", async () => {
        useSession.setState({ user: null });

        await expect(useTransactions.getState().create(purchase)).rejects.toThrow(
            "No hay usuario activo",
        );
    });
});
