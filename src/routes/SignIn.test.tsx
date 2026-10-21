import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthApiError } from "@supabase/supabase-js";
import SignIn from "./SignIn";
import { useSession } from "../stores/session";
import type { User } from "../types";

/**
 * Signing in with an account that already exists. The delicate part is the
 * warning: on a device that was being used without an account, signing in
 * replaces the local data with the account's, and that has to be said before
 * the fact rather than after.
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
    uid: null,
    email: null,
};

let logIn: Mock;

beforeEach(() => {
    logIn = vi.fn().mockResolvedValue(undefined);
    useSession.setState(initialState, true);
    useSession.setState({ status: "ready", user: null, logIn });
});

/**
 * Renders the screen inside a router, which the links and the redirect need.
 */
function renderSignIn(): void {
    render(
        <MemoryRouter>
            <SignIn />
        </MemoryRouter>,
    );
}

describe("credentials", () => {
    it("refuses an empty form", async () => {
        const user = userEvent.setup();
        renderSignIn();

        await user.click(screen.getByRole("button", { name: "Entrar" }));

        expect(await screen.findByText("Correo inválido")).toBeVisible();
        expect(screen.getByText("Escribe tu contraseña")).toBeVisible();
        expect(logIn).not.toHaveBeenCalled();
    });

    it("lets in a password from before the strength rules, which the account still has", async () => {
        const user = userEvent.setup();
        renderSignIn();

        await user.type(screen.getByLabelText("Correo"), "bruno@correo.com");
        await user.type(screen.getByLabelText("Contraseña"), "123456");
        await user.click(screen.getByRole("button", { name: "Entrar" }));

        expect(logIn).toHaveBeenCalledWith("bruno@correo.com", "123456");
    });

    it("shows the password on one click and hides it on the next, without holding it", async () => {
        const user = userEvent.setup();
        renderSignIn();
        const password = screen.getByLabelText("Contraseña");
        const toggle = screen.getByRole("button", { name: "Mostrar contraseña" });

        await user.click(toggle);
        expect(password).toHaveAttribute("type", "text");
        expect(toggle).toHaveAttribute("aria-pressed", "true");

        await user.click(toggle);
        expect(password).toHaveAttribute("type", "password");
        expect(toggle).toHaveAttribute("aria-pressed", "false");
    });

    it("signs in with what was typed", async () => {
        const user = userEvent.setup();
        renderSignIn();

        await user.type(screen.getByLabelText("Correo"), "bruno@correo.com");
        await user.type(screen.getByLabelText("Contraseña"), "12345678");
        await user.click(screen.getByRole("button", { name: "Entrar" }));

        expect(logIn).toHaveBeenCalledWith("bruno@correo.com", "12345678");
    });

    it("shows why it failed instead of staying silent", async () => {
        logIn.mockRejectedValue(new Error("Credenciales inválidas"));
        const user = userEvent.setup();
        renderSignIn();

        await user.type(screen.getByLabelText("Correo"), "bruno@correo.com");
        await user.type(screen.getByLabelText("Contraseña"), "12345678");
        await user.click(screen.getByRole("button", { name: "Entrar" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("Credenciales inválidas");
    });

    it("offers to send the link again when the email was never confirmed", async () => {
        logIn.mockRejectedValue(
            new AuthApiError("Email not confirmed", 400, "email_not_confirmed"),
        );
        const resendConfirmation = vi.fn().mockResolvedValue(undefined);
        useSession.setState({ resendConfirmation });
        const user = userEvent.setup();
        renderSignIn();

        await user.type(screen.getByLabelText("Correo"), "bruno@correo.com");
        await user.type(screen.getByLabelText("Contraseña"), "12345678");
        await user.click(screen.getByRole("button", { name: "Entrar" }));
        expect(await screen.findByRole("alert")).toHaveTextContent(/todavía no está confirmado/);
        await user.click(screen.getByRole("button", { name: "Reenviar correo" }));

        expect(resendConfirmation).toHaveBeenCalledWith("bruno@correo.com");
    });

    it("offers no resend for any other failure, where it would send nothing", async () => {
        logIn.mockRejectedValue(
            new AuthApiError("Invalid login credentials", 400, "invalid_credentials"),
        );
        const user = userEvent.setup();
        renderSignIn();

        await user.type(screen.getByLabelText("Correo"), "bruno@correo.com");
        await user.type(screen.getByLabelText("Contraseña"), "12345678");
        await user.click(screen.getByRole("button", { name: "Entrar" }));

        expect(await screen.findByRole("alert")).toBeVisible();
        expect(screen.queryByRole("button", { name: "Reenviar correo" })).toBeNull();
    });
});

describe("with a forgotten password", () => {
    it("offers to recover it", () => {
        renderSignIn();

        expect(screen.getByRole("link", { name: /Olvidaste tu contraseña/ })).toHaveAttribute(
            "href",
            "/recuperar",
        );
    });
});

describe("on a device that was already in use", () => {
    beforeEach(() => {
        useSession.setState({ user });
    });

    it("warns that the local data will be replaced", () => {
        renderSignIn();

        expect(screen.getByText(/Al entrar se reemplazarán por los de la cuenta/)).toBeVisible();
    });

    it("says the data stays when signing into the account this device is waiting on", () => {
        useSession.setState({
            pendingSignUp: { email: "bruno@correo.com", cloudFirst: false },
        });
        renderSignIn();

        expect(screen.getByText(/bruno@correo\.com, la cuenta que creaste aquí/)).toBeVisible();
        expect(screen.queryByText(/vuelve atrás y crea una cuenta nueva/)).toBeNull();
    });

    it("sends the way back to settings, where an account can be created instead", () => {
        renderSignIn();

        expect(screen.getByRole("link", { name: "Volver" })).toHaveAttribute("href", "/ajustes");
    });
});

describe("on a fresh device", () => {
    it("warns about nothing, because there is nothing to lose", () => {
        renderSignIn();

        expect(screen.queryByText(/Al entrar se reemplazarán/)).toBeNull();
    });

    it("sends the way back to onboarding", () => {
        renderSignIn();

        expect(screen.getByRole("link", { name: "Volver" })).toHaveAttribute("href", "/bienvenida");
    });
});
