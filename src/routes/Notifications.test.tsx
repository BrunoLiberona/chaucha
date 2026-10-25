import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import Notifications from "./Notifications";
import { useNotifications } from "../stores/notifications";
import { useSession } from "../stores/session";
import type { Notification, User } from "../types";

/**
 * RF12b on screen: the notices about connections, in words, until read. The
 * store's actions are spies.
 */

const initialNotifications = useNotifications.getState();
const initialSession = useSession.getState();

const user: User = {
    id: "user-1",
    name: "Bruno",
    baseCurrency: "CLP",
    timezone: "America/Santiago",
    uid: "auth-uid",
    email: "bruno@correo.com",
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * A notice about Pauly.
 */
function aNotice(id: string, kind: Notification["kind"]): Notification {
    return {
        id,
        userId: "user-1",
        kind,
        contactId: "pauly",
        name: "Pauly",
        createdAt: "2026-10-20T12:00:00.000Z",
        updatedAt: "2026-10-20T12:00:00.000Z",
        deletedAt: null,
    };
}

const dismiss = vi.fn().mockResolvedValue(undefined);

beforeEach(() => {
    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useNotifications.setState(initialNotifications, true);
    useNotifications.setState({
        status: "ready",
        notifications: [
            aNotice("accepted", "CONNECTION_ACCEPTED"),
            aNotice("broken", "CONNECTION_BROKEN"),
        ],
        load: vi.fn().mockResolvedValue(undefined),
        dismiss,
    });
});

describe("the notices", () => {
    it("say in words what happened, with the day, and are forgotten once read", async () => {
        const events = userEvent.setup();
        render(
            <MemoryRouter>
                <Notifications />
            </MemoryRouter>,
        );

        expect(screen.getByRole("link", { name: /Pauly aceptó tu invitación/ })).toHaveAttribute(
            "href",
            "/personas/pauly",
        );
        expect(screen.getByText(/Pauly se desconectó de ti/)).toBeInTheDocument();
        expect(screen.getAllByText("20/10/2026")).toHaveLength(2);

        await events.click(screen.getAllByRole("button", { name: "Entendido" })[0]);
        expect(dismiss).toHaveBeenCalledWith("accepted");
    });
});
