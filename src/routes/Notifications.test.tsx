import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import Notifications from "./Notifications";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useNotifications } from "../stores/notifications";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    Contact,
    Debt,
    DebtPaymentNotice,
    Notification,
    TransactionType,
    User,
} from "../types";

/**
 * RF12b on screen (decision 145): what waits for the user from their
 * connections, in one place and in words, answered or set aside right there.
 * The stores' actions are spies.
 */

const initialNotifications = useNotifications.getState();
const initialDebts = useDebts.getState();
const initialContacts = useContacts.getState();
const initialAccounts = useAccounts.getState();
const initialSession = useSession.getState();
const initialTypes = useTransactionTypes.getState();

const stamps = {
    createdAt: "2026-10-20T12:00:00.000Z",
    updatedAt: "2026-10-20T12:00:00.000Z",
    deletedAt: null,
};

const user: User = {
    ...stamps,
    id: "user-1",
    name: "Bruno",
    baseCurrency: "CLP",
    timezone: "America/Santiago",
    uid: "auth-uid",
    email: "bruno@correo.com",
};

const pauly: Contact = {
    ...stamps,
    id: "pauly",
    userId: "user-1",
    linkedUserId: "user-pauly",
    name: "Pauly",
    status: "ACCEPTED",
    debtPermission: "MANUAL_REVIEW",
};

/**
 * An expense category of the user's; `isSystem` makes it the wildcard.
 */
function aType(id: string, name: string, isSystem = false): TransactionType {
    return {
        ...stamps,
        id,
        userId: "user-1",
        parentId: null,
        name,
        icon: "",
        color: "#64748b",
        kind: "EXPENSE",
        isSystem,
        isImplicit: false,
    };
}

/**
 * An account of the user's in pesos.
 */
function anAccount(id: string, name: string): Account {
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
    };
}

/**
 * A CLP debt with Pauly, shared and accepted, owed to the user, unless told
 * otherwise.
 */
function aDebt(id: string, overrides: Partial<Debt> = {}): Debt {
    return {
        ...stamps,
        id,
        userId: "user-1",
        createdByUserId: "user-1",
        contactId: "pauly",
        sharedId: id,
        direction: "RECEIVABLE",
        typeId: "salud",
        name: id,
        currency: "CLP",
        amount: 20000,
        paidAmount: 0,
        exchangeRate: 1,
        baseAmount: 20000,
        paidBaseAmount: 0,
        status: "OPEN",
        approvalStatus: "ACCEPTED",
        date: "2026-10-01",
        dueDate: null,
        paidAt: null,
        originId: null,
        originDebtId: null,
        lines: [],
        ...overrides,
    };
}

/**
 * A notice about Pauly.
 */
function aNotice(
    id: string,
    kind: Notification["kind"],
    overrides: Partial<Notification> = {},
): Notification {
    return {
        ...stamps,
        id,
        userId: "user-1",
        kind,
        contactId: "pauly",
        name: "Pauly",
        debtId: null,
        subject: null,
        ...overrides,
    };
}

/**
 * A payment Pauly registered of a debt, not recorded yet.
 */
function aPayment(id: string, overrides: Partial<DebtPaymentNotice> = {}): DebtPaymentNotice {
    return {
        ...stamps,
        id,
        userId: "user-1",
        debtId: "Luz",
        sourceId: `source-${id}`,
        amount: 5000,
        paidAt: "2026-10-12T15:00:00.000Z",
        transactionId: null,
        dismissedAt: null,
        ...overrides,
    };
}

const actions = {
    dismiss: vi.fn().mockResolvedValue(undefined),
    dismissAll: vi.fn().mockResolvedValue(undefined),
    answer: vi.fn().mockResolvedValue(undefined),
    setType: vi.fn().mockResolvedValue(undefined),
    recordNotice: vi.fn().mockResolvedValue(undefined),
    dismissNotice: vi.fn().mockResolvedValue(undefined),
};

beforeEach(() => {
    vi.clearAllMocks();
    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useNotifications.setState(initialNotifications, true);
    useNotifications.setState({
        status: "ready",
        notifications: [],
        load: vi.fn().mockResolvedValue(undefined),
        dismiss: actions.dismiss,
        dismissAll: actions.dismissAll,
    });
    useDebts.setState(initialDebts, true);
    useDebts.setState({
        status: "ready",
        debts: [],
        notices: [],
        series: [],
        load: vi.fn().mockResolvedValue(undefined),
        answer: actions.answer,
        setType: actions.setType,
        recordNotice: actions.recordNotice,
        dismissNotice: actions.dismissNotice,
    });
    useContacts.setState(initialContacts, true);
    useContacts.setState({
        status: "ready",
        contacts: [pauly],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [anAccount("rut", "Cuenta RUT"), anAccount("corriente", "Cuenta corriente")],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [aType("otros", "Otros", true), aType("salud", "Salud"), aType("ocio", "Ocio")],
        load: vi.fn().mockResolvedValue(undefined),
    });
});

