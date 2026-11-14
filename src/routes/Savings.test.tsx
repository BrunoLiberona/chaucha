import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import SavingEditor from "./SavingEditor";
import Savings from "./Savings";
import TransferEditor from "./TransferEditor";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, SavingSchedule, ScheduledOccurrence, TransactionType, User } from "../types";

/**
 * RF10 on screen: the savings with what this month sets aside, registering
 * one fixed or computed, its occurrences with what each comes to, and
 * executing one as a transfer. The store's actions are spies; the store
 * itself is real.
 */

const initialSavings = useSavings.getState();
const initialAccounts = useAccounts.getState();
const initialTransactions = useTransactions.getState();
const initialStatements = useStatements.getState();
const initialTypes = useTransactionTypes.getState();
const initialRecurring = useRecurring.getState();
const initialInstallments = useInstallments.getState();
const initialDebts = useDebts.getState();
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
 * A CLP account of the given type.
 */
function anAccount(id: string, name: string, overrides: Partial<Account> = {}): Account {
    return {
        ...stamps,
        id,
        userId: "user-1",
        name,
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
 * A root type.
 */
function aType(id: string, name: string, kind: TransactionType["kind"]): TransactionType {
    return {
        ...stamps,
        id,
        userId: "user-1",
        parentId: null,
        name,
        icon: "🧾",
        color: "#64748b",
        kind,
        isSystem: false,
        isImplicit: false,
    };
}

/**
 * A monthly saving from the checking account into the savings one.
 */
function aSaving(id: string, overrides: Partial<SavingSchedule> = {}): SavingSchedule {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "ahorro",
        sourceAccountId: "rut",
        name: id,
        currency: "CLP",
        recurrence: "MONTHLY",
        startDate: "2026-10-25",
        endDate: null,
        totalRepetitions: null,
        status: "ACTIVE",
        amountMode: "FIXED",
        amount: 100000,
        minAmount: null,
        maxAmount: null,
        referenceRate: null,
        ...overrides,
    };
}

/**
 * A pending occurrence of a saving on a day.
 */
function anOccurrence(savingId: string, date: string, amount: number): ScheduledOccurrence {
    return {
        ...stamps,
        id: `${savingId}-${date}`,
        userId: "user-1",
        recurringTransactionId: null,
        savingScheduleId: savingId,
        installmentPurchaseId: null,
        scheduledDate: date,
        date,
        amount,
        exchangeRate: 1,
        baseAmount: amount,
        status: "PENDING",
        edited: false,
    };
}

const rut = anAccount("rut", "Cuenta RUT");
const ahorro = anAccount("ahorro", "Cuenta de ahorro", { type: "SAVINGS" });
const salud = aType("salud", "Salud", "EXPENSE");
const ahorroType = aType("tipo-ahorro", "Ahorro", "TRANSFER");

// 120.000 spent in Salud in October, on a budget of 300.000: 180.000 left.
const farmacia: TransactionWithItems = {
    ...stamps,
    id: "farmacia",
    userId: "user-1",
    accountId: "rut",
    accountRate: null,
    name: "Farmacia",
    timestamp: "2026-10-05T15:00:00.000Z",
    statementId: null,
    paidDebtId: null,
    scheduledOccurrenceId: null,
    transferId: null,
    fromSavings: false,
    items: [
        {
            ...stamps,
            id: "farmacia-0",
            userId: "user-1",
            transactionId: "farmacia",
            typeId: "salud",
            name: "Farmacia",
            currency: "CLP",
            quantity: 1,
            amount: -120000,
            exchangeRate: 1,
            baseAmount: -120000,
            position: 0,
        },
    ],
};

let actions: Record<string, Mock>;

beforeEach(() => {
    useStatements.setState(initialStatements, true);
    useStatements.setState({
        status: "ready",
        statements: [],
        payments: [],
        load: vi.fn().mockResolvedValue(undefined),
    });

    // Noon of Saturday 10 October 2026 in Santiago.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-10T15:00:00.000Z"));

    actions = {
        create: vi.fn().mockResolvedValue({ id: "nuevo" }),
        update: vi.fn().mockResolvedValue(undefined),
        pause: vi.fn().mockResolvedValue(undefined),
        resume: vi.fn().mockResolvedValue(undefined),
        remove: vi.fn().mockResolvedValue(undefined),
        skip: vi.fn().mockResolvedValue(undefined),
        unskip: vi.fn().mockResolvedValue(undefined),
        editOccurrence: vi.fn().mockResolvedValue(undefined),
        execute: vi.fn().mockResolvedValue({ id: "traspaso" }),
    };

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useSavings.setState(initialSavings, true);
    useSavings.setState({
        status: "ready",
        savings: [
            aSaving("Fondo"),
            aSaving("Sobrante", {
                amountMode: "REMAINING_BUDGET",
                amount: null,
                maxAmount: 50000,
                startDate: "2026-10-28",
            }),
        ],
        occurrences: [
            anOccurrence("Fondo", "2026-10-25", 100000),
            anOccurrence("Sobrante", "2026-10-28", 0),
            anOccurrence("Fondo", "2026-11-25", 100000),
        ],
        load: vi.fn().mockResolvedValue(undefined),
        ...actions,
    });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [rut, ahorro],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [farmacia],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [salud, ahorroType],
        rules: [{ ...stamps, id: "rule", typeId: "salud", validFrom: "2026-01", amount: 300000 }],
        monthBudgets: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useInstallments.setState(initialInstallments, true);
    useInstallments.setState({
        status: "ready",
        load: vi.fn().mockResolvedValue(undefined),
    });
    useRecurring.setState(initialRecurring, true);
    useRecurring.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
    useDebts.setState(initialDebts, true);
    useDebts.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Renders the savings screens and the transfer editor at a path.
 */
function renderAt(path: string): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/ahorros" element={<Savings />} />
                <Route path="/ahorros/nuevo" element={<SavingEditor />} />
                <Route path="/ahorros/:id" element={<SavingEditor />} />
                <Route path="/movimientos/traspasos/nuevo" element={<TransferEditor />} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("the list", () => {
    it("shows what this month sets aside, and each saving with what comes next", () => {
        renderAt("/ahorros");

        // 100.000 fixed, then what September left of the budget, capped at 50.000.
        const month = screen.getByRole("region", { name: "Ahorro de este mes" });
        expect(month).toHaveTextContent("Este mes$150.000");
        expect(month).toHaveTextContent("Por ahorrar$150.000");
        expect(screen.getByRole("link", { name: /Fondo/ })).toHaveTextContent(
            "$100.000 · mensualCuenta RUT → Cuenta de ahorro",
        );
        expect(screen.getByRole("link", { name: /Fondo/ })).toHaveTextContent(
            "Próximo 25/10/2026 · $100.000",
        );
        expect(screen.getByRole("link", { name: /Sobrante/ })).toHaveTextContent(
            "Lo que no gasté del presupuesto el mes pasado (tope $50.000)",
        );
        expect(screen.getByRole("link", { name: /Sobrante/ })).toHaveTextContent(
            "Próximo 28/10/2026 · $50.000",
        );
    });
});

describe("a new saving", () => {
    it("is registered with a fixed amount, into the savings account by default", async () => {
        const events = userEvent.setup();
        renderAt("/ahorros/nuevo");

        expect(screen.getByLabelText("Desde")).toHaveValue("rut");
        expect(screen.getByLabelText("Hacia")).toHaveValue("ahorro");
        await events.type(screen.getByLabelText("Nombre"), "Vacaciones");
        await events.type(screen.getByLabelText("Monto (CLP)"), "80000");
        await events.click(screen.getByText("Tras N veces"));
        await events.type(screen.getByLabelText(/Número de repeticiones/), "6");
        await events.click(screen.getByRole("button", { name: "Registrar ahorro" }));

        expect(actions.create).toHaveBeenCalledWith({
            name: "Vacaciones",
            accountId: "ahorro",
            sourceAccountId: "rut",
            amountMode: "FIXED",
            amount: 80000,
            minAmount: null,
            maxAmount: null,
            recurrence: "MONTHLY",
            startDate: "2026-10-10",
            endDate: null,
            totalRepetitions: 6,
            referenceRate: null,
        });
    });

    it("takes bounds instead of an amount when it is computed", async () => {
        const events = userEvent.setup();
        renderAt("/ahorros/nuevo");

        await events.type(screen.getByLabelText("Nombre"), "Lo que sobre");
        await events.selectOptions(screen.getByLabelText("Cuánto"), "REMAINING_INCOME");
        expect(screen.queryByLabelText("Monto (CLP)")).not.toBeInTheDocument();
        await events.type(screen.getByLabelText(/Tope \(CLP\)/), "50000");
        await events.click(screen.getByRole("button", { name: "Registrar ahorro" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({
                amountMode: "REMAINING_INCOME",
                amount: null,
                minAmount: null,
                maxAmount: 50000,
            }),
        );
    });

    it("warns when a new saving would count partly the same money as one already there", async () => {
        const events = userEvent.setup();
        renderAt("/ahorros/nuevo");

        await events.selectOptions(screen.getByLabelText("Cuánto"), "REMAINING_INCOME");
        expect(screen.getByText(/podrías ahorrar dos veces lo mismo/)).toBeInTheDocument();

        await events.selectOptions(screen.getByLabelText("Cuánto"), "UNBUDGETED_INCOME");
        expect(screen.queryByText(/podrías ahorrar dos veces lo mismo/)).not.toBeInTheDocument();
    });

    it("takes a surplus only from one of the accounts marked for it", async () => {
        const events = userEvent.setup();
        renderAt("/ahorros/nuevo");

        await events.type(screen.getByLabelText("Nombre"), "Excedente");
        await events.selectOptions(screen.getByLabelText("Cuánto"), "SURPLUS");
        await events.click(screen.getByRole("button", { name: "Registrar ahorro" }));

        expect(screen.getByText("Elige una de tus cuentas de excedentes")).toBeInTheDocument();
        expect(actions.create).not.toHaveBeenCalled();
    });

    it("asks for a second account first", () => {
        useAccounts.setState({ accounts: [rut] });
        renderAt("/ahorros/nuevo");

        expect(screen.getByText(/necesitas al menos dos/)).toBeInTheDocument();
    });
});

describe("a saving", () => {
    it("lists its occurrences with what each comes to, ready to execute", () => {
        renderAt("/ahorros/Sobrante");

        const list = screen.getByRole("list", { name: "Instancias del ahorro" });
        expect(within(list).getByText("28/10/2026 · $50.000")).toBeInTheDocument();
        expect(within(list).getByRole("link", { name: "Ahorrar" })).toHaveAttribute(
            "href",
            "/movimientos/traspasos/nuevo?ahorro=Sobrante-2026-10-28",
        );
    });

    it("says which month each computed occurrence takes its money from", () => {
        renderAt("/ahorros/Sobrante");

        const list = screen.getByRole("list", { name: "Instancias del ahorro" });
        expect(within(list).getByText("Sale de septiembre de 2026")).toBeInTheDocument();
    });

    it("skips one occurrence", async () => {
        const events = userEvent.setup();
        renderAt("/ahorros/Sobrante");

        await events.click(screen.getByRole("button", { name: "Omitir" }));

        expect(actions.skip).toHaveBeenCalledWith("Sobrante-2026-10-28");
    });

    it("moves one occurrence's date, leaving a computed one computed with no amount", async () => {
        const events = userEvent.setup();
        renderAt("/ahorros/Sobrante");

        await events.click(screen.getByRole("button", { name: "Editar" }));
        const date = screen.getByLabelText("Fecha");
        await events.clear(date);
        await events.type(date, "30102026");
        await events.click(screen.getByRole("button", { name: "Guardar instancia" }));

        expect(actions.editOccurrence).toHaveBeenCalledWith("Sobrante-2026-10-28", {
            date: "2026-10-30",
            amount: 0,
        });
    });

    it("pauses, and deletes after asking", async () => {
        const events = userEvent.setup();
        renderAt("/ahorros/Fondo");

        await events.click(screen.getByRole("button", { name: "Pausar" }));
        expect(actions.pause).toHaveBeenCalledWith("Fondo");

        await events.click(screen.getByRole("button", { name: "Eliminar ahorro" }));
        await events.click(screen.getByRole("button", { name: "Eliminar" }));
        expect(actions.remove).toHaveBeenCalledWith("Fondo");
    });
});

describe("executing an occurrence", () => {
    it("starts from the saving's accounts and what its month leaves, as an Ahorro transfer", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/nuevo?ahorro=Sobrante-2026-10-28");

        expect(screen.getByRole("heading", { name: "Ahorrar" })).toBeInTheDocument();
        expect(screen.getByText(/Ahorro de la instancia del 28\/10\/2026/)).toHaveTextContent(
            "$50.000 ahora",
        );
        expect(screen.getByLabelText("Nombre")).toHaveValue("Sobrante");
        expect(screen.getByLabelText("Fecha")).toHaveValue("28/10/2026");
        expect(screen.getByLabelText("Desde")).toHaveValue("rut");
        expect(screen.getByLabelText("Hacia")).toHaveValue("ahorro");
        expect(screen.getByLabelText("Categoría")).toHaveValue("tipo-ahorro");
        expect(screen.getByLabelText("Monto (CLP)")).toHaveValue("50.000");

        await events.click(screen.getByRole("button", { name: "Ahorrar" }));

        expect(actions.execute).toHaveBeenCalledWith(
            "Sobrante-2026-10-28",
            expect.objectContaining({
                fromAccountId: "rut",
                toAccountId: "ahorro",
                typeId: "tipo-ahorro",
                amount: 50000,
                received: 50000,
                timestamp: "2026-10-28T15:00:00.000Z",
            }),
        );
    });

    it("offers to skip an occurrence the month leaves nothing for", async () => {
        const events = userEvent.setup();
        useTransactionTypes.setState({
            // September had no budget, so it left nothing of it.
            rules: [{ ...stamps, id: "rule", typeId: "salud", validFrom: "2026-10", amount: 1 }],
        });
        renderAt("/movimientos/traspasos/nuevo?ahorro=Sobrante-2026-10-28");

        expect(screen.getByText(/No queda nada que ahorrar/)).toBeInTheDocument();
        await events.click(screen.getByRole("button", { name: "Omitir esta instancia" }));

        expect(actions.skip).toHaveBeenCalledWith("Sobrante-2026-10-28");
    });

    it("does not execute an occurrence that is no longer pending", () => {
        renderAt("/movimientos/traspasos/nuevo?ahorro=nada");

        expect(screen.getByText(/Esa instancia ya no está pendiente/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Ahorrar" })).not.toBeInTheDocument();
    });
});
