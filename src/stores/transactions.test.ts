import { beforeEach, describe, expect, it } from "vitest";
import { useTransactions } from "./transactions";
import { useSession } from "./session";
import { createAccount } from "../repositories/accounts";
import type { TransactionInput } from "../repositories/transactions";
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

beforeEach(async () => {
    useTransactions.setState(initialTransactions, true);
    useSession.setState(initialSession, true);

    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    useSession.setState({ status: "ready", user });

    const account = await createAccount(user.id, {
        name: "Cuenta RUT",
        institution: "BancoEstado",
        type: "SIGHT",
        currency: "CLP",
        initialBalance: 0,
        creditLimit: null,
        statementClosingDay: null,
        paymentDueDay: null,
        paymentAccountId: null,
    });
    await ensureDefaultTypes(user.id);
    const supermercado = (await listTypes(user.id)).find((type) => type.name === "Supermercado");
    if (!supermercado) throw new Error("No Supermercado");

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

    it("refuses to write without a user on the device", async () => {
        useSession.setState({ user: null });

        await expect(useTransactions.getState().create(purchase)).rejects.toThrow(
            "No hay usuario activo",
        );
    });
});
