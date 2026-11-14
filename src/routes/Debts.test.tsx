import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import DebtEditor from "./DebtEditor";
import Debts from "./Debts";
import { dayToText } from "../lib/dates";
import { timestampToDay } from "../lib/transactions";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, Contact, Debt, TransactionType, User } from "../types";

/**
 * RF9 on screen: the debts with what is owed each way, filtered through the
 * URL; registering one; and one debt with its payments, its surplus, where it
 * came from, and cancelling or deleting it. The store's actions are spies;
 * the store itself is real.
 */

const initialDebts = useDebts.getState();
const initialContacts = useContacts.getState();
const initialTypes = useTransactionTypes.getState();
const initialAccounts = useAccounts.getState();
const initialTransactions = useTransactions.getState();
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
 * A person of the circle.
 */
function aContact(id: string, name: string, overrides: Partial<Contact> = {}): Contact {
    return {
        ...stamps,
        id,
        userId: "user-1",
        linkedUserId: null,
        name,
        status: "NONE",
        debtPermission: "NONE",
        ...overrides,
    };
}

/**
 * A CLP debt with Ana in Salud, owed by the user and open, unless told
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
        typeId: "salud",
        name: id,
        currency: "CLP",
        amount: 20000,
        paidAmount: 0,
        exchangeRate: 1,
        baseAmount: 20000,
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

const salud: TransactionType = {
    ...stamps,
    id: "salud",
    userId: "user-1",
    parentId: null,
    name: "Salud",
    icon: "💊",
    color: "#64748b",
    kind: "EXPENSE",
    isSystem: false,
    isImplicit: false,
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
 * A CLP transaction on the Cuenta RUT with a single line in Salud.
 */
function aTransaction(
    id: string,
    amount: number,
    overrides: Partial<TransactionWithItems> = {},
): TransactionWithItems {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "rut",
        accountRate: null,
        name: id,
        timestamp: "2026-09-15T15:00:00.000Z",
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
                typeId: "salud",
                name: id,
                currency: "CLP",
                quantity: 1,
                amount,
                exchangeRate: 1,
                baseAmount: amount,
                position: 0,
            },
        ],
        ...overrides,
    };
}

let actions: Record<string, Mock>;

beforeEach(() => {
    actions = {
        create: vi.fn().mockResolvedValue({ id: "nueva" }),
        update: vi.fn().mockResolvedValue(undefined),
        cancel: vi.fn().mockResolvedValue(undefined),
        remove: vi.fn().mockResolvedValue(undefined),
        createInverse: vi.fn().mockResolvedValue({ id: "inversa" }),
    };

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useDebts.setState(initialDebts, true);
    useDebts.setState({
        status: "ready",
        debts: [
            aDebt("Dentista", { paidAmount: 5000, status: "PARTIALLY_PAID" }),
            aDebt("Préstamo", { direction: "RECEIVABLE", contactId: "beto", amount: 50000 }),
            aDebt("Viejo", { contactId: null, status: "PAID", paidAmount: 20000 }),
            aDebt("Noviembre", { dueDate: "2026-11-02" }),
        ],
        load: vi.fn().mockResolvedValue(undefined),
        ...actions,
    });
    useContacts.setState(initialContacts, true);
    useContacts.setState({
        status: "ready",
        contacts: [
            aContact("ana", "Ana"),
            aContact("beto", "Beto", { deletedAt: "2026-10-02T12:00:00.000Z" }),
        ],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [salud],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [rut],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
});

/**
 * Renders the debt screens at a path.
 */
function renderAt(path: string): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/deudas" element={<Debts />} />
                <Route path="/deudas/nueva" element={<DebtEditor />} />
                <Route path="/deudas/:id" element={<DebtEditor />} />
            </Routes>
        </MemoryRouter>,
    );
}

/**
 * The names of the debts listed.
 */
function listed(): string[] {
    const list = screen.queryByRole("list", { name: "Deudas" });
    if (!list) return [];
    return within(list)
        .getAllByRole("link")
        .map((link) => link.querySelector("p")?.textContent ?? "");
}

