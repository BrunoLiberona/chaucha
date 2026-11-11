import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AccountEditor from "./AccountEditor";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import type { Account, RecurringTransaction, User } from "../types";

/**
 * RF2 in the form: which fields each type asks for, what reaches the store once
 * the text is read, the initial balance worked out from what the bank shows
 * today (decision 95), and the confirmation in front of deleting.
 */

const initialAccounts = useAccounts.getState();
const initialSession = useSession.getState();
const initialTransactions = useTransactions.getState();
const initialRecurring = useRecurring.getState();
const initialInstallments = useInstallments.getState();
const initialStatements = useStatements.getState();
const initialSavings = useSavings.getState();

const user: User = {
    id: "user-1",
    createdAt: "2026-09-27T12:00:00.000Z",
    updatedAt: "2026-09-27T12:00:00.000Z",
    deletedAt: null,
    name: "Bruno",
    baseCurrency: "CLP",
    timezone: "America/Santiago",
    uid: null,
    email: null,
};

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

const rut = anAccount({ id: "rut", name: "Cuenta RUT" });
const oldChecking = anAccount({
    id: "old",
    name: "Corriente antigua",
    type: "CHECKING",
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

// A purchase on the Cuenta RUT, which fixes its currency.
const lider: TransactionWithItems = {
    id: "lider",
    createdAt: "2026-09-27T12:00:00.000Z",
    updatedAt: "2026-09-27T12:00:00.000Z",
    deletedAt: null,
    userId: "user-1",
    accountId: "rut",
    accountRate: null,
    name: "Líder",
    timestamp: "2026-09-27T15:00:00.000Z",
    statementId: null,
    paidDebtId: null,
    scheduledOccurrenceId: null,
    transferId: null,
    fromSavings: false,
    items: [
        {
            id: "lider-0",
            createdAt: "2026-09-27T12:00:00.000Z",
            updatedAt: "2026-09-27T12:00:00.000Z",
            deletedAt: null,
            userId: "user-1",
            transactionId: "lider",
            typeId: "super",
            name: "Líder",
            currency: "CLP",
            quantity: 1,
            amount: -40000,
            exchangeRate: 1,
            baseAmount: -40000,
            position: 0,
        },
    ],
};

// A TV in 6 cuotas of $50.000 on the Visa, none of them materialized yet.
const tele: RecurringTransaction = {
    id: "tele",
    createdAt: "2026-10-01T12:00:00.000Z",
    updatedAt: "2026-10-01T12:00:00.000Z",
    deletedAt: null,
    userId: "user-1",
    accountId: "visa",
    typeId: "tecnologia",
    name: "Televisor",
    currency: "CLP",
    amount: 50000,
    recurrence: "MONTHLY",
    startDate: "2026-10-01",
    endDate: null,
    totalRepetitions: 6,
    referenceRate: null,
    status: "ACTIVE",
    isInstallment: true,
};

let create: Mock;
let update: Mock;
let remove: Mock;

beforeEach(() => {
    // 22 October at noon in Santiago.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-22T15:00:00.000Z"));

    create = vi.fn().mockResolvedValue(undefined);
    update = vi.fn().mockResolvedValue(undefined);
    remove = vi.fn().mockResolvedValue(undefined);

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [rut, oldChecking, visa],
        // The list is already in place; reading the replica again is not under test.
        load: vi.fn().mockResolvedValue(undefined),
        create,
        update,
        remove,
    });
    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [lider],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useStatements.setState(initialStatements, true);
    useStatements.setState({
        status: "ready",
        load: vi.fn().mockResolvedValue(undefined),
    });
    useInstallments.setState(initialInstallments, true);
    useInstallments.setState({
        status: "ready",
        load: vi.fn().mockResolvedValue(undefined),
    });
    useRecurring.setState(initialRecurring, true);
    useRecurring.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
    useSavings.setState(initialSavings, true);
    useSavings.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Renders the editor at a path, with the list route present to land on.
 */
function renderAt(path: string): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/cuentas" element={<p>Lista de cuentas</p>} />
                <Route path="/cuentas/nueva" element={<AccountEditor />} />
                <Route path="/cuentas/:id" element={<AccountEditor />} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("a new account", () => {
    it("starts as a checking account in the user's base currency", () => {
        renderAt("/cuentas/nueva");

        expect(screen.getByLabelText("Tipo")).toHaveValue("CHECKING");
        expect(screen.getByLabelText("Moneda")).toHaveValue("CLP");
        expect(screen.getByLabelText(/Saldo hoy/)).toBeInTheDocument();
        expect(screen.queryByLabelText("Cupo")).not.toBeInTheDocument();
    });

    it("asks a card for a limit, what it has available and its statement", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.selectOptions(screen.getByLabelText("Tipo"), "CREDIT_CARD");

        expect(screen.getByLabelText("Cupo")).toBeInTheDocument();
        expect(screen.getByLabelText(/Disponible hoy/)).toBeInTheDocument();
        expect(screen.getByLabelText("Día de facturación")).toBeInTheDocument();
        expect(screen.getByLabelText("Día de pago")).toBeInTheDocument();
        expect(screen.getByLabelText(/Cuenta de pago/)).toBeInTheDocument();
    });

    it("asks a card how it frees the credit of purchases in installments, bit by bit by default", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.selectOptions(screen.getByLabelText("Tipo"), "CREDIT_CARD");

        const release = screen.getByLabelText(/Compras en cuotas/);
        expect(release).toHaveDisplayValue("De a poco, con cada cuota pagada");
        expect(
            within(release)
                .getAllByRole("option")
                .map((option) => option.textContent),
        ).toEqual([
            "De a poco, con cada cuota pagada",
            "Todo al pagar la última cuota",
            "Sin reservar más que las cuotas facturadas",
        ]);
        await events.selectOptions(screen.getByLabelText("Tipo"), "CREDIT_LINE");
        expect(screen.queryByLabelText(/Compras en cuotas/)).not.toBeInTheDocument();
    });

    it("asks a credit line for a limit but no statement (decision 22)", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.selectOptions(screen.getByLabelText("Tipo"), "CREDIT_LINE");

        expect(screen.getByLabelText("Cupo")).toBeInTheDocument();
        expect(screen.queryByLabelText("Día de facturación")).not.toBeInTheDocument();
        expect(screen.queryByLabelText(/Cuenta de pago/)).not.toBeInTheDocument();
    });

    it("hands the store the account, its debt taken from what is available", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Visa Signature");
        await events.type(screen.getByLabelText("Banco o institución"), "Santander");
        await events.selectOptions(screen.getByLabelText("Tipo"), "CREDIT_CARD");
        await events.type(screen.getByLabelText("Cupo"), "2.000.000");
        await events.type(screen.getByLabelText(/Disponible hoy/), "1.850.000");
        await events.type(screen.getByLabelText("Día de facturación"), "20");
        await events.type(screen.getByLabelText("Día de pago"), "5");
        await events.selectOptions(screen.getByLabelText(/Cuenta de pago/), "rut");
        await events.selectOptions(screen.getByLabelText(/Cuenta de apartado/), "rut");
        await events.click(screen.getByRole("button", { name: "Agregar cuenta" }));

        expect(create).toHaveBeenCalledWith({
            name: "Visa Signature",
            institution: "Santander",
            type: "CREDIT_CARD",
            currency: "CLP",
            initialBalance: -150000,
            creditLimit: 2000000,
            statementClosingDay: 20,
            paymentDueDay: 5,
            paymentAccountId: "rut",
            installmentRelease: "GRADUAL",
            setAsideAccountId: "rut",
            countsInSurplus: false,
            capitalFactor: 0,
        });
        expect(await screen.findByText("Lista de cuentas")).toBeInTheDocument();
    });

    it("offers only active debit accounts to pay a card from", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.selectOptions(screen.getByLabelText("Tipo"), "CREDIT_CARD");

        const options = within(screen.getByLabelText(/Cuenta de pago/)).getAllByRole("option");
        expect(options.map((option) => option.textContent)).toEqual([
            "Sin cuenta de pago",
            "Cuenta RUT",
        ]);
    });

    it("shows what is wrong on the field instead of saving", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Visa");
        await events.type(screen.getByLabelText("Banco o institución"), "Santander");
        await events.selectOptions(screen.getByLabelText("Tipo"), "CREDIT_CARD");
        await events.type(screen.getByLabelText("Cupo"), "0");
        await events.click(screen.getByRole("button", { name: "Agregar cuenta" }));

        expect(await screen.findByText("El cupo tiene que ser mayor que cero")).toBeInTheDocument();
        expect(create).not.toHaveBeenCalled();
    });

    it("formats the balance as it is typed, accepting only numbers", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.type(screen.getByLabelText(/Saldo hoy/), "1a5b00000");

        expect(screen.getByLabelText(/Saldo hoy/)).toHaveValue("1.500.000");
    });

    it("starts the balance blank, so typing needs no zero erased first", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        expect(screen.getByLabelText(/Saldo hoy/)).toHaveValue("");
        await events.type(screen.getByLabelText(/Saldo hoy/), "5000");

        expect(screen.getByLabelText(/Saldo hoy/)).toHaveValue("5.000");
    });

    it("keeps the caret where the user is typing, not at the end", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");
        const balance = screen.getByLabelText(/Saldo hoy/);
        await events.type(balance, "1500");

        // Insert a 2 right after the leading 1: "1.500" becomes "12.500".
        await events.type(balance, "2", { initialSelectionStart: 1, initialSelectionEnd: 1 });

        expect(balance).toHaveValue("12.500");
        expect((balance as HTMLInputElement).selectionStart).toBe(2);
    });

    it("allows decimals only in a currency that has them", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");
        const balance = screen.getByLabelText(/Saldo hoy/);

        await events.type(balance, "10,5");
        expect(balance).toHaveValue("105");

        await events.clear(balance);
        await events.selectOptions(screen.getByLabelText("Moneda"), "USD");
        await events.type(balance, "10,5");
        expect(balance).toHaveValue("10,5");
    });

    it("drops the decimals a new currency lacks when switching to it", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");
        await events.selectOptions(screen.getByLabelText("Moneda"), "USD");
        await events.type(screen.getByLabelText(/Saldo hoy/), "1234,56");

        await events.selectOptions(screen.getByLabelText("Moneda"), "CLP");

        expect(screen.getByLabelText(/Saldo hoy/)).toHaveValue("1.234");
    });

    it("caps the name and the institution at what the schema accepts", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.type(screen.getByLabelText("Nombre"), "x".repeat(80));
        await events.type(screen.getByLabelText("Banco o institución"), "y".repeat(80));

        expect(screen.getByLabelText("Nombre")).toHaveValue("x".repeat(60));
        expect(screen.getByLabelText("Banco o institución")).toHaveValue("y".repeat(60));
    });

    it("shows what the store refuses and stays on the form", async () => {
        create.mockRejectedValue(new Error("La cuenta de pago está eliminada"));
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Cuenta RUT");
        await events.type(screen.getByLabelText("Banco o institución"), "BancoEstado");
        await events.click(screen.getByRole("button", { name: "Agregar cuenta" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "La cuenta de pago está eliminada",
        );
        expect(screen.queryByText("Lista de cuentas")).not.toBeInTheDocument();
    });
});

