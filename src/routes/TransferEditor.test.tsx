import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import TransferEditor from "./TransferEditor";
import TransactionEditor from "./TransactionEditor";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, TransactionType, User } from "../types";

/**
 * RF5 in the form: a transfer is asked as two accounts and an amount, what
 * arrives is asked apart only across currencies, and the store gets the whole
 * transfer, never a leg.
 */

const initialTransactions = useTransactions.getState();
const initialStatements = useStatements.getState();
const initialAccounts = useAccounts.getState();
const initialTypes = useTransactionTypes.getState();
const initialSession = useSession.getState();
const initialRecurring = useRecurring.getState();
const initialInstallments = useInstallments.getState();
const initialDebts = useDebts.getState();
const initialSavings = useSavings.getState();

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
        icon: "🔁",
        color: "#64748b",
        kind: "TRANSFER",
        isSystem: false,
        isImplicit: false,
        ...overrides,
    };
}

const rut = anAccount("rut", "Cuenta RUT");
const savings = anAccount("savings", "Cuenta de ahorro");
const dollars = anAccount("dollars", "Dólares", { currency: "USD" });
const euros = anAccount("euros", "Euros", { currency: "EUR" });
const closed = anAccount("closed", "Cerrada", { deletedAt: "2026-10-01T13:00:00.000Z" });

const traspaso = aType("traspaso", "Traspaso", { isSystem: true });
const ahorro = aType("ahorro", "Ahorro", { icon: "🐷" });
const supermercado = aType("super", "Supermercado", { kind: "EXPENSE", icon: "🛒" });

/**
 * A stored transfer's two legs, the leaving one first. `rate` converts the
 * leaving leg to the base currency.
 */
function aTransfer(
    id: string,
    from: [string | null, string, number],
    to: [string | null, string, number],
    rate = 1,
): TransactionWithItems[] {
    return [
        aLeg(`${id}-out`, id, from[0], from[1], -from[2], rate),
        aLeg(`${id}-in`, id, ...to, 1),
    ];
}

/**
 * One leg of a transfer, with its single item in the Ahorro category.
 */
function aLeg(
    id: string,
    transferId: string,
    accountId: string | null,
    currency: string,
    amount: number,
    rate: number,
): TransactionWithItems {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId,
        name: "Al ahorro",
        timestamp: "2026-09-20T15:00:00.000Z",
        accountRate: null,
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
                typeId: "ahorro",
                name: "Al ahorro",
                currency,
                quantity: 1,
                amount,
                exchangeRate: rate,
                baseAmount: amount * rate,
                position: 0,
            },
        ],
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

    // 23:00 of the 1st in Santiago, already the 2nd in UTC.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-02T02:00:00.000Z"));

    actions = {
        createTransfer: vi.fn().mockResolvedValue(undefined),
        updateTransfer: vi.fn().mockResolvedValue(undefined),
        removeTransfer: vi.fn().mockResolvedValue(undefined),
    };

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [
            ...aTransfer("t1", ["rut", "CLP", 100000], ["savings", "CLP", 100000]),
            ...aTransfer("t2", [null, "USD", 100], ["closed", "CLP", 95000], 950),
        ],
        load: vi.fn().mockResolvedValue(undefined),
        ...actions,
    });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [rut, savings, dollars, euros, closed],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [traspaso, ahorro, supermercado],
        load: vi.fn().mockResolvedValue(undefined),
    });
    // The transaction editor reads the recurrences too, for an occurrence it
    // pays, and the transfer editor them, the debts and the savings, for an
    // occurrence of a saving it executes.
    useInstallments.setState(initialInstallments, true);
    useInstallments.setState({
        status: "ready",
        load: vi.fn().mockResolvedValue(undefined),
    });
    useRecurring.setState(initialRecurring, true);
    useRecurring.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
    useDebts.setState(initialDebts, true);
    useDebts.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
    useSavings.setState(initialSavings, true);
    useSavings.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Renders the editors at a path, with the list as the place they return to.
 */