/**
 * Renders the screen.
 */
function renderIt(): void {
    render(
        <MemoryRouter>
            <Notifications />
        </MemoryRouter>,
    );
}

describe("the inbox", () => {
    it("says when nothing waits", () => {
        renderIt();

        expect(screen.getByRole("heading", { name: "Todo al día" })).toBeInTheDocument();
    });

    it("answers a debt shared with the user right there, without looking for it", async () => {
        const events = userEvent.setup();
        useDebts.setState({
            debts: [
                aDebt("Cena", {
                    createdByUserId: "user-pauly",
                    sharedId: "pauly-cena",
                    direction: "PAYABLE",
                    approvalStatus: "PENDING",
                    amount: 12000,
                }),
            ],
        });
        renderIt();

        const item = within(screen.getByRole("list", { name: "Por responder" })).getByRole(
            "listitem",
        );
        expect(item).toHaveTextContent("Pauly dice que le debes");
        expect(item).toHaveTextContent("$12.000");
        await events.click(within(item).getByRole("button", { name: "Aceptar" }));

        expect(actions.answer).toHaveBeenCalledWith("Cena", "ACCEPTED", 1, undefined);
    });

    it("accepts a debt straight into the category chosen, so it does not stay in Otros (decision 161)", async () => {
        const events = userEvent.setup();
        useDebts.setState({
            debts: [
                aDebt("Cena", {
                    createdByUserId: "user-pauly",
                    sharedId: "pauly-cena",
                    direction: "PAYABLE",
                    approvalStatus: "PENDING",
                    typeId: "otros",
                }),
            ],
        });
        renderIt();

        const item = within(screen.getByRole("list", { name: "Por responder" })).getByRole(
            "listitem",
        );
        const picker = within(item).getByRole("combobox", { name: "Categoría de Cena" });
        // The wildcard is where it already is, so it is not offered.
        expect(within(picker).queryByRole("option", { name: /^Otros/ })).not.toBeInTheDocument();
        await events.selectOptions(picker, "ocio");
        await events.click(within(item).getByRole("button", { name: "Aceptar" }));

        expect(actions.answer).toHaveBeenCalledWith("Cena", "ACCEPTED", 1, "ocio");
    });

    it("keeps asking for a category while a shared debt the user counts sits in Otros (decision 161)", async () => {
        const events = userEvent.setup();
        useDebts.setState({
            debts: [
                aDebt("Luz", {
                    createdByUserId: "user-pauly",
                    sharedId: "pauly-luz",
                    direction: "PAYABLE",
                    approvalStatus: "AUTO",
                    typeId: "otros",
                    amount: 15000,
                }),
                aDebt("Agua", {
                    createdByUserId: "user-pauly",
                    sharedId: "pauly-agua",
                    approvalStatus: "AUTO",
                    typeId: "salud",
                }),
            ],
        });
        renderIt();

        const item = within(screen.getByRole("list", { name: "Sin categoría" })).getByRole(
            "listitem",
        );
        expect(item).toHaveTextContent("Le debes a Pauly");
        expect(item).toHaveTextContent("$15.000");
        const save = within(item).getByRole("button", { name: "Guardar categoría" });
        expect(save).toBeDisabled();

        await events.selectOptions(
            within(item).getByRole("combobox", { name: "Categoría de Luz" }),
            "salud",
        );
        await events.click(save);

        expect(actions.setType).toHaveBeenCalledWith("Luz", "salud");
    });

    it("sends one in another currency to its page, which asks for the user's rate", () => {
        useDebts.setState({
            debts: [
                aDebt("Hotel", {
                    createdByUserId: "user-pauly",
                    sharedId: "pauly-hotel",
                    approvalStatus: "PENDING",
                    currency: "USD",
                    amount: 100,
                }),
            ],
        });
        renderIt();

        expect(screen.queryByRole("button", { name: "Aceptar" })).not.toBeInTheDocument();
        expect(
            screen.getByRole("link", { name: /Responder con tu tipo de cambio/ }),
        ).toHaveAttribute("href", "/deudas/Hotel");
    });

    it("records a payment of the other side in the account chosen, or sets it aside", async () => {
        const events = userEvent.setup();
        useDebts.setState({
            debts: [aDebt("Luz", { paidAmount: 5000, status: "PARTIALLY_PAID" })],
            notices: [aPayment("pago-1")],
        });
        renderIt();

        const item = within(screen.getByRole("list", { name: "Pagos por anotar" })).getByRole(
            "listitem",
        );
        expect(item).toHaveTextContent("Pauly pagó «Luz»");
        expect(item).toHaveTextContent("12/10/2026");
        expect(item).toHaveTextContent("$5.000");
        await events.selectOptions(within(item).getByLabelText(/Cuenta donde anotar/), "corriente");
        await events.click(
            within(item).getByRole("button", { name: "Anotar en Cuenta corriente" }),
        );
        expect(actions.recordNotice).toHaveBeenCalledWith("pago-1", "corriente");

        await events.click(within(item).getByRole("button", { name: "No anotar" }));
        expect(actions.dismissNotice).toHaveBeenCalledWith("pago-1");
    });

    it("tells of a recorded payment the other side deleted, until seen", async () => {
        const events = userEvent.setup();
        useDebts.setState({
            debts: [aDebt("Luz")],
            notices: [
                aPayment("pago-1", {
                    transactionId: "mi-movimiento",
                    deletedAt: "2026-10-21T12:00:00.000Z",
                }),
            ],
        });
        renderIt();

        expect(
            screen.getByText(/Pauly eliminó un pago de \$5\.000 de «Luz» que anotaste/),
        ).toBeInTheDocument();
        expect(screen.getByRole("link", { name: /Ver tu movimiento/ })).toHaveAttribute(
            "href",
            "/movimientos/mi-movimiento",
        );
        await events.click(screen.getByRole("button", { name: "Entendido" }));
        expect(actions.dismissNotice).toHaveBeenCalledWith("pago-1");
    });

    it("keeps a rejected debt of the user's in view, saying what it gave back", () => {
        useDebts.setState({
            debts: [
                aDebt("Uber", { approvalStatus: "REJECTED", originId: "item-1", amount: 4000 }),
            ],
        });
        renderIt();

        expect(
            within(screen.getByRole("list", { name: "Rechazadas" })).getByRole("listitem"),
        ).toHaveTextContent("Pauly rechazó «Uber». $4.000 vuelven a tu gasto.");
    });
});