describe("the list", () => {
    it("shows what is owed each way and the debts still owed, with their people", () => {
        renderAt("/deudas");

        const totals = screen.getByRole("region", { name: "Saldo con tus personas" });
        expect(totals).toHaveTextContent("Te deben$50.000");
        expect(totals).toHaveTextContent("Debes$35.000");
        expect(listed()).toEqual(["Dentista", "Préstamo", "Noviembre"]);
        expect(screen.getByRole("link", { name: /Dentista/ })).toHaveTextContent(
            "Debes · Ana · del 01/10/2026 · vence 20/10/2026",
        );
        expect(screen.getByRole("link", { name: /Dentista/ })).toHaveTextContent(
            "$15.000Pagada en parte · de $20.000",
        );
        expect(screen.getByRole("link", { name: /Préstamo/ })).toHaveTextContent(
            "Te deben · Beto (eliminada)",
        );
    });

    it("opens on the month of the due dates the month's summary links to, until asked for every date", async () => {
        const events = userEvent.setup();
        renderAt("/deudas?tipo=en-contra&fecha=limite&mes=2026-10&categoria=salud");

        expect(listed()).toEqual(["Dentista"]);
        expect(screen.getByRole("radio", { name: "Un mes" })).toBeChecked();
        expect(screen.getByText("octubre de 2026")).toBeInTheDocument();
        expect(screen.getByLabelText(/^Según/)).toHaveValue("DUE");

        await events.click(screen.getByRole("radio", { name: "Todas" }));
        expect(listed()).toEqual(["Dentista", "Noviembre"]);
        expect(screen.queryByLabelText(/^Según/)).not.toBeInTheDocument();
    });

    it("still opens a remembered link with the due month the summary used to send", () => {
        renderAt("/deudas?tipo=en-contra&vence=2026-10&categoria=salud");

        expect(listed()).toEqual(["Dentista"]);
        expect(screen.getByLabelText(/^Según/)).toHaveValue("DUE");
    });

    it("steps through the months by the day each debt arose, a mirror on the day its creator spent", async () => {
        const events = userEvent.setup();
        useDebts.setState({
            debts: [
                aDebt("Septiembre", { date: "2026-09-10" }),
                // Registered by Beto in October for a September lunch: the
                // mirror carries the day of Beto's transaction.
                aDebt("Del almuerzo de Beto", {
                    date: "2026-09-28",
                    createdByUserId: "user-2",
                    sharedId: "su-deuda",
                    createdAt: "2026-10-03T15:00:00.000Z",
                }),
                aDebt("Octubre", { date: "2026-10-03" }),
            ],
        });
        renderAt("/deudas?mes=2026-10");

        expect(listed()).toEqual(["Octubre"]);
        expect(screen.getByLabelText(/^Según/)).toHaveValue("DATE");

        await events.click(screen.getByRole("button", { name: "Mes anterior" }));
        expect(screen.getByText("septiembre de 2026")).toBeInTheDocument();
        expect(listed()).toEqual(["Septiembre", "Del almuerzo de Beto"]);
    });

    it("narrows by a custom range that starts as the month left, and totals what is left of the ones shown", async () => {
        const events = userEvent.setup();
        useDebts.setState({
            debts: [
                aDebt("Septiembre", { date: "2026-09-10" }),
                aDebt("Del almuerzo", {
                    direction: "RECEIVABLE",
                    amount: 8000,
                    originId: "Almuerzo-0",
                    date: "2026-09-28",
                }),
                aDebt("Octubre", { date: "2026-10-03" }),
            ],
        });
        renderAt("/deudas?mes=2026-09");

        await events.click(screen.getByRole("radio", { name: "Rango personalizado" }));
        expect(screen.getByLabelText("Desde")).toHaveValue("01/09/2026");
        expect(screen.getByLabelText("Hasta")).toHaveValue("30/09/2026");
        expect(listed()).toEqual(["Septiembre", "Del almuerzo"]);

        await events.clear(screen.getByLabelText("Hasta"));
        expect(listed()).toEqual(["Septiembre", "Del almuerzo", "Octubre"]);
        await events.type(screen.getByLabelText("Hasta"), "30092026");

        expect(listed()).toEqual(["Septiembre", "Del almuerzo"]);
        const total = screen.getByRole("region", { name: "Total de lo mostrado" });
        expect(total).toHaveTextContent("Te deben$8.000");
        expect(total).toHaveTextContent("Debes$20.000");
        expect(total).toHaveTextContent("Neto$-12.000");
        expect(screen.getByRole("region", { name: "Saldo con tus personas" })).toHaveTextContent(
            "Debes$40.000",
        );
    });

    it("shows the settled ones on request, a purged person's without anyone", async () => {
        const events = userEvent.setup();
        renderAt("/deudas");

        await events.selectOptions(screen.getByLabelText("Estado"), "SETTLED");

        expect(listed()).toEqual(["Viejo"]);
        expect(screen.getByRole("link", { name: /Viejo/ })).toHaveTextContent(
            "Sin persona (purgada)",
        );
    });
});

