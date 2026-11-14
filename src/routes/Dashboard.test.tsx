import type { JSX } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Link, MemoryRouter, Route, Routes } from "react-router-dom";
import Dashboard from "./Dashboard";
import { backTo } from "../lib/listSearch";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useNotifications } from "../stores/notifications";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    BudgetRule,
    Debt,
    RecurringTransaction,
    ScheduledOccurrence,
    TransactionType,
    User,
} from "../types";

/**
 * RF6 on screen: the month's budget against its spending, each category with
 * its own figures and the exceeded ones marked, and a way into its movements.
 * RF7 fills what is committed and the income still expected.
 */

const initialAccounts = useAccounts.getState();
const initialTransactions = useTransactions.getState();
const initialTypes = useTransactionTypes.getState();
const initialSession = useSession.getState();
const initialRecurring = useRecurring.getState();
const initialInstallments = useInstallments.getState();
const initialDebts = useDebts.getState();
const initialSavings = useSavings.getState();
const initialNotifications = useNotifications.getState();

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

/**
 * A constant budget in force from January.
 */
function aRule(typeId: string, amount: number): BudgetRule {
    return { ...stamps, id: `rule-${typeId}`, typeId, validFrom: "2026-01", amount };
}

/**
 * A CLP transaction with a single item, signed from the account's side.
 */
function aTransaction(
    id: string,
    timestamp: string,
    typeId: string,
    amount: number,
): TransactionWithItems {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "rut",
        accountRate: null,
        name: id,
        timestamp,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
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

/**
 * A monthly CLP recurrence in a category.
 */
function aRecurrence(id: string, typeId: string, amount: number): RecurringTransaction {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "rut",
        typeId,
        name: id,
        currency: "CLP",
        amount,
        recurrence: "MONTHLY",
        startDate: "2026-10-01",
        endDate: null,
        totalRepetitions: null,
        referenceRate: null,
        status: "ACTIVE",
        isInstallment: false,
    };
}

/**
 * A pending occurrence of a recurrence due on a day.
 */
function anOccurrence(recurring: RecurringTransaction, date: string): ScheduledOccurrence {
    return {
        ...stamps,
        id: `${recurring.id}-${date}`,
        userId: "user-1",
        recurringTransactionId: recurring.id,
        savingScheduleId: null,
        installmentPurchaseId: null,
        scheduledDate: date,
        date,
        amount: recurring.amount,
        exchangeRate: 1,
        baseAmount: recurring.amount,
        status: "PENDING",
        edited: false,
    };
}

// Noon in Santiago.
const october = "2026-10-05T15:00:00.000Z";

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-10T15:00:00.000Z"));

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [
            aType("mercaderia", "Mercadería", { icon: "🛒" }),
            aType("super", "Supermercado", { parentId: "mercaderia" }),
            aType("feria", "Feria", { parentId: "mercaderia" }),
            aType("salud", "Salud", { icon: "💊" }),
            aType("sueldo", "Sueldo", { kind: "INCOME" }),
        ],
        rules: [aRule("super", 200000), aRule("feria", 50000)],
        monthBudgets: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [
            aTransaction("lider", october, "super", -120000),
            aTransaction("feria", october, "feria", -60000),
            aTransaction("farmacia", october, "salud", -30000),
            aTransaction("sueldo", october, "sueldo", 900000),
            aTransaction("septiembre", "2026-09-05T15:00:00.000Z", "super", -80000),
        ],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useDebts.setState(initialDebts, true);
    useDebts.setState({ status: "ready", debts: [], load: vi.fn().mockResolvedValue(undefined) });
    useSavings.setState(initialSavings, true);
    useSavings.setState({
        status: "ready",
        savings: [],
        occurrences: [],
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
    useNotifications.setState(initialNotifications, true);
    useNotifications.setState({ load: vi.fn().mockResolvedValue(undefined) });
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Renders the summary at a path, inside the router its links need.
 */
function renderAt(path = "/dashboard"): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Dashboard />
        </MemoryRouter>,
    );
}