describe("the news", () => {
    it("say in words what happened, with the day, and are forgotten once read", async () => {
        const events = userEvent.setup();
        useNotifications.setState({
            notifications: [
                aNotice("accepted", "CONNECTION_ACCEPTED"),
                aNotice("broken", "CONNECTION_BROKEN"),
            ],
        });
        renderIt();

        expect(screen.getByRole("link", { name: /Pauly aceptó tu invitación/ })).toHaveAttribute(
            "href",
            "/personas/pauly",
        );
        expect(screen.getByText(/Pauly se desconectó de ti/)).toBeInTheDocument();
        expect(screen.getAllByText("20/10/2026")).toHaveLength(2);

        await events.click(screen.getAllByRole("button", { name: "Entendido" })[0]);
        expect(actions.dismiss).toHaveBeenCalledWith("accepted");

        await events.click(screen.getByRole("button", { name: "Marcar todo como leído" }));
        expect(actions.dismissAll).toHaveBeenCalled();
    });

    it("say what each step of a shared debt was, leading to the debt", () => {
        useDebts.setState({
            debts: [
                aDebt("Super", {
                    createdByUserId: "user-pauly",
                    sharedId: "pauly-super",
                    direction: "PAYABLE",
                    amount: 8000,
                    dueDate: "2026-11-05",
                }),
                aDebt("Uber", { approvalStatus: "REJECTED", status: "CANCELLED" }),
                aDebt("Luz", { status: "PAID", paidAmount: 20000 }),
            ],
        });
        useNotifications.setState({
            notifications: [
                aNotice("received", "DEBT_RECEIVED", { debtId: "Super", subject: "Super" }),
                aNotice("changed", "DEBT_CHANGED", { debtId: "Super", subject: "Super" }),
                aNotice("accepted", "DEBT_ACCEPTED", { debtId: "Luz", subject: "Luz" }),
                aNotice("settled", "DEBT_SETTLED", { debtId: "Luz", subject: "Luz" }),
                aNotice("cancelled", "DEBT_CANCELLED", { subject: "Taxi" }),
                aNotice("deleted", "DEBT_DELETED", { subject: "Cine" }),
            ],
        });
        renderIt();

        const news = screen.getByRole("list", { name: "Novedades" });
        expect(
            within(news).getByRole("link", {
                name: "Pauly registró «Super»: le debes $8.000. Ya cuenta en tu presupuesto.",
            }),
        ).toHaveAttribute("href", "/deudas/Super");
        expect(news).toHaveTextContent(
            "Pauly cambió «Super»: ahora le debes $8.000, vence el 05/11/2026.",
        );
        expect(news).toHaveTextContent("Pauly aceptó «Luz».");
        expect(news).toHaveTextContent("«Luz» quedó saldada con lo que registró Pauly.");
        expect(news).toHaveTextContent("Pauly anuló «Taxi»: ya no cuenta en tu presupuesto.");
        expect(news).toHaveTextContent("Pauly eliminó «Cine».");
    });
});
