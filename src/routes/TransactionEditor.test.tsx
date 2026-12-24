import type { JSX } from "react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes, useLocation, useSearchParams } from "react-router-dom";
import TransactionEditor from "./TransactionEditor";
import { setVisits, type Visit } from "../lib/visits";
import { db } from "../lib/db";
import { useRememberSearch } from "../lib/listSearch";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    Contact,
    CreditStatement,
    Debt,
    RecurringTransaction,
    ScheduledOccurrence,
    TransactionType,
    User,
} from "../types";

/**
 * RF4 in the form: a simple transaction hides its single item, a breakdown
 * shows every line, amounts reach the store signed by the direction, and the
 * pickers offer only what an item can take.
 */

const initialTransactions = useTransactions.getState();
const initialStatements = useStatements.getState();
const initialAccounts = useAccounts.getState();
const initialTypes = useTransactionTypes.getState();
const initialSession = useSession.getState();
const initialRecurring = useRecurring.getState();
const initialInstallments = useInstallments.getState();
const initialDebts = useDebts.getState();
const initialContacts = useContacts.getState();

const stamps = {
    createdAt: "2026-09-27T12:00:00.000Z",
    updatedAt: "2026-09-27T12:00:00.000Z",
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
 * A type with every entity field filled in.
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

const rut = anAccount("rut", "Cuenta RUT");
const dollars = anAccount("dollars", "Dólares", { currency: "USD" });
const closed = anAccount("closed", "Cerrada", { deletedAt: "2026-09-28T12:00:00.000Z" });

const mercaderia = aType("mercaderia", "Mercadería");
const supermercado = aType("super", "Supermercado", { parentId: "mercaderia" });
const feria = aType("feria", "Feria", { parentId: "mercaderia" });
const casa = aType("casa", "Casa");
const casaOtros = aType("casa-otros", "Otros", { parentId: "casa" });
const sueldo = aType("sueldo", "Sueldo", { kind: "INCOME" });
const kiosco = aType("kiosco", "Kiosco", { deletedAt: "2026-09-28T12:00:00.000Z" });

/**
 * A stored transaction on the Cuenta RUT, with the given lines.
 */
function aTransaction(
    id: string,
    name: string,
    lines: [string, string, number, number][],
    overrides: Partial<TransactionWithItems> = {},
): TransactionWithItems {
    return {
        ...stamps,
        id,
        name,
        userId: "user-1",
        accountId: "rut",
        accountRate: null,
        timestamp: "2026-09-20T15:00:00.000Z",
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
        fromSavings: false,
        items: lines.map(([itemName, typeId, quantity, amount], index) => ({
            ...stamps,
            id: `${id}-${String(index)}`,
            userId: "user-1",
            transactionId: id,
            typeId,
            name: itemName,
            currency: "CLP",
            quantity,
            amount,
            exchangeRate: 1,
            baseAmount: amount,
            position: index,
        })),
        ...overrides,
    };
}

const lider = aTransaction("lider", "Líder", [["Líder", "super", 1, -25990]]);
const compra = aTransaction("compra", "Compra grande", [
    ["Abarrotes", "super", 3, -18000],
    ["Fruta", "feria", 1, -6000],
]);
const cafe = aTransaction("cafe", "Café", [["Café", "kiosco", 1, -2500]], { accountId: "closed" });

// The rent, due on 5 October with one occurrence pending and one paid.
const rent: RecurringTransaction = {
    ...stamps,
    id: "arriendo",
    userId: "user-1",
    accountId: "rut",
    typeId: "casa-otros",
    name: "Arriendo",
    currency: "CLP",
    amount: 450000,
    recurrence: "MONTHLY",
    startDate: "2026-09-05",
    endDate: null,
    totalRepetitions: null,
    referenceRate: null,
    status: "ACTIVE",
    isInstallment: false,
};

/**
 * An occurrence of the rent, moved to another day if told so.
 */
function anOccurrence(
    slot: string,
    status: ScheduledOccurrence["status"],
    date = slot,
): ScheduledOccurrence {
    return {
        ...stamps,
        id: `arriendo-${slot}`,
        userId: "user-1",
        recurringTransactionId: "arriendo",
        savingScheduleId: null,
        installmentPurchaseId: null,
        scheduledDate: slot,
        date,
        amount: 450000,
        exchangeRate: 1,
        baseAmount: 450000,
        status,
        edited: date !== slot,
    };
}

let actions: Record<string, Mock>;

beforeEach(() => {
    useStatements.setState(initialStatements, true);
    useStatements.setState({
        status: "ready",
        statements: [],
        payments: [],
        load: vi.fn().mockResolvedValue(undefined),
    });

    // 23:00 of the 28th in Santiago, already the 29th in UTC.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T02:00:00.000Z"));

    actions = {
        create: vi.fn().mockResolvedValue(undefined),
        update: vi.fn().mockResolvedValue(undefined),
        remove: vi.fn().mockResolvedValue(undefined),
        pay: vi.fn().mockResolvedValue(undefined),
    };

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [lider, compra, cafe],
        load: vi.fn().mockResolvedValue(undefined),
        ...actions,
    });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [rut, dollars, closed],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [mercaderia, supermercado, feria, casa, casaOtros, sueldo, kiosco],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useDebts.setState(initialDebts, true);
    useDebts.setState({ status: "ready", debts: [], load: vi.fn().mockResolvedValue(undefined) });
    useContacts.setState(initialContacts, true);
    useContacts.setState({
        status: "ready",
        contacts: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useInstallments.setState(initialInstallments, true);
    useInstallments.setState({
        status: "ready",
        load: vi.fn().mockResolvedValue(undefined),
    });
    useRecurring.setState(initialRecurring, true);
    useRecurring.setState({
        status: "ready",
        recurring: [rent],
        occurrences: [
            anOccurrence("2026-09-05", "PAID"),
            anOccurrence("2026-10-05", "PENDING", "2026-10-03"),
        ],
        load: vi.fn().mockResolvedValue(undefined),
        pay: actions.pay,
    });
});

afterEach(() => {
    vi.useRealTimers();
    setVisits([]);
});

/**
 * Renders the editor at a path, with the list as the place it returns to.
 */
function renderAt(path: string): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/movimientos" element={<List />} />
                <Route path="/recurrentes" element={<p>Lista de instancias</p>} />
                <Route path="/deudas/:id" element={<p>Ficha de la deuda</p>} />
                <Route path="/movimientos/nueva" element={<TransactionEditor />} />
                <Route path="/movimientos/:id" element={<TransactionEditor />} />
            </Routes>
        </MemoryRouter>,
    );
}

