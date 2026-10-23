import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import StatementDetail from "./StatementDetail";
import Statements from "./Statements";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import type { Account, CreditStatement, Transfer, User } from "../types";

/**
 * RF2 and RF6 on screen: a card's statements with what each billed and where
 * it stands, and one statement with its payment, its dates, its movements and
 * the comparison with another account.
 */

const initialAccounts = useAccounts.getState();
const initialTransactions = useTransactions.getState();
const initialStatements = useStatements.getState();
const initialRecurring = useRecurring.getState();
const initialInstallments = useInstallments.getState();
const initialSession = useSession.getState();

const stamps = {
    createdAt: "2026-10-01T12:00:00.000Z",
    updatedAt: "2026-10-01T12:00:00.000Z",
    deletedAt: null,
};

const user: User = {
    ...stamps,
    id: "user-1",
    name: "Bruno",
    baseCurrency: "CLP",
    timezone: "America/Santiago",
    uid: null,
    email: null,
};

/**
 * An account with every entity field filled in.
 */
function anAccount(id: string, name: string, overrides: Partial<Account> = {}): Account {
    return {
        ...stamps,
        id,
        name,
        userId: "user-1",
        institution: "Banco de Chile",
        type: "SIGHT",
        currency: "CLP",
        initialBalance: 0,
        creditLimit: null,
        statementClosingDay: null,
        paymentDueDay: null,
        paymentAccountId: null,
        installmentRelease: null,
        ...overrides,
    };
}

/**
 * A statement of the Visa.
 */
function aStatement(
    id: string,
    startDate: string,
    endDate: string,
    dueDate: string,
): CreditStatement {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "visa",
        startDate,
        endDate,
        dueDate,
        edited: false,
    };
}

/**
 * A transaction of one item on an account, signed from the account's side.
 */
