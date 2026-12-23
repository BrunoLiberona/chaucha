import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import StatementCards from "./StatementCards";
import StatementDetail from "./StatementDetail";
import Statements from "./Statements";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, CreditStatement, TransactionType, Transfer, User } from "../types";

/**
 * RF2 and RF6 on screen: every card with its last two statements not paid,
 * a card's statements with what each billed and where it stands, and one
 * statement with its payment, its dates, its movements, their filters, its
 * weekly set-asides and its cuotas set aside apart.
 */

const initialAccounts = useAccounts.getState();
const initialTransactions = useTransactions.getState();
const initialStatements = useStatements.getState();
const initialRecurring = useRecurring.getState();
const initialInstallments = useInstallments.getState();
const initialTypes = useTransactionTypes.getState();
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
        setAsideAccountId: null,
        countsInSurplus: false,
        capitalFactor: 0,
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
 * An expense category.
 */
function aType(id: string, name: string): TransactionType {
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
    typeId = "otros",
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
        fromSavings: false,
        items: [
            {
                ...stamps,
                id: `${id}-0`,
                userId: "user-1",
                transactionId: id,
                typeId,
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
    setAsideAccountId: null,
    countsInSurplus: false,
    capitalFactor: 0,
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
    setAsideCardId: null,
    setAsideFrom: null,
    setAsideTo: null,
};

let update: Mock;

beforeEach(() => {
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [aType("otros", "Otros"), aType("comida", "Comida")],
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
                <Route path="/facturaciones" element={<StatementCards />} />
                <Route path="/cuentas/:id/facturaciones" element={<Statements />} />
                <Route path="/facturaciones/:id" element={<StatementDetail />} />
            </Routes>
        </MemoryRouter>,
    );
}

/**
 * The movements of September paid whole by the transfer.
 */
function septemberPaid(): void {
    useTransactions.setState({
        transactions: [
            aTransaction("zapatos", "visa", "2026-09-01", -80000),
            aTransaction("libro", "visa", "2026-10-01", -15000),
            aTransaction("abono-rut", "rut", "2026-09-30", -80000, "abono"),
            aTransaction("abono-visa", "visa", "2026-09-30", 80000, "abono"),
        ],
    });
}

describe("every card's statements", () => {
    it("shows each card's last two statements not paid, oldest first, leading to each", () => {
        // A statement before September, paid in full, stays out.
        useStatements.setState({
            statements: [
                aStatement("ago", "2026-07-23", "2026-08-22", "2026-09-05"),
                september,
                october,
            ],
        });
        renderAt("/facturaciones");

        const card = screen.getByRole("region", { name: "Visa" });
        const [due, open] = within(card).getAllByRole("link", { name: /\d{2}\/\d{2}\/\d{4} al/ });
        // September closed half paid, and its due date is already behind.
        expect(due).toHaveAttribute("href", "/facturaciones/sep");
        expect(due).toHaveTextContent("Venció el 05/10/2026");
        expect(due).toHaveTextContent("faltan $50.000");
        expect(due).toHaveTextContent("Pagado$30.000");
        expect(open).toHaveAttribute("href", "/facturaciones/oct");
        expect(open).toHaveTextContent("23/09/2026 al 22/10/2026");
        expect(open).toHaveTextContent("Abierta");
        expect(open).toHaveTextContent("Gastado$15.000");
        expect(within(card).getByRole("link", { name: "Ver todas" })).toHaveAttribute(
            "href",
            "/cuentas/visa/facturaciones",
        );
        expect(screen.queryByRole("region", { name: "Cuenta RUT" })).not.toBeInTheDocument();
    });

    it("shows only the open period once every closed one is paid", () => {
        septemberPaid();
        renderAt("/facturaciones");

        const card = screen.getByRole("region", { name: "Visa" });
        const [open, ...rest] = within(card).getAllByRole("link", {
            name: /\d{2}\/\d{2}\/\d{4} al/,
        });
        expect(rest).toEqual([]);
        expect(open).toHaveAttribute("href", "/facturaciones/oct");
        expect(open).toHaveTextContent("Vence el 05/11/2026");
        expect(open).toHaveTextContent("$15.000");
    });

    it("adds what was set aside for each, once the card has a set-aside account", () => {
        const mp = anAccount("mp", "MercadoPago");
        useAccounts.setState({ accounts: [rut, mp, { ...visa, setAsideAccountId: "mp" }] });
        useTransactions.setState({
            transactions: [
                ...useTransactions.getState().transactions,
                aTransaction("apartado-rut", "rut", "2026-10-01", -12000, "apartado"),
                aTransaction("apartado-mp", "mp", "2026-10-01", 12000, "apartado"),
            ],
        });
        useStatements.setState({
            setAsides: [
                {
                    ...payment,
                    id: "apartado",
                    toAccountId: "mp",
                    statementId: null,
                    setAsideCardId: "visa",
                    setAsideFrom: "2026-09-28",
                    setAsideTo: "2026-10-04",
                },
            ],
        });
        renderAt("/facturaciones");

        expect(screen.getByRole("link", { name: /23\/09\/2026 al/ })).toHaveTextContent(
            "Abonado$12.000",
        );
        expect(screen.getByRole("link", { name: /23\/08\/2026 al/ })).toHaveTextContent(
            "Abonado$0",
        );
    });

    it("opens on the card asked for, as an account or a statement leads to it", () => {
        const scrollTo = vi.spyOn(window, "scrollTo");
        const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");

        // Below the fold, it scrolls to the card.
        box.mockReturnValue({ top: 900, bottom: 1200 } as DOMRect);
        renderAt("/facturaciones?tarjeta=visa");
        expect(scrollTo).toHaveBeenLastCalledWith(0, 884);
        cleanup();

        // Already in full view, it stays put.
        scrollTo.mockClear();
        box.mockReturnValue({ top: 100, bottom: 400 } as DOMRect);
        renderAt("/facturaciones?tarjeta=visa");
        expect(scrollTo).not.toHaveBeenCalled();
        vi.restoreAllMocks();
    });

    it("asks for the closing day of a card that has none", () => {
        useAccounts.setState({ accounts: [rut, { ...visa, statementClosingDay: null }] });
        useStatements.setState({ statements: [], payments: [] });

        renderAt("/facturaciones");

        const card = screen.getByRole("region", { name: "Visa" });
        expect(card).toHaveTextContent(/Indica el día de facturación/);
        expect(within(card).getByRole("link", { name: "Editar la tarjeta" })).toHaveAttribute(
            "href",
            "/cuentas/visa",
        );
    });

    it("leads to registering a card when there is none", () => {
        useAccounts.setState({ accounts: [rut] });
        useStatements.setState({ statements: [], payments: [] });

        renderAt("/facturaciones");

        expect(screen.getByText("Todavía no tienes tarjetas de crédito.")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Nueva cuenta" })).toHaveAttribute(
            "href",
            "/cuentas/nueva",
        );
    });
});

describe("a card's statements", () => {
    it("folds the paid ones away, so what is left to pay comes first", () => {
        septemberPaid();
        renderAt("/cuentas/visa/facturaciones");

        const paid = screen.getByText("Pagadas (1)").closest("details");
        if (!paid) throw new Error("No folded statements");
        expect(paid).not.toHaveAttribute("open");
        expect(
            within(paid).getByRole("link", { name: /23\/08\/2026 al 22\/09\/2026/ }),
        ).toBeInTheDocument();
        expect(
            within(paid).queryByRole("link", { name: /23\/09\/2026 al 22\/10\/2026/ }),
        ).not.toBeInTheDocument();
    });

    it("shows no fold while nothing is paid", () => {
        renderAt("/cuentas/visa/facturaciones");

        expect(screen.queryByText(/Pagadas/)).not.toBeInTheDocument();
    });

    it("goes back to every card's statements, on this card", () => {
        renderAt("/cuentas/visa/facturaciones");

        expect(screen.getByRole("link", { name: "Volver" })).toHaveAttribute(
            "href",
            "/facturaciones?tarjeta=visa",
        );
    });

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
    it("goes back to every card's statements, on its card, when not opened from the card's list", () => {
        renderAt("/facturaciones/sep");

        expect(screen.getByRole("link", { name: "Volver" })).toHaveAttribute(
            "href",
            "/facturaciones?tarjeta=visa",
        );
    });

    it("goes back to the card's list when opened from it", async () => {
        const events = userEvent.setup();
        renderAt("/cuentas/visa/facturaciones");

        await events.click(screen.getByRole("link", { name: /23\/08\/2026 al 22\/09\/2026/ }));

        expect(screen.getByRole("link", { name: "Volver" })).toHaveAttribute(
            "href",
            "/cuentas/visa/facturaciones",
        );
    });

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

    it("asks nothing more when less than 10 is left, which the bank forgives (decision 133)", () => {
        useTransactions.setState({
            transactions: [
                aTransaction("zapatos", "visa", "2026-09-01", -80007),
                aTransaction("abono-rut", "rut", "2026-09-30", -80000, "abono"),
                aTransaction("abono-visa", "visa", "2026-09-30", 80000, "abono"),
            ],
        });
        renderAt("/facturaciones/sep");

        expect(screen.getByText("Facturado").nextSibling).toHaveTextContent("$80.007");
        expect(screen.queryByText("Falta pagar")).not.toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "Pagar" })).not.toBeInTheDocument();
    });

    it("never bills what the card owed when registered (decision 132)", () => {
        const owing = { ...visa, initialBalance: -100000, createdAt: "2026-09-10T12:00:00.000Z" };
        useAccounts.setState({ accounts: [rut, owing] });
        renderAt("/facturaciones/sep");

        expect(screen.getByText("Facturado").nextSibling).toHaveTextContent("$80.000");
        expect(screen.getByText("Falta pagar").nextSibling).toHaveTextContent("$50.000");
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

    it("is not paid while a cuota it bills is still to confirm, since the bank charges it anyway", () => {
        septemberPaid();
        useInstallments.setState({
            purchases: [
                {
                    ...stamps,
                    id: "notebook",
                    userId: "user-1",
                    accountId: "visa",
                    typeId: "otros",
                    name: "Notebook",
                    currency: "CLP",
                    amount: 150000,
                    installments: 3,
                    priorInstallments: 0,
                    firstMonth: "2026-09",
                    purchaseDate: "2026-08-25",
                    cuotaAmount: 50000,
                },
            ],
            cuotas: [
                {
                    ...stamps,
                    id: "cuota-1",
                    userId: "user-1",
                    recurringTransactionId: null,
                    savingScheduleId: null,
                    installmentPurchaseId: "notebook",
                    scheduledDate: "2026-09-01",
                    date: "2026-10-05",
                    amount: 50000,
                    exchangeRate: 1,
                    baseAmount: 50000,
                    status: "PENDING",
                    edited: false,
                },
            ],
        });

        // The statement itself asks for the cuota.
        renderAt("/facturaciones/sep");
        expect(screen.getByText(/Pagada en parte/)).toBeInTheDocument();
        expect(screen.getByText("Falta pagar").nextSibling).toHaveTextContent("$50.000");
        expect(screen.getByRole("link", { name: "Pagar" })).toBeInTheDocument();
        cleanup();

        // The card's list keeps it out of the paid ones.
        renderAt("/cuentas/visa/facturaciones");
        expect(screen.queryByText(/^Pagadas/)).not.toBeInTheDocument();
        expect(screen.getByText("faltan $50.000")).toBeInTheDocument();
        cleanup();

        // And every card's statements still show it as due.
        renderAt("/facturaciones");
        expect(screen.getByText("faltan $50.000")).toBeInTheDocument();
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

    it("shows a few movements first, and the rest when asked", async () => {
        useTransactions.setState({
            transactions: Array.from({ length: 7 }, (_, index) =>
                aTransaction(
                    `compra-${String(index + 1)}`,
                    "visa",
                    `2026-09-0${String(index + 1)}`,
                    -1000,
                ),
            ),
        });
        const events = userEvent.setup();
        renderAt("/facturaciones/sep");
        const movements = screen.getByRole("heading", { name: "Movimientos" }).parentElement;
        if (!movements) throw new Error("No movements card");

        expect(within(movements).getAllByRole("link", { name: /compra-/ })).toHaveLength(5);
        await events.click(
            within(movements).getByRole("button", { name: "Ver los 7 movimientos" }),
        );
        expect(within(movements).getAllByRole("link", { name: /compra-/ })).toHaveLength(7);
        await events.click(within(movements).getByRole("button", { name: "Ver menos" }));
        expect(within(movements).getAllByRole("link", { name: /compra-/ })).toHaveLength(5);
    });

    it("filters its movements by name, category and days within the period", async () => {
        useTransactions.setState({
            transactions: [
                aTransaction("almuerzo", "visa", "2026-09-15", -8000, null, "comida"),
                aTransaction("zapatos", "visa", "2026-09-01", -80000),
            ],
        });
        const events = userEvent.setup();
        renderAt("/facturaciones/sep");
        const found = screen.getByRole("heading", { name: "Movimientos" }).parentElement;
        if (!found) throw new Error("No movements card");
        const movements: HTMLElement = found;

        /**
         * The names of the movements listed.
         */
        function listed(): string[] {
            return within(movements)
                .queryAllByRole("link", { name: /\d{2}\/\d{2}\/\d{4}/ })
                .map((link) => link.textContent.split(/\d/)[0]);
        }
        expect(listed()).toEqual(["almuerzo", "zapatos"]);

        await events.type(screen.getByLabelText("Nombre"), "ZAP");
        expect(listed()).toEqual(["zapatos"]);
        await events.clear(screen.getByLabelText("Nombre"));

        await events.selectOptions(screen.getByLabelText("Categoría"), "comida");
        expect(listed()).toEqual(["almuerzo"]);
        await events.selectOptions(screen.getByLabelText("Categoría"), "");

        await events.type(screen.getByLabelText("Desde"), "10092026");
        expect(listed()).toEqual(["almuerzo"]);
        expect(within(movements).getByRole("link", { name: "Ver en movimientos" })).toHaveAttribute(
            "href",
            "/movimientos?desde=2026-09-10&facturacion=sep",
        );

        await events.type(screen.getByLabelText("Hasta"), "12092026");
        expect(listed()).toEqual([]);
        expect(movements).toHaveTextContent("Ningún movimiento coincide con los filtros.");
    });

    it("asks for a set-aside account before splitting it into weeks", () => {
        renderAt("/facturaciones/sep");

        const weeks = screen.getByRole("heading", { name: "Abonos por semana" }).parentElement;
        if (!weeks) throw new Error("No weeks card");
        expect(weeks).toHaveTextContent(/Indica la cuenta de apartado/);
        expect(within(weeks).getByRole("link", { name: "Editar la tarjeta" })).toHaveAttribute(
            "href",
            "/cuentas/visa",
        );
    });
});

describe("one statement's weekly set-asides (decision 126)", () => {
    const mp = anAccount("mp", "MercadoPago");
    const setAside: Transfer = {
        ...payment,
        id: "apartado",
        fromAccountId: "rut",
        toAccountId: "mp",
        timestamp: "2026-09-02T15:00:00.000Z",
        statementId: null,
        setAsideCardId: "visa",
        setAsideFrom: "2026-09-01",
        setAsideTo: "2026-09-06",
    };

    beforeEach(() => {
        useAccounts.setState({ accounts: [rut, mp, { ...visa, setAsideAccountId: "mp" }] });
    });

    /**
     * The row of the week with these days.
     */
    function week(days: string): HTMLElement {
        const row = screen.getByText(days).closest("li");
        if (!row) throw new Error(`No week ${days}`);
        return row;
    }

    it("splits it into weeks from Monday to Sunday, each with what it spent", () => {
        renderAt("/facturaciones/sep");

        const weeks = screen.getByRole("heading", { name: "Abonos por semana" }).parentElement;
        if (!weeks) throw new Error("No weeks card");
        expect(weeks).toHaveTextContent("MercadoPago");
        expect(within(weeks).getAllByRole("listitem")).toHaveLength(7);
        const zapatos = week("01/09/2026 al 06/09/2026");
        expect(zapatos).toHaveTextContent("Gastado $80.000");
        expect(zapatos).toHaveTextContent("Falta abonar $80.000");
        expect(within(zapatos).getByRole("link", { name: "Abonar" })).toHaveAttribute(
            "href",
            "/movimientos/traspasos/nuevo?apartado=sep&semana=2026-09-01",
        );
        expect(week("23/08/2026 al 23/08/2026")).toHaveTextContent("Sin gastos");
    });

    it("shows what was set aside, and what changed since, leading to the set-aside and to another", () => {
        useTransactions.setState({
            transactions: [
                ...useTransactions.getState().transactions,
                aTransaction("apartado-rut", "rut", "2026-09-02", -50000, "apartado"),
                aTransaction("apartado-mp", "mp", "2026-09-02", 50000, "apartado"),
            ],
        });
        useStatements.setState({ setAsides: [setAside] });
        renderAt("/facturaciones/sep");

        const zapatos = week("01/09/2026 al 06/09/2026");
        expect(zapatos).toHaveTextContent("Abonado $50.000");
        expect(zapatos).toHaveTextContent("Faltan $30.000");
        expect(
            within(zapatos).getByRole("link", { name: /Abono del 02\/09\/2026/ }),
        ).toHaveAttribute("href", "/movimientos/traspasos/apartado");
        expect(within(zapatos).getByRole("link", { name: "Abonar la diferencia" })).toHaveAttribute(
            "href",
            "/movimientos/traspasos/nuevo?apartado=sep&semana=2026-09-01",
        );
    });

    it("tells a week set aside in full apart from one with more than it spent", () => {
        useTransactions.setState({
            transactions: [
                ...useTransactions.getState().transactions,
                aTransaction("apartado-rut", "rut", "2026-09-02", -90000, "apartado"),
                aTransaction("apartado-mp", "mp", "2026-09-02", 90000, "apartado"),
            ],
        });
        useStatements.setState({ setAsides: [setAside] });
        renderAt("/facturaciones/sep");

        expect(week("01/09/2026 al 06/09/2026")).toHaveTextContent("Sobran $10.000");
        expect(screen.queryByRole("link", { name: /Abonar/ })).not.toBeInTheDocument();
    });

    it("shows only the weeks that already started, marking the one under way", () => {
        renderAt("/facturaciones/oct");

        // Today is Saturday 10 October.
        expect(week("05/10/2026 al 11/10/2026")).toHaveTextContent("En curso");
        expect(week("28/09/2026 al 30/09/2026")).not.toHaveTextContent("En curso");
        expect(screen.queryByText("12/10/2026 al 18/10/2026")).not.toBeInTheDocument();
    });

    it("sums up what the weeks spent against what was set aside", () => {
        useTransactions.setState({
            transactions: [
                ...useTransactions.getState().transactions,
                aTransaction("apartado-rut", "rut", "2026-09-02", -50000, "apartado"),
                aTransaction("apartado-mp", "mp", "2026-09-02", 50000, "apartado"),
            ],
        });
        useStatements.setState({ setAsides: [setAside] });
        renderAt("/facturaciones/sep");

        const weeks = screen.getByRole("heading", { name: "Abonos por semana" }).parentElement;
        if (!weeks) throw new Error("No weeks card");
        expect(weeks).toHaveTextContent("Abonado $50.000 de $80.000");
        expect(weeks).toHaveTextContent("Falta $30.000");
    });

    it("sets the cuotas aside in a box of their own, out of the week of the closing (decision 128)", () => {
        // One cuota confirmed on the closing and another still to confirm.
        const cuota = {
            ...stamps,
            userId: "user-1",
            recurringTransactionId: null,
            savingScheduleId: null,
            installmentPurchaseId: "tele",
            scheduledDate: "2026-09-01",
            date: "2026-09-22",
            exchangeRate: 1,
            edited: false,
        };
        useInstallments.setState({
            purchases: [
                {
                    ...stamps,
                    id: "tele",
                    userId: "user-1",
                    accountId: "visa",
                    typeId: "otros",
                    name: "Televisor",
                    currency: "CLP",
                    amount: 300000,
                    installments: 6,
                    priorInstallments: 0,
                    firstMonth: "2026-09",
                    purchaseDate: "2026-08-15",
                    cuotaAmount: null,
                },
            ],
            cuotas: [
                { ...cuota, id: "cuota-1", amount: 50000, baseAmount: 50000, status: "PAID" },
                {
                    ...cuota,
                    id: "cuota-2",
                    amount: 20000,
                    baseAmount: 20000,
                    status: "PENDING",
                },
            ],
        });
        useTransactions.setState({
            transactions: [
                ...useTransactions.getState().transactions,
                {
                    ...aTransaction("cuota", "visa", "2026-09-22", -50000),
                    scheduledOccurrenceId: "cuota-1",
                },
            ],
        });
        renderAt("/facturaciones/sep");

        expect(week("21/09/2026 al 22/09/2026")).toHaveTextContent("Sin gastos");
        const box = screen.getByRole("heading", { name: "Abono de las cuotas" }).parentElement;
        if (!box) throw new Error("No cuotas box");
        expect(box).toHaveTextContent("2 cuotas · 1 por confirmar");
        expect(box).toHaveTextContent("Falta abonar $70.000");
        expect(within(box).getByRole("link", { name: "Abonar" })).toHaveAttribute(
            "href",
            "/movimientos/traspasos/nuevo?apartado=sep&semana=cuotas",
        );
    });

    it("shows no cuotas box for a statement without cuotas", () => {
        renderAt("/facturaciones/sep");

        expect(
            screen.queryByRole("heading", { name: "Abono de las cuotas" }),
        ).not.toBeInTheDocument();
    });
});

describe("one statement's dates", () => {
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