function renderAt(path: string): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/movimientos" element={<p>Lista de movimientos</p>} />
                <Route path="/movimientos/nueva" element={<TransactionEditor />} />
                <Route path="/movimientos/traspasos/nuevo" element={<TransferEditor />} />
                <Route path="/movimientos/traspasos/:id" element={<TransferEditor />} />
                <Route path="/movimientos/:id" element={<TransactionEditor />} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("a new transfer", () => {
    it("starts today, from the first active account to the second, as a Traspaso", () => {
        renderAt("/movimientos/traspasos/nuevo");

        expect(screen.getByLabelText("Nombre")).toHaveValue("Traspaso");
        expect(screen.getByLabelText("Fecha")).toHaveValue("01/10/2026");
        expect(screen.getByLabelText("Desde")).toHaveValue("rut");
        expect(screen.getByLabelText("Hacia")).toHaveValue("savings");
        expect(screen.getByLabelText("Categoría")).toHaveValue("traspaso");
    });

    it("offers transfer categories and active accounts only", () => {
        renderAt("/movimientos/traspasos/nuevo");

        const categories = within(screen.getByLabelText("Categoría"))
            .getAllByRole("option")
            .map((option) => option.textContent);
        expect(categories).toEqual(["Elige una categoría", "🔁 Traspaso", "🐷 Ahorro"]);
        const accounts = within(screen.getByLabelText("Desde"))
            .getAllByRole("option")
            .map((option) => option.textContent);
        expect(accounts).toEqual(["Cuenta RUT", "Cuenta de ahorro", "Dólares", "Euros"]);
    });

    it("hands the store the whole transfer, with the same amount arriving as leaving", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/nuevo");

        await events.type(screen.getByLabelText("Monto (CLP)"), "100000");
        await events.click(screen.getByRole("button", { name: "Registrar traspaso" }));

        expect(actions.createTransfer).toHaveBeenCalledWith({
            name: "Traspaso",
            day: "2026-10-01",
            fromAccountId: "rut",
            toAccountId: "savings",
            typeId: "traspaso",
            amount: 100000,
            received: 100000,
            baseRate: 1,
            // Noon of the 1st in Santiago.
            timestamp: "2026-10-01T15:00:00.000Z",
        });
        expect(await screen.findByText("Lista de movimientos")).toBeInTheDocument();
    });

    it("asks what arrives when the destination is in another currency, and no rate if one side is the base", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/nuevo");

        expect(screen.queryByLabelText(/Llega/)).not.toBeInTheDocument();
        await events.selectOptions(screen.getByLabelText("Hacia"), "dollars");
        await events.type(screen.getByLabelText("Sale (CLP)"), "95000");
        await events.type(screen.getByLabelText("Llega (USD)"), "100");
        expect(screen.queryByLabelText(/Tipo de cambio/)).not.toBeInTheDocument();
        await events.click(screen.getByRole("button", { name: "Registrar traspaso" }));

        expect(actions.createTransfer).toHaveBeenCalledWith(
            expect.objectContaining({ toAccountId: "dollars", amount: 95000, received: 100 }),
        );
    });

    it("asks the rate to the base currency when neither account is in it", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/nuevo");

        await events.selectOptions(screen.getByLabelText("Desde"), "dollars");
        await events.selectOptions(screen.getByLabelText("Hacia"), "euros");
        await events.type(screen.getByLabelText("Sale (USD)"), "100");
        await events.type(screen.getByLabelText("Llega (EUR)"), "90");
        const rate = screen.getByLabelText(/Tipo de cambio/);
        await events.clear(rate);
        await events.type(rate, "960");
        await events.click(screen.getByRole("button", { name: "Registrar traspaso" }));

        expect(actions.createTransfer).toHaveBeenCalledWith(
            expect.objectContaining({ amount: 100, received: 90, baseRate: 960 }),
        );
    });

    it("suggests the origin's last rate, and none for a currency never typed (RF11)", async () => {
        // The dollar leg of t2 was typed at 950.
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/nuevo");

        await events.selectOptions(screen.getByLabelText("Desde"), "dollars");
        await events.selectOptions(screen.getByLabelText("Hacia"), "euros");
        expect(screen.getByLabelText(/Tipo de cambio/)).toHaveValue("950");

        await events.selectOptions(screen.getByLabelText("Desde"), "euros");
        await events.selectOptions(screen.getByLabelText("Hacia"), "dollars");
        expect(screen.getByLabelText(/Tipo de cambio/)).toHaveValue("");
    });

    it("refuses the same account on both sides", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/nuevo");

        await events.selectOptions(screen.getByLabelText("Hacia"), "rut");
        await events.type(screen.getByLabelText("Monto (CLP)"), "1000");
        await events.click(screen.getByRole("button", { name: "Registrar traspaso" }));

        expect(screen.getByText("Elige una cuenta distinta a la de origen")).toBeInTheDocument();
        expect(actions.createTransfer).not.toHaveBeenCalled();
    });

    it("shows what the store refuses and stays on the form", async () => {
        actions.createTransfer.mockRejectedValue(new Error("La cuenta está eliminada"));
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/nuevo");

        await events.type(screen.getByLabelText("Monto (CLP)"), "1000");
        await events.click(screen.getByRole("button", { name: "Registrar traspaso" }));

        expect(await screen.findByText("La cuenta está eliminada")).toBeInTheDocument();
        expect(screen.queryByText("Lista de movimientos")).not.toBeInTheDocument();
    });

    it("sends whoever has fewer than two accounts to create one first", () => {
        useAccounts.setState({ accounts: [rut, closed] });
        renderAt("/movimientos/traspasos/nuevo");

        expect(screen.getByText(/necesitas al menos dos cuentas bancarias/)).toBeInTheDocument();
        expect(screen.queryByLabelText("Desde")).not.toBeInTheDocument();
    });
});