describe("going back to the list", () => {
    it("finds it filtered as it was, after opening a debt and after deleting it", async () => {
        const events = userEvent.setup();
        renderAt("/deudas?tipo=en-contra&fecha=limite&mes=2026-10&categoria=salud");

        await events.click(screen.getByRole("link", { name: /Dentista/ }));
        await events.click(screen.getByRole("link", { name: "Volver" }));
        expect(listed()).toEqual(["Dentista"]);
        expect(screen.getByText("octubre de 2026")).toBeInTheDocument();

        await events.click(screen.getByRole("link", { name: /Dentista/ }));
        await events.click(screen.getByRole("button", { name: "Eliminar deuda" }));
        await events.click(screen.getByRole("button", { name: "Eliminar" }));
        expect(await screen.findByText("octubre de 2026")).toBeInTheDocument();
        expect(listed()).toEqual(["Dentista"]);
    });
});

describe("a new debt the user owes (decision 160)", () => {
    it("says the one who lent should register it from their app, with a way to invite them", async () => {
        const events = userEvent.setup();
        renderAt("/deudas/nueva");

        await events.click(screen.getByText("Debo yo"));
        expect(screen.getByText(/Lo mejor es que quien te prestó la anote/)).toBeInTheDocument();
        await events.selectOptions(screen.getByLabelText("Persona"), "ana");

        expect(screen.getByText(/la anote desde su app/)).toHaveTextContent(
            "Lo mejor es que Ana la anote desde su app",
        );
        expect(screen.getByRole("link", { name: "Invitar a Ana a la App" })).toHaveAttribute(
            "href",
            "/personas/ana",
        );
    });

    it("warns that a connected person may have registered it already, so it is not counted twice", async () => {
        const events = userEvent.setup();
        useContacts.setState({
            contacts: [aContact("ana", "Ana", { status: "ACCEPTED", linkedUserId: "user-ana" })],
        });
        renderAt("/deudas/nueva");

        await events.click(screen.getByText("Debo yo"));
        await events.selectOptions(screen.getByLabelText("Persona"), "ana");

        expect(screen.getByText(/está conectada contigo/)).toHaveTextContent(
            "No la anotes de nuevo, o quedaría dos veces.",
        );
        expect(screen.queryByRole("link", { name: /Invitar/ })).not.toBeInTheDocument();
    });

    it("says nothing of it for a debt owed to the user, which is theirs to register", async () => {
        const events = userEvent.setup();
        renderAt("/deudas/nueva");

        await events.click(screen.getByText("Me deben"));

        expect(screen.queryByText(/la anote desde su app/)).not.toBeInTheDocument();
    });
});

