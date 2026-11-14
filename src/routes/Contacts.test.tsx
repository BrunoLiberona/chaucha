import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ContactEditor from "./ContactEditor";
import Contacts from "./Contacts";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Contact,
    Debt,
    InstallmentPurchase,
    RecurringSplit,
    RecurringTransaction,
    ScheduledOccurrence,
    SharedSeries,
    User,
} from "../types";

/**
 * RF8 on screen: the circle with what each person will be owed, adding,
 * renaming, deleting with a word on what stays in force, and purging with a
 * word on what goes. The store's actions are spies; the store itself is real.
 */

const initialContacts = useContacts.getState();
const initialRecurring = useRecurring.getState();
const initialDebts = useDebts.getState();
const initialInstallments = useInstallments.getState();
const initialSession = useSession.getState();
const initialTypes = useTransactionTypes.getState();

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
 * A person of the circle.
 */
function aContact(id: string, name: string, overrides: Partial<Contact> = {}): Contact {
    return {
        ...stamps,
        id,
        name,
        userId: "user-1",
        linkedUserId: null,
        status: "NONE",
        debtPermission: "NONE",
        ...overrides,
    };
}

const isapre: RecurringTransaction = {
    ...stamps,
    id: "isapre",
    userId: "user-1",
    accountId: "rut",
    typeId: "salud",
    name: "Isapre",
    currency: "CLP",
    amount: 80000,
    recurrence: "MONTHLY",
    startDate: "2026-10-28",
    endDate: null,
    totalRepetitions: null,
    referenceRate: null,
    status: "ACTIVE",
    isInstallment: false,
};

/**
 * An occurrence of the Isapre, pending unless told otherwise.
 */
function anOccurrence(
    date: string,
    status: ScheduledOccurrence["status"] = "PENDING",
): ScheduledOccurrence {
    return {
        ...stamps,
        id: `isapre-${date}`,
        userId: "user-1",
        recurringTransactionId: "isapre",
        savingScheduleId: null,
        installmentPurchaseId: null,
        scheduledDate: date,
        date,
        amount: 80000,
        exchangeRate: 1,
        baseAmount: 80000,
        status,
        edited: false,
    };
}

const half: RecurringSplit = {
    ...stamps,
    id: "isapre-ana",
    userId: "user-1",
    recurringTransactionId: "isapre",
    installmentPurchaseId: null,
    contactId: "ana",
    mode: "PERCENT",
    value: 50,
};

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
    purchaseDate: "2026-09-10",
    cuotaAmount: null,
};

/**
 * Splits the televisor in half with Ana: its first cuota confirmed, the second
 * and third still to confirm at their estimate.
 */
function splitTele(): void {
    const cuota = (
        month: string,
        date: string,
        status: ScheduledOccurrence["status"],
    ): ScheduledOccurrence => ({
        ...anOccurrence(date, status),
        id: `tele-${month}`,
        recurringTransactionId: null,
        installmentPurchaseId: "tele",
        scheduledDate: `${month}-01`,
        amount: 100000,
        baseAmount: 100000,
    });
    useInstallments.setState({
        purchases: [tele],
        cuotas: [
            cuota("2026-10", "2026-11-05", "PAID"),
            cuota("2026-11", "2026-12-05", "PENDING"),
            cuota("2026-12", "2027-01-05", "PENDING"),
        ],
        splits: [
            {
                ...half,
                id: "tele-ana",
                recurringTransactionId: null,
                installmentPurchaseId: "tele",
            },
        ],
    });
}

let actions: Record<string, Mock>;