/**
 * The list the editor returns to, showing which month it was sent to. Like
 * the real one, it remembers its filters and links to a new transaction.
 */
function List(): JSX.Element {
    const { search } = useLocation();
    const [searchParams] = useSearchParams();
    useRememberSearch("/movimientos", searchParams);
    return (
        <>
            <p>Lista de movimientos</p>
            <p>{search}</p>
            <Link to="/movimientos/nueva">Nuevo movimiento</Link>
        </>
    );
}

describe("a new transaction", () => {
    it("starts today where the user lives, on the first active account, as money going out", () => {
        renderAt("/movimientos/nueva");

        expect(screen.getByLabelText("Fecha")).toHaveValue("28/09/2026");
        expect(screen.getByLabelText("Cuenta")).toHaveValue("rut");
        expect(screen.getByRole("radio", { name: "Sale de la cuenta" })).toBeChecked();
        expect(screen.queryByLabelText("Nombre del ítem")).not.toBeInTheDocument();
    });

    it("offers active leaves only, subcategories named with their parent", () => {
        renderAt("/movimientos/nueva");

        const options = within(screen.getByLabelText("Categoría"))
            .getAllByRole("option")
            .map((option) => option.textContent);
        expect(options).toContain("🧾 Casa › Otros");
        expect(options).toContain("🧾 Mercadería › Supermercado");
        expect(options).not.toContain("🧾 Mercadería");
        expect(options.some((text) => text.includes("Kiosco"))).toBe(false);
    });

    it("offers active accounts only", () => {
        renderAt("/movimientos/nueva");

        const options = within(screen.getByLabelText("Cuenta"))
            .getAllByRole("option")
            .map((option) => option.textContent);
        expect(options).toEqual(["Cuenta RUT", "Dólares"]);
    });

    it("hands the store a single item named after it, signed as money going out", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Líder");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getByLabelText("Monto (CLP)"), "25990");
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(actions.create).toHaveBeenCalledWith({
            name: "Líder",
            day: "2026-09-28",
            accountId: "rut",
            accountRate: null,
            statementId: null,
            fromSavings: false,
            // Noon of the 28th in Santiago.
            timestamp: "2026-09-28T15:00:00.000Z",
            items: [
                {
                    id: undefined,
                    name: "Líder",
                    typeId: "super",
                    currency: "CLP",
                    quantity: 1,
                    amount: -25990,
                    exchangeRate: 1,
                    shares: [],
                },
            ],
        });
        expect(await screen.findByText("Lista de movimientos")).toBeInTheDocument();
        // Back to the month it landed in, the 28th's, not UTC's 29th.
        expect(screen.getByText("?mes=2026-09")).toBeInTheDocument();
    });

    it("goes back to the list with its filters, on the month it landed in", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos?mes=2026-10&categoria=super");

        await events.click(screen.getByRole("link", { name: "Nuevo movimiento" }));
        await events.type(screen.getByLabelText("Nombre"), "Líder");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getByLabelText("Monto (CLP)"), "25990");
        const day = screen.getByLabelText("Fecha");
        await events.clear(day);
        await events.type(day, "28092026");
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(await screen.findByText("?mes=2026-09&categoria=super")).toBeInTheDocument();
    });

    it("registers one transaction on a double tap, since each save creates a new row", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos?mes=2026-10");

        await events.click(screen.getByRole("link", { name: "Nuevo movimiento" }));
        await events.type(screen.getByLabelText("Nombre"), "Líder");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getByLabelText("Monto (CLP)"), "25990");
        await events.dblClick(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(await screen.findByText("Lista de movimientos")).toBeInTheDocument();
        expect(actions.create).toHaveBeenCalledTimes(1);
    });

    it("marks a purchase as paid with savings, so it counts in no budget (decision 163)", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Reserva Aires de Reñaca");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getByLabelText("Monto (CLP)"), "250000");
        const mark = screen.getByRole("checkbox", { name: /Lo pagué con ahorros/ });
        expect(mark).not.toBeChecked();
        await events.click(mark);
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({ name: "Reserva Aires de Reñaca", fromSavings: true }),
        );
    });

    it("offers no savings mark for money coming in, which no budget counts anyway", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.selectOptions(screen.getByLabelText("Categoría"), "sueldo");

        expect(
            screen.queryByRole("checkbox", { name: /Lo pagué con ahorros/ }),
        ).not.toBeInTheDocument();
    });

    it("turns to money coming in when an income category is chosen", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.selectOptions(screen.getByLabelText("Categoría"), "sueldo");

        expect(screen.getByRole("radio", { name: "Entra a la cuenta" })).toBeChecked();
    });

    it("splits into items on request, adding up their total", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Compra grande");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getByLabelText("Monto (CLP)"), "18000");
        await events.click(screen.getByRole("button", { name: "Dividir en ítems" }));

        // The single line becomes the first item, named after the transaction.
        const first = screen.getByRole("group", { name: "Ítem 1" });
        expect(within(first).getByLabelText("Nombre del ítem")).toHaveValue("Compra grande");

        await events.click(screen.getByRole("button", { name: "Agregar ítem" }));
        const second = screen.getByRole("group", { name: "Ítem 2" });
        await events.type(within(second).getByLabelText("Nombre del ítem"), "Fruta");
        await events.selectOptions(within(second).getByLabelText("Categoría"), "feria");
        await events.clear(within(second).getByLabelText("Cantidad"));
        await events.type(within(second).getByLabelText("Cantidad"), "2");
        await events.type(within(second).getByLabelText("Monto (CLP)"), "6000");

        expect(screen.getByText(/Total/)).toHaveTextContent("$24.000");

        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));
        const [input] = actions.create.mock.calls[0] as [{ items: unknown[] }];
        expect(input.items).toEqual([
            expect.objectContaining({ name: "Compra grande", typeId: "super", amount: -18000 }),
            expect.objectContaining({ name: "Fruta", typeId: "feria", quantity: 2, amount: -6000 }),
        ]);
    });

    it("asks for the rate on an account in another currency", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        expect(screen.queryByLabelText(/Tipo de cambio/)).not.toBeInTheDocument();
        await events.type(screen.getByLabelText("Nombre"), "Amazon");
        await events.selectOptions(screen.getByLabelText("Cuenta"), "dollars");
        await events.selectOptions(screen.getByLabelText("Categoría"), "casa-otros");
        await events.type(screen.getByLabelText("Monto (USD)"), "12,50");
        await events.type(screen.getByLabelText(/Tipo de cambio/), "950");
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({
                accountId: "dollars",
                items: [
                    expect.objectContaining({ currency: "USD", amount: -12.5, exchangeRate: 950 }),
                ],
            }),
        );
    });

    it("takes the day as DD/MM/AAAA whatever the browser's language, slashes typed for you", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        const day = screen.getByLabelText("Fecha");
        await events.clear(day);
        await events.type(day, "05102026");

        expect(day).toHaveValue("05/10/2026");
        expect(day).not.toHaveAttribute("type", "date");
    });

    it("fills the day picked in the browser's calendar", () => {
        const { container } = render(
            <MemoryRouter initialEntries={["/movimientos/nueva"]}>
                <Routes>
                    <Route path="/movimientos/nueva" element={<TransactionEditor />} />
                </Routes>
            </MemoryRouter>,
        );

        const picker = container.querySelector('input[type="date"]');
        if (!(picker instanceof HTMLInputElement)) throw new Error("No calendar field");
        fireEvent.change(picker, { target: { value: "2026-09-01" } });

        expect(screen.getByLabelText("Fecha")).toHaveValue("01/09/2026");
    });

    it("refuses a day that does not exist", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Líder");
        await events.clear(screen.getByLabelText("Fecha"));
        await events.type(screen.getByLabelText("Fecha"), "31022026");
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(screen.getByText("Esa fecha no existe")).toBeInTheDocument();
        expect(actions.create).not.toHaveBeenCalled();
    });

    it("shows what is wrong on the field instead of saving", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(screen.getByText("Ponle un nombre a la transacción")).toBeInTheDocument();
        expect(screen.getByText("Elige una categoría")).toBeInTheDocument();
        expect(actions.create).not.toHaveBeenCalled();
    });

    it("shows what the store refuses and stays on the form", async () => {
        actions.create.mockRejectedValue(new Error("La cuenta está eliminada"));
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Líder");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getByLabelText("Monto (CLP)"), "1000");
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(await screen.findByText("La cuenta está eliminada")).toBeInTheDocument();
    });

    it("sends whoever has no account to create one first", () => {
        useAccounts.setState({ accounts: [closed] });
        renderAt("/movimientos/nueva");

        expect(
            screen.getByRole("link", { name: "Agregar una cuenta bancaria" }),
        ).toBeInTheDocument();
        expect(screen.queryByLabelText("Nombre")).not.toBeInTheDocument();
    });
});