/**
 * A "Volver" link of another screen, as each of them builds it when it shows.
 */
function BackToDashboard(): JSX.Element {
    return <Link to={backTo("/dashboard")}>Volver</Link>;
}

/**
 * The value shown under a figure's label in the month's summary.
 */
function figure(label: string): string {
    const summary = screen.getByRole("region", { name: "Presupuesto del mes" });
    return within(summary).getByText(label).nextElementSibling?.textContent ?? "";
}

describe("the monthly summary", () => {
    it("opens on the current month where the user lives", () => {
        renderAt();

        expect(screen.getByText("octubre de 2026")).toBeInTheDocument();
    });

    it("weighs the month's budget against what was spent, and calls the income just income when nothing is pending", () => {
        renderAt();

        expect(figure("Presupuestado")).toBe("$250.000");
        expect(figure("Gastado")).toBe("$210.000");
        expect(figure("Comprometido")).toBe("$0");
        expect(figure("Disponible")).toBe("$40.000");
        expect(figure("Ingreso")).toBe("$900.000");
        expect(figure("Queda del ingreso")).toBe("$690.000");
    });

    it("spells out how what is available and what is left of the income come out", () => {
        renderAt();

        const summary = screen.getByRole("region", { name: "Presupuesto del mes" });
        expect(summary).toHaveTextContent("Presupuestado − gastado − comprometido");
        expect(summary).toHaveTextContent("Ingreso − gastado − comprometido");
    });

    it("explains what each figure is on asking, and hides it again", async () => {
        const events = userEvent.setup();
        renderAt();

        await events.click(screen.getByRole("button", { name: "Qué es Comprometido" }));
        expect(screen.getByRole("tooltip")).toHaveTextContent(/Lo que debes y vence este mes/);

        await events.keyboard("{Escape}");
        expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });

    it("takes what the accounts closed last month owing off what the income leaves", () => {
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
        // September's 80.000 left the account that far below zero.
        useAccounts.setState({ accounts: [rut] });
        renderAt();

        expect(figure("Sobregiro del mes anterior")).toBe("$80.000");
        expect(figure("Disponible")).toBe("$40.000");
        expect(figure("Queda del ingreso")).toBe("$610.000");
        expect(
            screen.getByText("Ingreso − gastado − comprometido − sobregiro"),
        ).toBeInTheDocument();
    });

    it("lists each category with its subcategories, marking the ones over budget", () => {
        renderAt();

        const mercaderia = screen.getByRole("link", { name: /Mercadería/ });
        expect(mercaderia).toHaveTextContent("$180.000 de $250.000");
        expect(mercaderia).not.toHaveTextContent("Excedida");

        const children = screen.getByRole("list", { name: "Subcategorías de Mercadería" });
        expect(within(children).getByRole("link", { name: /Feria/ })).toHaveTextContent(
            "$60.000 de $50.000",
        );

        const salud = screen.getByRole("link", { name: /Salud/ });
        expect(salud).toHaveTextContent("$30.000 · sin presupuesto");
        expect(salud).toHaveTextContent("Excedida por $30.000");
    });

    it("shows a shortfall with its minus in front", () => {
        useTransactionTypes.setState({ rules: [aRule("super", 100000)] });
        renderAt();

        expect(figure("Disponible")).toBe("-$110.000");
    });

    it("leaves income out of the categories", () => {
        renderAt();

        expect(screen.queryByRole("link", { name: /Sueldo/ })).not.toBeInTheDocument();
    });

    it("opens a category's movements of that month", () => {
        renderAt();

        expect(screen.getByRole("link", { name: /Mercadería/ })).toHaveAttribute(
            "href",
            "/movimientos?mes=2026-10&categoria=mercaderia",
        );
        expect(screen.getByRole("link", { name: /Feria/ })).toHaveAttribute(
            "href",
            "/movimientos?mes=2026-10&categoria=feria",
        );
    });

    it("leads to a category's budget on the month shown, where it is seen over or under", () => {
        renderAt();

        const row = screen.getByRole("link", { name: /Mercadería/ }).closest("li");
        if (!row) throw new Error("No row");
        expect(within(row).getByRole("link", { name: "Cambiar presupuesto" })).toHaveAttribute(
            "href",
            "/categorias/mercaderia?mes=2026-10",
        );
    });

    it("steps to another month, with its own figures", async () => {
        const events = userEvent.setup();
        renderAt();

        await events.click(screen.getByRole("button", { name: "Mes anterior" }));

        expect(screen.getByText("septiembre de 2026")).toBeInTheDocument();
        expect(figure("Gastado")).toBe("$80.000");
        expect(screen.queryByRole("link", { name: /Salud/ })).not.toBeInTheDocument();
    });

    it("comes back to the month the user was looking at, not the current one", async () => {
        const events = userEvent.setup();
        render(
            <MemoryRouter initialEntries={["/dashboard"]}>
                <Routes>
                    <Route path="/dashboard" element={<Dashboard />} />
                    <Route path="/movimientos" element={<BackToDashboard />} />
                </Routes>
            </MemoryRouter>,
        );

        await events.click(screen.getByRole("button", { name: "Mes anterior" }));
        await events.click(screen.getByRole("link", { name: /Mercadería/ }));
        await events.click(screen.getByRole("link", { name: "Volver" }));

        expect(screen.getByText("septiembre de 2026")).toBeInTheDocument();
    });

    it("says so when a month has neither budget nor spending", () => {
        useTransactionTypes.setState({ rules: [] });
        renderAt("/dashboard?mes=2026-11");

        expect(screen.getByText(/Este mes no tiene presupuesto ni gastos/)).toBeInTheDocument();
    });
});