function aTransaction(
    id: string,
    accountId: string,
    day: string,
    amount: number,
    transferId: string | null = null,
): TransactionWithItems {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId,
        accountRate: null,
        name: id,
        timestamp: `${day}T15:00:00.000Z`,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId,
        items: [
            {
                ...stamps,
                id: `${id}-0`,
                userId: "user-1",
                transactionId: id,
                typeId: "otros",
                name: id,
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

const rut = anAccount("rut", "Cuenta RUT");
const visa = anAccount("visa", "Visa", {
    type: "CREDIT_CARD",
    creditLimit: 1000000,
    statementClosingDay: 22,
    paymentDueDay: 5,
    paymentAccountId: "rut",
    installmentRelease: null,
});
const september = aStatement("sep", "2026-08-23", "2026-09-22", "2026-10-05");
const october = aStatement("oct", "2026-09-23", "2026-10-22", "2026-11-05");
const payment: Transfer = {
    ...stamps,
    id: "abono",
    userId: "user-1",
    fromAccountId: "rut",
    toAccountId: "visa",
    timestamp: "2026-09-30T15:00:00.000Z",
    exchangeRate: null,
    scheduledOccurrenceId: null,
    statementId: "sep",
};

let update: Mock;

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

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-10T15:00:00.000Z"));
    update = vi.fn().mockResolvedValue(undefined);

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [rut, visa],
        load: vi.fn().mockResolvedValue(undefined),
    });
    // September billed 80.000 and got 30.000; October has a purchase so far.
    // Into the RUT came a salary and the money moved out to pay.
    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [
            aTransaction("zapatos", "visa", "2026-09-01", -80000),
            aTransaction("libro", "visa", "2026-10-01", -15000),
            aTransaction("abono-rut", "rut", "2026-09-30", -30000, "abono"),
            aTransaction("abono-visa", "visa", "2026-09-30", 30000, "abono"),
            aTransaction("sueldo", "rut", "2026-09-05", 70000),
        ],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useStatements.setState(initialStatements, true);
    useStatements.setState({
        status: "ready",
        statements: [september, october],
        payments: [payment],
        load: vi.fn().mockResolvedValue(undefined),
        update,
    });
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Renders the statement screens at a path.
 */
function renderAt(path: string): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/cuentas" element={<p>Lista de cuentas</p>} />
                <Route path="/cuentas/:id/facturaciones" element={<Statements />} />
                <Route path="/facturaciones/:id" element={<StatementDetail />} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("a card's statements", () => {
    it("lists them newest first, with what each billed and where it stands", () => {
        renderAt("/cuentas/visa/facturaciones");

        const rows = screen.getAllByRole("link", { name: /al/ });
        expect(rows.map((row) => row.getAttribute("href"))).toEqual([
            "/facturaciones/oct",
            "/facturaciones/sep",
        ]);
        expect(rows[0]).toHaveTextContent("Abierta");
        expect(rows[0]).toHaveTextContent("$15.000");
        expect(rows[1]).toHaveTextContent("Pagada en parte · vence el 05/10/2026");
        expect(rows[1]).toHaveTextContent("faltan $50.000");
    });

    it("asks for the closing day of a card that has none", () => {
        useAccounts.setState({ accounts: [rut, { ...visa, statementClosingDay: null }] });
        useStatements.setState({ statements: [], payments: [] });

        renderAt("/cuentas/visa/facturaciones");

        expect(screen.getByText(/Indica el día de facturación/)).toBeInTheDocument();
    });

    it("goes back to the accounts for what is not a card", () => {
        renderAt("/cuentas/rut/facturaciones");

        expect(screen.getByText("Lista de cuentas")).toBeInTheDocument();
    });
});

describe("one statement", () => {
    it("shows what it billed, what was paid and leads to paying the rest", () => {
        renderAt("/facturaciones/sep");

        expect(screen.getByText("Facturado").nextSibling).toHaveTextContent("$80.000");
        expect(screen.getByText("Pagado").nextSibling).toHaveTextContent("$30.000");
        expect(screen.getByText("Falta pagar").nextSibling).toHaveTextContent("$50.000");
        expect(screen.getByRole("link", { name: "Pagar" })).toHaveAttribute(
            "href",
            "/movimientos/traspasos/nuevo?facturacion=sep",
        );
        expect(screen.getByRole("link", { name: "Pago del 30/09/2026" })).toHaveAttribute(
            "href",
            "/movimientos/traspasos/abono",
        );
    });

    it("bills what the card owed when registered, in the period it was registered in", () => {
        // Registered on 10 September owing 100.000 (decision 95).
        const owing = { ...visa, initialBalance: -100000, createdAt: "2026-09-10T12:00:00.000Z" };
        useAccounts.setState({ accounts: [rut, owing] });
        renderAt("/facturaciones/sep");

        expect(screen.getByText("Facturado").nextSibling).toHaveTextContent("$180.000");
        expect(screen.getByText("Incluye la deuda inicial").nextSibling).toHaveTextContent(
            "$100.000",
        );
        expect(screen.getByText("Falta pagar").nextSibling).toHaveTextContent("$150.000");
    });

    it("says nothing of an initial debt in any other period", () => {
        const owing = { ...visa, initialBalance: -100000, createdAt: "2026-09-10T12:00:00.000Z" };
        useAccounts.setState({ accounts: [rut, owing] });
        renderAt("/facturaciones/oct");

        expect(screen.getByText("Facturado").nextSibling).toHaveTextContent("$15.000");
        expect(screen.queryByText("Incluye la deuda inicial")).not.toBeInTheDocument();
    });

    it("lists the cuotas due in it nobody registered yet, leading to confirm each", () => {
        useRecurring.setState({
            recurring: [
                {
                    ...stamps,
                    id: "tele",
                    userId: "user-1",
                    accountId: "visa",
                    typeId: "otros",
                    name: "Televisor",
                    currency: "CLP",
                    amount: 50000,
                    recurrence: "MONTHLY",
                    startDate: "2026-08-15",
                    endDate: null,
                    totalRepetitions: 12,
                    referenceRate: null,
                    status: "ACTIVE",
                    isInstallment: true,
                },
            ],
            occurrences: [
                {
                    ...stamps,
                    id: "cuota-2",
                    userId: "user-1",
                    recurringTransactionId: "tele",
                    savingScheduleId: null,
                    installmentPurchaseId: null,
                    scheduledDate: "2026-09-15",
                    date: "2026-09-15",
                    amount: 50000,
                    exchangeRate: 1,
                    baseAmount: 50000,
                    status: "PENDING",
                    edited: false,
                },
            ],
        });

        renderAt("/facturaciones/sep");

        const cuotas = screen.getByRole("heading", { name: "Cuotas por confirmar" }).parentElement;
        if (!cuotas) throw new Error("No cuotas card");
        expect(cuotas).toHaveTextContent("Televisor15/09/2026$50.000");
        expect(within(cuotas).getByRole("link", { name: "Confirmar" })).toHaveAttribute(
            "href",
            "/movimientos/nueva?instancia=cuota-2",
        );
    });

    it("lists its movements without the payment, and leads to them in the movements list", () => {
        renderAt("/facturaciones/sep");

        const movements = screen.getByRole("heading", { name: "Movimientos" }).parentElement;
        if (!movements) throw new Error("No movements card");
        expect(within(movements).getByRole("link", { name: /zapatos/ })).toBeInTheDocument();
        expect(within(movements).queryByRole("link", { name: /abono/ })).not.toBeInTheDocument();
        expect(within(movements).getByRole("link", { name: "Ver en movimientos" })).toHaveAttribute(
            "href",
            "/movimientos?facturacion=sep",
        );
    });

    it("compares it with what reached another account in the same days", async () => {
        const events = userEvent.setup();
        renderAt("/facturaciones/sep");

        await events.selectOptions(screen.getByLabelText("Cuenta"), "rut");

        expect(screen.getByText("Entró a Cuenta RUT").nextSibling).toHaveTextContent("$70.000");
        expect(screen.getByText("Falta respecto de lo facturado").nextSibling).toHaveTextContent(
            "$10.000",
        );
    });

    it("saves the dates as typed", async () => {
        const events = userEvent.setup();
        renderAt("/facturaciones/sep");

        const end = screen.getByLabelText("Cierre");
        await events.clear(end);
        await events.type(end, "23092026");
        await events.click(screen.getByRole("button", { name: "Guardar fechas" }));

        expect(update).toHaveBeenCalledWith("sep", {
            startDate: "2026-08-23",
            endDate: "2026-09-23",
            dueDate: "2026-10-05",
        });
        expect(await screen.findByText("Fechas guardadas.")).toBeInTheDocument();
    });

    it("shows what the store refuses about the dates", async () => {
        update.mockRejectedValue(new Error("El período siguiente quedaría vacío"));
        const events = userEvent.setup();
        renderAt("/facturaciones/sep");

        await events.click(screen.getByRole("button", { name: "Guardar fechas" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "El período siguiente quedaría vacío",
        );
    });
});
