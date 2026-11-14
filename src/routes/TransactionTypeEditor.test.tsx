import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import TransactionTypeEditor from "./TransactionTypeEditor";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Budget, BudgetRule, TransactionType, User } from "../types";

/**
 * RF3 in the form: where a type can hang and what that decides about its kind,
 * the warning before reclassifying, and the budget of a leaf.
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
const otros = aType({ id: "otros", name: "Otros", icon: "📦", isSystem: true });
const comida = aType({ id: "comida", name: "Comida", icon: "🍽️" });
const delivery = aType({ id: "delivery", name: "Delivery", parentId: "comida" });
const cafe = aType({ id: "cafe", name: "Café", icon: "☕" });
const sueldo = aType({ id: "sueldo", name: "Sueldo", icon: "💼", kind: "INCOME" });
const giro = aType({ id: "giro", name: "Giro", icon: "🏧", kind: "TRANSFER" });
const antigua = aType({ id: "antigua", name: "Antigua", deletedAt: "2026-09-28T13:00:00.000Z" });
const rules: BudgetRule[] = [
    { ...entity, id: "r1", typeId: "cafe", validFrom: "2026-08", amount: 30000 },
    { ...entity, id: "r2", typeId: "delivery", validFrom: "2026-08", amount: 80000 },
];
const monthBudgets: Budget[] = [
    { ...entity, id: "b1", typeId: "cafe", year: 2026, month: 7, amount: 0 },
];

let actions: Record<string, Mock>;

beforeEach(() => {
    // Mid-September in Santiago, so "this month" is fixed.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-15T12:00:00.000Z"));

    actions = {
        create: vi.fn().mockResolvedValue(undefined),
        update: vi.fn().mockResolvedValue(undefined),
        remove: vi.fn().mockResolvedValue(undefined),
        setConstantBudget: vi.fn().mockResolvedValue(undefined),
        setMonthBudget: vi.fn().mockResolvedValue(undefined),
        clearMonthBudget: vi.fn().mockResolvedValue(undefined),
        removeBudget: vi.fn().mockResolvedValue(undefined),
        countReclassified: vi.fn().mockResolvedValue(3),
    };

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [otros, comida, delivery, cafe, sueldo, giro, antigua],
        rules,
        monthBudgets,
        // The list is already in place; reading the replica again is not under test.
        load: vi.fn().mockResolvedValue(undefined),
        ...actions,
    });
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
                <Route path="/categorias" element={<p>Lista de categorías</p>} />
                <Route path="/categorias/nueva" element={<TransactionTypeEditor />} />
                <Route path="/categorias/:id" element={<TransactionTypeEditor />} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("a new type", () => {
    it("hands the store what was chosen, then goes back to the list", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Arriendo");
        await events.selectOptions(screen.getByLabelText(/^Naturaleza/), "EXPENSE");
        await events.click(screen.getByRole("button", { name: "🏠" }));
        await events.click(screen.getByRole("radio", { name: "Azul" }));
        await events.click(screen.getByRole("button", { name: "Crear categoría" }));

        expect(actions.create).toHaveBeenCalledWith({
            name: "Arriendo",
            icon: "🏠",
            color: "#3b82f6",
            kind: "EXPENSE",
            parentId: null,
        });
        expect(await screen.findByText("Lista de categorías")).toBeInTheDocument();
    });

    it("takes the kind of the parent it hangs from, instead of letting it differ", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/nueva");

        await events.selectOptions(screen.getByLabelText(/^Naturaleza/), "INCOME");
        await events.selectOptions(screen.getByLabelText(/Subcategoría de/), "comida");

        expect(screen.queryByLabelText(/^Naturaleza/)).not.toBeInTheDocument();
        expect(screen.getByText(/la de su categoría principal/)).toBeInTheDocument();

        await events.type(screen.getByLabelText("Nombre"), "Sushi");
        await events.click(screen.getByRole("button", { name: "Crear categoría" }));
        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({ kind: "EXPENSE", parentId: "comida" }),
        );
    });

    it("opened from a category to add a subcategory, already hangs from it and goes back to it", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/nueva?padre=sueldo");

        expect(screen.getByRole("heading", { name: "Nueva subcategoría" })).toBeInTheDocument();
        expect(screen.getByLabelText(/Subcategoría de/)).toHaveValue("sueldo");
        expect(screen.getByText(/la de su categoría principal/)).toBeInTheDocument();
        expect(screen.getByRole("link", { name: /Volver/ })).toHaveAttribute(
            "href",
            "/categorias/sueldo",
        );

        await events.type(screen.getByLabelText("Nombre"), "Bonos");
        await events.click(screen.getByRole("button", { name: "Crear categoría" }));
        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({ kind: "INCOME", parentId: "sueldo" }),
        );
        expect(await screen.findByDisplayValue("Sueldo")).toBeInTheDocument();
    });

    it("ignores a parent in the link that cannot have subcategories", () => {
        renderAt("/categorias/nueva?padre=delivery");

        expect(screen.getByRole("heading", { name: "Nueva categoría" })).toBeInTheDocument();
        expect(screen.getByLabelText(/Subcategoría de/)).toHaveValue("");
    });

    it("offers as parents only active roots that are not wildcards", () => {
        renderAt("/categorias/nueva");

        const options = within(screen.getByLabelText(/Subcategoría de/)).getAllByRole("option");
        expect(options.map((option) => option.textContent)).toEqual([
            "Ninguna, es una categoría principal",
            "🍽️ Comida",
            "☕ Café",
            "💼 Sueldo",
            "🏧 Giro",
        ]);
    });

    it("accepts any emoji typed by hand", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Plantas");
        await events.clear(screen.getByLabelText("U otro emoji"));
        await events.type(screen.getByLabelText("U otro emoji"), "🌱");
        await events.click(screen.getByRole("button", { name: "Crear categoría" }));

        expect(actions.create).toHaveBeenCalledWith(expect.objectContaining({ icon: "🌱" }));
    });

    it("shows what is wrong instead of saving", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/nueva");

        await events.click(screen.getByRole("button", { name: "Crear categoría" }));

        expect(await screen.findByText("Ponle un nombre al tipo")).toBeInTheDocument();
        expect(actions.create).not.toHaveBeenCalled();
    });
});

describe("an existing type", () => {
    it("starts from what is stored", () => {
        renderAt("/categorias/giro");

        expect(screen.getByLabelText("Nombre")).toHaveValue("Giro");
        expect(screen.getByLabelText(/^Naturaleza/)).toHaveValue("TRANSFER");
        expect(screen.getByRole("button", { name: "🏧" })).toHaveAttribute("aria-pressed", "true");
    });

    it("warns how many transactions changing the kind reclassifies before saving", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/giro");

        expect(screen.queryByText(/reclasifica/)).not.toBeInTheDocument();
        await events.selectOptions(screen.getByLabelText(/^Naturaleza/), "EXPENSE");

        expect(await screen.findByText(/reclasifica 3 transacciones de/)).toBeInTheDocument();
        expect(actions.countReclassified).toHaveBeenCalledWith("giro");
        await events.click(screen.getByRole("button", { name: "Guardar y reclasificar" }));
        expect(actions.update).toHaveBeenCalledWith(
            "giro",
            expect.objectContaining({ kind: "EXPENSE" }),
        );
    });

    it("does not let a parent become a subcategory, but still lets it change kind", () => {
        renderAt("/categorias/comida");

        expect(screen.queryByLabelText(/Subcategoría de/)).not.toBeInTheDocument();
        expect(screen.getByText(/Tiene subcategorías/)).toBeInTheDocument();
        expect(screen.getByLabelText(/^Naturaleza/)).toBeInTheDocument();
    });

    it("adds a subcategory from the category itself, where the user looks for it", () => {
        renderAt("/categorias/cafe");

        expect(screen.getByRole("link", { name: /Nueva subcategoría/ })).toHaveAttribute(
            "href",
            "/categorias/nueva?padre=cafe",
        );
    });

    it("offers no subcategory where there cannot be one: under a subcategory or a wildcard", () => {
        renderAt("/categorias/delivery");
        expect(screen.queryByRole("link", { name: /Nueva subcategoría/ })).not.toBeInTheDocument();
    });

    it("keeps a wildcard's place and kind fixed, and offers no deletion (decision 13)", () => {
        renderAt("/categorias/otros");

        expect(screen.queryByLabelText(/Subcategoría de/)).not.toBeInTheDocument();
        expect(screen.queryByLabelText(/^Naturaleza/)).not.toBeInTheDocument();
        expect(screen.getByText(/Es un tipo de sistema/)).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: /Nueva subcategoría/ })).not.toBeInTheDocument();
        expect(
            screen.queryByRole("button", { name: "Eliminar categoría" }),
        ).not.toBeInTheDocument();
    });

    it("shows the refusal of the store", async () => {
        const events = userEvent.setup();
        actions.update.mockRejectedValue(new Error("Café tiene presupuesto. Quítalo antes."));
        renderAt("/categorias/cafe");

        await events.selectOptions(screen.getByLabelText(/^Naturaleza/), "INCOME");
        await events.click(screen.getByRole("button", { name: "Guardar y reclasificar" }));

        expect(await screen.findByText(/Café tiene presupuesto/)).toBeInTheDocument();
    });

    it("says so when it does not exist or is deleted", () => {
        renderAt("/categorias/antigua");

        expect(screen.getByText(/no existe o está eliminada/)).toBeInTheDocument();
    });

    it("deletes only after confirming, and says the subcategories become roots", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/comida");

        expect(screen.getByText(/pasan a ser categorías principales/)).toBeInTheDocument();
        await events.click(screen.getByRole("button", { name: "Eliminar categoría" }));
        expect(actions.remove).not.toHaveBeenCalled();
        await events.click(screen.getByRole("button", { name: "Eliminar" }));

        expect(actions.remove).toHaveBeenCalledWith("comida");
        expect(await screen.findByText("Lista de categorías")).toBeInTheDocument();
    });
});

describe("budget", () => {
    it("shows the constant's history, with the month each value applies from", () => {
        renderAt("/categorias/cafe");

        const history = screen.getByRole("list", { name: "Historial del presupuesto constante" });
        expect(history).toHaveTextContent(/Desde agosto de 2026\s*\$30\.000/);
    });

    it("lists each month with its budget and where it comes from, so the constant and the exceptions read as one", () => {
        renderAt("/categorias/cafe");

        const months = screen.getByRole("list", { name: "Presupuesto por mes" });
        expect(within(months).getByRole("button", { name: /^junio de 2026/ })).toHaveTextContent(
            /sin presupuesto/,
        );
        expect(within(months).getByRole("button", { name: /^julio de 2026/ })).toHaveTextContent(
            /\$0\s*solo este mes/,
        );
        expect(
            within(months).getByRole("button", { name: /^septiembre de 2026/ }),
        ).toHaveTextContent(/este mes.*\$30\.000\s*constante/);
    });

    it("sets the constant from the chosen month on, read the Chilean way", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/cafe");

        await events.click(screen.getByRole("button", { name: /^octubre de 2026/ }));
        const amount = screen.getByLabelText(/Presupuesto de octubre de 2026/);
        expect(amount).toHaveValue("30.000");
        await events.clear(amount);
        await events.type(amount, "35000");
        expect(screen.getByRole("radio", { name: "De octubre en adelante" })).toBeChecked();
        await events.click(screen.getByRole("button", { name: "Guardar" }));

        expect(actions.setConstantBudget).toHaveBeenCalledWith("cafe", 35000, "2026-10");
        expect(actions.setMonthBudget).not.toHaveBeenCalled();
    });

    it("sets only one month when asked, zero included", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/cafe");

        // The current month is chosen from the start.
        await events.click(screen.getByRole("radio", { name: "Solo septiembre" }));
        expect(screen.getByText(/Los demás meses siguen con el constante/)).toBeInTheDocument();
        const amount = screen.getByLabelText(/Presupuesto de septiembre de 2026/);
        await events.clear(amount);
        await events.type(amount, "0");
        await events.click(screen.getByRole("button", { name: "Guardar" }));

        expect(actions.setMonthBudget).toHaveBeenCalledWith("cafe", "2026-09", 0);
        expect(actions.setConstantBudget).not.toHaveBeenCalled();
    });

    it("changes a past month only for itself, so closed months never move with the constant (decision 11)", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/cafe");

        await events.click(screen.getByRole("button", { name: /^agosto de 2026/ }));
        expect(screen.queryByRole("radio", { name: /en adelante/ })).not.toBeInTheDocument();
        expect(screen.getByText(/mes pasado/)).toBeInTheDocument();
        const amount = screen.getByLabelText(/Presupuesto de agosto de 2026/);
        await events.clear(amount);
        await events.type(amount, "25000");
        await events.click(screen.getByRole("button", { name: "Guardar" }));

        expect(actions.setMonthBudget).toHaveBeenCalledWith("cafe", "2026-08", 25000);
    });

    it("warns which later months keep a budget of their own when setting one from a month on", async () => {
        useTransactionTypes.setState({
            monthBudgets: [
                ...monthBudgets,
                { ...entity, id: "b2", typeId: "cafe", year: 2026, month: 12, amount: 50000 },
            ],
        });
        const events = userEvent.setup();
        renderAt("/categorias/cafe");

        await events.click(screen.getByRole("button", { name: /^octubre de 2026/ }));

        expect(screen.getByText(/diciembre de 2026 tiene presupuesto propio/)).toBeInTheDocument();
    });

    it("brings a month with its own budget back to the constant", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/cafe");

        await events.click(screen.getByRole("button", { name: /^julio de 2026/ }));
        await events.click(screen.getByRole("button", { name: "Quitar el presupuesto propio" }));

        expect(actions.clearMonthBudget).toHaveBeenCalledWith("cafe", "2026-07");
    });

    it("opens on the month it was sent from, such as the summary's", () => {
        renderAt("/categorias/cafe?mes=2027-05");

        expect(screen.getByLabelText(/Presupuesto de mayo de 2027/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: /^mayo de 2027/ })).toHaveAttribute(
            "aria-pressed",
            "true",
        );
    });

    it("is set only in the base currency, with no currency to choose (RF11)", async () => {
        useSession.setState({ user: { ...user, baseCurrency: "USD" } });
        const events = userEvent.setup();
        renderAt("/categorias/cafe");

        expect(screen.getByText(/^En USD\./)).toBeInTheDocument();
        expect(screen.queryByRole("combobox", { name: /Moneda/ })).not.toBeInTheDocument();
        const amount = screen.getByLabelText(/Presupuesto de septiembre de 2026/);
        await events.clear(amount);
        await events.type(amount, "12,50");
        await events.click(screen.getByRole("button", { name: "Guardar" }));

        expect(actions.setConstantBudget).toHaveBeenCalledWith("cafe", 12.5, "2026-09");
    });

    it("refuses an empty amount instead of storing a zero", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/cafe");

        await events.clear(screen.getByLabelText(/Presupuesto de septiembre de 2026/));
        await events.click(screen.getByRole("button", { name: "Guardar" }));

        expect(await screen.findByText("Ingresa un monto")).toBeInTheDocument();
        expect(actions.setConstantBudget).not.toHaveBeenCalled();
    });

    it("removes the whole budget only after warning that past months lose it", async () => {
        const events = userEvent.setup();
        renderAt("/categorias/cafe");

        await events.click(screen.getByRole("button", { name: "Quitar presupuesto" }));
        expect(screen.getByText(/también los pasados/)).toBeInTheDocument();
        expect(actions.removeBudget).not.toHaveBeenCalled();

        const warning = screen.getByText(/también los pasados/).closest("div");
        if (!warning) throw new Error("No warning");
        await events.click(within(warning).getByRole("button", { name: "Quitar presupuesto" }));
        expect(actions.removeBudget).toHaveBeenCalledWith("cafe");
    });

    it("shows a parent's budget as the sum of its children's (decision 1)", () => {
        renderAt("/categorias/comida");

        expect(screen.getByText(/suma el presupuesto de ellas/)).toBeInTheDocument();
        expect(screen.getByText(/septiembre de 2026:/)).toHaveTextContent("$80.000");
        expect(screen.queryByLabelText(/Presupuesto de/)).not.toBeInTheDocument();
        expect(screen.getByRole("link", { name: /Delivery/ })).toHaveAttribute(
            "href",
            "/categorias/delivery?mes=2026-09",
        );
    });

    it("edits a parent's general budget, showing what its subcategories leave for the parent itself (decision 165)", async () => {
        const hidden = aType({
            id: "comida-resto",
            name: "Otros",
            parentId: "comida",
            isImplicit: true,
        });
        useTransactionTypes.setState({
            types: [otros, comida, hidden, delivery, cafe, sueldo, giro, antigua],
            rules: [
                ...rules,
                {
                    ...entity,
                    id: "r3",
                    typeId: "comida-resto",
                    validFrom: "2026-08",
                    amount: 100000,
                },
            ],
        });
        const events = userEvent.setup();
        renderAt("/categorias/comida");

        expect(screen.getByRole("heading", { name: "Presupuesto general" })).toBeInTheDocument();
        const split = screen.getByRole("region", { name: "Reparto de septiembre de 2026" });
        expect(split).toHaveTextContent(/septiembre de 2026: \$100\.000/);
        expect(within(split).getByText("Directo en Comida").closest("li")).toHaveTextContent(
            "$20.000",
        );

        await events.click(screen.getByRole("button", { name: /^octubre de 2026/ }));
        const amount = screen.getByLabelText(/Presupuesto de octubre de 2026/);
        expect(amount).toHaveValue("100.000");
        await events.clear(amount);
        await events.type(amount, "150000");
        await events.click(screen.getByRole("button", { name: "Guardar" }));

        expect(actions.setConstantBudget).toHaveBeenCalledWith("comida-resto", 150000, "2026-10");
    });

    it("sends whoever opens a hidden Otros to its parent, which it stands for", async () => {
        const hidden = aType({
            id: "comida-resto",
            name: "Otros",
            parentId: "comida",
            isImplicit: true,
        });
        useTransactionTypes.setState({ types: [otros, comida, hidden, delivery] });
        renderAt("/categorias/comida-resto");

        expect(await screen.findByDisplayValue("Comida")).toBeInTheDocument();
    });

    it("is not offered on income or transfers, which take no part in budgets", () => {
        renderAt("/categorias/sueldo");

        expect(screen.queryByText("Presupuesto")).not.toBeInTheDocument();
    });
});