describe("what is still to come", () => {
    beforeEach(() => {
        const isapre = aRecurrence("isapre", "salud", 80000);
        const bono = aRecurrence("bono", "sueldo", 200000);
        useRecurring.setState({
            recurring: [isapre, bono],
            occurrences: [
                anOccurrence(isapre, "2026-10-28"),
                anOccurrence(isapre, "2026-11-28"),
                anOccurrence(bono, "2026-10-30"),
            ],
        });
    });

    it("counts the month's pending occurrences as committed, and the pending income as expected", () => {
        renderAt();

        expect(figure("Comprometido")).toBe("$80.000");
        expect(figure("Disponible")).toBe("-$40.000");
        expect(figure("Ingreso esperado")).toBe("$1.100.000");
        expect(screen.getByText("$900.000 recibido, $200.000 por recibir")).toBeInTheDocument();
        expect(screen.getByText("Ingreso esperado − gastado − comprometido")).toBeInTheDocument();
        expect(figure("Queda del ingreso")).toBe("$810.000");
    });

    it("links what a category committed to its pending occurrences of the month", () => {
        renderAt();

        expect(screen.getByRole("link", { name: "$80.000 comprometido" })).toHaveAttribute(
            "href",
            "/recurrentes?desde=2026-10-01&hasta=2026-10-31&categoria=salud",
        );
        expect(screen.getByRole("link", { name: "Ver lo pendiente del mes" })).toHaveAttribute(
            "href",
            "/recurrentes?desde=2026-10-01&hasta=2026-10-31",
        );
    });

    it("links the cuotas of purchases in installments apart from the occurrences (RF13)", () => {
        useInstallments.setState({
            purchases: [
                {
                    ...stamps,
                    id: "lentes",
                    userId: "user-1",
                    accountId: "visa",
                    typeId: "salud",
                    name: "Lentes",
                    currency: "CLP",
                    amount: 90000,
                    installments: 3,
                    priorInstallments: 0,
                    firstMonth: "2026-10",
                    purchaseDate: "2026-09-25",
                    cuotaAmount: null,
                },
            ],
            cuotas: [
                {
                    ...anOccurrence(aRecurrence("lentes", "salud", 30000), "2026-10-22"),
                    id: "lentes-2026-10",
                    recurringTransactionId: null,
                    installmentPurchaseId: "lentes",
                    scheduledDate: "2026-10-01",
                },
            ],
        });
        renderAt();

        expect(figure("Comprometido")).toBe("$110.000");
        expect(screen.getByRole("link", { name: "$80.000 comprometido" })).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "$30.000 en cuotas" })).toHaveAttribute(
            "href",
            "/cuotas?mes=2026-10&categoria=salud",
        );
    });

    it("marks a category over budget once what it committed passes it", () => {
        useTransactionTypes.setState({ rules: [aRule("super", 200000), aRule("salud", 100000)] });
        renderAt();

        const salud = screen.getByRole("link", { name: /Salud/ });
        expect(salud).toHaveTextContent("$30.000 + $80.000 de $100.000");
        expect(salud).toHaveTextContent("Excedida por $10.000");
    });
});