describe("an existing transaction", () => {
    it("starts from what is stored, the amount shown without its sign", () => {
        renderAt("/movimientos/lider");

        expect(screen.getByLabelText("Nombre")).toHaveValue("Líder");
        expect(screen.getByLabelText("Fecha")).toHaveValue("20/09/2026");
        expect(screen.getByLabelText("Categoría")).toHaveValue("super");
        expect(screen.getByLabelText("Monto (CLP)")).toHaveValue("25.990");
        expect(screen.getByRole("radio", { name: "Sale de la cuenta" })).toBeChecked();
    });

    it("shows a breakdown as such", () => {
        renderAt("/movimientos/compra");

        expect(screen.getByRole("group", { name: "Ítem 1" })).toBeInTheDocument();
        expect(screen.getByRole("group", { name: "Ítem 2" })).toBeInTheDocument();
        expect(screen.getByText(/Total/)).toHaveTextContent("$24.000");
    });

    it("keeps the stored instant when the day does not change", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/lider");

        await events.clear(screen.getByLabelText("Nombre"));
        await events.type(screen.getByLabelText("Nombre"), "Líder Express");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(actions.update).toHaveBeenCalledWith(
            "lider",
            expect.objectContaining({
                name: "Líder Express",
                timestamp: "2026-09-20T15:00:00.000Z",
                items: [expect.objectContaining({ id: "lider-0", name: "Líder Express" })],
            }),
        );
    });

    it("keeps offering a deleted account and category the transaction already had", () => {
        renderAt("/movimientos/cafe");

        expect(screen.getByLabelText("Cuenta")).toHaveValue("closed");
        expect(screen.getByRole("option", { name: "Cerrada (eliminada)" })).toBeInTheDocument();
        expect(screen.getByLabelText("Categoría")).toHaveValue("kiosco");
        expect(screen.getByRole("option", { name: "🧾 Kiosco (eliminada)" })).toBeInTheDocument();
    });

    it("asks before deleting, since it cannot be undone", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/lider");

        await events.click(screen.getByRole("button", { name: "Eliminar transacción" }));
        expect(actions.remove).not.toHaveBeenCalled();
        expect(screen.getByText(/No se puede deshacer/)).toBeInTheDocument();

        await events.click(screen.getByRole("button", { name: "Eliminar" }));
        expect(actions.remove).toHaveBeenCalledWith("lider");
        expect(await screen.findByText("Lista de movimientos")).toBeInTheDocument();
    });

    it("tells when it does not exist or was deleted", () => {
        renderAt("/movimientos/nada");

        expect(screen.getByText(/no existe o fue eliminada/)).toBeInTheDocument();
    });
});

