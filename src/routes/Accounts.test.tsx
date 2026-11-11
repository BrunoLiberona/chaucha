import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import Accounts from "./Accounts";
import { useAccounts } from "../stores/accounts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import type { TransactionWithItems } from "../repositories/transactions";
import type { Account } from "../types";

/**
 * RF2 in the list: balances of the active accounts only, and the deleted ones
 * set apart, where purging asks for confirmation because it cannot be undone.
 */

const initialAccounts = useAccounts.getState();
const initialTransactions = useTransactions.getState();
const initialStatements = useStatements.getState();
const initialRecurring = useRecurring.getState();
const initialInstallments = useInstallments.getState();
const initialSession = useSession.getState();

/**
 * An account with every entity field filled in, overridable per test.
 */
function anAccount(overrides: Partial<Account>): Account {
    return {
        id: "account-1",
        createdAt: "2026-09-27T12:00:00.000Z",
        updatedAt: "2026-09-27T12:00:00.000Z",
        deletedAt: null,
        userId: "user-1",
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
        ...overrides,
    };
}

const rut = anAccount({ id: "rut" });
const old = anAccount({
    id: "old",
    name: "Corriente antigua",
    type: "CHECKING",
    initialBalance: 999999,
    deletedAt: "2026-09-27T13:00:00.000Z",
});
const visa = anAccount({
    id: "visa",
    name: "Visa",
    institution: "Banco de Chile",
    type: "CREDIT_CARD",
    initialBalance: -300000,
    creditLimit: 1500000,
    statementClosingDay: 25,
    paymentDueDay: 5,
    paymentAccountId: "old",
    installmentRelease: null,
    setAsideAccountId: null,
    countsInSurplus: false,
    capitalFactor: 0,
});

let restore: Mock;
let purge: Mock;

beforeEach(() => {
    useInstallments.setState(initialInstallments, true);
    useInstallments.setState({
        status: "ready",
        load: vi.fn().mockResolvedValue(undefined),
    });
    useRecurring.setState(initialRecurring, true);
    useRecurring.setState({
        status: "ready",
        recurring: [],
        occurrences: [],
        load: vi.fn().mockResolvedValue(undefined),
    });

    useSession.setState(initialSession, true);
    useStatements.setState(initialStatements, true);
    useStatements.setState({
        status: "ready",
        statements: [],
        payments: [],
        load: vi.fn().mockResolvedValue(undefined),
    });

    restore = vi.fn().mockResolvedValue(undefined);
    purge = vi.fn().mockResolvedValue(undefined);

    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [rut, old, visa],
        load: vi.fn().mockResolvedValue(undefined),
        restore,
        purge,
    });

    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
});

/**
 * A single-item CLP transaction on an account, signed as the model stores it.
 */
function aTransaction(id: string, accountId: string, amount: number): TransactionWithItems {
    const fields = {
        createdAt: "2026-09-29T12:00:00.000Z",
        updatedAt: "2026-09-29T12:00:00.000Z",
        deletedAt: null,
        userId: "user-1",
    };
    return {
        ...fields,
        id,
        accountId,
        name: "Compra",
        timestamp: "2026-09-29T15:00:00.000Z",
        accountRate: null,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
        fromSavings: false,
        items: [
            {
                ...fields,
                id: `${id}-item`,
                transactionId: id,
                typeId: "type-1",
                name: "Compra",
                currency: "CLP",
                quantity: 1,
                amount,
                exchangeRate: 1,
                baseAmount: amount,
                position: 0,
            },
        ],
    };
}

/**
 * Renders the list inside a router, which its links need.
 */
function renderAccounts(): void {
    render(
        <MemoryRouter>
            <Accounts />
        </MemoryRouter>,
    );
}

/**
 * The main list, where only active accounts belong.
 */
function activeList(): HTMLElement {
    return screen.getAllByRole("list")[0];
}

