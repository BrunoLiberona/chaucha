import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { JSX } from "react";
import Occurrences from "./Occurrences";
import Recurring from "./Recurring";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    RecurringTransaction,
    ScheduledOccurrence,
    TransactionType,
    User,
} from "../types";

/**
 * RF7's lists on screen: the recurrences with their next due date, and their
 * occurrences, pending by default and filtered through the URL, each with
 * what can be done to it in its status. The store's actions are spies; the
 * store itself is real.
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

const rut: Account = {
    ...stamps,
    id: "rut",
    userId: "user-1",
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

/**
 * A type of a kind, at the root.
 */
function aType(id: string, name: string, kind: TransactionType["kind"]): TransactionType {
    return {
        ...stamps,
        id,
        name,
        userId: "user-1",
        parentId: null,
        icon: "🧾",
        color: "#64748b",
        kind,
        isSystem: false,
        isImplicit: false,
    };
}

/**
 * A monthly CLP recurrence from 5 September, on the RUT account.
 */
function aRecurrence(
    id: string,
    name: string,
    typeId: string,
    overrides: Partial<RecurringTransaction> = {},
): RecurringTransaction {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "rut",
        typeId,
        name,
        currency: "CLP",
        amount: 450000,
        recurrence: "MONTHLY",
        startDate: "2026-09-05",
        endDate: null,
        totalRepetitions: null,
        referenceRate: null,
        status: "ACTIVE",
        isInstallment: false,
        ...overrides,
    };
}

/**
 * An occurrence of a recurrence due on a day.
 */
function anOccurrence(
    recurringId: string,
    date: string,
    status: ScheduledOccurrence["status"],
): ScheduledOccurrence {
    return {
        ...stamps,
        id: `${recurringId}-${date}`,
        userId: "user-1",
        recurringTransactionId: recurringId,
        savingScheduleId: null,
        installmentPurchaseId: null,
        scheduledDate: date,
        date,
        amount: 450000,
        exchangeRate: 1,
        baseAmount: 450000,
        status,
        edited: false,
    };
}

let actions: Record<string, Mock>;

beforeEach(() => {
    // 10 October 2026 in Santiago.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-10T15:00:00.000Z"));

    actions = {
        skip: vi.fn().mockResolvedValue(undefined),
        unskip: vi.fn().mockResolvedValue(undefined),
        editOccurrence: vi.fn().mockResolvedValue(undefined),
        pause: vi.fn().mockResolvedValue(undefined),
        resume: vi.fn().mockResolvedValue(undefined),
    };

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useRecurring.setState(initialRecurring, true);
    useRecurring.setState({
        status: "ready",
        recurring: [
            aRecurrence("arriendo", "Arriendo", "casa"),
            aRecurrence("sueldo", "Sueldo", "sueldo", { status: "PAUSED", accountId: null }),
        ],
        occurrences: [
            anOccurrence("arriendo", "2026-09-05", "PAID"),
            anOccurrence("arriendo", "2026-10-05", "PENDING"),
            anOccurrence("arriendo", "2026-11-05", "PENDING"),
            anOccurrence("arriendo", "2026-12-05", "SKIPPED"),
            anOccurrence("sueldo", "2026-09-30", "PENDING"),
        ],
        splits: [
            {
                ...stamps,
                id: "arriendo-ana",
                userId: "user-1",
                recurringTransactionId: "arriendo",
                installmentPurchaseId: null,
                contactId: "ana",
                mode: "FIXED",
                value: 150000,
            },
        ],
        load: vi.fn().mockResolvedValue(undefined),
        ...actions,
    });
    useContacts.setState(initialContacts, true);
    useContacts.setState({
        status: "ready",
        contacts: [
            {
                ...stamps,
                id: "ana",
                userId: "user-1",
                linkedUserId: null,
                name: "Ana",
                status: "NONE",
                debtPermission: "NONE",
            },
        ],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [rut],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [aType("casa", "Casa", "EXPENSE"), aType("sueldo", "Sueldo", "INCOME")],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [
            {
                ...stamps,
                id: "pago-septiembre",
                userId: "user-1",
                accountId: "rut",
                accountRate: null,
                name: "Arriendo",
                timestamp: "2026-09-05T15:00:00.000Z",
                statementId: null,
                paidDebtId: null,
                scheduledOccurrenceId: "arriendo-2026-09-05",
                transferId: null,
                fromSavings: false,
                items: [],
            },
        ],
        load: vi.fn().mockResolvedValue(undefined),
    });
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Renders the lists at a path, showing where links lead.
 */
function renderAt(path: string): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/recurrentes" element={<Occurrences />} />
                <Route path="/recurrentes/todas" element={<Recurring />} />
                <Route path="*" element={<Where />} />
            </Routes>
        </MemoryRouter>,
    );
}

