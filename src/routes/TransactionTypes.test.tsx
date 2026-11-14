import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import TransactionTypes from "./TransactionTypes";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Budget, BudgetRule, TransactionType, User } from "../types";

/**
 * RF3 in the list: the tree grouped by kind, this month's budgets, and the
 * warning in front of purging.
 */

const initialTypes = useTransactionTypes.getState();
const initialSession = useSession.getState();

const user: User = {
    id: "user-1",
    createdAt: "2026-09-28T12:00:00.000Z",
    updatedAt: "2026-09-28T12:00:00.000Z",
    deletedAt: null,
    name: "Bruno",
    baseCurrency: "CLP",
    timezone: "America/Santiago",
    uid: null,
    email: null,
};

/**
 * A type with every entity field filled in, overridable per test.
 */
function aType(overrides: Partial<TransactionType>): TransactionType {
    return {
        id: "type",
        createdAt: "2026-09-28T12:00:00.000Z",
        updatedAt: "2026-09-28T12:00:00.000Z",
        deletedAt: null,
        userId: "user-1",
        parentId: null,
        name: "Tipo",
        icon: "🛒",
        color: "#22c55e",
        kind: "EXPENSE",
        isSystem: false,
        isImplicit: false,
        ...overrides,
    };
}

const entity = { createdAt: "", updatedAt: "", deletedAt: null };
const otros = aType({ id: "otros", name: "Otros", isSystem: true });
const comida = aType({ id: "comida", name: "Comida" });
const delivery = aType({ id: "delivery", name: "Delivery", parentId: "comida" });
const restaurantes = aType({ id: "restaurantes", name: "Restaurantes", parentId: "comida" });
const sueldo = aType({ id: "sueldo", name: "Sueldo", kind: "INCOME" });
const antigua = aType({ id: "antigua", name: "Antigua", deletedAt: "2026-09-28T13:00:00.000Z" });
const rules: BudgetRule[] = [
    { ...entity, id: "r1", typeId: "delivery", validFrom: "2026-08", amount: 80000 },
    { ...entity, id: "r2", typeId: "restaurantes", validFrom: "2026-08", amount: 120000 },
];
const monthBudgets: Budget[] = [
    { ...entity, id: "b1", typeId: "restaurantes", year: 2026, month: 9, amount: 20000 },
];

let restore: Mock;
let purge: Mock;
let purgePreview: Mock;

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-15T12:00:00.000Z"));

    restore = vi.fn().mockResolvedValue(undefined);
    purge = vi.fn().mockResolvedValue(undefined);
    purgePreview = vi
        .fn()
        .mockResolvedValue({ wildcard: otros, transactions: 0, debts: 0, recurring: 0 });

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [otros, comida, delivery, restaurantes, sueldo, antigua],
        rules,
        monthBudgets,
        load: vi.fn().mockResolvedValue(undefined),
        restore,
        purge,
        purgePreview,
    });
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Renders the list.
 */
function renderList(): void {
    render(
        <MemoryRouter>
            <TransactionTypes />
        </MemoryRouter>,
    );
}

describe("active types", () => {
    it("are grouped by kind, since only expenses take part in budgets", () => {
        renderList();

        const expenses = screen.getByRole("region", { name: "Gastos" });
        const income = screen.getByRole("region", { name: "Ingresos" });
        expect(within(expenses).getByText("Comida")).toBeInTheDocument();
        expect(within(income).getByText("Sueldo")).toBeInTheDocument();
        expect(within(expenses).queryByText("Sueldo")).not.toBeInTheDocument();
        expect(screen.queryByRole("region", { name: "Traspasos" })).not.toBeInTheDocument();
    });

    it("offer a new category above the tree, where a long list cannot hide it", () => {
        renderList();

        const create = screen.getByRole("link", { name: "Nueva categoría" });
        const expenses = screen.getByRole("region", { name: "Gastos" });

        expect(create).toHaveAttribute("href", "/categorias/nueva");
        expect(create.compareDocumentPosition(expenses) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
            Node.DOCUMENT_POSITION_FOLLOWING,
        );
    });

    it("show each subcategory under its parent", () => {
        renderList();

        const comidaItem = screen.getByText("Comida").closest("li");
        if (!comidaItem) throw new Error("No list item");
        expect(within(comidaItem).getByText("Delivery")).toBeInTheDocument();
        expect(within(comidaItem).getByText("Restaurantes")).toBeInTheDocument();
    });

    it("mark the wildcards as system types", () => {
        renderList();

        const otrosLink = screen.getByRole("link", { name: /Otros/ });
        expect(within(otrosLink).getByText("Sistema")).toBeInTheDocument();
    });

    it("show this month's budget, a month's own beating the constant, and a parent's as the sum", () => {
        renderList();

        expect(screen.getByRole("link", { name: /Delivery/ })).toHaveTextContent("$80.000");
        expect(screen.getByRole("link", { name: /Restaurantes/ })).toHaveTextContent("$20.000");
        expect(screen.getByRole("link", { name: /^Comida/ })).toHaveTextContent("$100.000");
    });

    it("hide a parent's Otros, whose general budget the parent shows when it is larger (decision 165)", () => {
        useTransactionTypes.setState({
            types: [
                otros,
                comida,
                aType({ id: "comida-resto", name: "Otros", parentId: "comida", isImplicit: true }),
                delivery,
                restaurantes,
                sueldo,
                antigua,
            ],
            rules: [
                ...rules,
                {
                    ...entity,
                    id: "r3",
                    typeId: "comida-resto",
                    validFrom: "2026-08",
                    amount: 150000,
                },
            ],
        });
        renderList();

        const comidaItem = screen.getByText("Comida").closest("li");
        if (!comidaItem) throw new Error("No list item");
        expect(within(comidaItem).getAllByRole("link")).toHaveLength(3);
        expect(screen.getByRole("link", { name: /^Comida/ })).toHaveTextContent("$150.000");
    });

    it("leave deleted types out", () => {
        renderList();

        expect(screen.queryByRole("link", { name: /Antigua/ })).not.toBeInTheDocument();
    });

    it("wait for the replica instead of showing an empty list", () => {
        useTransactionTypes.setState({ status: "loading", types: [] });
        renderList();

        expect(screen.getByText("Cargando…")).toBeInTheDocument();
    });
});

describe("deleted types", () => {
    it("are listed apart, where they can be restored", async () => {
        const events = userEvent.setup();
        renderList();

        await events.click(screen.getByRole("button", { name: "Restaurar" }));

        expect(restore).toHaveBeenCalledWith("antigua");
    });

    it("are purged only after saying where their references go", async () => {
        const events = userEvent.setup();
        renderList();

        await events.click(screen.getByRole("button", { name: "Purgar" }));

        expect(purgePreview).toHaveBeenCalledWith("antigua");
        const warning = await screen.findByText(/la borra definitivamente/);
        expect(warning).toHaveTextContent(/pasan a Otros/);
        expect(warning).toHaveTextContent(/presupuesto se elimina/);
        expect(warning).toHaveTextContent(/No se puede deshacer/);
        expect(purge).not.toHaveBeenCalled();

        await events.click(screen.getByRole("button", { name: "Purgar definitivamente" }));
        expect(purge).toHaveBeenCalledWith("antigua");
    });

    it("show why a purge failed", async () => {
        const events = userEvent.setup();
        purge.mockRejectedValue(new Error("Solo se puede purgar un tipo ya eliminado"));
        renderList();

        await events.click(screen.getByRole("button", { name: "Purgar" }));
        await events.click(await screen.findByRole("button", { name: "Purgar definitivamente" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(/ya eliminado/);
    });
});