describe("opened from another screen (decision 168)", () => {
    /**
     * Opens the stored transaction as if a link of `from` had.
     */
    function openFrom(from: string): void {
        setVisits(
            [from, "/movimientos/lider"].map((path): Visit => ({
                key: path,
                pathname: path,
                url: path,
                index: null,
                scrollY: 0,
            })),
        );
        renderAt("/movimientos/lider");
    }

    it("goes back there after an edit, not to the list of movements", async () => {
        const events = userEvent.setup();
        openFrom("/recurrentes");

        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(await screen.findByText("Lista de instancias")).toBeInTheDocument();
    });

    it("goes to the list after deleting it from a debt it adjudicated, which is gone too", async () => {
        const events = userEvent.setup();
        openFrom("/deudas/parte");

        await events.click(screen.getByRole("button", { name: "Eliminar transacción" }));
        await events.click(screen.getByRole("button", { name: "Eliminar" }));

        expect(await screen.findByText("Lista de movimientos")).toBeInTheDocument();
    });
});

describe("on a card with statements (RF2)", () => {
    const visa = anAccount("visa", "Visa", {
        type: "CREDIT_CARD",
        creditLimit: 1000000,
        statementClosingDay: 22,
    });
    const statement = (id: string, startDate: string, endDate: string): CreditStatement => ({
        id,
        createdAt: "2026-09-01T12:00:00.000Z",
        updatedAt: "2026-09-01T12:00:00.000Z",
        deletedAt: null,
        userId: "user-1",
        accountId: "visa",
        startDate,
        endDate,
        dueDate: null,
        edited: false,
    });

    beforeEach(() => {
        useAccounts.setState({ accounts: [rut, visa] });
        useStatements.setState({
            statements: [
                statement("sep", "2026-08-23", "2026-09-22"),
                statement("oct", "2026-09-23", "2026-10-22"),
            ],
        });
    });

    it("offers to move a purchase to another statement, by its date unless chosen", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        expect(screen.queryByLabelText(/Facturación/)).not.toBeInTheDocument();
        await events.selectOptions(screen.getByLabelText("Cuenta"), "visa");
        const picker = screen.getByLabelText(/Facturación/);
        expect(picker).toHaveValue("");
        expect(
            within(picker)
                .getAllByRole("option")
                .map((option) => option.textContent),
        ).toEqual(["Según la fecha", "23/09/2026 al 22/10/2026", "23/08/2026 al 22/09/2026"]);

        await events.selectOptions(picker, "oct");
        await events.type(screen.getByLabelText("Nombre"), "Zapatos");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getByLabelText("Monto (CLP)"), "50000");
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({ accountId: "visa", statementId: "oct" }),
        );
    });

    it("forgets the statement chosen when the account changes", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.selectOptions(screen.getByLabelText("Cuenta"), "visa");
        await events.selectOptions(screen.getByLabelText(/Facturación/), "oct");
        await events.selectOptions(screen.getByLabelText("Cuenta"), "rut");
        await events.type(screen.getByLabelText("Nombre"), "Pan");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getByLabelText("Monto (CLP)"), "1000");
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({ accountId: "rut", statementId: null }),
        );
    });
});

describe("in another currency than the account's (RF11)", () => {
    it("registers a purchase in dollars on a peso account, by what reached the account", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Amazon");
        await events.selectOptions(screen.getByLabelText("Categoría"), "casa-otros");
        await events.selectOptions(screen.getByLabelText(/Moneda/), "USD");
        await events.type(screen.getByLabelText("Monto (USD)"), "20");
        await events.type(screen.getByLabelText(/Cargado a la cuenta \(CLP\)/), "19000");
        // The account is in pesos, so what was charged already is the rate.
        expect(screen.queryByLabelText(/Tipo de cambio/)).not.toBeInTheDocument();
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({
                accountId: "rut",
                accountRate: 950,
                items: [
                    expect.objectContaining({ currency: "USD", amount: -20, exchangeRate: 950 }),
                ],
            }),
        );
    });

    it("asks for the rate apart when neither the account nor the purchase is in pesos", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.selectOptions(screen.getByLabelText("Cuenta"), "dollars");
        await events.selectOptions(screen.getByLabelText(/Moneda/), "EUR");

        expect(screen.getByLabelText(/Cargado a la cuenta \(USD\)/)).toBeInTheDocument();
        expect(screen.getByLabelText(/Tipo de cambio/)).toHaveAccessibleName(/1 EUR/);
    });

    it("follows the account's currency when the account changes", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.selectOptions(screen.getByLabelText(/Moneda/), "EUR");
        await events.selectOptions(screen.getByLabelText("Cuenta"), "dollars");

        expect(screen.getByLabelText(/Moneda/)).toHaveValue("USD");
        expect(screen.queryByLabelText(/Cargado a la cuenta/)).not.toBeInTheDocument();
    });

    it("suggests the last rate typed for the currency, which the user can still change", async () => {
        // A dollar purchase typed at 940, and an older one at 900.
        const older = aTransaction("antes", "Antes", [["Antes", "super", 1, -10]], {
            accountId: "dollars",
        });
        const newer = aTransaction("despues", "Después", [["Después", "super", 1, -10]], {
            accountId: "dollars",
        });
        useTransactions.setState({
            transactions: [
                {
                    ...older,
                    items: [{ ...older.items[0], currency: "USD", exchangeRate: 900 }],
                },
                {
                    ...newer,
                    items: [
                        {
                            ...newer.items[0],
                            currency: "USD",
                            exchangeRate: 940,
                            updatedAt: "2026-09-28T12:00:00.000Z",
                        },
                    ],
                },
            ],
        });
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.selectOptions(screen.getByLabelText("Cuenta"), "dollars");

        expect(screen.getByLabelText(/Tipo de cambio/)).toHaveValue("940");
    });

    it("shows what reached the account when editing, and corrects it", async () => {
        const amazon = aTransaction("amazon", "Amazon", [["Amazon", "casa-otros", 1, -20]], {
            accountRate: 950,
        });
        useTransactions.setState({
            transactions: [
                {
                    ...amazon,
                    items: [
                        {
                            ...amazon.items[0],
                            currency: "USD",
                            exchangeRate: 950,
                            baseAmount: -19000,
                        },
                    ],
                },
            ],
        });
        const events = userEvent.setup();
        renderAt("/movimientos/amazon");

        const charged = screen.getByLabelText(/Cargado a la cuenta \(CLP\)/);
        expect(charged).toHaveValue("19.000");
        await events.clear(charged);
        await events.type(charged, "19200");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(actions.update).toHaveBeenCalledWith(
            "amazon",
            expect.objectContaining({
                accountRate: 960,
                items: [expect.objectContaining({ currency: "USD", exchangeRate: 960 })],
            }),
        );
    });
});

