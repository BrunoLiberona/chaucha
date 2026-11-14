import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import RecurringEditor from "./RecurringEditor";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    Contact,
    RecurringSplit,
    RecurringTransaction,
    TransactionType,
    User,
} from "../types";

/**
 * RF7's editor on screen: what a recurrence asks for, how it ends, the rate
 * only when nothing else projects its currency, and pausing or deleting it.
 * The store's actions are spies; the store itself is real.
 */

const initialRecurring = useRecurring.getState();
const initialAccounts = useAccounts.getState();
const initialTypes = useTransactionTypes.getState();
const initialTransactions = useTransactions.getState();
const initialSession = useSession.getState();
const initialContacts = useContacts.getState();

const stamps = {
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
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
 * A CLP debit account unless told otherwise.
 */
function anAccount(id: string, name: string, overrides: Partial<Account> = {}): Account {
    return {
        ...stamps,
        id,
        name,
        userId: "user-1",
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
        ...overrides,
    };
}

/**
 * An expense type unless told otherwise.
 */
function aType(
    id: string,
    name: string,
    overrides: Partial<TransactionType> = {},
): TransactionType {
    return {
        ...stamps,
        id,
        name,
        userId: "user-1",
        parentId: null,
        icon: "🧾",
        color: "#64748b",
        kind: "EXPENSE",
        isSystem: false,
        isImplicit: false,
        ...overrides,
    };
}

const rent: RecurringTransaction = {
    ...stamps,
    id: "arriendo",
    userId: "user-1",
    accountId: "rut",
    typeId: "arriendo-type",
    name: "Arriendo",
    currency: "CLP",
    amount: 450000,
    recurrence: "MONTHLY",
    startDate: "2026-10-05",
    endDate: null,
    totalRepetitions: 12,
    referenceRate: null,
    status: "ACTIVE",
    isInstallment: false,
};

/**
 * A person of the circle.
 */
function aContact(id: string, name: string, overrides: Partial<Contact> = {}): Contact {
    return {
        ...stamps,
        id,
        name,
        userId: "user-1",
        linkedUserId: null,
        status: "NONE",
        debtPermission: "NONE",
        ...overrides,
    };
}

// Beto was deleted after the rent started being shared with him.
const betoSplit: RecurringSplit = {
    ...stamps,
    id: "arriendo-beto",
    userId: "user-1",
    recurringTransactionId: "arriendo",
    installmentPurchaseId: null,
    contactId: "beto",
    mode: "PERCENT",
    value: 12.5,
};

let actions: Record<string, Mock>;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-10T15:00:00.000Z"));

    actions = {
        create: vi.fn().mockResolvedValue(undefined),
        update: vi.fn().mockResolvedValue(undefined),
        pause: vi.fn().mockResolvedValue(undefined),
        resume: vi.fn().mockResolvedValue(undefined),
        remove: vi.fn().mockResolvedValue(undefined),
    };

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useRecurring.setState(initialRecurring, true);
    useRecurring.setState({
        status: "ready",
        recurring: [rent],
        occurrences: [],
        splits: [betoSplit],
        load: vi.fn().mockResolvedValue(undefined),
        ...actions,
    });
    useContacts.setState(initialContacts, true);
    useContacts.setState({
        status: "ready",
        contacts: [
            aContact("ana", "Ana"),
            aContact("beto", "Beto", { deletedAt: "2026-10-01T12:00:00.000Z" }),
        ],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [
            anAccount("rut", "Cuenta RUT"),
            anAccount("dollars", "Dólares", { currency: "USD" }),
            anAccount("euros", "Euros", { currency: "EUR" }),
        ],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [
            aType("casa", "Casa"),
            aType("arriendo-type", "Arriendo", { parentId: "casa" }),
            aType("sueldo", "Sueldo", { kind: "INCOME" }),
            aType("traspaso", "Traspaso", { kind: "TRANSFER" }),
        ],
        load: vi.fn().mockResolvedValue(undefined),
    });
    // A rate already entered for dollars, none for euros.
    const purchase = {
        ...stamps,
        id: "amazon",
        userId: "user-1",
        accountId: "dollars",
        name: "Amazon",
        timestamp: "2026-10-01T15:00:00.000Z",
        accountRate: null,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
        fromSavings: false,
        items: [
            {
                ...stamps,
                id: "amazon-0",
                userId: "user-1",
                transactionId: "amazon",
                typeId: "casa",
                name: "Amazon",
                currency: "USD",
                quantity: 1,
                amount: -10,
                exchangeRate: 950,
                baseAmount: -9500,
                position: 0,
            },
        ],
    } satisfies TransactionWithItems;
    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [purchase],
        load: vi.fn().mockResolvedValue(undefined),
    });
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Renders the editor at a path, with the list as the place it returns to.
 */
