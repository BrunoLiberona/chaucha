import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import Transactions from "./Transactions";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, TransactionType, User } from "../types";

/**
 * RF4 in the list: transactions grouped by the user's day, each naming its
 * account and category even after they were deleted (RF2, RF3). RF6 narrows it
 * to a month or a range of days, and to the filters the URL carries.
 */

const initialTransactions = useTransactions.getState();
const initialStatements = useStatements.getState();
const initialAccounts = useAccounts.getState();
const initialTypes = useTransactionTypes.getState();
const initialSession = useSession.getState();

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
function anAccount(id: string, name: string, deletedAt: string | null = null): Account {
    return {
        ...stamps,
        id,
        name,
        deletedAt,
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

/**
 * A stored transaction with one CLP line per type given.
 */
function aTransaction(
    id: string,
    name: string,
    accountId: string | null,
    timestamp: string,
    lines: [string, number][],
): TransactionWithItems {
    return {
        ...stamps,
        id,
        name,
        userId: "user-1",
        accountId,
        timestamp,
        accountRate: null,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
        fromSavings: false,
        items: lines.map(([typeId, amount], index) => ({
            ...stamps,
            id: `${id}-${String(index)}`,
            userId: "user-1",
            transactionId: id,
            typeId,
            name,
            currency: "CLP",
            quantity: 1,
            amount,
            exchangeRate: 1,
            baseAmount: amount,
            position: index,
        })),
    };
}

beforeEach(() => {
    useStatements.setState(initialStatements, true);
    useStatements.setState({
        status: "ready",
        statements: [],
        payments: [],
        load: vi.fn().mockResolvedValue(undefined),
    });

    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-09-29T15:00:00.000Z"));

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [
            anAccount("rut", "Cuenta RUT"),
            anAccount("old", "Antigua", "2026-09-28T12:00:00.000Z"),
        ],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [
            aType("casa", "Casa", { icon: "🏠" }),
            aType("casa-otros", "Otros", { parentId: "casa", icon: "📦" }),
            aType("sueldo", "Sueldo", { kind: "INCOME", icon: "💼" }),
            aType("kiosco", "Kiosco", { deletedAt: "2026-09-28T12:00:00.000Z" }),
        ],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [
            aTransaction("sueldo", "Sueldo", "rut", "2026-09-29T15:00:00.000Z", [
                ["sueldo", 1500000],
            ]),
            // 01:30 UTC of the 29th is still the 28th in Santiago.
            aTransaction("gas", "Gas", "old", "2026-09-29T01:30:00.000Z", [["casa-otros", -32000]]),
            aTransaction("cafe", "Café", null, "2026-09-28T15:00:00.000Z", [["kiosco", -2500]]),
            aTransaction("mix", "Ferretería", "rut", "2026-09-28T14:00:00.000Z", [
                ["casa-otros", -5000],
                ["kiosco", -1000],
            ]),
        ],
        load: vi.fn().mockResolvedValue(undefined),
    });
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Renders the list inside a router, which its links and filters need.
 */
function renderList(path = "/movimientos"): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Transactions />
        </MemoryRouter>,
    );
}

/**
 * The names of the movements the list shows, in order.
 */
function shownNames(): string[] {
    return screen
        .queryAllByRole("link")
        .filter((link) => link.getAttribute("href")?.startsWith("/movimientos/"))
        .filter((link) => !link.getAttribute("href")?.endsWith("/nueva"))
        .filter((link) => !link.getAttribute("href")?.endsWith("/nuevo"))
        .map((link) => link.querySelector("p")?.textContent ?? "");
}