describe("a new debt", () => {
    it("is registered with what the user typed, and goes back to the list", async () => {
        const events = userEvent.setup();
        renderAt("/deudas/nueva");

        await events.click(screen.getByText("Me deben"));
        await events.type(screen.getByLabelText("Nombre"), "Préstamo");
        await events.selectOptions(screen.getByLabelText("Persona"), "ana");
        await events.selectOptions(screen.getByLabelText("Categoría"), "salud");
        await events.type(screen.getByLabelText("Monto (CLP)"), "30000");
        await events.type(screen.getByLabelText(/Fecha límite/), "15112026");
        // It arose today unless the user says otherwise.
        expect(screen.getByLabelText(/^Fecha\s*El día/)).toHaveValue(
            dayToText(timestampToDay(new Date().toISOString(), user.timezone)),
        );
        await events.clear(screen.getByLabelText(/^Fecha\s*El día/));
        await events.type(screen.getByLabelText(/^Fecha\s*El día/), "28102026");
        await events.click(screen.getByRole("button", { name: "Registrar deuda" }));

        expect(actions.create).toHaveBeenCalledWith({
            direction: "RECEIVABLE",
            name: "Préstamo",
            contactId: "ana",
            typeId: "salud",
            currency: "CLP",
            amount: 30000,
            exchangeRate: 1,
            date: "2026-10-28",
            dueDate: "2026-11-15",
            lines: [],
        });
        expect(await screen.findByRole("heading", { name: "Deudas" })).toBeInTheDocument();
    });

    it("details what the debt is made of, its amount becoming the lines' sum (decision 166)", async () => {
        const events = userEvent.setup();
        renderAt("/deudas/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Súper");
        await events.selectOptions(screen.getByLabelText("Persona"), "ana");
        await events.selectOptions(screen.getByLabelText("Categoría"), "salud");
        await events.type(screen.getByLabelText("Monto (CLP)"), "7980");
        await events.click(screen.getByRole("button", { name: "Agregar línea" }));
        await events.type(screen.getByLabelText("Línea 1"), "Leche");
        expect(screen.getByLabelText("Monto 1")).toHaveValue("7.980");
        await events.click(screen.getByRole("button", { name: "Agregar línea" }));
        await events.type(screen.getByLabelText("Línea 2"), "Leche condensada");
        await events.type(screen.getByLabelText("Monto 2"), "4590");

        expect(screen.getByLabelText(/^Monto \(CLP\)/)).toHaveValue("12.570");
        await events.click(screen.getByRole("button", { name: "Registrar deuda" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({
                amount: 12570,
                lines: [
                    { name: "Leche", amount: 7980 },
                    { name: "Leche condensada", amount: 4590 },
                ],
            }),
        );
    });

    it("goes back to a typed amount when its last line is removed", async () => {
        const events = userEvent.setup();
        renderAt("/deudas/nueva");

        await events.click(screen.getByRole("button", { name: "Agregar línea" }));
        await events.type(screen.getByLabelText("Monto 1"), "5000");
        await events.click(screen.getByRole("button", { name: "Quitar línea 1" }));

        expect(screen.queryByLabelText("Línea 1")).not.toBeInTheDocument();
        expect(screen.getByLabelText("Monto (CLP)")).toHaveValue("5.000");
    });

    it("suggests the last rate typed for a foreign currency, which the user can change (RF11)", async () => {
        const amazon = aTransaction("Amazon", -20);
        useTransactions.setState({
            transactions: [
                { ...amazon, items: [{ ...amazon.items[0], currency: "USD", exchangeRate: 945 }] },
            ],
        });
        const events = userEvent.setup();
        renderAt("/deudas/nueva");

        expect(screen.queryByLabelText(/Tipo de cambio/)).not.toBeInTheDocument();
        await events.selectOptions(screen.getByLabelText(/Moneda/), "USD");
        expect(screen.getByLabelText(/Tipo de cambio/)).toHaveValue("945");
        await events.selectOptions(screen.getByLabelText(/Moneda/), "EUR");
        expect(screen.getByLabelText(/Tipo de cambio/)).toHaveValue("");
    });

    it("starts with the person it was opened for, offering only active people", () => {
        renderAt("/deudas/nueva?persona=ana");

        const person = screen.getByLabelText("Persona");
        expect(person).toHaveValue("ana");
        expect(within(person).queryByText(/Beto/)).not.toBeInTheDocument();
    });

    it("asks for someone in the circle first", () => {
        useContacts.setState({ contacts: [] });
        renderAt("/deudas/nueva");

        expect(screen.getByText(/Una deuda es con alguien de tu círculo/)).toBeInTheDocument();
        expect(screen.queryByLabelText("Nombre")).not.toBeInTheDocument();
    });
});

describe("a debt", () => {
    it("shows what was paid and what is left, its payments, and the way to pay the rest", () => {
        useTransactions.setState({
            transactions: [aTransaction("Abono", -5000, { paidDebtId: "Dentista" })],
        });
        renderAt("/deudas/Dentista");

        expect(screen.getByText("Pagado").nextElementSibling).toHaveTextContent("$5.000");
        expect(screen.getByText("Queda").nextElementSibling).toHaveTextContent("$15.000");
        expect(
            within(screen.getByRole("list", { name: "Pagos" })).getByRole("link"),
        ).toHaveTextContent("15/09/2026 · Abono$5.000");
        expect(screen.getByRole("link", { name: "Registrar pago" })).toHaveAttribute(
            "href",
            "/movimientos/nueva?deuda=Dentista",
        );
    });

    it("keeps the currency of a debt with payments", () => {
        useTransactions.setState({
            transactions: [aTransaction("Abono", -5000, { paidDebtId: "Dentista" })],
        });
        renderAt("/deudas/Dentista");

        expect(screen.getByLabelText(/Moneda/)).toHaveAttribute("readonly");
    });

    it("saves what the user changed", async () => {
        const events = userEvent.setup();
        renderAt("/deudas/Dentista");

        const amount = screen.getByLabelText("Monto (CLP)");
        await events.clear(amount);
        await events.type(amount, "25000");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(actions.update).toHaveBeenCalledWith(
            "Dentista",
            expect.objectContaining({ amount: 25000, contactId: "ana" }),
        );
        expect(await screen.findByText("Guardado")).toBeInTheDocument();
    });

    it("shows the surplus of an overpaid debt and turns it into the inverse debt on request", async () => {
        const events = userEvent.setup();
        useDebts.setState({
            debts: [aDebt("Dentista", { amount: 12000, paidAmount: 20000, status: "PAID" })],
        });
        renderAt("/deudas/Dentista");

        expect(screen.getByText(/Está pagada en exceso por/)).toHaveTextContent("$8.000");
        await events.click(screen.getByRole("button", { name: "Generar deuda inversa" }));
        expect(actions.createInverse).toHaveBeenCalledWith("Dentista");
    });

    it("links to the inverse debt once it exists, instead of offering another", () => {
        useDebts.setState({
            debts: [
                aDebt("Dentista", { amount: 12000, paidAmount: 20000, status: "PAID" }),
                aDebt("Excedente", { direction: "RECEIVABLE", originDebtId: "Dentista" }),
            ],
        });
        renderAt("/deudas/Dentista");

        expect(screen.getByRole("link", { name: "Ver la deuda inversa" })).toHaveAttribute(
            "href",
            "/deudas/Excedente",
        );
        expect(
            screen.queryByRole("button", { name: "Generar deuda inversa" }),
        ).not.toBeInTheDocument();
    });

    it("of a purged person asks for another before it can be paid", () => {
        useDebts.setState({ debts: [aDebt("Huérfana", { contactId: null })] });
        renderAt("/deudas/Huérfana");

        expect(screen.getByLabelText("Persona")).toHaveValue("");
        expect(screen.getByText(/asígnale una para poder pagarla/)).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "Registrar pago" })).not.toBeInTheDocument();
    });
});