function renderAt(path: string): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/recurrentes" element={<p>Próximos pagos</p>} />
                <Route path="/recurrentes/todas" element={<p>Lista de recurrencias</p>} />
                <Route path="/recurrentes/nueva" element={<RecurringEditor />} />
                <Route path="/recurrentes/:id" element={<RecurringEditor />} />
                <Route path="/movimientos/programar" element={<RecurringEditor once />} />
                <Route path="/movimientos/nueva" element={<p>Nueva transacción</p>} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("a new recurrence", () => {
    it("offers expense and income leaves only, never a transfer", () => {
        renderAt("/recurrentes/nueva");

        const options = within(screen.getByLabelText("Categoría"))
            .getAllByRole("option")
            .map((option) => option.textContent);
        expect(options).toEqual(["Elige una categoría", "🧾 Casa › Arriendo", "🧾 Sueldo"]);
    });

    it("hands the store what the user typed, monthly from today and endless by default", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Arriendo");
        await events.selectOptions(screen.getByLabelText("Categoría"), "arriendo-type");
        await events.type(screen.getByLabelText("Monto predeterminado (CLP)"), "450000");
        await events.click(screen.getByRole("button", { name: "Registrar pago recurrente" }));

        expect(actions.create).toHaveBeenCalledWith({
            name: "Arriendo",
            accountId: "rut",
            typeId: "arriendo-type",
            amount: 450000,
            recurrence: "MONTHLY",
            startDate: "2026-10-10",
            endDate: null,
            totalRepetitions: null,
            referenceRate: null,
            splits: [],
        });
        expect(await screen.findByText("Lista de recurrencias")).toBeInTheDocument();
    });

    it("registers one recurrence on a double tap, since each save creates a new row", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Mesada");
        await events.selectOptions(screen.getByLabelText("Categoría"), "arriendo-type");
        await events.type(screen.getByLabelText("Monto predeterminado (CLP)"), "100000");
        await events.dblClick(screen.getByRole("button", { name: "Registrar pago recurrente" }));

        expect(await screen.findByText("Lista de recurrencias")).toBeInTheDocument();
        expect(actions.create).toHaveBeenCalledTimes(1);
    });

    it("asks for the number of repetitions or the end date only once chosen", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/nueva");

        expect(screen.queryByLabelText(/Número de repeticiones/)).not.toBeInTheDocument();
        await events.click(screen.getByRole("radio", { name: "Tras N veces" }));
        await events.type(screen.getByLabelText(/Número de repeticiones/), "6");
        await events.type(screen.getByLabelText("Nombre"), "Cuotas");
        await events.selectOptions(screen.getByLabelText("Categoría"), "arriendo-type");
        await events.type(screen.getByLabelText("Monto predeterminado (CLP)"), "30000");
        await events.click(screen.getByRole("button", { name: "Registrar pago recurrente" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({ totalRepetitions: 6, endDate: null }),
        );
    });

    it("projects a currency with its last rate, and asks one only for a currency without", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/nueva");

        await events.selectOptions(screen.getByLabelText("Cuenta predeterminada"), "dollars");
        expect(screen.queryByLabelText(/Tipo de cambio/)).not.toBeInTheDocument();
        expect(
            screen.getByText(/último tipo de cambio que usaste en USD: 950/),
        ).toBeInTheDocument();

        await events.selectOptions(screen.getByLabelText("Cuenta predeterminada"), "euros");
        await events.type(screen.getByLabelText("Nombre"), "Hosting");
        await events.selectOptions(screen.getByLabelText("Categoría"), "arriendo-type");
        await events.type(screen.getByLabelText("Monto predeterminado (EUR)"), "12,50");
        await events.type(screen.getByLabelText(/Tipo de cambio/), "1050");
        await events.click(screen.getByRole("button", { name: "Registrar pago recurrente" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({ accountId: "euros", amount: 12.5, referenceRate: 1050 }),
        );
    });

    it("shows what the store refuses and stays on the form, ready to try again", async () => {
        actions.create.mockRejectedValue(new Error("La cuenta está eliminada"));
        const events = userEvent.setup();
        renderAt("/recurrentes/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Arriendo");
        await events.selectOptions(screen.getByLabelText("Categoría"), "arriendo-type");
        await events.type(screen.getByLabelText("Monto predeterminado (CLP)"), "450000");
        await events.click(screen.getByRole("button", { name: "Registrar pago recurrente" }));

        expect(await screen.findByText("La cuenta está eliminada")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Registrar pago recurrente" })).toBeEnabled();
    });
});

describe("a purchase in installments from before RF13 (decision 104)", () => {
    beforeEach(() => {
        useAccounts.setState({
            accounts: [
                anAccount("rut", "Cuenta RUT"),
                anAccount("visa", "Visa", { type: "CREDIT_CARD", creditLimit: 1000000 }),
            ],
        });
    });

    it("is no longer offered: purchases in installments have their own section", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/nueva");

        await events.selectOptions(screen.getByLabelText("Categoría"), "arriendo-type");
        await events.selectOptions(screen.getByLabelText("Cuenta predeterminada"), "visa");
        expect(screen.queryByLabelText(/Compra en cuotas/)).not.toBeInTheDocument();
    });

    it("stays one when edited, and points to where it goes now", async () => {
        useRecurring.setState({
            recurring: [{ ...rent, accountId: "visa", isInstallment: true }],
        });
        const events = userEvent.setup();
        renderAt("/recurrentes/arriendo");

        expect(
            screen.getByRole("link", { name: /regístrala en Compras en cuotas/ }),
        ).toHaveAttribute("href", "/cuotas/nueva");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        // Left out, the repository keeps what it was.
        expect(actions.update).toHaveBeenCalledWith(
            "arriendo",
            expect.not.objectContaining({ isInstallment: expect.anything() as unknown }),
        );
    });
});