describe("the list", () => {
    it("groups transactions by the day they fall on where the user lives", () => {
        renderList();

        const today = screen.getByRole("region", { name: "martes 29 de septiembre" });
        const yesterday = screen.getByRole("region", { name: "lunes 28 de septiembre" });
        expect(
            within(today)
                .getAllByRole("link")
                .map((link) => link.getAttribute("href")),
        ).toEqual(["/movimientos/sueldo"]);
        expect(within(yesterday).getAllByRole("link")).toHaveLength(3);
    });

    it("names a subcategory with its parent, and a deleted account as such", () => {
        renderList();

        const gas = screen.getByRole("link", { name: /Gas/ });
        expect(gas).toHaveTextContent("Antigua (eliminada) · Casa › Otros");
        expect(gas).toHaveTextContent("-$32.000");
    });

    it("keeps showing a deleted category, and no account once it was purged", () => {
        renderList();

        expect(screen.getByRole("link", { name: /Café/ })).toHaveTextContent(
            "Sin cuenta · Kiosco (eliminada)",
        );
    });

    it("marks money coming in, and counts the categories of a breakdown", () => {
        renderList();

        expect(screen.getByRole("link", { name: /Sueldo/ })).toHaveTextContent("+$1.500.000");
        expect(screen.getByRole("link", { name: /Ferretería/ })).toHaveTextContent(
            "Cuenta RUT · 2 categorías",
        );
        expect(screen.getByRole("link", { name: /Ferretería/ })).toHaveTextContent("-$6.000");
    });

    it("shows three lines of a breakdown at first, and the rest on request", async () => {
        const receipt = aTransaction("receipt", "Líder", "rut", "2026-09-29T14:00:00.000Z", [
            ["casa-otros", -1000],
            ["casa-otros", -2000],
            ["kiosco", -3000],
            ["casa-otros", -4000],
        ]);
        receipt.items = receipt.items.map((item, index) => ({
            ...item,
            name: ["Pan", "Leche", "Chicle", "Arroz"][index],
            quantity: index === 0 ? 3 : 1,
        }));
        useTransactions.setState({ transactions: [receipt] });
        const events = userEvent.setup();
        renderList();

        /**
         * The text of each line of the receipt's breakdown, as shown.
         */
        function lines(): (string | null)[] {
            const list = screen.getByRole("list", { name: "Ítems de Líder" });
            return within(list)
                .getAllByRole("listitem")
                .map((line) => line.textContent);
        }

        expect(lines()).toEqual([
            "Pan ×3 · Casa › Otros-$1.000",
            "Leche · Casa › Otros-$2.000",
            "Chicle · Kiosco-$3.000",
            "Ver 1 ítem más",
        ]);

        await events.click(screen.getByRole("button", { name: "Ver 1 ítem más" }));
        expect(lines()).toEqual([
            "Pan ×3 · Casa › Otros-$1.000",
            "Leche · Casa › Otros-$2.000",
            "Chicle · Kiosco-$3.000",
            "Arroz · Casa › Otros-$4.000",
            "Ver menos",
        ]);
        expect(screen.getByRole("button", { name: "Ver menos" })).toHaveAttribute(
            "aria-expanded",
            "true",
        );

        await events.click(screen.getByRole("button", { name: "Ver menos" }));
        expect(lines()).toHaveLength(4);
    });

    it("keeps the button out of the transaction's link, so it never opens the editor", () => {
        renderList();

        const link = screen.getByRole("link", { name: /Ferretería/ });
        expect(within(link).queryByRole("button")).not.toBeInTheDocument();
        expect(within(link).queryByRole("list")).not.toBeInTheDocument();
    });

    it("keeps a simple transaction's only item out of sight", () => {
        renderList();

        expect(screen.queryByRole("list", { name: "Ítems de Sueldo" })).not.toBeInTheDocument();
        expect(screen.getByRole("list", { name: "Ítems de Ferretería" })).toBeInTheDocument();
    });

    it("collapses and expands every breakdown at once", async () => {
        const events = userEvent.setup();
        renderList();

        await events.click(screen.getByRole("button", { name: "Contraer ítems" }));
        expect(screen.queryByRole("list", { name: /^Ítems de/ })).not.toBeInTheDocument();

        await events.click(screen.getByRole("button", { name: "Expandir ítems" }));
        expect(screen.getByRole("list", { name: "Ítems de Ferretería" })).toBeInTheDocument();
    });

    it("offers no toggle when nothing has a breakdown", () => {
        useTransactions.setState({
            transactions: useTransactions
                .getState()
                .transactions.filter((transaction) => transaction.id !== "mix"),
        });
        renderList();

        expect(screen.queryByRole("button", { name: /ítems/ })).not.toBeInTheDocument();
    });

    it("says so when there are none yet", () => {
        useTransactions.setState({ transactions: [] });
        renderList();

        expect(screen.getByText("Todavía no registras transacciones.")).toBeInTheDocument();
    });
});