describe("paying an occurrence", () => {
    it("starts from what the occurrence projected, on its own day", () => {
        renderAt("/movimientos/nueva?instancia=arriendo-2026-10-05");

        expect(screen.getByRole("heading", { name: "Pago recurrente" })).toBeInTheDocument();
        expect(screen.getByText(/Pago del 05\/10\/2026/)).toBeInTheDocument();
        expect(screen.getByLabelText("Nombre")).toHaveValue("Arriendo");
        expect(screen.getByLabelText("Fecha")).toHaveValue("03/10/2026");
        expect(screen.getByLabelText("Cuenta")).toHaveValue("rut");
        expect(screen.getByLabelText("Categoría")).toHaveValue("casa-otros");
        expect(screen.getByLabelText("Monto (CLP)")).toHaveValue("450.000");
        expect(screen.getByRole("radio", { name: "Sale de la cuenta" })).toBeChecked();
    });

    it("pays it with what the user changed, and goes back to the occurrences", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva?instancia=arriendo-2026-10-05");

        const amount = screen.getByLabelText("Monto (CLP)");
        await events.clear(amount);
        await events.type(amount, "452000");
        await events.click(screen.getByRole("button", { name: "Registrar pago" }));

        expect(actions.pay).toHaveBeenCalledWith(
            "arriendo-2026-10-05",
            expect.objectContaining({
                name: "Arriendo",
                accountId: "rut",
                timestamp: "2026-10-03T15:00:00.000Z",
                items: [expect.objectContaining({ typeId: "casa-otros", amount: -452000 })],
            }),
        );
        expect(actions.create).not.toHaveBeenCalled();
        expect(await screen.findByText("Lista de instancias")).toBeInTheDocument();
    });

    it("does not pay an occurrence that is no longer pending", () => {
        renderAt("/movimientos/nueva?instancia=arriendo-2026-09-05");

        expect(screen.getByText(/ya no está pendiente/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Registrar pago" })).not.toBeInTheDocument();
    });
});

describe("confirming a cuota of a purchase in installments (RF13)", () => {
    const visa = anAccount("visa", "Visa", {
        type: "CREDIT_CARD",
        creditLimit: 1000000,
        statementClosingDay: 22,
    });
    const cuota = (month: string): ScheduledOccurrence => ({
        ...stamps,
        id: `tele-${month}`,
        userId: "user-1",
        recurringTransactionId: null,
        savingScheduleId: null,
        installmentPurchaseId: "tele",
        scheduledDate: `${month}-01`,
        date: `${month}-22`,
        amount: 100000,
        exchangeRate: 1,
        baseAmount: 100000,
        status: "PENDING",
        edited: false,
    });
    let confirm: Mock;

    beforeEach(() => {
        confirm = vi.fn().mockResolvedValue({ id: "cuota-1" });
        useAccounts.setState({ accounts: [rut, visa] });
        useStatements.setState({
            statements: [
                {
                    ...stamps,
                    id: "oct",
                    userId: "user-1",
                    accountId: "visa",
                    startDate: "2026-09-23",
                    endDate: "2026-10-22",
                    dueDate: null,
                    edited: false,
                },
            ],
        });
        useInstallments.setState({
            purchases: [
                {
                    ...stamps,
                    id: "tele",
                    userId: "user-1",
                    accountId: "visa",
                    typeId: "casa-otros",
                    name: "Televisor",
                    currency: "CLP",
                    amount: 300000,
                    installments: 3,
                    priorInstallments: 0,
                    firstMonth: "2026-10",
                    purchaseDate: "2026-09-28",
                    cuotaAmount: null,
                },
            ],
            cuotas: [cuota("2026-10"), cuota("2026-11")],
            confirm,
        });
    });

    it("bills it on the card in its statement, saying what is paid from the other account", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva?instancia=tele-2026-10");

        expect(screen.getByRole("heading", { name: "Confirmar cuota" })).toBeInTheDocument();
        expect(screen.getByText(/Cuota 1 de 3 de/)).toHaveTextContent(
            "lo que pagas desde otra cuenta es la facturación, no la cuota",
        );
        expect(screen.getByLabelText("Nombre")).toHaveValue("Televisor, cuota 1 de 3");
        expect(screen.getByLabelText("Cuenta")).toHaveValue("visa");
        expect(screen.getByLabelText("Fecha")).toHaveValue("22/10/2026");
        await events.click(screen.getByRole("button", { name: "Registrar pago" }));

        expect(confirm).toHaveBeenCalledWith(
            "tele-2026-10",
            expect.objectContaining({
                accountId: "visa",
                statementId: "oct",
                items: [expect.objectContaining({ typeId: "casa-otros", amount: -100000 })],
            }),
        );
        expect(actions.pay).not.toHaveBeenCalled();
    });

    it("waits for the statement that bills it to begin", () => {
        renderAt("/movimientos/nueva?instancia=tele-2026-11");

        expect(
            screen.getByText(/La facturación de esa cuota todavía no empieza/),
        ).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Registrar pago" })).not.toBeInTheDocument();
    });
});

const ana: Contact = {
    ...stamps,
    id: "ana",
    userId: "user-1",
    linkedUserId: null,
    name: "Ana",
    status: "NONE",
    debtPermission: "NONE",
};

/**
 * A CLP debt with Ana in Supermercado: what the user owes, open, unless told
 * otherwise.
 */