/**
 * Where a link led, path and query.
 */
function Where(): JSX.Element {
    const { pathname, search } = useLocation();
    return <p>{`${pathname}${search}`}</p>;
}

/**
 * The rows of the occurrences, every group's, in the order they show.
 */
function rows(): HTMLElement[] {
    return screen.getAllByRole("listitem");
}

/**
 * A folded group of occurrences, by the start of its summary.
 */
function group(name: RegExp): HTMLElement {
    const details = screen.getByText(name).closest("details");
    if (!details) throw new Error(`No group ${name.source}`);
    return details;
}

describe("the recurrences", () => {
    it("show how they repeat, when they are due next and how many are overdue", () => {
        renderAt("/recurrentes/todas");

        const [arriendo, sueldo] = within(screen.getByRole("list")).getAllByRole("listitem");
        expect(arriendo).toHaveTextContent("Mensual · desde el 05/09/2026 · sin término");
        expect(arriendo).toHaveTextContent("próximo el 05/11/2026");
        expect(arriendo).toHaveTextContent("1 atrasado");
        expect(sueldo).toHaveTextContent("Pausado");
        expect(sueldo).toHaveTextContent("Sin cuenta");
    });

    it("pause and resume from the list", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes/todas");

        await events.click(screen.getByRole("button", { name: "Pausar" }));
        await events.click(screen.getByRole("button", { name: "Reanudar" }));

        expect(actions.pause).toHaveBeenCalledWith("arriendo");
        expect(actions.resume).toHaveBeenCalledWith("sueldo");
    });
});