describe("splitting a recurrence", () => {
    it("shares an expense with active people, showing what is left as the user's part", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/nueva");

        expect(screen.queryByRole("group", { name: "Reparto" })).not.toBeInTheDocument();
        await events.type(screen.getByLabelText("Nombre"), "Arriendo");
        await events.selectOptions(screen.getByLabelText("Categoría"), "arriendo-type");
        await events.type(screen.getByLabelText("Monto predeterminado (CLP)"), "450000");
        await events.click(screen.getByRole("button", { name: "Repartir con alguien" }));

        const part = screen.getByRole("group", { name: "Parte 1" });
        const people = within(within(part).getByLabelText("Persona"))
            .getAllByRole("option")
            .map((option) => option.textContent);
        expect(people).toEqual(["Elige una persona", "Ana", "+ Nueva persona…"]);
        await events.selectOptions(within(part).getByLabelText("Persona"), "ana");
        await events.type(within(part).getByLabelText("Porcentaje"), "50");
        expect(screen.getByText(/Tu parte/)).toHaveTextContent("$225.000");

        await events.click(screen.getByRole("button", { name: "Registrar pago recurrente" }));
        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({
                splits: [{ contactId: "ana", mode: "PERCENT", value: 50 }],
            }),
        );
    });

    it("does not offer splitting an income", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/nueva");

        await events.selectOptions(screen.getByLabelText("Categoría"), "sueldo");

        expect(
            screen.queryByRole("button", { name: "Repartir con alguien" }),
        ).not.toBeInTheDocument();
    });

    it("keeps a deleted person the recurrence already shared with", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/arriendo");

        const part = screen.getByRole("group", { name: "Parte 1" });
        expect(within(part).getByLabelText("Persona")).toHaveValue("beto");
        expect(within(part).getByLabelText("Porcentaje")).toHaveValue("12,5");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(actions.update).toHaveBeenCalledWith(
            "arriendo",
            expect.objectContaining({
                splits: [{ contactId: "beto", mode: "PERCENT", value: 12.5 }],
            }),
        );
    });
});