function aDebt(id: string, overrides: Partial<Debt> = {}): Debt {
    return {
        ...stamps,
        id,
        userId: "user-1",
        createdByUserId: "user-1",
        contactId: "ana",
        sharedId: null,
        direction: "PAYABLE",
        typeId: "super",
        name: "Almuerzo",
        currency: "CLP",
        amount: 20000,
        paidAmount: 0,
        exchangeRate: 1,
        baseAmount: 20000,
        paidBaseAmount: 0,
        status: "OPEN",
        approvalStatus: "AUTO",
        date: "2026-10-01",
        dueDate: null,
        paidAt: null,
        originId: null,
        originDebtId: null,
        lines: [],
        ...overrides,
    };
}

describe("a new movement that something pending already expects (decisions 158 and 162)", () => {
    it("points to the pending occurrence with its name and amount, and registers it linked from there", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.type(screen.getAllByLabelText("Monto (CLP)")[0], "450000");
        expect(screen.queryByRole("region", { name: "¿Ya estaba anotado?" })).toBeNull();
        await events.type(screen.getByLabelText("Nombre"), "Arriendo");
        const pending = screen.getByRole("region", { name: "¿Ya estaba anotado?" });
        expect(pending).toHaveTextContent("Arriendo · Próximo pago del 03/10/2026 · $450.000");

        await events.click(within(pending).getByRole("link", { name: "Registrarlo así" }));
        expect(screen.getByRole("heading", { name: "Pago recurrente" })).toBeInTheDocument();
        expect(screen.queryByRole("region", { name: "¿Ya estaba anotado?" })).toBeNull();
    });

    it("starts the payment from the amount, day and account the movement already had", async () => {
        useAccounts.setState({ accounts: [rut, anAccount("vista", "Cuenta vista"), dollars] });
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Pago arriendo");
        await events.selectOptions(screen.getByLabelText("Cuenta"), "vista");
        const day = screen.getByLabelText("Fecha");
        await events.clear(day);
        await events.type(day, "01102026");
        await events.type(screen.getAllByLabelText("Monto (CLP)")[0], "449500");
        const pending = screen.getByRole("region", { name: "¿Ya estaba anotado?" });
        await events.click(within(pending).getByRole("link", { name: "Registrarlo así" }));

        expect(screen.getByRole("heading", { name: "Pago recurrente" })).toBeInTheDocument();
        expect(screen.getByLabelText("Nombre")).toHaveValue("Arriendo");
        expect(screen.getByLabelText("Monto (CLP)")).toHaveValue("449.500");
        expect(screen.getByLabelText("Fecha")).toHaveValue("01/10/2026");
        expect(screen.getByLabelText("Cuenta")).toHaveValue("vista");
    });

    it("still saves the movement as it is when the user ignores the suggestion", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Arriendo bodega");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getAllByLabelText("Monto (CLP)")[0], "450000");
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({ name: "Arriendo bodega" }),
        );
    });
});

describe("adjudicating part of a line", () => {
    beforeEach(() => {
        useContacts.setState({ contacts: [ana] });
    });

    it("sends each person's part with the line, showing what is left as the user's", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Líder");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getAllByLabelText("Monto (CLP)")[0], "30000");
        await events.click(screen.getByRole("button", { name: "Adjudicar a alguien" }));
        const part = screen.getByRole("group", { name: "Parte 1" });
        await events.selectOptions(within(part).getByLabelText("Persona"), "ana");
        await events.type(within(part).getByLabelText("Monto (CLP)"), "10000");
        await events.type(within(part).getByLabelText(/^Fecha límite/), "30112026");

        expect(screen.getByText(/^Tu parte/)).toHaveTextContent("Tu parte $20.000");
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));
        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({
                items: [
                    expect.objectContaining({
                        amount: -30000,
                        shares: [
                            {
                                id: undefined,
                                contactId: "ana",
                                amount: 10000,
                                dueDate: "2026-11-30",
                            },
                        ],
                    }),
                ],
            }),
        );
    });

    it("leaves a part without a due date when none is typed", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Líder");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getAllByLabelText("Monto (CLP)")[0], "30000");
        await events.click(screen.getByRole("button", { name: "Adjudicar a alguien" }));
        const part = screen.getByRole("group", { name: "Parte 1" });
        await events.selectOptions(within(part).getByLabelText("Persona"), "ana");
        await events.type(within(part).getByLabelText("Monto (CLP)"), "10000");
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({
                items: [
                    expect.objectContaining({
                        shares: [{ id: undefined, contactId: "ana", amount: 10000, dueDate: null }],
                    }),
                ],
            }),
        );
    });

    it("adds a new person from the picker and leaves the part on them, without leaving the form", async () => {
        const events = userEvent.setup();
        const bea = { ...ana, id: "bea", name: "Bea" };
        const create = vi.fn().mockImplementation(() => {
            useContacts.setState({ contacts: [ana, bea] });
            return Promise.resolve(bea);
        });
        useContacts.setState({ create });
        renderAt("/movimientos/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Líder");
        await events.selectOptions(screen.getByLabelText("Categoría"), "super");
        await events.type(screen.getAllByLabelText("Monto (CLP)")[0], "30000");
        await events.click(screen.getByRole("button", { name: "Adjudicar a alguien" }));
        const part = screen.getByRole("group", { name: "Parte 1" });
        await events.selectOptions(within(part).getByLabelText("Persona"), "+ Nueva persona…");
        await events.type(within(part).getByLabelText("Nueva persona"), "Bea{Enter}");

        expect(create).toHaveBeenCalledWith({ name: "Bea" });
        expect(await within(part).findByLabelText("Persona")).toHaveValue("bea");
        expect(screen.getByLabelText("Nombre")).toHaveValue("Líder");

        await events.type(within(part).getByLabelText("Monto (CLP)"), "10000");
        await events.click(screen.getByRole("button", { name: "Registrar transacción" }));
        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({
                items: [
                    expect.objectContaining({
                        shares: [{ id: undefined, contactId: "bea", amount: 10000, dueDate: null }],
                    }),
                ],
            }),
        );
    });

    it("offers adjudicating even before the user has any person, since the picker adds one", async () => {
        const events = userEvent.setup();
        useContacts.setState({ contacts: [] });
        renderAt("/movimientos/nueva");

        await events.selectOptions(screen.getByLabelText("Categoría"), "super");

        expect(screen.getByRole("button", { name: "Adjudicar a alguien" })).toBeInTheDocument();
    });

    it("starts from the debts already born from each line", () => {
        useDebts.setState({
            debts: [
                aDebt("lider-ana", {
                    direction: "RECEIVABLE",
                    originId: "lider-0",
                    amount: 10000,
                    dueDate: "2026-10-20",
                }),
            ],
        });
        renderAt("/movimientos/lider");

        const part = screen.getByRole("group", { name: "Parte 1" });
        expect(within(part).getByLabelText("Persona")).toHaveValue("ana");
        expect(within(part).getByLabelText("Monto (CLP)")).toHaveValue("10.000");
        expect(within(part).getByLabelText(/^Fecha límite/)).toHaveValue("20/10/2026");
    });

    it("offers no part of money coming in", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        await events.selectOptions(screen.getByLabelText("Categoría"), "sueldo");

        expect(
            screen.queryByRole("button", { name: "Adjudicar a alguien" }),
        ).not.toBeInTheDocument();
    });

    it("warns that deleting takes the adjudicated debts along", async () => {
        const events = userEvent.setup();
        useDebts.setState({
            debts: [aDebt("lider-ana", { direction: "RECEIVABLE", originId: "lider-0" })],
        });
        renderAt("/movimientos/lider");

        await events.click(screen.getByRole("button", { name: "Eliminar transacción" }));

        expect(screen.getByText(/Se elimina la deuda adjudicada desde ella/)).toBeInTheDocument();
    });
});

