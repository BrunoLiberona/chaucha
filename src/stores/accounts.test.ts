import { beforeEach, describe, expect, it } from "vitest";
import { useAccounts } from "./accounts";
import { useSession } from "./session";
import { createAccount, type AccountInput } from "../repositories/accounts";
import { createUser } from "../repositories/users";
import { db } from "../lib/db";
import type { User } from "../types";

/**
 * The accounts store over the real repository and replica: what the screens
 * see after each action has to match what is stored on the device.
 */

const initialAccounts = useAccounts.getState();
const initialSession = useSession.getState();

const debit: AccountInput = {
    name: "Cuenta RUT",
    institution: "BancoEstado",
    type: "SIGHT",
    currency: "CLP",
    initialBalance: 250000,
    creditLimit: null,
    statementClosingDay: null,
    paymentDueDay: null,
    paymentAccountId: null,
    installmentRelease: null,
    setAsideAccountId: null,
    countsInSurplus: false,
    capitalFactor: 0,
};

let user: User;

beforeEach(async () => {
    useAccounts.setState(initialAccounts, true);
    useSession.setState(initialSession, true);

    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    useSession.setState({ status: "ready", user });
});

describe("load", () => {
    it("reads the device user's accounts from the replica", async () => {
        const stored = await createAccount(user.id, debit);

        await useAccounts.getState().load();

        expect(useAccounts.getState()).toMatchObject({ status: "ready", accounts: [stored] });
    });

    it("drops the previous user's list before reading, so it never flashes", async () => {
        useAccounts.setState({ status: "ready", accounts: [await createAccount("other", debit)] });

        const loading = useAccounts.getState().load();
        expect(useAccounts.getState()).toMatchObject({ status: "loading", accounts: [] });
        await loading;

        expect(useAccounts.getState().accounts).toEqual([]);
    });

    it("keeps the list on screen when reloading for the same user, so an open form is not reset", async () => {
        const stored = await createAccount(user.id, debit);
        await useAccounts.getState().load();

        const reloading = useAccounts.getState().load();
        expect(useAccounts.getState()).toMatchObject({ status: "ready", accounts: [stored] });
        await reloading;
    });
});

describe("writes", () => {
    it("creates the account under the device's user and shows it", async () => {
        const account = await useAccounts.getState().create(debit);

        expect(account.userId).toBe(user.id);
        expect(useAccounts.getState().accounts).toEqual([account]);
    });

    it("shows an edit as it was stored", async () => {
        const account = await useAccounts.getState().create(debit);

        await useAccounts.getState().update(account.id, { ...debit, name: "Vista" });

        expect(useAccounts.getState().accounts).toEqual([await db.accounts.get(account.id)]);
        expect(useAccounts.getState().accounts[0].name).toBe("Vista");
    });

    it("keeps a deleted account in the list, marked, and can bring it back", async () => {
        const account = await useAccounts.getState().create(debit);

        await useAccounts.getState().remove(account.id);
        expect(useAccounts.getState().accounts[0].deletedAt).toEqual(expect.any(String));

        await useAccounts.getState().restore(account.id);
        expect(useAccounts.getState().accounts[0].deletedAt).toBeNull();
    });

    it("shows the side effects of a purge on other accounts", async () => {
        const payer = await useAccounts.getState().create(debit);
        const card = await useAccounts.getState().create({
            ...debit,
            name: "Visa",
            type: "CREDIT_CARD",
            initialBalance: 0,
            creditLimit: 1000000,
            paymentAccountId: payer.id,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
            capitalFactor: 0,
        });
        await useAccounts.getState().remove(payer.id);

        await useAccounts.getState().purge(payer.id);

        const [remaining] = useAccounts.getState().accounts;
        expect(useAccounts.getState().accounts).toHaveLength(1);
        expect(remaining).toMatchObject({ id: card.id, paymentAccountId: null });
    });

    it("lets a failed write reach the screen, with the list untouched", async () => {
        const account = await useAccounts.getState().create(debit);

        await expect(useAccounts.getState().purge(account.id)).rejects.toThrow(
            "Solo se puede purgar una cuenta ya eliminada",
        );
        expect(useAccounts.getState().accounts).toEqual([account]);
    });

    it("refuses to write without a user on the device", async () => {
        useSession.setState({ user: null });

        await expect(useAccounts.getState().create(debit)).rejects.toThrow("No hay usuario activo");
        expect(await db.accounts.count()).toBe(0);
    });
});