describe("the month with debts", () => {
    /**
     * A CLP debt with Ana in Salud, open.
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
            typeId: "salud",
            name: id,
            currency: "CLP",
            amount: 25000,
            paidAmount: 0,
            exchangeRate: 1,
            baseAmount: 25000,
            paidBaseAmount: 0,
            status: "OPEN",
            approvalStatus: "AUTO",
            date: "2026-10-01",
            dueDate: "2026-10-20",
            paidAt: null,
            originId: null,
            originDebtId: null,
            lines: [],
            ...overrides,
        };
    }

    it("commits a payable debt due in the month, linked to the debts that make it up", () => {
        useDebts.setState({ debts: [aDebt("dentista")] });
        renderAt();

        expect(figure("Comprometido")).toBe("$25.000");
        expect(screen.getByRole("link", { name: "$25.000 en deudas por pagar" })).toHaveAttribute(
            "href",
            "/deudas?tipo=en-contra&fecha=limite&mes=2026-10&categoria=salud",
        );
    });

    it("takes what was adjudicated out of what was spent, and explains it", () => {
        useDebts.setState({
            debts: [
                aDebt("farmacia-ana", {
                    direction: "RECEIVABLE",
                    originId: "farmacia-0",
                    amount: 10000,
                    baseAmount: 10000,
                }),
            ],
        });
        renderAt();

        expect(figure("Gastado")).toBe("$200.000");
        expect(screen.getByText("Además pagaste $10.000 por otros")).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "$10.000 adjudicado a otros" })).toHaveAttribute(
            "href",
            "/deudas?tipo=a-favor&estado=todas&origen=2026-10&categoria=salud",
        );
    });

    it("shows apart what is left to collect of the adjudicated, which payments bring down", () => {
        useDebts.setState({
            debts: [
                aDebt("farmacia-ana", {
                    direction: "RECEIVABLE",
                    originId: "farmacia-0",
                    amount: 10000,
                    baseAmount: 10000,
                    paidAmount: 4000,
                    paidBaseAmount: 4000,
                    status: "PARTIALLY_PAID",
                }),
            ],
        });
        renderAt();

        expect(
            screen.getByRole("link", { name: "$10.000 adjudicado a otros" }),
        ).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "$6.000 por cobrar" })).toHaveAttribute(
            "href",
            "/deudas?tipo=a-favor&origen=2026-10&categoria=salud",
        );
    });

    it("stops showing anything to collect once the adjudicated is collected", () => {
        useDebts.setState({
            debts: [
                aDebt("farmacia-ana", {
                    direction: "RECEIVABLE",
                    originId: "farmacia-0",
                    amount: 10000,
                    baseAmount: 10000,
                    paidAmount: 10000,
                    paidBaseAmount: 10000,
                    status: "PAID",
                }),
            ],
        });
        renderAt();

        expect(
            screen.getByRole("link", { name: "$10.000 adjudicado a otros" }),
        ).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: /por cobrar/ })).not.toBeInTheDocument();
    });

    it("counts in what left the pocket what was paid for others and is still owed, when asked to", async () => {
        localStorage.removeItem("spendingView");
        useDebts.setState({
            debts: [
                aDebt("farmacia-ana", {
                    direction: "RECEIVABLE",
                    originId: "farmacia-0",
                    amount: 10000,
                    baseAmount: 10000,
                    paidAmount: 4000,
                    paidBaseAmount: 4000,
                    status: "PARTIALLY_PAID",
                }),
            ],
        });
        renderAt();
        expect(figure("Gastado")).toBe("$200.000");
        expect(screen.getByText(/Gastado cuenta solo tu parte/)).toBeInTheDocument();

        await userEvent.click(screen.getByRole("radio", { name: "Con lo que me deben" }));

        expect(figure("Gastado")).toBe("$206.000");
        expect(screen.getByText(/Gastado suma lo que pagaste por otros/)).toBeInTheDocument();
        expect(localStorage.getItem("spendingView")).toBe("pocket");
        localStorage.removeItem("spendingView");
    });

    it("shows what came in this month for debts of any month, apart from the budget", () => {
        useDebts.setState({
            debts: [
                aDebt("septiembre-dipi", {
                    direction: "RECEIVABLE",
                    amount: 150000,
                    baseAmount: 150000,
                    paidAmount: 50000,
                    paidBaseAmount: 50000,
                    status: "PARTIALLY_PAID",
                    dueDate: "2026-09-30",
                }),
            ],
        });
        useTransactions.setState({
            transactions: [
                ...useTransactions.getState().transactions,
                {
                    ...aTransaction("cobro-dipi", october, "salud", 50000),
                    paidDebtId: "septiembre-dipi",
                },
            ],
        });
        renderAt();

        expect(figure("Cobrado este mes")).toBe("$50.000");
        expect(figure("Gastado")).toBe("$210.000");
    });

    it("shows apart what was paid with savings, which spends nothing of the month (decision 163)", () => {
        useTransactions.setState({
            transactions: [
                ...useTransactions.getState().transactions,
                { ...aTransaction("cabana", october, "salud", -250000), fromSavings: true },
            ],
        });
        renderAt();

        expect(figure("Pagado con ahorros")).toBe("$250.000");
        expect(figure("Gastado")).toBe("$210.000");
    });

    it("says when someone rejected a debt the user created, whose share is the user's again", () => {
        useDebts.setState({
            debts: [
                aDebt("farmacia-ana", {
                    direction: "RECEIVABLE",
                    originId: "farmacia-0",
                    sharedId: "farmacia-ana",
                    approvalStatus: "REJECTED",
                    amount: 10000,
                    baseAmount: 10000,
                }),
                aDebt("ya-anulada", {
                    direction: "RECEIVABLE",
                    sharedId: "ya-anulada",
                    approvalStatus: "REJECTED",
                    status: "CANCELLED",
                }),
            ],
        });
        renderAt();

        expect(figure("Gastado")).toBe("$210.000");
        expect(screen.getByRole("link", { name: "Con tus personas: 1 rechazada" })).toHaveAttribute(
            "href",
            "/avisos",
        );
    });

    it("gathers in one band all that waits from the user's people, leading to the inbox", () => {
        useDebts.setState({
            debts: [
                aDebt("cena", {
                    createdByUserId: "user-ana",
                    sharedId: "ana-cena",
                    approvalStatus: "PENDING",
                }),
                aDebt("luz", {
                    direction: "RECEIVABLE",
                    sharedId: "luz",
                    approvalStatus: "ACCEPTED",
                }),
            ],
            notices: [
                {
                    id: "pago-1",
                    userId: "user-1",
                    debtId: "luz",
                    sourceId: "pago-de-ana",
                    amount: 5000,
                    paidAt: "2026-10-12T15:00:00.000Z",
                    transactionId: null,
                    dismissedAt: null,
                    createdAt: "2026-10-12T15:00:00.000Z",
                    updatedAt: "2026-10-12T15:00:00.000Z",
                    deletedAt: null,
                },
            ],
        });
        renderAt();

        const bands = screen
            .getAllByRole("link")
            .filter((link) => link.getAttribute("href") === "/avisos");
        expect(bands).toHaveLength(1);
        expect(bands[0]).toHaveTextContent("Con tus personas: 1 por responder · 1 pago por anotar");
    });

    it("counts as owed a shared debt the user created that the other person has not answered", () => {
        useDebts.setState({
            debts: [
                aDebt("farmacia-ana", {
                    direction: "RECEIVABLE",
                    originId: "farmacia-0",
                    sharedId: "farmacia-ana",
                    approvalStatus: "PENDING",
                    amount: 10000,
                    baseAmount: 10000,
                }),
            ],
        });
        renderAt();

        expect(figure("Gastado")).toBe("$200.000");
        expect(figure("Por cobrar")).toBe("$10.000");
        expect(screen.getByText("$10.000 sin aceptar")).toBeInTheDocument();
    });

    it("adds up what people owe by the month's end, from any month before, apart from the budget", () => {
        useDebts.setState({
            debts: [
                aDebt("farmacia-ana", {
                    direction: "RECEIVABLE",
                    originId: "farmacia-0",
                    amount: 10000,
                    baseAmount: 10000,
                    paidAmount: 4000,
                    paidBaseAmount: 4000,
                    status: "PARTIALLY_PAID",
                }),
                aDebt("prestamo-junio", {
                    direction: "RECEIVABLE",
                    amount: 50000,
                    baseAmount: 50000,
                    dueDate: "2026-06-30",
                }),
                aDebt("cobrada", {
                    direction: "RECEIVABLE",
                    paidAmount: 25000,
                    paidBaseAmount: 25000,
                    status: "PAID",
                }),
                aDebt("sin-fecha", {
                    direction: "RECEIVABLE",
                    amount: 3000,
                    baseAmount: 3000,
                    dueDate: null,
                }),
                aDebt("cuota-noviembre", {
                    direction: "RECEIVABLE",
                    amount: 30000,
                    baseAmount: 30000,
                    dueDate: "2026-11-05",
                }),
                aDebt("por-aprobar", { direction: "RECEIVABLE", approvalStatus: "PENDING" }),
                aDebt("le-debo"),
            ],
        });
        renderAt();

        expect(figure("Por cobrar")).toBe("$59.000");
        expect(screen.getByText("$30.000 más vence después")).toBeInTheDocument();
        expect(figure("Gastado")).toBe("$200.000");
        expect(screen.getByRole("link", { name: "Ver lo que te deben" })).toHaveAttribute(
            "href",
            "/deudas?tipo=a-favor",
        );
    });

    it("counts what falls due in a later month once that month is shown", () => {
        useDebts.setState({
            debts: [
                aDebt("cuota-noviembre", {
                    direction: "RECEIVABLE",
                    amount: 30000,
                    baseAmount: 30000,
                    dueDate: "2026-11-05",
                }),
            ],
        });
        renderAt("/dashboard?mes=2026-11");

        expect(figure("Por cobrar")).toBe("$30.000");
        expect(screen.queryByText(/vence después/)).not.toBeInTheDocument();
    });

    it("leaves out what is owed when nobody owes anything", () => {
        renderAt();

        expect(screen.queryByText("Por cobrar")).not.toBeInTheDocument();
    });
});

describe("the month's savings", () => {
    /**
     * A 10.000 occurrence of a fixed saving, in the given state.
     */
    function aSavingOccurrence(
        date: string,
        status: ScheduledOccurrence["status"],
    ): ScheduledOccurrence {
        return {
            ...stamps,
            id: `fondo-${date}`,
            userId: "user-1",
            recurringTransactionId: null,
            savingScheduleId: "fondo",
            installmentPurchaseId: null,
            scheduledDate: date,
            date,
            amount: 10000,
            exchangeRate: 1,
            baseAmount: 10000,
            status,
            edited: false,
        };
    }

    it("shows what is set aside apart, against what the income leaves, without touching it", () => {
        useSavings.setState({
            savings: [
                {
                    ...stamps,
                    id: "fondo",
                    userId: "user-1",
                    accountId: "ahorro",
                    sourceAccountId: "rut",
                    name: "Fondo",
                    currency: "CLP",
                    recurrence: "MONTHLY",
                    startDate: "2026-09-05",
                    endDate: null,
                    totalRepetitions: null,
                    status: "ACTIVE",
                    amountMode: "FIXED",
                    amount: 10000,
                    minAmount: null,
                    maxAmount: null,
                    referenceRate: null,
                },
            ],
            occurrences: [
                aSavingOccurrence("2026-10-05", "PAID"),
                aSavingOccurrence("2026-10-25", "PENDING"),
                aSavingOccurrence("2026-11-05", "PENDING"),
            ],
        });
        renderAt();

        const savings = screen.getByRole("region", { name: "Ahorros del mes" });
        expect(within(savings).getByText("Ahorro del mes").nextElementSibling).toHaveTextContent(
            "$20.000",
        );
        expect(savings).toHaveTextContent("$10.000 ahorrado, $10.000 por ahorrar");
        // 20.000 of the 690.000 the income leaves.
        expect(within(savings).getByText("Del ingreso").nextElementSibling).toHaveTextContent(
            "3 %",
        );
        // What the income leaves once the month's savings are set aside.
        expect(
            within(savings).getByText("Te queda para ahorrar").nextElementSibling,
        ).toHaveTextContent("$670.000");
        expect(savings).toHaveTextContent("Queda del ingreso − ahorro del mes");
        expect(figure("Disponible")).toBe("$40.000");
        expect(figure("Queda del ingreso")).toBe("$690.000");
    });

    it("shows as surplus what the accounts the user marked closed last month with, in no formula", () => {
        /**
         * A sight account in pesos that the user marks or not.
         */
        function anAccount(id: string, initialBalance: number, countsInSurplus: boolean): Account {
            return {
                ...stamps,
                id,
                userId: "user-1",
                name: id,
                institution: "Banco",
                type: "SIGHT",
                currency: "CLP",
                initialBalance,
                creditLimit: null,
                statementClosingDay: null,
                paymentDueDay: null,
                paymentAccountId: null,
                installmentRelease: null,
                setAsideAccountId: null,
                countsInSurplus,
                capitalFactor: 0,
            };
        }
        // MercadoPago closed September with 150.000; the RUT, unmarked, with
        // 400.000 after September's 80.000.
        useAccounts.setState({
            accounts: [anAccount("mp", 150000, true), anAccount("rut", 480000, false)],
        });
        renderAt();

        const savings = screen.getByRole("region", { name: "Ahorros del mes" });
        expect(within(savings).getByText("Excedentes").nextElementSibling).toHaveTextContent(
            "$150.000",
        );
        expect(savings).toHaveTextContent("Tus cuentas marcadas al cierre de septiembre de 2026");
        // Without savings, all the income leaves is still there to save.
        expect(
            within(savings).getByText("Te queda para ahorrar").nextElementSibling,
        ).toHaveTextContent("$690.000");
        expect(within(savings).queryByText("Del ingreso")).not.toBeInTheDocument();
        expect(figure("Queda del ingreso")).toBe("$690.000");
    });

    it("stays out of the way in a month without savings", () => {
        renderAt();

        expect(screen.queryByRole("region", { name: "Ahorros del mes" })).not.toBeInTheDocument();
    });
});