describe("paying a shared occurrence", () => {
    it("starts from the splits, a percentage following what is actually paid", async () => {
        const events = userEvent.setup();
        useContacts.setState({ contacts: [ana] });
        useRecurring.setState({
            splits: [
                {
                    ...stamps,
                    id: "arriendo-ana",
                    userId: "user-1",
                    recurringTransactionId: "arriendo",
                    installmentPurchaseId: null,
                    contactId: "ana",
                    mode: "PERCENT",
                    value: 50,
                },
            ],
        });
        renderAt("/movimientos/nueva?instancia=arriendo-2026-10-05");

        const part = screen.getByRole("group", { name: "Parte 1" });
        expect(within(part).getByLabelText("Persona")).toHaveValue("ana");
        expect(within(part).getByLabelText("Porcentaje")).toHaveValue("50");
        // Due when the occurrence is, moved to the 3rd, as the person's part of it.
        expect(within(part).getByLabelText(/^Fecha límite/)).toHaveValue("03/10/2026");

        const amount = screen.getByLabelText("Monto (CLP)");
        await events.clear(amount);
        await events.type(amount, "400000");
        await events.click(screen.getByRole("button", { name: "Registrar pago" }));

        expect(actions.pay).toHaveBeenCalledWith(
            "arriendo-2026-10-05",
            expect.objectContaining({
                items: [
                    expect.objectContaining({
                        shares: [
                            {
                                id: undefined,
                                contactId: "ana",
                                amount: 200000,
                                dueDate: "2026-10-03",
                            },
                        ],
                    }),
                ],
            }),
        );
    });
});