describe("an existing account", () => {
    it("starts from what is stored, with what a card has available today", () => {
        renderAt("/cuentas/visa");

        expect(screen.getByLabelText("Nombre")).toHaveValue("Visa");
        expect(screen.getByLabelText("Cupo")).toHaveValue("1.500.000");
        expect(screen.getByLabelText(/Disponible hoy/)).toHaveValue("1.200.000");
        expect(screen.getByLabelText(/Según el banco al/)).toHaveValue("22/10/2026");
        expect(screen.getByLabelText("Día de facturación")).toHaveValue("25");
    });

    it("starts a debit account from its balance today, its movements counted", () => {
        renderAt("/cuentas/rut");

        expect(screen.getByLabelText(/Saldo hoy/)).toHaveValue("210.000");
        expect(screen.getByText(/Descuenta 1 movimiento hasta el 22\/10\/2026/)).toHaveTextContent(
            "Saldo inicial calculado: $250.000",
        );
    });

    it("works the initial balance out of a new balance, discounting what is registered", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/rut");

        await events.clear(screen.getByLabelText(/Saldo hoy/));
        await events.type(screen.getByLabelText(/Saldo hoy/), "300.000");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(update).toHaveBeenCalledWith(
            "rut",
            expect.objectContaining({ initialBalance: 340000 }),
        );
    });

    it("leaves for the balance what the bank does not show yet", async () => {
        // The bank still shows 250.000 on the 26th, before the purchase at Líder.
        const events = userEvent.setup();
        renderAt("/cuentas/rut");

        await events.clear(screen.getByLabelText(/Saldo hoy/));
        await events.type(screen.getByLabelText(/Saldo hoy/), "250.000");
        await events.clear(screen.getByLabelText(/Según el banco al/));
        await events.type(screen.getByLabelText(/Según el banco al/), "26092026");

        expect(screen.getByText(/Descuenta 0 movimientos hasta el 26\/09\/2026/)).toHaveTextContent(
            "La lista mostrará $210.000, con 1 movimiento posterior.",
        );
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(update).toHaveBeenCalledWith(
            "rut",
            expect.objectContaining({ initialBalance: 250000 }),
        );
    });

    it("holds the cuotas to come in a card's available credit, and says so", () => {
        useRecurring.setState({ recurring: [tele] });
        renderAt("/cuentas/visa");

        expect(screen.getByLabelText(/Disponible hoy/)).toHaveValue("900.000");
        expect(screen.getByText(/que toman las compras en cuotas/)).toHaveTextContent(
            "Deuda inicial calculada: $300.000. Descuenta 0 movimientos hasta el 22/10/2026 y $300.000 que toman las compras en cuotas.",
        );
    });

    it("keeps the initial balance when only the limit changes, so the bank's new limit shows", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/visa");

        await events.clear(screen.getByLabelText("Cupo"));
        await events.type(screen.getByLabelText("Cupo"), "2.000.000");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(update).toHaveBeenCalledWith(
            "visa",
            expect.objectContaining({ creditLimit: 2000000, initialBalance: -300000 }),
        );
    });

    it("keeps offering a deleted paying account the card already had", () => {
        renderAt("/cuentas/visa");

        expect(screen.getByLabelText(/Cuenta de pago/)).toHaveValue("old");
        expect(screen.getByRole("option", { name: "Corriente antigua (eliminada)" })).toBeVisible();
    });

    it("saves the changes over the same account", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/rut");

        await events.clear(screen.getByLabelText("Nombre"));
        await events.type(screen.getByLabelText("Nombre"), "Cuenta Vista");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(update).toHaveBeenCalledWith(
            "rut",
            expect.objectContaining({ name: "Cuenta Vista", initialBalance: 250000 }),
        );
    });

    it("marks a debit account as surplus by hand, whatever its type", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/rut");

        const box = screen.getByRole("checkbox", { name: /Cuenta para excedentes/ });
        expect(box).not.toBeChecked();
        await events.click(box);
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(update).toHaveBeenCalledWith(
            "rut",
            expect.objectContaining({ countsInSurplus: true }),
        );
    });

    it("starts from the surplus mark as stored, and lets it go", async () => {
        const events = userEvent.setup();
        useAccounts.setState({
            accounts: [{ ...rut, countsInSurplus: true }, oldChecking, visa],
        });
        renderAt("/cuentas/rut");

        const box = screen.getByRole("checkbox", { name: /Cuenta para excedentes/ });
        expect(box).toBeChecked();
        await events.click(box);
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(update).toHaveBeenCalledWith(
            "rut",
            expect.objectContaining({ countsInSurplus: false }),
        );
    });

    it("does not offer a card as surplus, whose balance is what it owes", () => {
        renderAt("/cuentas/visa");

        expect(
            screen.queryByRole("checkbox", { name: /Cuenta para excedentes/ }),
        ).not.toBeInTheDocument();
    });

    it("keeps the currency of an account with transactions, saying why", () => {
        renderAt("/cuentas/rut");

        const currency = screen.getByLabelText(/Moneda/);
        expect(currency).toHaveValue("CLP");
        expect(currency).toHaveAttribute("readonly");
        expect(currency).toHaveAccessibleName(/Tiene movimientos registrados/);
    });

    it("lets the currency change while nothing is recorded on the account", () => {
        renderAt("/cuentas/visa");

        expect(screen.getByRole("combobox", { name: "Moneda" })).toHaveValue("CLP");
    });

    it("asks before deleting, and only then deletes", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/rut");

        await events.click(screen.getByRole("button", { name: "Eliminar cuenta" }));
        expect(remove).not.toHaveBeenCalled();

        await events.click(screen.getByRole("button", { name: "Eliminar" }));

        expect(remove).toHaveBeenCalledWith("rut");
        expect(await screen.findByText("Lista de cuentas")).toBeInTheDocument();
    });

    it("can back out of deleting", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/rut");

        await events.click(screen.getByRole("button", { name: "Eliminar cuenta" }));
        await events.click(screen.getByRole("button", { name: "Cancelar" }));

        expect(screen.getByRole("button", { name: "Eliminar cuenta" })).toBeInTheDocument();
        expect(remove).not.toHaveBeenCalled();
    });

    it("is not editable once deleted: it is restored from the list first", () => {
        renderAt("/cuentas/old");

        expect(screen.getByText(/Esa cuenta no existe o está eliminada/)).toBeInTheDocument();
        expect(screen.queryByLabelText("Nombre")).not.toBeInTheDocument();
    });
});