describe("a stored transfer", () => {
    it("starts from what its legs store, the amount shown without its sign", () => {
        renderAt("/movimientos/traspasos/t1");

        expect(screen.getByLabelText("Nombre")).toHaveValue("Al ahorro");
        expect(screen.getByLabelText("Fecha")).toHaveValue("20/09/2026");
        expect(screen.getByLabelText("Desde")).toHaveValue("rut");
        expect(screen.getByLabelText("Hacia")).toHaveValue("savings");
        expect(screen.getByLabelText("Categoría")).toHaveValue("ahorro");
        expect(screen.getByLabelText("Monto (CLP)")).toHaveValue("100.000");
    });

    it("keeps the stored instant when the day does not change", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/t1");

        await events.clear(screen.getByLabelText("Nombre"));
        await events.type(screen.getByLabelText("Nombre"), "Ahorro de octubre");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(actions.updateTransfer).toHaveBeenCalledWith(
            "t1",
            expect.objectContaining({
                name: "Ahorro de octubre",
                timestamp: "2026-09-20T15:00:00.000Z",
            }),
        );
    });

    it("keeps a purged side without account and a deleted one it already had", () => {
        renderAt("/movimientos/traspasos/t2");

        expect(screen.getByLabelText("Desde")).toHaveValue("");
        expect(screen.getByRole("option", { name: "Sin cuenta (purgada)" })).toBeInTheDocument();
        expect(screen.getByLabelText("Hacia")).toHaveValue("closed");
        expect(screen.getByRole("option", { name: "Cerrada (eliminada)" })).toBeInTheDocument();
        expect(screen.getByLabelText("Sale (USD)")).toHaveValue("100");
        expect(screen.getByLabelText("Llega (CLP)")).toHaveValue("95.000");
    });

    it("deletes the whole transfer, after asking", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/t1");

        await events.click(screen.getByRole("button", { name: "Eliminar traspaso" }));
        expect(actions.removeTransfer).not.toHaveBeenCalled();
        expect(screen.getByText(/No se puede deshacer/)).toBeInTheDocument();

        await events.click(screen.getByRole("button", { name: "Eliminar" }));
        expect(actions.removeTransfer).toHaveBeenCalledWith("t1");
        expect(await screen.findByText("Lista de movimientos")).toBeInTheDocument();
    });

    it("opens from either leg, which is never edited as a transaction of its own", async () => {
        renderAt("/movimientos/t1-in");

        expect(
            await screen.findByRole("heading", { name: "Editar traspaso entre cuentas" }),
        ).toBeInTheDocument();
        expect(screen.getByLabelText("Hacia")).toHaveValue("savings");
    });

    it("tells when it does not exist or was deleted", () => {
        renderAt("/movimientos/traspasos/nada");

        expect(screen.getByText(/no existe o fue eliminado/)).toBeInTheDocument();
    });
});