describe("active accounts", () => {
    it("shows each one with its balance", () => {
        renderAccounts();

        const row = within(activeList()).getByRole("link", { name: /Cuenta RUT/ });
        expect(row).toHaveTextContent("BancoEstado · Cuenta Vista");
        expect(row).toHaveTextContent(/\$250\.000/);
    });

    it("adds each account's own transactions to its initial balance", () => {
        useTransactions.setState({
            transactions: [
                aTransaction("lunch", "rut", -12500),
                aTransaction("salary", "rut", 900000),
                aTransaction("shoes", "visa", -45000),
            ],
        });

        renderAccounts();

        const debit = within(activeList()).getByRole("link", { name: /Cuenta RUT/ });
        expect(debit).toHaveTextContent(/\$1\.137\.500/);
        const card = within(activeList()).getByRole("link", { name: /Visa/ });
        expect(card).toHaveTextContent(/\$1\.155\.000/);
    });

    it("shows a card's available credit, its limit minus the debt it started with", () => {
        renderAccounts();

        const row = within(activeList()).getByRole("link", { name: /Visa/ });
        expect(row).toHaveTextContent(/\$1\.200\.000/);
        expect(row).toHaveTextContent(/disponible de \$1\.500\.000/);
    });

    it("names each part of a card's bar, so its colors need no guessing", () => {
        renderAccounts();

        const row = within(activeList()).getByRole("link", { name: /Visa/ });
        expect(row).toHaveTextContent("Usado $300.000");
        expect(row).toHaveTextContent("Disponible");
        expect(row).not.toHaveTextContent("En cuotas");
    });

    it("holds every cuota still to come of a purchase in installments, and says the whole debt", () => {
        useRecurring.setState({
            recurring: [
                {
                    id: "tele",
                    createdAt: "2026-09-27T12:00:00.000Z",
                    updatedAt: "2026-09-27T12:00:00.000Z",
                    deletedAt: null,
                    userId: "user-1",
                    accountId: "visa",
                    typeId: "tecnologia",
                    name: "Televisor",
                    currency: "CLP",
                    amount: 100000,
                    recurrence: "MONTHLY",
                    startDate: "2026-10-15",
                    endDate: null,
                    totalRepetitions: 3,
                    referenceRate: null,
                    status: "ACTIVE",
                    isInstallment: true,
                },
            ],
        });

        renderAccounts();

        const row = within(activeList()).getByRole("link", { name: /Visa/ });
        expect(row).toHaveTextContent(/\$900\.000/);
        expect(row).toHaveTextContent("deuda total $600.000");
        expect(row).toHaveTextContent("En cuotas $300.000");
    });

    it("tells when a card pays from a deleted account", () => {
        renderAccounts();

        const row = within(activeList()).getByRole("link", { name: /Visa/ });
        expect(row).toHaveTextContent(
            "Factura el día 25 · paga el día 5 · desde Corriente antigua (eliminada)",
        );
    });

    it("leads from a card to its statements, saying what it has to pay next", () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-10-10T15:00:00.000Z"));
        useSession.setState({
            status: "ready",
            user: {
                id: "user-1",
                createdAt: "2026-09-27T12:00:00.000Z",
                updatedAt: "2026-09-27T12:00:00.000Z",
                deletedAt: null,
                name: "Bruno",
                baseCurrency: "CLP",
                timezone: "America/Santiago",
            },
        });
        const statement = {
            id: "sep",
            createdAt: "2026-08-26T00:00:00.000Z",
            updatedAt: "2026-08-26T00:00:00.000Z",
            deletedAt: null,
            userId: "user-1",
            accountId: "visa",
            startDate: "2026-08-30",
            endDate: "2026-09-29",
            dueDate: "2026-10-05",
            edited: false,
        };
        useStatements.setState({
            statements: [
                statement,
                {
                    ...statement,
                    id: "oct",
                    startDate: "2026-09-30",
                    endDate: "2026-10-29",
                    dueDate: "2026-11-05",
                },
            ],
        });
        useTransactions.setState({ transactions: [aTransaction("t1", "visa", -45000)] });

        renderAccounts();

        // The 300.000 the Visa owed when registered, within September, are
        // not billed (decision 132).
        const line = within(activeList()).getByRole("link", { name: /Por pagar/ });
        expect(line).toHaveTextContent("Por pagar $45.000, vence el 05/10/2026");
        expect(line).toHaveAttribute("href", "/facturaciones?tarjeta=visa");
        vi.useRealTimers();
    });

    it("leaves deleted accounts out of the balances", () => {
        renderAccounts();

        expect(within(activeList()).queryByText("Corriente antigua")).not.toBeInTheDocument();
        expect(within(activeList()).queryByText(/999\.999/)).not.toBeInTheDocument();
    });

    it("says so when there are none yet", () => {
        useAccounts.setState({ accounts: [] });
        renderAccounts();

        expect(screen.getByText("Todavía no registras ninguna cuenta.")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Nueva cuenta" })).toBeInTheDocument();
    });

    it("waits for the replica instead of showing an empty list", () => {
        useAccounts.setState({ status: "loading", accounts: [] });
        renderAccounts();

        expect(screen.getByText("Cargando…")).toBeInTheDocument();
        expect(screen.queryByText("Todavía no registras ninguna cuenta.")).not.toBeInTheDocument();
    });
});

describe("deleted accounts", () => {
    it("are listed apart, where they can be restored", async () => {
        const events = userEvent.setup();
        renderAccounts();

        const section = screen.getByRole("heading", { name: "Eliminadas" }).closest("section");
        if (!section) throw new Error("Falta la sección de eliminadas");
        expect(within(section).getByText("Corriente antigua")).toBeInTheDocument();

        await events.click(within(section).getByRole("button", { name: "Restaurar" }));

        expect(restore).toHaveBeenCalledWith("old");
    });

    it("are not listed apart when there are none", () => {
        useAccounts.setState({ accounts: [rut] });
        renderAccounts();

        expect(screen.queryByRole("heading", { name: "Eliminadas" })).not.toBeInTheDocument();
    });

    it("are purged only after confirming, since it cannot be undone", async () => {
        const events = userEvent.setup();
        renderAccounts();

        await events.click(screen.getByRole("button", { name: "Purgar" }));
        expect(purge).not.toHaveBeenCalled();
        expect(screen.getByText(/No se puede deshacer/)).toBeInTheDocument();

        await events.click(screen.getByRole("button", { name: "Purgar definitivamente" }));

        expect(purge).toHaveBeenCalledWith("old");
    });

    it("show why a purge failed", async () => {
        purge.mockRejectedValue(new Error("Solo se puede purgar una cuenta ya eliminada"));
        const events = userEvent.setup();
        renderAccounts();

        await events.click(screen.getByRole("button", { name: "Purgar" }));
        await events.click(screen.getByRole("button", { name: "Purgar definitivamente" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "Solo se puede purgar una cuenta ya eliminada",
        );
    });
});