describe("transfers", () => {
    /**
     * A transfer's two legs, as the store lists them: the leaving one first.
     */
    function legs(
        id: string,
        fromAccountId: string | null,
        toAccountId: string | null,
        sent: [string, number],
        arrived: [string, number],
    ): TransactionWithItems[] {
        const timestamp = "2026-09-29T15:00:00.000Z";
        return [
            {
                ...aTransaction(`${id}-out`, "Al ahorro", fromAccountId, timestamp, [
                    ["traspaso", -sent[1]],
                ]),
                transferId: id,
                fromSavings: false,
            },
            {
                ...aTransaction(`${id}-in`, "Al ahorro", toAccountId, timestamp, [
                    ["traspaso", arrived[1]],
                ]),
                transferId: id,
                fromSavings: false,
            },
        ].map((leg, index) => ({
            ...leg,
            items: leg.items.map((item) => ({
                ...item,
                currency: index === 0 ? sent[0] : arrived[0],
            })),
        }));
    }

    beforeEach(() => {
        useTransactionTypes.setState({
            types: [
                ...useTransactionTypes.getState().types,
                aType("traspaso", "Traspaso", { kind: "TRANSFER", icon: "🔁" }),
            ],
        });
    });

    it("shows the two legs as a single movement, from one account to the other", () => {
        useTransactions.setState({
            transactions: legs("t1", "rut", "old", ["CLP", 100000], ["CLP", 100000]),
        });
        renderList();

        const links = screen.getAllByRole("link", { name: /Al ahorro/ });
        expect(links).toHaveLength(1);
        expect(links[0]).toHaveAttribute("href", "/movimientos/traspasos/t1");
        expect(links[0]).toHaveTextContent("Cuenta RUT → Antigua (eliminada)");
        expect(links[0]).toHaveTextContent("$100.000");
        expect(links[0]).not.toHaveTextContent("-$100.000");
        expect(links[0]).not.toHaveTextContent("+$100.000");
    });

    it("shows what left and what arrived across currencies, and a purged side as such", () => {
        useTransactions.setState({
            transactions: legs("t2", null, "rut", ["USD", 100], ["CLP", 95000]),
        });
        renderList();

        const link = screen.getByRole("link", { name: /Al ahorro/ });
        expect(link).toHaveTextContent("Sin cuenta → Cuenta RUT");
        expect(link).toHaveTextContent(/US\$100.*→.*\$95\.000/);
    });
});