describe("a debt adjudicated from a transaction", () => {
    beforeEach(() => {
        useDebts.setState({
            debts: [
                aDebt("Farmacia de Ana", {
                    direction: "RECEIVABLE",
                    originId: "Farmacia-0",
                    amount: 15000,
                    paidAmount: 5000,
                    status: "PARTIALLY_PAID",
                    date: "2026-09-12",
                }),
            ],
        });
        useTransactions.setState({ transactions: [aTransaction("Farmacia", -30000)] });
    });

    it("says where it came from and stays owed to the user, in its item's currency", () => {
        renderAt("/deudas/Farmacia de Ana");

        expect(screen.getByRole("link", { name: "Farmacia" })).toHaveAttribute(
            "href",
            "/movimientos/Farmacia",
        );
        expect(screen.getByText(/descuenta su monto del gasto de Salud/)).toHaveTextContent(
            "septiembre de 2026",
        );
        expect(screen.queryByText("Debo yo")).not.toBeInTheDocument();
        expect(screen.getByLabelText(/Moneda/)).toHaveAttribute("readonly");
        expect(screen.getByRole("link", { name: "Registrar cobro" })).toBeInTheDocument();
    });

    it("is dated by its transaction, which the form shows without letting it change", () => {
        renderAt("/deudas/Farmacia de Ana");

        const date = screen.getByLabelText(/^Fecha\s*La de la transacción/);
        expect(date).toHaveValue("12/09/2026");
        expect(date).toHaveAttribute("readonly");
        expect(screen.getByText(/· del 12\/09\/2026/)).toBeInTheDocument();
    });

    it("warns that cancelling gives back to a past month what was not collected", async () => {
        const events = userEvent.setup();
        renderAt("/deudas/Farmacia de Ana");

        await events.click(screen.getByRole("button", { name: "Anular deuda" }));
        expect(
            screen.getByText(/Los \$10.000 que no se cobraron vuelven al gasto de Salud/),
        ).toHaveTextContent("en septiembre de 2026, y cambian las cifras de ese mes");

        await events.click(screen.getByRole("button", { name: "Anular" }));
        expect(actions.cancel).toHaveBeenCalledWith("Farmacia de Ana");
    });
});