describe("the occurrences", () => {
    it("keep their filters when coming back from the configuration tab", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes?estado=todas&nombre=arriendo");

        const tabs = screen.getByRole("navigation", { name: "Vista" });
        await events.click(within(tabs).getByRole("link", { name: "Configuración" }));
        await events.click(screen.getByRole("link", { name: "Próximos pagos" }));

        expect(screen.getByLabelText("Estado")).toHaveValue("");
        expect(screen.getByLabelText("Nombre")).toHaveValue("arriendo");
    });

    it("are what the section opens on, as one of two tabs, so the recurrences are one tap away", () => {
        renderAt("/recurrentes");

        const tabs = screen.getByRole("navigation", { name: "Vista" });
        expect(within(tabs).getByRole("link", { name: "Próximos pagos" })).toHaveAttribute(
            "aria-current",
            "page",
        );
        expect(within(tabs).getByRole("link", { name: "Configuración" })).toHaveAttribute(
            "href",
            "/recurrentes/todas",
        );
        expect(screen.getByRole("link", { name: "Nuevo pago recurrente" })).toHaveAttribute(
            "href",
            "/recurrentes/nueva",
        );
    });

    it("lead each one to its recurrence, to change what all the coming ones share", () => {
        renderAt("/recurrentes");

        expect(within(rows()[1]).getByRole("link", { name: "Configuración" })).toHaveAttribute(
            "href",
            "/recurrentes/arriendo?desde=proximos",
        );
    });

    it("keep this month in view, the overdue ones with it, and fold the other months", () => {
        renderAt("/recurrentes?estado=todas&mes=todos");

        // September's salary is still pending, so it waits with October's rent.
        const month = screen.getByRole("region", { name: "Este mes" });
        const current = within(month).getAllByRole("listitem");
        expect(current.map((row) => row.textContent)).toEqual([
            expect.stringContaining("30/09/2026"),
            expect.stringContaining("05/10/2026"),
        ]);

        const past = group(/^Meses anteriores/);
        expect(past).not.toHaveAttribute("open");
        expect(past).toHaveTextContent("Meses anteriores (1)");
        expect(past).toHaveTextContent("05/09/2026");

        const future = group(/^Próximos meses/);
        expect(future).not.toHaveAttribute("open");
        expect(future).toHaveTextContent("Próximos meses (2)");
        expect(future).toHaveTextContent("05/11/2026");
        expect(future).toHaveTextContent("05/12/2026");
    });

    it("open on what is pending this month, with what is still overdue from before", () => {
        renderAt("/recurrentes");

        expect(screen.getByRole("radio", { name: "Un mes" })).toBeChecked();
        expect(screen.getByText("octubre de 2026")).toBeInTheDocument();
        const texts = rows().map((row) => row.textContent);
        expect(texts).toHaveLength(2);
        expect(texts[0]).toContain("Sueldo");
        expect(texts[0]).toContain("Atrasado");
        expect(texts[1]).toContain("05/10/2026");
        expect(texts[1]).toContain("Atrasado");
    });

    it("leave what is overdue out of another month, which shows only its own", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes");

        await events.click(screen.getByRole("button", { name: "Mes siguiente" }));

        expect(rows().map((row) => row.textContent)).toEqual([
            expect.stringContaining("05/11/2026"),
        ]);
    });

    it("show the user's part and each person's of a shared one", () => {
        renderAt("/recurrentes");

        expect(rows()[1]).toHaveTextContent("Tu parte $300.000 · Ana $150.000");
        expect(rows()[0]).not.toHaveTextContent("Tu parte");
    });

    it("pay a pending one through the transaction editor, and record an income one", () => {
        renderAt("/recurrentes");

        expect(within(rows()[1]).getByRole("link", { name: "Pagar" })).toHaveAttribute(
            "href",
            "/movimientos/nueva?instancia=arriendo-2026-10-05",
        );
        expect(within(rows()[0]).getByRole("link", { name: "Registrar" })).toBeInTheDocument();
    });

    it("skip a pending one, and bring a skipped one back", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes?estado=todas&mes=todos");

        await events.click(within(rows()[2]).getByRole("button", { name: "Omitir" }));
        expect(actions.skip).toHaveBeenCalledWith("arriendo-2026-10-05");

        const skipped = rows().find((row) => row.textContent.includes("05/12/2026"));
        if (!skipped) throw new Error("No skipped row");
        await events.click(within(skipped).getByRole("button", { name: "Deshacer omisión" }));
        expect(actions.unskip).toHaveBeenCalledWith("arriendo-2026-12-05");
    });

    it("change one's day and amount without touching its recurrence", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes?mes=todos");

        await events.click(within(rows()[2]).getByRole("button", { name: "Editar solo este" }));
        const form = screen.getByRole("form", { name: "Editar este pago" });

        const day = within(form).getByLabelText("Fecha");
        await events.clear(day);
        await events.type(day, "02112026");
        const amount = within(form).getByLabelText("Monto (CLP)");
        await events.clear(amount);
        await events.type(amount, "455000");
        await events.click(within(form).getByRole("button", { name: "Guardar" }));

        expect(actions.editOccurrence).toHaveBeenCalledWith("arriendo-2026-11-05", {
            date: "2026-11-02",
            amount: 455000,
        });
    });

    it("link a paid one to the transaction that paid it", () => {
        renderAt("/recurrentes?estado=pagada&mes=2026-09");

        expect(screen.getByRole("link", { name: "Ver transacción" })).toHaveAttribute(
            "href",
            "/movimientos/pago-septiembre",
        );
    });

    it("filter by status and by a range of days, kept in the URL", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes?desde=2026-11-01&hasta=2026-12-31");

        // A range of days is the user's own grouping, so nothing is folded.
        expect(rows().map((row) => row.textContent)).toEqual([
            expect.stringContaining("05/11/2026"),
        ]);
        expect(screen.queryByText(/^Próximos meses/)).not.toBeInTheDocument();
        await events.selectOptions(screen.getByLabelText("Estado"), "");
        expect(rows()).toHaveLength(2);
    });

    it("show one month of due dates at a time once chosen, and every month folded again on asking", async () => {
        const events = userEvent.setup();
        renderAt("/recurrentes?estado=todas&mes=todos");

        expect(screen.getByRole("radio", { name: "Todas" })).toBeChecked();

        await events.click(screen.getByRole("radio", { name: "Un mes" }));
        await events.click(screen.getByRole("button", { name: "Mes siguiente" }));

        // A month is the user's own grouping, so nothing is folded.
        expect(screen.getByText("noviembre de 2026")).toBeInTheDocument();
        expect(rows().map((row) => row.textContent)).toEqual([
            expect.stringContaining("05/11/2026"),
        ]);
        expect(screen.queryByText(/^Meses anteriores/)).not.toBeInTheDocument();

        await events.click(screen.getByRole("radio", { name: "Todas" }));
        expect(group(/^Próximos meses/)).toHaveTextContent("Próximos meses (2)");
    });
});