describe("month and filters", () => {
    it("shows the current month only, and steps to the others", async () => {
        useTransactions.setState({
            transactions: [
                ...useTransactions.getState().transactions,
                aTransaction("agosto", "Arriendo", "rut", "2026-08-05T16:00:00.000Z", [
                    ["casa-otros", -400000],
                ]),
            ],
        });
        const events = userEvent.setup();
        renderList();

        expect(screen.getByText("septiembre de 2026")).toBeInTheDocument();
        expect(shownNames()).not.toContain("Arriendo");

        await events.click(screen.getByRole("button", { name: "Mes anterior" }));
        expect(screen.getByText("agosto de 2026")).toBeInTheDocument();
        expect(shownNames()).toEqual(["Arriendo"]);

        await events.click(screen.getByRole("button", { name: "Mes siguiente" }));
        await events.click(screen.getByRole("button", { name: "Mes siguiente" }));
        expect(screen.getByText("No hay movimientos en octubre de 2026.")).toBeInTheDocument();
    });

    it("opens already filtered from a link, a category bringing its subcategories", () => {
        renderList("/movimientos?mes=2026-09&categoria=casa");

        expect(shownNames()).toEqual(["Gas", "Ferretería"]);
        expect(screen.getByLabelText("Categoría")).toHaveValue("casa");
    });

    it("opens on a card statement's movements, leaving the month aside until removed (RF2)", async () => {
        const events = userEvent.setup();
        useStatements.setState({
            statements: [
                {
                    ...stamps,
                    id: "sep",
                    userId: "user-1",
                    accountId: "rut",
                    startDate: "2026-09-28",
                    endDate: "2026-09-29",
                    dueDate: null,
                    edited: false,
                },
            ],
        });
        renderList("/movimientos?mes=2026-08&facturacion=sep");

        expect(shownNames()).toEqual(["Sueldo", "Ferretería"]);
        expect(
            screen.getByRole("link", {
                name: /Facturación del 28\/09\/2026 al 29\/09\/2026 de Cuenta RUT/,
            }),
        ).toHaveAttribute("href", "/facturaciones/sep");

        await events.click(screen.getByRole("button", { name: "Quitar" }));

        expect(screen.getByText(/No hay movimientos en agosto/i)).toBeInTheDocument();
    });

    it("reaches the transactions a purged account left without one", async () => {
        const events = userEvent.setup();
        renderList();

        await events.click(screen.getByText("Filtros"));
        await events.selectOptions(screen.getByLabelText("Cuenta"), "Sin cuenta (purgada)");

        expect(shownNames()).toEqual(["Café"]);
    });

    it("offers deleted accounts and categories too, so their history stays reachable", async () => {
        const events = userEvent.setup();
        renderList();

        await events.click(screen.getByText("Filtros"));
        await events.selectOptions(screen.getByLabelText("Cuenta"), "Antigua (eliminada)");

        expect(shownNames()).toEqual(["Gas"]);
        expect(screen.getByRole("option", { name: "🧾 Kiosco (eliminada)" })).toBeInTheDocument();
    });

    it("replaces the month with a custom range of days, which starts as the month left", async () => {
        const events = userEvent.setup();
        renderList("/movimientos?mes=2026-09");
        expect(screen.getByRole("radio", { name: "Un mes" })).toBeChecked();

        await events.click(screen.getByRole("radio", { name: "Rango personalizado" }));
        expect(screen.getByLabelText(/^Desde/)).toHaveValue("01/09/2026");
        expect(screen.getByLabelText(/^Hasta/)).toHaveValue("30/09/2026");
        expect(screen.queryByRole("button", { name: "Mes anterior" })).not.toBeInTheDocument();

        await events.clear(screen.getByLabelText(/^Desde/));
        await events.type(screen.getByLabelText(/^Desde/), "28092026");
        await events.clear(screen.getByLabelText(/^Hasta/));
        await events.type(screen.getByLabelText(/^Hasta/), "28092026");

        expect(shownNames()).toEqual(["Gas", "Café", "Ferretería"]);
    });

    it("goes back to one month at a time from a range, on the month it was on", async () => {
        const events = userEvent.setup();
        renderList("/movimientos?mes=2026-09&desde=2026-09-28&hasta=2026-09-28");
        expect(screen.getByRole("radio", { name: "Rango personalizado" })).toBeChecked();

        await events.click(screen.getByRole("radio", { name: "Un mes" }));

        expect(screen.getByText("septiembre de 2026")).toBeInTheDocument();
        expect(screen.queryByLabelText(/^Desde/)).not.toBeInTheDocument();
    });

    it("narrows by name as it is typed, and by amount without sign", async () => {
        const events = userEvent.setup();
        renderList();

        await events.click(screen.getByText("Filtros"));
        await events.type(screen.getByLabelText("Monto mínimo"), "30000");
        expect(shownNames()).toEqual(["Sueldo", "Gas"]);

        await events.type(screen.getByLabelText("Nombre"), "ga");
        expect(shownNames()).toEqual(["Gas"]);
    });

    it("stays open when the last filter is emptied, so the user keeps their place", async () => {
        const events = userEvent.setup();
        renderList();

        await events.click(screen.getByText("Filtros"));
        await events.type(screen.getByLabelText("Nombre"), "g");
        await events.clear(screen.getByLabelText("Nombre"));

        expect(screen.getByLabelText("Nombre")).toBeVisible();
        expect(screen.getByText("Filtros").closest("details")).toHaveAttribute("open");
    });

    it("says when nothing matches, and clears every filter at once", async () => {
        const events = userEvent.setup();
        renderList();

        await events.click(screen.getByText("Filtros"));
        await events.type(screen.getByLabelText("Nombre"), "zzz");
        expect(screen.getByText("Ningún movimiento coincide con los filtros.")).toBeInTheDocument();

        await events.click(screen.getByRole("button", { name: "Limpiar filtros" }));
        expect(shownNames()).toHaveLength(4);
        expect(screen.getByLabelText("Nombre")).toHaveValue("");
    });

    it("applies a filter typed right after clearing on top of the cleared ones, not the old", async () => {
        renderList("/movimientos?nombre=ga");
        expect(shownNames()).toEqual(["Gas"]);

        // Outside act, React schedules as a browser does: the click renders at
        // once, and typing comes before a deferred navigation would commit,
        // as with a fast user or a loaded browser.
        const environment = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
        environment.IS_REACT_ACT_ENVIRONMENT = false;
        try {
            screen.getByRole("button", { name: "Limpiar filtros" }).click();
            await Promise.resolve();
            const max = screen.getByLabelText("Monto máximo");
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
                max,
                "10.000",
            );
            max.dispatchEvent(new Event("input", { bubbles: true }));
            await new Promise((resolve) => setTimeout(resolve, 50));
        } finally {
            environment.IS_REACT_ACT_ENVIRONMENT = true;
        }

        expect(screen.getByLabelText("Nombre")).toHaveValue("");
        expect(shownNames()).toContain("Café");
    });
});