describe("closing a debt", () => {
    it("deletes it after asking", async () => {
        const events = userEvent.setup();
        renderAt("/deudas/Dentista");

        await events.click(screen.getByRole("button", { name: "Eliminar deuda" }));
        expect(actions.remove).not.toHaveBeenCalled();
        await events.click(screen.getByRole("button", { name: "Eliminar" }));

        expect(actions.remove).toHaveBeenCalledWith("Dentista");
    });

    it("shows a cancelled debt without offering to edit or cancel it again", () => {
        useDebts.setState({ debts: [aDebt("Dentista", { status: "CANCELLED" })] });
        renderAt("/deudas/Dentista");

        expect(screen.getByText("La deuda está anulada.")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Guardar cambios" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Anular deuda" })).not.toBeInTheDocument();
    });
});

describe("a shared debt", () => {
    beforeEach(() => {
        useContacts.setState({
            contacts: [aContact("ana", "Ana", { linkedUserId: "user-ana", status: "ACCEPTED" })],
        });
    });

    it("is only read on the other side, which answers it and picks its category", async () => {
        const events = userEvent.setup();
        const answer = vi.fn().mockResolvedValue(undefined);
        const setType = vi.fn().mockResolvedValue(undefined);
        useDebts.setState({
            debts: [
                aDebt("Spotify", {
                    createdByUserId: "user-ana",
                    sharedId: "ana-debt",
                    approvalStatus: "PENDING",
                }),
            ],
            answer,
            setType,
        });
        renderAt("/deudas/Spotify");

        expect(screen.getByText(/La creó Ana: solo esa persona la cambia/)).toBeInTheDocument();
        expect(screen.getByText(/Espera tu respuesta/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Guardar cambios" })).not.toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Eliminar deuda" })).not.toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "Registrar pago" })).not.toBeInTheDocument();
        expect(screen.getByText("Acéptala para registrar pagos.")).toBeInTheDocument();

        await events.click(screen.getByRole("button", { name: "Aceptar" }));
        expect(answer).toHaveBeenCalledWith("Spotify", "ACCEPTED", 1);

        await events.click(screen.getByRole("button", { name: "Guardar categoría" }));
        expect(setType).toHaveBeenCalledWith("Spotify", "salud");
    });

    it("asks for the user's rate before accepting one in another currency", async () => {
        const events = userEvent.setup();
        const answer = vi.fn().mockResolvedValue(undefined);
        useDebts.setState({
            debts: [
                aDebt("Hotel", {
                    createdByUserId: "user-ana",
                    sharedId: "ana-debt",
                    approvalStatus: "PENDING",
                    currency: "USD",
                    amount: 100,
                }),
            ],
            answer,
        });
        renderAt("/deudas/Hotel");

        await events.clear(screen.getByLabelText(/Tipo de cambio/));
        await events.type(screen.getByLabelText(/Tipo de cambio/), "950,5");
        await events.click(screen.getByRole("button", { name: "Aceptar" }));

        expect(answer).toHaveBeenCalledWith("Hotel", "ACCEPTED", 950.5);
    });

    it("tells its creator how the other side answered", () => {
        useDebts.setState({
            debts: [aDebt("Préstamo", { sharedId: "Préstamo", approvalStatus: "REJECTED" })],
        });
        renderAt("/deudas/Préstamo");

        expect(screen.getByRole("heading", { name: "Compartida con Ana" })).toBeInTheDocument();
        expect(screen.getByText(/Ana la rechazó/)).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Guardar cambios" })).toBeInTheDocument();
        expect(screen.queryByRole("link", { name: "Registrar pago" })).not.toBeInTheDocument();
    });

    it("lets its creator register a payment while the other side has not answered", () => {
        useDebts.setState({
            debts: [aDebt("Préstamo", { sharedId: "Préstamo", approvalStatus: "PENDING" })],
        });
        renderAt("/deudas/Préstamo");

        expect(screen.getByRole("link", { name: "Registrar pago" })).toBeInTheDocument();
    });

    it("offers to share an open debt from before the connection", async () => {
        const events = userEvent.setup();
        const share = vi.fn().mockResolvedValue(undefined);
        useDebts.setState({ debts: [aDebt("Asado")], share });
        renderAt("/deudas/Asado");

        await events.click(screen.getByRole("button", { name: "Compartir con Ana" }));

        expect(share).toHaveBeenCalledWith("Asado");
        expect(screen.getByText(/Ana la verá al sincronizar/)).toBeInTheDocument();
    });

    it("shows what the other side paid, and records it in an account of the user's", async () => {
        const events = userEvent.setup();
        const recordNotice = vi.fn().mockResolvedValue(undefined);
        useDebts.setState({
            debts: [
                aDebt("Asado", {
                    direction: "RECEIVABLE",
                    sharedId: "Asado",
                    approvalStatus: "ACCEPTED",
                    paidAmount: 10000,
                    status: "PARTIALLY_PAID",
                }),
            ],
            notices: [
                {
                    ...stamps,
                    id: "notice-1",
                    userId: "user-1",
                    debtId: "Asado",
                    sourceId: "payment-of-ana",
                    amount: 10000,
                    paidAt: "2026-10-12T15:00:00.000Z",
                    transactionId: null,
                },
            ],
            recordNotice,
        });
        renderAt("/deudas/Asado");

        const list = screen.getByRole("list", { name: "Pagos registrados por la otra persona" });
        expect(list).toHaveTextContent("12/10/2026 · Ana pagó");
        expect(list).toHaveTextContent("$10.000");
        await events.click(screen.getByRole("button", { name: "Anotar en Cuenta RUT" }));

        expect(recordNotice).toHaveBeenCalledWith("notice-1", "rut");
    });

    it("sets aside a payment of the other side the user registered on their own, which can still be recorded", async () => {
        const events = userEvent.setup();
        const dismissNotice = vi.fn().mockResolvedValue(undefined);
        const notice = {
            ...stamps,
            id: "notice-1",
            userId: "user-1",
            debtId: "Asado",
            sourceId: "payment-of-ana",
            amount: 10000,
            paidAt: "2026-10-12T15:00:00.000Z",
            transactionId: null,
        };
        useDebts.setState({
            debts: [aDebt("Asado", { direction: "RECEIVABLE", sharedId: "Asado" })],
            notices: [notice],
            dismissNotice,
        });
        renderAt("/deudas/Asado");

        await events.click(screen.getByRole("button", { name: "No anotar" }));
        expect(dismissNotice).toHaveBeenCalledWith("notice-1");

        useDebts.setState({ notices: [{ ...notice, dismissedAt: "2026-10-13T12:00:00.000Z" }] });
        expect(await screen.findByText("Lo dejaste sin anotar.")).toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Anotar en Cuenta RUT" })).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "No anotar" })).not.toBeInTheDocument();
    });

    it("leads from the list to a payment of the other side still to record, even once it settled the debt", () => {
        useDebts.setState({
            debts: [aDebt("Asado", { sharedId: "Asado", status: "PAID", paidAmount: 20000 })],
            notices: [
                {
                    ...stamps,
                    id: "notice-1",
                    userId: "user-1",
                    debtId: "Asado",
                    sourceId: "payment-of-ana",
                    amount: 20000,
                    paidAt: "2026-10-12T15:00:00.000Z",
                    transactionId: null,
                },
            ],
        });
        renderAt("/deudas");

        expect(listed()).toEqual([]);
        expect(
            screen.getByRole("link", { name: /Con tus personas: 1 pago por anotar/ }),
        ).toHaveAttribute("href", "/avisos");
    });

    it("says in the list which debts wait for an answer", () => {
        useDebts.setState({
            debts: [
                aDebt("Spotify", {
                    createdByUserId: "user-ana",
                    sharedId: "ana-debt",
                    approvalStatus: "PENDING",
                }),
                aDebt("Préstamo", { sharedId: "Préstamo", approvalStatus: "PENDING" }),
            ],
        });
        renderAt("/deudas");

        expect(screen.getByRole("link", { name: /Spotify/ })).toHaveTextContent(
            "Espera tu respuesta",
        );
        expect(screen.getByRole("link", { name: /Préstamo/ })).toHaveTextContent(
            "Espera su respuesta",
        );
    });
});