describe("paying a debt", () => {
    let payDebt: Mock;

    beforeEach(() => {
        payDebt = vi.fn().mockResolvedValue(undefined);
        useContacts.setState({ contacts: [ana] });
        useDebts.setState({
            debts: [
                aDebt("almuerzo", { paidAmount: 5000, status: "PARTIALLY_PAID" }),
                aDebt("prestamo", { direction: "RECEIVABLE", name: "Préstamo" }),
                aDebt("pagada", { paidAmount: 20000, status: "PAID" }),
            ],
            pay: payDebt,
        });
    });

    it("starts from what is left, in the debt's currency, from any active account", () => {
        renderAt("/movimientos/nueva?deuda=almuerzo");

        expect(screen.getByRole("heading", { name: "Pagar deuda" })).toBeInTheDocument();
        expect(screen.getByText(/Pago de la deuda/)).toHaveTextContent("debes $15.000");
        expect(screen.getByLabelText("Nombre")).toHaveValue("Almuerzo");
        expect(screen.getByLabelText("Categoría")).toHaveValue("super");
        expect(screen.getByLabelText("Monto (CLP)")).toHaveValue("15.000");
        expect(screen.getByText("Sale de la cuenta: es un pago de la deuda.")).toBeInTheDocument();
        const accounts = within(screen.getByLabelText("Cuenta"))
            .getAllByRole("option")
            .map((option) => option.textContent);
        expect(accounts).toEqual(["Cuenta RUT", "Dólares"]);
    });

    it("adjudicates part of what is paid to someone else, as with any expense", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva?deuda=almuerzo");

        await events.click(screen.getByRole("button", { name: "Adjudicar a alguien" }));
        const part = screen.getByRole("group", { name: "Parte 1" });
        await events.selectOptions(within(part).getByLabelText("Persona"), "ana");
        await events.type(within(part).getByLabelText("Monto (CLP)"), "5000");
        await events.click(screen.getByRole("button", { name: "Registrar pago" }));

        expect(payDebt).toHaveBeenCalledWith(
            "almuerzo",
            expect.objectContaining({
                items: [
                    expect.objectContaining({
                        amount: -15000,
                        shares: [{ id: undefined, contactId: "ana", amount: 5000, dueDate: null }],
                    }),
                ],
            }),
        );
    });

    it("offers no part of a collected debt", () => {
        renderAt("/movimientos/nueva?deuda=prestamo");

        expect(
            screen.queryByRole("button", { name: "Adjudicar a alguien" }),
        ).not.toBeInTheDocument();
    });

    it("pays a debt in dollars from a peso account, saying what reached the account", async () => {
        // USD 50 owed, paid from the Cuenta RUT as $47.500 (RF11).
        useDebts.setState({
            debts: [
                aDebt("libro", { name: "Libro", currency: "USD", amount: 50, exchangeRate: 900 }),
            ],
        });
        const events = userEvent.setup();
        renderAt("/movimientos/nueva?deuda=libro");

        expect(screen.getByLabelText(/Moneda/)).toHaveValue("USD");
        expect(screen.getByLabelText(/Moneda/)).toHaveAttribute("readonly");
        expect(screen.getByLabelText("Monto (USD)")).toHaveValue("50");
        await events.type(screen.getByLabelText(/Cargado a la cuenta \(CLP\)/), "47500");
        expect(screen.queryByLabelText(/Tipo de cambio/)).not.toBeInTheDocument();
        await events.click(screen.getByRole("button", { name: "Registrar pago" }));

        expect(payDebt).toHaveBeenCalledWith(
            "libro",
            expect.objectContaining({
                accountId: "rut",
                accountRate: 950,
                items: [
                    expect.objectContaining({ currency: "USD", amount: -50, exchangeRate: 950 }),
                ],
            }),
        );
    });

    it("keeps paying in the debt's currency when the account changes", async () => {
        useDebts.setState({
            debts: [
                aDebt("libro", { name: "Libro", currency: "USD", amount: 50, exchangeRate: 900 }),
            ],
        });
        const events = userEvent.setup();
        renderAt("/movimientos/nueva?deuda=libro");

        await events.selectOptions(screen.getByLabelText("Cuenta"), "dollars");

        expect(screen.getByLabelText(/Moneda/)).toHaveValue("USD");
        expect(screen.queryByLabelText(/Cargado a la cuenta/)).not.toBeInTheDocument();
        // No rate typed for dollars yet, so the debt's own stands in.
        expect(screen.getByLabelText(/Tipo de cambio/)).toHaveValue("900");
    });

    it("collects a debt owed to the user as money coming in", () => {
        renderAt("/movimientos/nueva?deuda=prestamo");

        expect(screen.getByRole("heading", { name: "Cobrar deuda" })).toBeInTheDocument();
        expect(screen.getByText(/Cobro de la deuda/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Registrar cobro" })).toBeInTheDocument();
        expect(screen.getByText("Entra a la cuenta: es un cobro de la deuda.")).toBeInTheDocument();
    });

    it("pays it through the debt and goes back to it", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva?deuda=almuerzo");

        await events.click(screen.getByRole("button", { name: "Registrar pago" }));

        expect(payDebt).toHaveBeenCalledWith(
            "almuerzo",
            expect.objectContaining({
                items: [expect.objectContaining({ typeId: "super", amount: -15000 })],
            }),
        );
        expect(actions.create).not.toHaveBeenCalled();
        expect(await screen.findByText("Ficha de la deuda")).toBeInTheDocument();
    });

    it("does not pay a debt that is no longer owed", () => {
        renderAt("/movimientos/nueva?deuda=pagada");

        expect(screen.getByText(/Esa deuda ya no está pendiente/)).toBeInTheDocument();
        expect(screen.queryByLabelText("Monto (CLP)")).not.toBeInTheDocument();
    });

    it("edits a payment as part of its debt: the way is fixed, and saving or deleting goes back to the debt", async () => {
        const events = userEvent.setup();
        useTransactions.setState({
            transactions: [
                ...useTransactions.getState().transactions,
                aTransaction("abono", "Almuerzo", [["Almuerzo", "super", 1, -5000]], {
                    paidDebtId: "almuerzo",
                }),
            ],
        });
        renderAt("/movimientos/abono");

        expect(screen.getByRole("heading", { name: "Editar pago" })).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Volver" })).toHaveAttribute(
            "href",
            "/deudas/almuerzo",
        );
        expect(screen.queryByRole("radio", { name: "Entra a la cuenta" })).not.toBeInTheDocument();
        expect(screen.getByText("Sale de la cuenta: es un pago de la deuda.")).toBeInTheDocument();

        await events.clear(screen.getByLabelText("Monto (CLP)"));
        await events.type(screen.getByLabelText("Monto (CLP)"), "6000");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(actions.update).toHaveBeenCalledWith(
            "abono",
            expect.objectContaining({ items: [expect.objectContaining({ amount: -6000 })] }),
        );
        expect(await screen.findByText("Ficha de la deuda")).toBeInTheDocument();
    });

    it("goes back to the debt after deleting one of its payments", async () => {
        const events = userEvent.setup();
        useTransactions.setState({
            transactions: [
                ...useTransactions.getState().transactions,
                aTransaction("abono", "Almuerzo", [["Almuerzo", "super", 1, -5000]], {
                    paidDebtId: "almuerzo",
                }),
            ],
        });
        renderAt("/movimientos/abono");

        await events.click(screen.getByRole("button", { name: "Eliminar transacción" }));
        await events.click(screen.getByRole("button", { name: "Eliminar" }));

        expect(actions.remove).toHaveBeenCalledWith("abono");
        expect(await screen.findByText("Ficha de la deuda")).toBeInTheDocument();
    });

    it("does not pay a debt shared with the user before they accept it", () => {
        useDebts.setState({
            debts: [
                aDebt("cena", {
                    name: "Cena",
                    createdByUserId: "user-ana",
                    sharedId: "ana-cena",
                    approvalStatus: "PENDING",
                }),
            ],
        });
        renderAt("/movimientos/nueva?deuda=cena");

        expect(screen.getByText(/Acepta esa deuda antes de registrarle pagos/)).toBeInTheDocument();
        expect(screen.queryByLabelText("Monto (CLP)")).not.toBeInTheDocument();
    });
});

describe("arriving by a link", () => {
    it("keeps what was typed while the stores reload under the form", async () => {
        // The accounts were read before, as when coming from another screen,
        // and the editor reloads them for real on mount.
        await db.users.put(user);
        await db.accounts.bulkPut([rut, dollars, closed]);
        let reload: Promise<void> | undefined;
        useAccounts.setState({
            userId: "user-1",
            load: () => (reload = initialAccounts.load()),
        });
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        // Typed right away, before the reload ends.
        await events.type(screen.getByLabelText("Nombre"), "Líder");
        await act(() => reload);

        expect(screen.getByLabelText("Nombre")).toHaveValue("Líder");
    });
});
