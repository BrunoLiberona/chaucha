import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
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
        expect(screen.getByText("Mínimo 8 caracteres")).toBeVisible();
        expect(logIn).not.toHaveBeenCalled();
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
