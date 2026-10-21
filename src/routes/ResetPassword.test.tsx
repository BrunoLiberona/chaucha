import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import ResetPassword from "./ResetPassword";
import { useSession } from "../stores/session";
import type { User } from "../types";

/**
 * Where the recovery link lands. The link signs the account in by itself (the
 * entry point waits for the token before mounting), so this screen only has to
 * set the new password, or explain that the link is no longer valid.
 */

const initialState = useSession.getState();

const user: User = {
    id: "user-1",
    createdAt: "2026-08-30T12:00:00.000Z",
    updatedAt: "2026-08-30T12:00:00.000Z",
    deletedAt: null,
    name: "Bruno",
    baseCurrency: "CLP",
    timezone: "America/Santiago",
    uid: "auth-uid",
    email: "bruno@correo.com",
};

let changePassword: Mock;

beforeEach(() => {
    changePassword = vi.fn().mockResolvedValue(undefined);
    useSession.setState(initialState, true);
    useSession.setState({ status: "ready", user, isSignedIn: true, changePassword });
});

/**
 * Renders the screen as the recovery link would open it, with the dashboard
 * behind it to observe where it goes afterwards.
 */
function renderResetPassword(): void {
    render(
        <MemoryRouter initialEntries={["/restablecer"]}>
            <Routes>
                <Route path="/restablecer" element={<ResetPassword />} />
                <Route path="/dashboard" element={<p>Panel</p>} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("coming back from the recovery link", () => {
    it("waits for the session instead of calling the link invalid too early", () => {
        useSession.setState({ status: "loading", isSignedIn: false });
        renderResetPassword();

        expect(screen.queryByText(/no es válido/)).not.toBeInTheDocument();
        expect(screen.queryByLabelText(/Contraseña nueva/)).not.toBeInTheDocument();
    });

    it("explains an expired or used link and offers to ask for another", () => {
        useSession.setState({ isSignedIn: false });
        renderResetPassword();

        expect(screen.getByText(/no es válido o ya expiró/)).toBeVisible();
        expect(screen.getByRole("link", { name: /Pide otro/ })).toHaveAttribute(
            "href",
            "/recuperar",
        );
    });

    it("refuses a password shorter than the account allows", async () => {
        const person = userEvent.setup();
        renderResetPassword();

        await person.type(screen.getByLabelText(/^Contraseña nueva/), "corta");
        await person.click(screen.getByRole("button", { name: "Guardar contraseña" }));

        expect(await screen.findByText("Mínimo 8 caracteres")).toBeVisible();
        expect(changePassword).not.toHaveBeenCalled();
    });

    it("sets the new password and lets the user in", async () => {
        const person = userEvent.setup();
        renderResetPassword();

        await person.type(screen.getByLabelText(/^Contraseña nueva/), "NuevaClave1");
        await person.type(screen.getByLabelText("Repite la contraseña nueva"), "NuevaClave1");
        await person.click(screen.getByRole("button", { name: "Guardar contraseña" }));

        expect(changePassword).toHaveBeenCalledWith("NuevaClave1");
        expect(await screen.findByText("Panel")).toBeVisible();
    });

    it("stays on the form and shows why when the change is rejected", async () => {
        changePassword.mockRejectedValue(new Error("New password should be different"));
        const person = userEvent.setup();
        renderResetPassword();

        await person.type(screen.getByLabelText(/^Contraseña nueva/), "LaMisma123");
        await person.type(screen.getByLabelText("Repite la contraseña nueva"), "LaMisma123");
        await person.click(screen.getByRole("button", { name: "Guardar contraseña" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("should be different");
        expect(screen.queryByText("Panel")).not.toBeInTheDocument();
    });
});
