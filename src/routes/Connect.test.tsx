import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Connect from "./Connect";
import { readPendingInvite } from "../lib/pendingInvite";
import { previewInvite } from "../services/connections";
import { useContacts } from "../stores/contacts";
import { useSession } from "../stores/session";
import type { Contact, User } from "../types";

/**
 * RF8, RF12b on screen: answering an invitation link. What the link says
 * comes from the mocked service; the store's actions are spies.
 */
vi.mock("../services/connections", () => ({ previewInvite: vi.fn() }));

const initialContacts = useContacts.getState();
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
    uid: "auth-uid",
    email: "bruno@correo.com",
};

/**
 * A person of the circle, linked to nobody unless told otherwise.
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

let accept: Mock;
let reject: Mock;

beforeEach(() => {
    accept = vi.fn().mockResolvedValue(aContact("new", "Pauly"));
    reject = vi.fn().mockResolvedValue(undefined);
    vi.mocked(previewInvite).mockReset();
    vi.mocked(previewInvite).mockResolvedValue({ status: "PENDING", name: "Paulina" });
    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user, isSignedIn: true });
    localStorage.clear();
    useContacts.setState(initialContacts, true);
    useContacts.setState({
        status: "ready",
        contacts: [
            aContact("pauly", "Pauly"),
            aContact("linked", "Ya vinculada", { linkedUserId: "someone", status: "ACCEPTED" }),
            aContact("gone", "Eliminada", { deletedAt: "2026-10-01T12:00:00.000Z" }),
        ],
        load: vi.fn().mockResolvedValue(undefined),
        accept,
        reject,
    });
});

/**
 * Opens the invitation screen with a token in the hash.
 */
function open(hash = "#abc"): void {
    render(
        <MemoryRouter initialEntries={["/conectar" + hash]}>
            <Routes>
                <Route path="/conectar" element={<Connect />} />
                <Route path="/personas/:id" element={<p>Persona abierta</p>} />
                <Route path="/entrar" element={<p>Iniciar sesión</p>} />
                <Route path="/bienvenida" element={<p>Bienvenida</p>} />
                <Route path="/ajustes" element={<p>Ajustes</p>} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("an invitation", () => {
    it("says who invites, and accepts as a new person named like them", async () => {
        const events = userEvent.setup();
        open();

        expect(await screen.findByText("Paulina te invita a conectarte")).toBeInTheDocument();
        expect(screen.getByLabelText("Nombre")).toHaveValue("Paulina");
        await events.click(screen.getByRole("button", { name: "Aceptar" }));

        expect(previewInvite).toHaveBeenCalledWith("abc");
        expect(accept).toHaveBeenCalledWith("abc", {
            contactId: null,
            name: "Paulina",
            permission: "MANUAL_REVIEW",
        });
        expect(await screen.findByText("Persona abierta")).toBeInTheDocument();
    });

    it("accepts as a person already in the circle, offering only those linked to nobody", async () => {
        const events = userEvent.setup();
        open();

        const who = await screen.findByLabelText("¿Quién es en tus personas?");
        expect(screen.queryByRole("option", { name: "Ya vinculada" })).not.toBeInTheDocument();
        expect(screen.queryByRole("option", { name: "Eliminada" })).not.toBeInTheDocument();
        await events.selectOptions(who, "Pauly");
        await events.selectOptions(screen.getByLabelText(/Lo que puede hacerte/), "NONE");
        await events.click(screen.getByRole("button", { name: "Aceptar" }));

        expect(accept).toHaveBeenCalledWith("abc", {
            contactId: "pauly",
            name: "Paulina",
            permission: "NONE",
        });
    });

    it("can be rejected", async () => {
        const events = userEvent.setup();
        open();

        await events.click(await screen.findByRole("button", { name: "Rechazar" }));

        expect(reject).toHaveBeenCalledWith("abc");
        expect(screen.getByText("Rechazaste la invitación.")).toBeInTheDocument();
    });

    it("says why a link cannot be answered", async () => {
        vi.mocked(previewInvite).mockResolvedValue({ status: "EXPIRED" });
        open();

        expect(await screen.findByText(/El enlace venció/)).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Aceptar" })).not.toBeInTheDocument();
    });

    it("forgets a link that can no longer be answered", async () => {
        localStorage.setItem(
            "pending-invite",
            JSON.stringify({ token: "abc", savedAt: new Date().toISOString() }),
        );
        vi.mocked(previewInvite).mockResolvedValue({ status: "ANSWERED" });
        open();

        expect(await screen.findByText(/ya se usó/)).toBeInTheDocument();
        expect(readPendingInvite()).toBeNull();
    });
});

describe("an invitation opened without a session (decision 121)", () => {
    it("signs in again on a device whose session closed, keeping the invitation", async () => {
        const events = userEvent.setup();
        useSession.setState({ isSignedIn: false });
        open();

        expect(screen.getByText("Tu sesión se cerró.")).toBeInTheDocument();
        expect(readPendingInvite()).toBe("abc");
        expect(previewInvite).not.toHaveBeenCalled();
        await events.click(screen.getByRole("button", { name: "Iniciar sesión" }));

        expect(screen.getByText("Iniciar sesión")).toBeInTheDocument();
    });

    it("asks a visitor with no user whether they have an account", async () => {
        const events = userEvent.setup();
        useSession.setState({ user: null, isSignedIn: false });
        open();

        expect(screen.getByText("¿Ya tienes cuenta en la App?")).toBeInTheDocument();
        await events.click(screen.getByRole("button", { name: "No, crear una cuenta" }));

        expect(screen.getByText("Bienvenida")).toBeInTheDocument();
        expect(readPendingInvite()).toBe("abc");
    });

    it("creates the account in Settings for someone already using the app without one", async () => {
        // There the device's data go to the new account (RF1).
        const events = userEvent.setup();
        useSession.setState({ user: { ...user, uid: null, email: null }, isSignedIn: false });
        open();

        await events.click(screen.getByRole("button", { name: "No, crear una cuenta" }));

        expect(screen.getByText("Ajustes")).toBeInTheDocument();
    });

    it("waits on the email confirmation of an account just created", () => {
        useSession.setState({ pendingSignUp: { email: "pauly@correo.com", cloudFirst: true } });
        open();

        expect(screen.getByText(/Confirma tu correo para seguir/)).toBeInTheDocument();
        expect(previewInvite).not.toHaveBeenCalled();
    });
});
