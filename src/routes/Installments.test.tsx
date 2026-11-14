import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import InstallmentEditor from "./InstallmentEditor";
import Installments from "./Installments";
import TransferEditor from "./TransferEditor";
import { dueAfter } from "../lib/statements";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    CreditStatement,
    InstallmentPurchase,
    ScheduledOccurrence,
    TransactionType,
    User,
} from "../types";

/**
 * RF13 on screen: the purchases in installments with what each still holds
 * of its card, registering one, also one already being billed, its cuotas
 * statement by statement, and the values asked before paying the first
 * statement with one. The store's actions are spies; the store itself is real.
 */

const initialInstallments = useInstallments.getState();
const initialAccounts = useAccounts.getState();
const initialTransactions = useTransactions.getState();
const initialStatements = useStatements.getState();
const initialTypes = useTransactionTypes.getState();
const initialRecurring = useRecurring.getState();
const initialContacts = useContacts.getState();
const initialSavings = useSavings.getState();
const initialDebts = useDebts.getState();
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

// The Visa, closing on the 22nd and registered on 1 October.
const visa: Account = {
    ...stamps,
    id: "visa",
    userId: "user-1",
    name: "Visa",
    institution: "Banco de Chile",
    type: "CREDIT_CARD",
    currency: "CLP",
    initialBalance: 0,
    creditLimit: 2000000,
    statementClosingDay: 22,
    paymentDueDay: 5,
    paymentAccountId: "rut",
    installmentRelease: "GRADUAL",
    setAsideAccountId: null,
    countsInSurplus: false,
    capitalFactor: 0,
};

const rut: Account = {
    ...visa,
    id: "rut",
    name: "Cuenta RUT",
    type: "SIGHT",
    creditLimit: null,
    statementClosingDay: null,
    paymentDueDay: null,
    paymentAccountId: null,
    installmentRelease: null,
    setAsideAccountId: null,
    countsInSurplus: false,
    capitalFactor: 0,
};

const tecnologia: TransactionType = {
    ...stamps,
    id: "tecnologia",
    userId: "user-1",
    parentId: null,
    name: "Tecnología",
    icon: "💻",
    color: "#64748b",
    kind: "EXPENSE",
    isSystem: false,
    isImplicit: false,
};

const october: CreditStatement = {
    ...stamps,
    id: "oct",
    userId: "user-1",
    accountId: "visa",
    startDate: "2026-09-23",
    endDate: "2026-10-22",
    dueDate: "2026-11-05",
    edited: false,
};

// A televisor of 300.000 in 3 cuotas from October, their value unknown.
const tele: InstallmentPurchase = {
    ...stamps,
    id: "tele",
    userId: "user-1",
    accountId: "visa",
    typeId: "tecnologia",
    name: "Televisor",
    currency: "CLP",
    amount: 300000,
    installments: 3,
    priorInstallments: 0,
    firstMonth: "2026-10",
    purchaseDate: "2026-09-28",
    cuotaAmount: null,
};

/**
 * A pending cuota of the televisor, estimated, in the month its statement closes.
 */
function aCuota(month: string): ScheduledOccurrence {
    return {
        ...stamps,
        id: `cuota-${month}`,
        userId: "user-1",
        recurringTransactionId: null,
        savingScheduleId: null,
        installmentPurchaseId: "tele",
        scheduledDate: `${month}-01`,
        date: dueAfter(`${month}-22`, 5),
        amount: 100000,
        exchangeRate: 1,
        baseAmount: 100000,
        status: "PENDING",
        edited: false,
    };
}

let actions: Record<string, Mock>;