describe("paying a card statement", () => {
    const visa = anAccount("visa", "Visa", {
        type: "CREDIT_CARD",
        creditLimit: 1000000,
        statementClosingDay: 22,
        paymentDueDay: 5,
        paymentAccountId: "savings",
        installmentRelease: null,
        setAsideAccountId: null,
        countsInSurplus: false,
        capitalFactor: 0,
    });
    const september = {
        ...stamps,
        id: "sep",
        userId: "user-1",
        accountId: "visa",
        startDate: "2026-08-23",
        endDate: "2026-09-22",
        dueDate: "2026-10-05",
        edited: false,
    };

    beforeEach(() => {
        // A purchase of 80.000 in the period, of which 30.000 were paid.
        const purchase = { ...aLeg("compra", "x", "visa", "CLP", -80000, 1), transferId: null };
        useAccounts.setState({ accounts: [rut, savings, visa] });
        useTransactions.setState({
            transactions: [
                purchase,
                ...aTransfer("abono", ["rut", "CLP", 30000], ["visa", "CLP", 30000]),
            ],
        });
        useStatements.setState({
            statements: [september],
            payments: [
                {
                    ...stamps,
                    id: "abono",
                    userId: "user-1",
                    fromAccountId: "rut",
                    toAccountId: "visa",
                    timestamp: "2026-09-25T15:00:00.000Z",
                    exchangeRate: null,
                    scheduledOccurrenceId: null,
                    statementId: "sep",
                    setAsideCardId: null,
                    setAsideFrom: null,
                    setAsideTo: null,
                },
            ],
        });
    });

    it("starts from the card's paying account, towards the card, for what is left", async () => {
        const events = userEvent.setup();
        render(
            <MemoryRouter initialEntries={["/movimientos/traspasos/nuevo?facturacion=sep"]}>
                <Routes>
                    <Route path="/movimientos/traspasos/nuevo" element={<TransferEditor />} />
                    <Route path="/facturaciones/:id" element={<p>Detalle de la facturación</p>} />
                </Routes>
            </MemoryRouter>,
        );

        expect(screen.getByText(/faltan \$50\.000/)).toBeInTheDocument();
        expect(screen.getByLabelText("Desde")).toHaveValue("savings");
        expect(screen.getByLabelText("Hacia")).toHaveValue("visa");
        expect(screen.getByLabelText("Monto (CLP)")).toHaveValue("50.000");
        await events.click(screen.getByRole("button", { name: "Pagar" }));

        expect(actions.createTransfer).toHaveBeenCalledWith(
            expect.objectContaining({
                fromAccountId: "savings",
                toAccountId: "visa",
                amount: 50000,
                statementId: "sep",
            }),
        );
        expect(await screen.findByText("Detalle de la facturación")).toBeInTheDocument();
    });

    it("tells when the statement no longer exists", () => {
        renderAt("/movimientos/traspasos/nuevo?facturacion=nada");

        expect(screen.getByText(/Esa facturación no existe/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Pagar" })).not.toBeInTheDocument();
    });

    it("says which statement a stored payment pays", () => {
        renderAt("/movimientos/traspasos/abono");

        expect(
            screen.getByRole("link", { name: /facturación del 23\/08\/2026 al 22\/09\/2026/ }),
        ).toHaveAttribute("href", "/facturaciones/sep");
    });

    it("pays from the card's set-aside account when it has one (decision 126)", () => {
        useAccounts.setState({ accounts: [rut, savings, { ...visa, setAsideAccountId: "rut" }] });
        renderAt("/movimientos/traspasos/nuevo?facturacion=sep");

        expect(screen.getByLabelText("Desde")).toHaveValue("rut");
    });
});

describe("setting a week of a statement aside (decision 126)", () => {
    const visa = anAccount("visa", "Visa", {
        type: "CREDIT_CARD",
        creditLimit: 1000000,
        statementClosingDay: 22,
        paymentDueDay: 5,
        paymentAccountId: "savings",
        installmentRelease: null,
        setAsideAccountId: "rut",
        countsInSurplus: false,
        capitalFactor: 0,
    });
    const september = {
        ...stamps,
        id: "sep",
        userId: "user-1",
        accountId: "visa",
        startDate: "2026-08-23",
        endDate: "2026-09-22",
        dueDate: "2026-10-05",
        edited: false,
    };
    const setAside = {
        ...stamps,
        id: "apartado",
        userId: "user-1",
        fromAccountId: "savings",
        toAccountId: "rut",
        timestamp: "2026-09-20T15:00:00.000Z",
        exchangeRate: null,
        scheduledOccurrenceId: null,
        statementId: null,
        setAsideCardId: "visa",
        setAsideFrom: "2026-09-14",
        setAsideTo: "2026-09-20",
    };

    beforeEach(() => {
        // A purchase of 80.000 on Sunday 20 September.
        const purchase = { ...aLeg("compra", "x", "visa", "CLP", -80000, 1), transferId: null };
        useAccounts.setState({ accounts: [rut, savings, visa] });
        useTransactions.setState({ transactions: [purchase] });
        useStatements.setState({ statements: [september], payments: [], setAsides: [] });
    });

    it("goes from the card's paying account into its set-aside one, for what the week spent", async () => {
        const events = userEvent.setup();
        render(
            <MemoryRouter
                initialEntries={["/movimientos/traspasos/nuevo?apartado=sep&semana=2026-09-14"]}
            >
                <Routes>
                    <Route path="/movimientos/traspasos/nuevo" element={<TransferEditor />} />
                    <Route path="/facturaciones/:id" element={<p>Detalle de la facturación</p>} />
                </Routes>
            </MemoryRouter>,
        );

        expect(screen.getByText(/semana del 14\/09\/2026 al 20\/09\/2026/)).toBeInTheDocument();
        expect(screen.getByLabelText("Desde")).toHaveValue("savings");
        expect(screen.getByLabelText("Hacia")).toHaveValue("rut");
        expect(screen.getByLabelText("Monto (CLP)")).toHaveValue("80.000");
        await events.click(screen.getByRole("button", { name: "Abonar" }));

        expect(actions.createTransfer).toHaveBeenCalledWith(
            expect.objectContaining({
                fromAccountId: "savings",
                toAccountId: "rut",
                amount: 80000,
                setAside: { cardId: "visa", from: "2026-09-14", to: "2026-09-20" },
            }),
        );
        expect(await screen.findByText("Detalle de la facturación")).toBeInTheDocument();
    });

    it("asks for what is left of the week once part of it was set aside", () => {
        useTransactions.setState({
            transactions: [
                { ...aLeg("compra", "x", "visa", "CLP", -80000, 1), transferId: null },
                ...aTransfer("apartado", ["savings", "CLP", 50000], ["rut", "CLP", 50000]),
            ],
        });
        useStatements.setState({ setAsides: [setAside] });
        renderAt("/movimientos/traspasos/nuevo?apartado=sep&semana=2026-09-14");

        expect(screen.getByLabelText("Monto (CLP)")).toHaveValue("30.000");
    });

    it("sets the cuotas aside apart from the weeks, over the whole period (decision 128)", async () => {
        // A cuota of 30.000 confirmed on the closing, besides the purchase.
        const cuota = {
            ...stamps,
            id: "cuota-1",
            userId: "user-1",
            recurringTransactionId: null,
            savingScheduleId: null,
            installmentPurchaseId: "tele",
            scheduledDate: "2026-09-01",
            date: "2026-09-22",
            amount: 30000,
            exchangeRate: 1,
            baseAmount: 30000,
            status: "PAID" as const,
            edited: false,
        };
        useInstallments.setState({ cuotas: [cuota] });
        useTransactions.setState({
            transactions: [
                { ...aLeg("compra", "x", "visa", "CLP", -80000, 1), transferId: null },
                {
                    ...aLeg("cuota", "x", "visa", "CLP", -30000, 1),
                    timestamp: "2026-09-22T15:00:00.000Z",
                    transferId: null,
                    scheduledOccurrenceId: "cuota-1",
                },
            ],
        });
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/nuevo?apartado=sep&semana=cuotas");

        expect(
            screen.getByText(/cuotas de la facturación del 23\/08\/2026 al 22\/09\/2026/),
        ).toBeInTheDocument();
        expect(screen.getByLabelText("Monto (CLP)")).toHaveValue("30.000");
        await events.click(screen.getByRole("button", { name: "Abonar" }));

        expect(actions.createTransfer).toHaveBeenCalledWith(
            expect.objectContaining({
                amount: 30000,
                setAside: { cardId: "visa", from: "2026-08-23", to: "2026-09-22" },
            }),
        );
    });

    it("tells when the card has no set-aside account", () => {
        useAccounts.setState({ accounts: [rut, savings, { ...visa, setAsideAccountId: null }] });
        renderAt("/movimientos/traspasos/nuevo?apartado=sep&semana=2026-09-14");

        expect(screen.getByText(/no tiene cuenta de apartado/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Abonar" })).not.toBeInTheDocument();
    });

    it("says which card and days a stored set-aside covers, and keeps them on saving", async () => {
        useTransactions.setState({
            transactions: aTransfer("apartado", ["savings", "CLP", 50000], ["rut", "CLP", 50000]),
        });
        useStatements.setState({ setAsides: [setAside] });
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/apartado");

        expect(screen.getByRole("link", { name: /Visa/ })).toHaveAttribute(
            "href",
            "/facturaciones/sep",
        );
        expect(screen.getByText(/del 14\/09\/2026 al 20\/09\/2026/)).toBeInTheDocument();
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(actions.updateTransfer).toHaveBeenCalledWith(
            "apartado",
            expect.not.objectContaining({ setAside: expect.anything() as unknown }),
        );
    });
});

describe("choosing between spending or income and a transfer (decision 150)", () => {
    it("turns a new movement into a transfer from its own form, saying what one is", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/nueva");

        expect(screen.getByRole("radio", { name: "Gasto o ingreso" })).toBeChecked();
        await events.click(screen.getByRole("radio", { name: "Traspaso entre cuentas" }));

        expect(await screen.findByLabelText("Desde")).toHaveValue("rut");
        expect(screen.getByRole("radio", { name: "Traspaso entre cuentas" })).toBeChecked();
        expect(screen.getByText(/No es un gasto ni un ingreso/)).toBeInTheDocument();
    });

    it("goes back to spending or income from a new transfer", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/nuevo");

        await events.click(screen.getByRole("radio", { name: "Gasto o ingreso" }));

        expect(await screen.findByRole("radio", { name: "Sale de la cuenta" })).toBeChecked();
        expect(screen.queryByLabelText("Desde")).not.toBeInTheDocument();
    });

    it("is not offered where the kind is already given, so a stored movement never loses its data", () => {
        renderAt("/movimientos/traspasos/t1");
        expect(screen.queryByRole("radio", { name: "Gasto o ingreso" })).not.toBeInTheDocument();
    });
});
