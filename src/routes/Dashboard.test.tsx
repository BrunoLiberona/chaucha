import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import Dashboard from "./Dashboard";
import type { TransactionWithItems } from "../repositories/transactions";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { BudgetRule, TransactionType, User } from "../types";

/**
 * RF6 on screen: the month's budget against its spending, each category with
 * its own figures and the exceeded ones marked, and a way into its movements.
 */

const initialTransactions = useTransactions.getState();
const initialTypes = useTransactionTypes.getState();
const initialSession = useSession.getState();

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
        name: id,
        timestamp,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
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

    it("weighs the month's budget against what was spent, and shows the income it had", () => {
        renderAt();

        expect(figure("Presupuestado")).toBe("$250.000");
        expect(figure("Gastado")).toBe("$210.000");
        expect(figure("Comprometido")).toBe("$0");
        expect(figure("Disponible")).toBe("$40.000");
        expect(figure("Ingresos del mes")).toBe("$900.000");
        expect(figure("Queda del ingreso")).toBe("$690.000");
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

    it("steps to another month, with its own figures", async () => {
        const events = userEvent.setup();
        renderAt();

        await events.click(screen.getByRole("button", { name: "Mes anterior" }));

        expect(screen.getByText("septiembre de 2026")).toBeInTheDocument();
        expect(figure("Gastado")).toBe("$80.000");
        expect(screen.queryByRole("link", { name: /Salud/ })).not.toBeInTheDocument();
    });

    it("says so when a month has neither budget nor spending", () => {
        useTransactionTypes.setState({ rules: [] });
        renderAt("/dashboard?mes=2026-11");

        expect(screen.getByText(/Este mes no tiene presupuesto ni gastos/)).toBeInTheDocument();
    });
});
