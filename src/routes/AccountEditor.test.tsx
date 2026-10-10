import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import AccountEditor from "./AccountEditor";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import type { Account, User } from "../types";

/**
 * RF2 in the form: which fields each type asks for, what reaches the store once
 * the text is read, and the confirmation in front of deleting.
 */

const initialAccounts = useAccounts.getState();
const initialSession = useSession.getState();
const initialTransactions = useTransactions.getState();
const initialRecurring = useRecurring.getState();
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
    items: [],
};

let create: Mock;
let update: Mock;
let remove: Mock;

beforeEach(() => {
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
    useRecurring.setState(initialRecurring, true);
    useRecurring.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
    useSavings.setState(initialSavings, true);
    useSavings.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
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
        expect(screen.getByLabelText(/Saldo inicial/)).toBeInTheDocument();
        expect(screen.queryByLabelText("Cupo")).not.toBeInTheDocument();
    });

    it("asks a card for a limit, its debt and its statement", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.selectOptions(screen.getByLabelText("Tipo"), "CREDIT_CARD");

        expect(screen.getByLabelText("Cupo")).toBeInTheDocument();
        expect(screen.getByLabelText(/Deuda inicial/)).toBeInTheDocument();
        expect(screen.getByLabelText("Día de facturación")).toBeInTheDocument();
        expect(screen.getByLabelText("Día de pago")).toBeInTheDocument();
        expect(screen.getByLabelText(/Cuenta de pago/)).toBeInTheDocument();
    });

    it("asks a credit line for a limit but no statement (decision 22)", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.selectOptions(screen.getByLabelText("Tipo"), "CREDIT_LINE");

        expect(screen.getByLabelText("Cupo")).toBeInTheDocument();
        expect(screen.queryByLabelText("Día de facturación")).not.toBeInTheDocument();
        expect(screen.queryByLabelText(/Cuenta de pago/)).not.toBeInTheDocument();
    });

    it("hands the store the account read from the text, then goes back to the list", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Visa Signature");
        await events.type(screen.getByLabelText("Banco o institución"), "Santander");
        await events.selectOptions(screen.getByLabelText("Tipo"), "CREDIT_CARD");
        await events.type(screen.getByLabelText("Cupo"), "2.000.000");
        await events.clear(screen.getByLabelText(/Deuda inicial/));
        await events.type(screen.getByLabelText(/Deuda inicial/), "150.000");
        await events.type(screen.getByLabelText("Día de facturación"), "20");
        await events.type(screen.getByLabelText("Día de pago"), "5");
        await events.selectOptions(screen.getByLabelText(/Cuenta de pago/), "rut");
        await events.click(screen.getByRole("button", { name: "Crear cuenta" }));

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
        await events.click(screen.getByRole("button", { name: "Crear cuenta" }));

        expect(await screen.findByText("El cupo tiene que ser mayor que cero")).toBeInTheDocument();
        expect(create).not.toHaveBeenCalled();
    });

    it("formats the balance as it is typed, accepting only numbers", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        await events.type(screen.getByLabelText(/Saldo inicial/), "1a5b00000");

        expect(screen.getByLabelText(/Saldo inicial/)).toHaveValue("1.500.000");
    });

    it("starts the balance blank, so typing needs no zero erased first", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");

        expect(screen.getByLabelText(/Saldo inicial/)).toHaveValue("");
        await events.type(screen.getByLabelText(/Saldo inicial/), "5000");

        expect(screen.getByLabelText(/Saldo inicial/)).toHaveValue("5.000");
    });

    it("keeps the caret where the user is typing, not at the end", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");
        const balance = screen.getByLabelText(/Saldo inicial/);
        await events.type(balance, "1500");

        // Insert a 2 right after the leading 1: "1.500" becomes "12.500".
        await events.type(balance, "2", { initialSelectionStart: 1, initialSelectionEnd: 1 });

        expect(balance).toHaveValue("12.500");
        expect((balance as HTMLInputElement).selectionStart).toBe(2);
    });

    it("allows decimals only in a currency that has them", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/nueva");
        const balance = screen.getByLabelText(/Saldo inicial/);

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
        await events.type(screen.getByLabelText(/Saldo inicial/), "1234,56");

        await events.selectOptions(screen.getByLabelText("Moneda"), "CLP");

        expect(screen.getByLabelText(/Saldo inicial/)).toHaveValue("1.234");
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
        await events.click(screen.getByRole("button", { name: "Crear cuenta" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(
            "La cuenta de pago está eliminada",
        );
        expect(screen.queryByText("Lista de cuentas")).not.toBeInTheDocument();
    });
});

describe("an existing account", () => {
    it("starts from what is stored, with a card's debt shown as positive", () => {
        renderAt("/cuentas/visa");

        expect(screen.getByLabelText("Nombre")).toHaveValue("Visa");
        expect(screen.getByLabelText("Cupo")).toHaveValue("1.500.000");
        expect(screen.getByLabelText(/Deuda inicial/)).toHaveValue("300.000");
        expect(screen.getByLabelText("Día de facturación")).toHaveValue("25");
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