beforeEach(() => {
    actions = {
        create: vi.fn().mockResolvedValue(undefined),
        update: vi.fn().mockResolvedValue(undefined),
        remove: vi.fn().mockResolvedValue(undefined),
        restore: vi.fn().mockResolvedValue(undefined),
        purge: vi.fn().mockResolvedValue(undefined),
        purgePreview: vi.fn().mockResolvedValue({ splits: 2, openDebts: 0, settledDebts: 0 }),
    };

    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useContacts.setState(initialContacts, true);
    useContacts.setState({
        status: "ready",
        contacts: [
            aContact("ana", "Ana"),
            aContact("beto", "Beto"),
            aContact("carla", "Carla", { deletedAt: "2026-10-01T12:00:00.000Z" }),
        ],
        load: vi.fn().mockResolvedValue(undefined),
        ...actions,
    });
    useDebts.setState(initialDebts, true);
    useDebts.setState({ status: "ready", debts: [], load: vi.fn().mockResolvedValue(undefined) });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useInstallments.setState(initialInstallments, true);
    useInstallments.setState({
        status: "ready",
        purchases: [],
        cuotas: [],
        splits: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useRecurring.setState(initialRecurring, true);
    useRecurring.setState({
        status: "ready",
        recurring: [isapre],
        occurrences: [
            anOccurrence("2026-09-28", "PAID"),
            anOccurrence("2026-10-28"),
            anOccurrence("2026-11-28"),
        ],
        splits: [half],
        load: vi.fn().mockResolvedValue(undefined),
    });
});

afterEach(() => {
    vi.useRealTimers();
});

/**
 * Renders the people screens at a path.
 */
function renderAt(path: string): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route path="/personas" element={<Contacts />} />
                <Route path="/personas/:id" element={<ContactEditor />} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("the circle", () => {
    it("lists active people with what the shared recurrences will owe them", () => {
        renderAt("/personas");

        expect(screen.getByRole("link", { name: /Ana/ })).toHaveTextContent("Te deberá $80.000");
        expect(screen.getByRole("link", { name: /Beto/ })).not.toHaveTextContent("Te deberá");
        expect(screen.queryByRole("link", { name: /Carla/ })).not.toBeInTheDocument();
    });

    it("counts the cuotas of a purchase split with them in what each person will be owed", () => {
        splitTele();
        renderAt("/personas");

        expect(screen.getByRole("link", { name: /Ana/ })).toHaveTextContent("Te deberá $180.000");
    });

    it("adds someone with just a name", async () => {
        const events = userEvent.setup();
        renderAt("/personas");

        await events.click(screen.getByRole("button", { name: "Nueva persona" }));
        await events.keyboard("Daniela");
        await events.click(screen.getByRole("button", { name: "Agregar persona" }));

        expect(actions.create).toHaveBeenCalledWith({ name: "Daniela" });
        expect(screen.getByLabelText("Nombre de la persona")).toHaveValue("");
    });

    it("opens with the name field when the phone's plus asks for a new person", async () => {
        const events = userEvent.setup();
        renderAt("/personas?nueva");

        expect(screen.getByLabelText("Nombre de la persona")).toHaveFocus();
        await events.click(screen.getByRole("button", { name: "Cerrar" }));
        expect(screen.queryByLabelText("Nombre de la persona")).not.toBeInTheDocument();
    });

    it("keep the name field closed until asked for, so the list leads", () => {
        renderAt("/personas");

        expect(screen.queryByLabelText("Nombre de la persona")).not.toBeInTheDocument();
        expect(screen.getByRole("button", { name: "Nueva persona" })).toBeInTheDocument();
    });

    it("purges a deleted person after saying their splits go with them", async () => {
        const events = userEvent.setup();
        renderAt("/personas");

        const deleted = screen.getByRole("heading", { name: "Eliminadas" }).closest("section");
        if (!deleted) throw new Error("No deleted section");
        await events.click(within(deleted).getByRole("button", { name: "Purgar" }));
        expect(
            await within(deleted).findByText(/Se quita su parte de 2 recurrencias/),
        ).toBeInTheDocument();
        expect(actions.purge).not.toHaveBeenCalled();

        const confirmation = within(deleted).getByText(/para siempre/).parentElement;
        if (!confirmation) throw new Error("No confirmation");
        await events.click(within(confirmation).getByRole("button", { name: "Purgar" }));
        expect(actions.purge).toHaveBeenCalledWith("carla");
    });

    it("warns that purging a linked person breaks the connection and tells them", async () => {
        const events = userEvent.setup();
        useContacts.setState({
            contacts: [
                aContact("carla", "Carla", {
                    deletedAt: "2026-10-01T12:00:00.000Z",
                    linkedUserId: "user-carla",
                    status: "ACCEPTED",
                }),
            ],
        });
        renderAt("/personas");

        await events.click(screen.getByRole("button", { name: "Purgar" }));

        expect(await screen.findByText(/Se rompe la conexión con su cuenta/)).toBeInTheDocument();
    });

    it("restores a deleted person", async () => {
        const events = userEvent.setup();
        renderAt("/personas");

        await events.click(screen.getByRole("button", { name: "Restaurar" }));

        expect(actions.restore).toHaveBeenCalledWith("carla");
    });

    it("does not offer to purge a person with open debts, and says why", async () => {
        const events = userEvent.setup();
        actions.purgePreview.mockResolvedValue({ splits: 0, openDebts: 2, settledDebts: 1 });
        renderAt("/personas");

        await events.click(screen.getByRole("button", { name: "Purgar" }));

        expect(await screen.findByText(/tiene 2 deudas abiertas/)).toBeInTheDocument();
        expect(screen.queryByText(/para siempre/)).not.toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Ver sus deudas" })).toHaveAttribute(
            "href",
            "/deudas?persona=carla",
        );
    });

    it("says the settled debts stay without the person once purged", async () => {
        const events = userEvent.setup();
        actions.purgePreview.mockResolvedValue({ splits: 0, openDebts: 0, settledDebts: 3 });
        renderAt("/personas");

        await events.click(screen.getByRole("button", { name: "Purgar" }));

        expect(
            await screen.findByText(/Sus 3 deudas saldadas se conservan sin persona/),
        ).toBeInTheDocument();
    });
});

describe("a person's debts", () => {
    /**
     * A CLP debt with Ana, open.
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
            dueDate: null,
            paidAt: null,
            originId: null,
            originDebtId: null,
            lines: [],
            ...overrides,
        };
    }

    it("lists the open ones with the balance they leave", () => {
        useDebts.setState({
            debts: [
                aDebt("Dentista", { paidAmount: 5000, status: "PARTIALLY_PAID" }),
                aDebt("Préstamo", { direction: "RECEIVABLE", amount: 50000 }),
                aDebt("Pagada", { paidAmount: 20000, status: "PAID" }),
                aDebt("De Beto", { contactId: "beto" }),
            ],
        });
        renderAt("/personas/ana");

        const list = screen.getByRole("list", { name: "Deudas pendientes" });
        expect(
            within(list)
                .getAllByRole("link")
                .map((link) => link.textContent),
        ).toEqual(["Debes · Dentista$15.000", "Te deben · Préstamo$50.000"]);
        expect(screen.getByText(/^Te debe$/)).toHaveTextContent("Te debe $35.000");
        expect(screen.getByRole("link", { name: "Nueva deuda" })).toHaveAttribute(
            "href",
            "/deudas/nueva?persona=ana",
        );
    });
});

describe("a person", () => {
    it("shows what each pending shared occurrence will owe them, and the total", () => {
        renderAt("/personas/ana");

        const list = screen.getByRole("list", { name: "Instancias compartidas" });
        expect(
            within(list)
                .getAllByRole("listitem")
                .map((item) => item.textContent),
        ).toEqual(["28/10/2026 · Isapre$40.000", "28/11/2026 · Isapre$40.000"]);
        expect(screen.getByText(/En total/)).toHaveTextContent("$80.000");
    });

    it("adds the cuotas still to confirm of a purchase split with them, marking estimates", () => {
        splitTele();
        renderAt("/personas/ana");

        const list = screen.getByRole("list", { name: "Instancias compartidas" });
        expect(
            within(list)
                .getAllByRole("listitem")
                .map((item) => item.textContent),
        ).toEqual([
            "28/10/2026 · Isapre$40.000",
            "28/11/2026 · Isapre$40.000",
            "05/12/2026 · Televisor, cuota 2 de 3$50.000estimado",
            "05/01/2027 · Televisor, cuota 3 de 3$50.000estimado",
        ]);
        expect(screen.getByText(/En total/)).toHaveTextContent("$180.000");
    });

    it("is renamed", async () => {
        const events = userEvent.setup();
        renderAt("/personas/ana");

        const name = screen.getByLabelText("Nombre");
        await events.clear(name);
        await events.type(name, "Ana María");
        await events.click(screen.getByRole("button", { name: "Guardar cambios" }));

        expect(actions.update).toHaveBeenCalledWith("ana", { name: "Ana María" });
        expect(await screen.findByText("Guardado")).toBeInTheDocument();
    });

    it("is deleted after a word on the splits that stay in force", async () => {
        const events = userEvent.setup();
        renderAt("/personas/ana");

        await events.click(screen.getByRole("button", { name: "Eliminar persona" }));
        expect(screen.getByText(/Comparte 1 recurrencia contigo/)).toBeInTheDocument();
        await events.click(screen.getByRole("button", { name: "Eliminar" }));

        expect(actions.remove).toHaveBeenCalledWith("ana");
    });

    it("says on deleting that the purchases in installments split with them stay in force", async () => {
        splitTele();
        const events = userEvent.setup();
        renderAt("/personas/ana");

        await events.click(screen.getByRole("button", { name: "Eliminar persona" }));
        expect(
            screen.getByText(/Comparte 1 recurrencia y 1 compra en cuotas contigo/),
        ).toBeInTheDocument();
    });

    it("tells when they do not exist or were deleted", () => {
        renderAt("/personas/carla");

        expect(screen.getByText(/no existe o fue eliminada/)).toBeInTheDocument();
    });
});

describe("a person's account in the App", () => {
    beforeEach(() => {
        useSession.setState({ user: { ...user, uid: "auth-uid", email: "bruno@correo.com" } });
    });

    it("asks for an account of one's own before connecting", () => {
        useSession.setState({ user });
        renderAt("/personas/ana");

        expect(screen.getByText(/necesitas una cuenta tuya/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Invitar a la App" })).not.toBeInTheDocument();
    });

    it("invites with what the person may do and shows the link to send", async () => {
        const events = userEvent.setup();
        const invite = vi.fn().mockResolvedValue("http://localhost/conectar#abc");
        useContacts.setState({ invite });
        renderAt("/personas/ana");

        await events.selectOptions(
            screen.getByLabelText(/Lo que puede hacerte/),
            "Sus deudas te llegan y cuentan sin revisarlas",
        );
        await events.click(screen.getByRole("button", { name: "Invitar a la App" }));

        expect(invite).toHaveBeenCalledWith("ana", "AUTOMATIC");
        expect(screen.getByText("http://localhost/conectar#abc")).toBeInTheDocument();
    });

    it("sends the link with a message of the user's, which they can change first", async () => {
        const events = userEvent.setup();
        useContacts.setState({
            invite: vi.fn().mockResolvedValue("http://localhost/conectar#abc"),
        });
        renderAt("/personas/ana");

        await events.click(screen.getByRole("button", { name: "Invitar a la App" }));
        const note = screen.getByLabelText(/^Mensaje/);
        expect((note as HTMLTextAreaElement).value).toMatch(/^Hola Ana, te invito a Chaucha/);
        await events.clear(note);
        await events.type(note, "Bájate esta app");
        await events.click(screen.getByRole("button", { name: "Compartir" }));

        // jsdom has no share sheet, so it is copied, as in such a browser.
        expect(await navigator.clipboard.readText()).toBe(
            "Bájate esta app\nhttp://localhost/conectar#abc",
        );
        expect(screen.getByRole("status")).toHaveTextContent(/Mensaje copiado/);
    });

    it("says why the invitation could not be made", async () => {
        const events = userEvent.setup();
        useContacts.setState({
            invite: vi.fn().mockRejectedValue(new Error("No se pudo conectar con la nube.")),
        });
        renderAt("/personas/ana");

        await events.click(screen.getByRole("button", { name: "Invitar a la App" }));

        expect(screen.getByRole("alert")).toHaveTextContent("No se pudo conectar con la nube.");
    });

    it("offers to cancel an invitation still waiting for an answer", async () => {
        const events = userEvent.setup();
        const cancelInvite = vi.fn().mockResolvedValue(undefined);
        useContacts.setState({
            contacts: [aContact("ana", "Ana", { status: "PENDING" })],
            cancelInvite,
        });
        renderAt("/personas/ana");

        expect(screen.getByText(/esperando que la acepte/)).toBeInTheDocument();
        await events.click(screen.getByRole("button", { name: "Cancelar invitación" }));

        expect(cancelInvite).toHaveBeenCalledWith("ana");
    });

    it("changes what a linked person may do, and unlinks them after a word on their debts", async () => {
        const events = userEvent.setup();
        const setPermission = vi.fn().mockResolvedValue(undefined);
        const unlink = vi.fn().mockResolvedValue(undefined);
        useContacts.setState({
            contacts: [
                aContact("ana", "Ana", {
                    status: "ACCEPTED",
                    linkedUserId: "user-ana",
                    debtPermission: "AUTOMATIC",
                }),
            ],
            setPermission,
            unlink,
        });
        renderAt("/personas/ana");

        expect(screen.getByLabelText(/Lo que puede hacerte/)).toHaveValue("AUTOMATIC");
        await events.selectOptions(screen.getByLabelText(/Lo que puede hacerte/), "NONE");
        expect(setPermission).toHaveBeenCalledWith("ana", "NONE");

        await events.click(screen.getByRole("button", { name: "Desvincular" }));
        expect(screen.getByText(/Las deudas que ya tienen se quedan/)).toBeInTheDocument();
        await events.click(screen.getByRole("button", { name: "Desvincular" }));
        expect(unlink).toHaveBeenCalledWith("ana");
    });
});

describe("what a linked person splits with the user", () => {
    const spotify: SharedSeries = {
        ...stamps,
        id: "spotify",
        userId: "user-1",
        contactId: "ana",
        sourceId: "recurrence-of-ana",
        name: "Spotify",
        currency: "CLP",
        typeId: "salud",
        exchangeRate: 1,
        approvalStatus: "PENDING",
        decisionAt: null,
        overlapDismissed: false,
    };
    let answerSeries: Mock;
    let dismissOverlap: Mock;

    beforeEach(() => {
        answerSeries = vi.fn().mockResolvedValue(undefined);
        dismissOverlap = vi.fn().mockResolvedValue(undefined);
        useSession.setState({ user: { ...user, uid: "auth-uid", email: "bruno@correo.com" } });
        useContacts.setState({
            contacts: [aContact("ana", "Ana", { status: "ACCEPTED", linkedUserId: "user-ana" })],
        });
        useTransactionTypes.setState({
            status: "ready",
            types: [
                {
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
                },
            ],
            load: vi.fn().mockResolvedValue(undefined),
        });
        useDebts.setState({
            series: [spotify],
            sharedOccurrences: [
                {
                    ...stamps,
                    id: "part-1",
                    userId: "user-1",
                    seriesId: "spotify",
                    sourceId: "occurrence-of-ana",
                    date: "2026-11-28",
                    amount: 40000,
                    status: "PENDING",
                },
            ],
            answerSeries,
            dismissOverlap,
        });
    });

    it("shows the user's part of each payment, and is accepted", async () => {
        const events = userEvent.setup();
        renderAt("/personas/ana");

        expect(screen.getByRole("heading", { name: "Te comparte «Spotify»" })).toBeInTheDocument();
        expect(screen.getByRole("list", { name: "Tus partes" })).toHaveTextContent("28/11/2026");
        await events.click(screen.getByRole("button", { name: "Aceptar" }));

        expect(answerSeries).toHaveBeenCalledWith("spotify", "ACCEPTED", 1);
    });

    it("points at a recurrence of the user's own that looks like it, which can be set aside", async () => {
        // The Isapre of the fixtures is due the same month for twice the part.
        const events = userEvent.setup();
        useDebts.setState({
            sharedOccurrences: [
                {
                    ...stamps,
                    id: "part-1",
                    userId: "user-1",
                    seriesId: "spotify",
                    sourceId: "occurrence-of-ana",
                    date: "2026-10-05",
                    amount: 80000,
                    status: "PENDING",
                },
            ],
        });
        renderAt("/personas/ana");

        expect(screen.getByText(/ya lo tengas como tu recurrencia «Isapre»/)).toBeInTheDocument();
        await events.click(screen.getByRole("button", { name: "No es lo mismo" }));

        expect(dismissOverlap).toHaveBeenCalledWith("spotify");
    });
});
