import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import Connect from "./Connect";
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
    useSession.setState({ status: "ready", user });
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

    it("asks for an account before anything else", () => {
        useSession.setState({ user: { ...user, uid: null, email: null } });
        open();

        expect(screen.getByText(/necesitas una cuenta de la App/)).toBeInTheDocument();
        expect(previewInvite).not.toHaveBeenCalled();
    });
});