beforeEach(() => {
    // Noon of Saturday 10 October 2026 in Santiago: October's statement is open.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-10T15:00:00.000Z"));

    actions = {
        create: vi.fn().mockResolvedValue({ id: "nueva" }),
        update: vi.fn().mockResolvedValue(undefined),
        setValues: vi.fn().mockResolvedValue(undefined),
        remove: vi.fn().mockResolvedValue(undefined),
        confirm: vi.fn().mockResolvedValue({ id: "transaccion" }),
    };

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useInstallments.setState(initialInstallments, true);
    useInstallments.setState({
        status: "ready",
        purchases: [tele],
        cuotas: [aCuota("2026-10"), aCuota("2026-11"), aCuota("2026-12")],
        splits: [],
        load: vi.fn().mockResolvedValue(undefined),
        ...actions,
    });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [visa, rut],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactions.setState(initialTransactions, true);
    useTransactions.setState({
        status: "ready",
        transactions: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useStatements.setState(initialStatements, true);
    useStatements.setState({
        status: "ready",
        statements: [october],
        payments: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [tecnologia],
        rules: [],
        monthBudgets: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useRecurring.setState(initialRecurring, true);
    useRecurring.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
    useContacts.setState(initialContacts, true);
    useContacts.setState({
        status: "ready",
        contacts: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useSavings.setState(initialSavings, true);
    useSavings.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
    useDebts.setState(initialDebts, true);
    useDebts.setState({ status: "ready", load: vi.fn().mockResolvedValue(undefined) });
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Renders the installment screens and the transfer editor at a path.
 */
function renderAt(path: string): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/cuotas" element={<Installments />} />
                <Route path="/cuotas/nueva" element={<InstallmentEditor />} />
                <Route path="/cuotas/:id" element={<InstallmentEditor />} />
                <Route path="/movimientos/traspasos/nuevo" element={<TransferEditor />} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("the list", () => {
    it("explains, before the first purchase, that what is paid from another account is the statement", () => {
        useInstallments.setState({ purchases: [] });
        renderAt("/cuotas");

        expect(
            screen.getByText(/Lo que pagas desde tu cuenta es la facturación, no la cuota/),
        ).toBeInTheDocument();
    });

    it("drops the explanation once there are purchases, so the list comes first", () => {
        renderAt("/cuotas");

        expect(screen.queryByText(/Lo que pagas desde tu cuenta es la facturación/)).toBeNull();
    });

    it("shows each purchase with what it paid, what is left, estimated, and the credit it holds", () => {
        renderAt("/cuotas");

        const row = screen.getByRole("link", { name: /Televisor/ });
        expect(row).toHaveTextContent("Visa · 0 de 3 cuotas cobradas");
        expect(row).toHaveTextContent("Pagado $0 · falta $300.000 (estimado)");
        expect(row).toHaveTextContent("$300.000del cupo, de $300.000");
    });
});

describe("what a category has committed in a month", () => {
    it("lists only the purchases with a cuota still to confirm then, in it or its subcategories", () => {
        const otherType: TransactionType = { ...tecnologia, id: "hogar", name: "Hogar" };
        const bici: InstallmentPurchase = {
            ...tele,
            id: "bici",
            name: "Bicicleta",
            typeId: "hogar",
        };
        useTransactionTypes.setState({ types: [tecnologia, otherType] });
        useInstallments.setState({
            purchases: [tele, bici],
            cuotas: [
                aCuota("2026-10"),
                aCuota("2026-11"),
                aCuota("2026-12"),
                { ...aCuota("2026-11"), id: "bici-2026-11", installmentPurchaseId: "bici" },
            ],
        });
        renderAt("/cuotas?mes=2026-11&categoria=tecnologia");

        expect(
            screen.getByText(/Las cuotas por cobrar de noviembre de 2026 en Tecnología/),
        ).toBeInTheDocument();
        // The cuota billed in October is paid, and so weighs, in November (decision 109).
        expect(screen.getByRole("link", { name: /Televisor/ })).toHaveTextContent(
            "En noviembre de 2026, cuota 1: $100.000 (estimado)",
        );
        expect(screen.queryByRole("link", { name: /Bicicleta/ })).toBeNull();
        expect(screen.getByRole("link", { name: "Ver todas las compras" })).toHaveAttribute(
            "href",
            "/cuotas",
        );
    });

    it("says so when nothing is due that month", () => {
        renderAt("/cuotas?mes=2027-03&categoria=tecnologia");

        expect(screen.getByText("No hay cuotas por cobrar ese mes.")).toBeInTheDocument();
    });
});

describe("a new purchase in installments", () => {
    it("is registered on the card, its first cuota in the statement after the purchase's", async () => {
        const events = userEvent.setup();
        renderAt("/cuotas/nueva");

        expect(screen.getByLabelText("Primera cuota se cobra en")).toHaveDisplayValue(
            "Facturación que cierra el 22/11/2026",
        );
        await events.type(screen.getByLabelText("Nombre"), "Notebook");
        await events.selectOptions(screen.getByLabelText("Categoría"), "tecnologia");
        await events.type(screen.getByLabelText(/Monto de la compra/), "900000");
        await events.type(screen.getByLabelText("Número de cuotas"), "6");
        await events.click(screen.getByRole("button", { name: "Registrar compra" }));

        expect(actions.create).toHaveBeenCalledWith({
            accountId: "visa",
            typeId: "tecnologia",
            name: "Notebook",
            amount: 900000,
            installments: 6,
            priorInstallments: 0,
            firstMonth: "2026-11",
            purchaseDate: "2026-10-10",
            cuotaAmount: null,
            values: null,
            keepAvailable: false,
            splits: [],
        });
    });

    it("can already be billing, its next cuota in the open statement", async () => {
        const events = userEvent.setup();
        renderAt("/cuotas/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Refrigerador");
        await events.selectOptions(screen.getByLabelText("Categoría"), "tecnologia");
        await events.clear(screen.getByLabelText(/Fecha de compra/));
        await events.type(screen.getByLabelText(/Fecha de compra/), "20062026");
        await events.type(screen.getByLabelText(/Monto de la compra/), "1200000");
        await events.type(screen.getByLabelText("Número de cuotas"), "12");
        await events.clear(screen.getByLabelText(/Cuotas ya cobradas/));
        await events.type(screen.getByLabelText(/Cuotas ya cobradas/), "3");

        expect(screen.getByLabelText("Cuota 4 se cobra en")).toHaveDisplayValue(
            "Facturación que cierra el 22/10/2026",
        );
        await events.click(screen.getByRole("button", { name: "Registrar compra" }));

        // The fourth cuota in October puts the first in July.
        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({
                priorInstallments: 3,
                firstMonth: "2026-07",
                purchaseDate: "2026-06-20",
            }),
        );
    });

    it("takes the card's credit unless told the card was registered with the purchase already off", async () => {
        const events = userEvent.setup();
        renderAt("/cuotas/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Refrigerador");
        await events.selectOptions(screen.getByLabelText("Categoría"), "tecnologia");
        await events.clear(screen.getByLabelText(/Fecha de compra/));
        await events.type(screen.getByLabelText(/Fecha de compra/), "15092026");
        await events.type(screen.getByLabelText(/Monto de la compra/), "600000");
        await events.type(screen.getByLabelText("Número de cuotas"), "6");

        expect(screen.getByLabelText(/Ya estaba descontada del disponible/)).not.toBeChecked();
        await events.click(screen.getByLabelText(/Ya estaba descontada del disponible/));
        await events.click(screen.getByRole("button", { name: "Registrar compra" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({ keepAvailable: true }),
        );
    });

    it("takes each cuota's value when they differ, leaving unknown ones empty", async () => {
        const events = userEvent.setup();
        renderAt("/cuotas/nueva");

        await events.type(screen.getByLabelText("Nombre"), "Notebook");
        await events.selectOptions(screen.getByLabelText("Categoría"), "tecnologia");
        await events.type(screen.getByLabelText(/Monto de la compra/), "300000");
        await events.type(screen.getByLabelText("Número de cuotas"), "3");
        await events.click(screen.getByLabelText("Las cuotas no son de igual valor"));
        await events.type(screen.getByLabelText("Cuota 1"), "90000");
        await events.type(screen.getByLabelText("Cuota 3"), "120000");
        await events.click(screen.getByRole("button", { name: "Registrar compra" }));

        expect(actions.create).toHaveBeenCalledWith(
            expect.objectContaining({ cuotaAmount: null, values: [90000, null, 120000] }),
        );
    });

    it("refuses a card without a closing day, where no statement bills the cuotas", () => {
        useAccounts.setState({ accounts: [{ ...visa, statementClosingDay: null }, rut] });
        renderAt("/cuotas/nueva");

        expect(screen.getByText(/no tiene día de facturación/)).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Indicarlo" })).toHaveAttribute(
            "href",
            "/cuentas/visa",
        );
    });
});

describe("a purchase", () => {
    it("lists each cuota with its statement and when it is paid, its value estimated, and confirms the one due", () => {
        renderAt("/cuotas/tele");

        const cuotas = screen.getAllByRole("listitem");
        expect(cuotas[0]).toHaveTextContent(
            "Cuota 1facturación del 22/10/2026, se paga el 05/11/2026Por confirmar",
        );
        expect(cuotas[0]).toHaveTextContent("$100.000estimado");
        expect(within(cuotas[0]).getByRole("link", { name: "Confirmar" })).toHaveAttribute(
            "href",
            "/movimientos/nueva?instancia=cuota-2026-10",
        );
        expect(cuotas[1]).toHaveTextContent(
            "Cuota 2facturación del 22/11/2026, se paga el 05/12/2026Por cobrar",
        );
        expect(within(cuotas[1]).queryByRole("link", { name: "Confirmar" })).toBeNull();
    });

    it("is deleted after asking, keeping what was confirmed", async () => {
        const events = userEvent.setup();
        renderAt("/cuotas/tele");

        await events.click(screen.getByRole("button", { name: "Eliminar compra" }));
        await events.click(screen.getByRole("button", { name: "Eliminar" }));

        expect(actions.remove).toHaveBeenCalledWith("tele");
    });
});

describe("paying the first statement with a cuota", () => {
    it("asks first for the value of every cuota still unknown, and only then for the payment", async () => {
        const events = userEvent.setup();
        renderAt("/movimientos/traspasos/nuevo?facturacion=oct");

        expect(screen.getByText("Valores de las cuotas de Televisor")).toBeInTheDocument();
        expect(screen.queryByText("Datos del traspaso")).toBeNull();
        expect(screen.queryByRole("button", { name: "Pagar" })).toBeNull();

        await events.type(screen.getByLabelText("Cuota 1"), "110000");
        await events.type(screen.getByLabelText("Cuota 2"), "110000");
        await events.click(screen.getByRole("button", { name: "Guardar valores" }));
        expect(await screen.findByText("Falta el valor de la cuota 3")).toBeInTheDocument();
        expect(actions.setValues).not.toHaveBeenCalled();

        await events.type(screen.getByLabelText("Cuota 3"), "110000");
        await events.click(screen.getByRole("button", { name: "Guardar valores" }));
        expect(actions.setValues).toHaveBeenCalledWith(
            "tele",
            new Map([
                [1, 110000],
                [2, 110000],
                [3, 110000],
            ]),
        );
    });

    it("goes straight to the payment once the values are known", () => {
        useInstallments.setState({ purchases: [{ ...tele, cuotaAmount: 110000 }] });
        renderAt("/movimientos/traspasos/nuevo?facturacion=oct");

        expect(screen.queryByText(/Valores de las cuotas/)).toBeNull();
        expect(screen.getByText("Datos del traspaso")).toBeInTheDocument();
    });
});