describe("a movement scheduled for one day (decision 156)", () => {
    it("is stored as a single repetition, asking only for its day and not how it repeats", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/programar");

        expect(screen.queryByLabelText("Se repite")).not.toBeInTheDocument();
        expect(screen.queryByRole("radio", { name: "Nunca" })).not.toBeInTheDocument();
        await events.type(screen.getByLabelText("Nombre"), "Matrícula");
        await events.selectOptions(screen.getByLabelText("Categoría"), "arriendo-type");
        await events.type(screen.getByLabelText("Monto (CLP)"), "300000");
        const day = screen.getByLabelText(/^Fecha/);
        await events.clear(day);
        await events.type(day, "15032027");
        await events.click(screen.getByRole("button", { name: "Programar movimiento" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({
                name: "Matrícula",
                amount: 300000,
                startDate: "2027-03-15",
                endDate: null,
                totalRepetitions: 1,
            }),
        );
        expect(await screen.findByText("Próximos pagos")).toBeInTheDocument();
    });

    it("is reached from the choice of a new movement, and leads back to the other kinds", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/programar");

        expect(screen.getByRole("radio", { name: "Para más adelante" })).toBeChecked();
        await events.click(screen.getByRole("radio", { name: "Gasto o ingreso" }));

        expect(await screen.findByText("Nueva transacción")).toBeInTheDocument();
    });

    it("opens as a scheduled movement once stored, without pausing, whatever route reached it", () => {
        useRecurring.setState({ recurring: [{ ...rent, totalRepetitions: 1 }] });
        renderAt("/recurrentes/arriendo");

        expect(
            screen.getByRole("heading", { name: "Editar movimiento programado" }),
        ).toBeInTheDocument();
        expect(screen.queryByLabelText("Se repite")).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Pausar" })).not.toBeInTheDocument();
        expect(
            screen.getByRole("button", { name: "Eliminar movimiento programado" }),
        ).toBeInTheDocument();
    });
});

describe("an existing recurrence", () => {
    it("starts from what is stored, its end included", () => {
        renderAt("/recurrentes/arriendo");

        expect(screen.getByLabelText("Nombre")).toHaveValue("Arriendo");
        expect(screen.getByLabelText("Monto predeterminado (CLP)")).toHaveValue("450.000");
        expect(screen.getByLabelText("Fecha de inicio")).toHaveValue("05/10/2026");
        expect(screen.getByRole("radio", { name: "Tras N veces" })).toBeChecked();
        expect(screen.getByLabelText(/Número de repeticiones/)).toHaveValue("12");
    });

    it("hands the store the edit and goes back to the list", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/arriendo");

        const amount = screen.getByLabelText("Monto predeterminado (CLP)");
        await events.clear(amount);
        await events.type(amount, "480000");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(actions.update).toHaveBeenCalledWith(
            "arriendo",
            expect.objectContaining({ amount: 480000, totalRepetitions: 12 }),
        );
        expect(await screen.findByText("Lista de recurrencias")).toBeInTheDocument();
    });

    it("goes back to the upcoming payments once saved, when it was opened from one of them", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/arriendo?desde=proximos");

        expect(screen.getByRole("link", { name: "Volver" })).toHaveAttribute(
            "href",
            "/recurrentes",
        );
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(await screen.findByText("Próximos pagos")).toBeInTheDocument();
    });

    it("pauses an active one and resumes a paused one", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/arriendo");

        await events.click(screen.getByRole("button", { name: "Pausar" }));
        expect(actions.pause).toHaveBeenCalledWith("arriendo");

        useRecurring.setState({ recurring: [{ ...rent, status: "PAUSED" }] });
        await events.click(await screen.findByRole("button", { name: "Reanudar" }));
        expect(actions.resume).toHaveBeenCalledWith("arriendo");
    });

    it("shows why it cannot resume", async () => {
        actions.resume.mockRejectedValue(new Error("Elige una cuenta activa antes de reanudarla"));
        useRecurring.setState({ recurring: [{ ...rent, status: "PAUSED" }] });
        const events = userEvent.setup();
        renderAt("/recurrentes/arriendo");

        await events.click(screen.getByRole("button", { name: "Reanudar" }));

        expect(
            await screen.findByText("Elige una cuenta activa antes de reanudarla"),
        ).toBeInTheDocument();
    });

    it("asks before deleting, since it cannot be undone", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/arriendo");

        await events.click(screen.getByRole("button", { name: "Eliminar pago recurrente" }));
        expect(actions.remove).not.toHaveBeenCalled();
        await events.click(screen.getByRole("button", { name: "Eliminar" }));

        expect(actions.remove).toHaveBeenCalledWith("arriendo");
        expect(await screen.findByText("Lista de recurrencias")).toBeInTheDocument();
    });

    it("tells when it does not exist or was deleted", () => {
        renderAt("/recurrentes/nada");

        expect(screen.getByText(/no existe o fue eliminado/)).toBeInTheDocument();
    });
});
