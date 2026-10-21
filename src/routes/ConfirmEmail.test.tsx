import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthApiError } from "@supabase/supabase-js";
import ConfirmEmail from "./ConfirmEmail";
import { useSession } from "../stores/session";
import type { User } from "../types";

/**
 * The screen that holds an account created from onboarding until its email is
 * confirmed (decision 81). Nobody can be left stuck on it: there is always a
 * way to get the link again, to change the email, or to go on without one.
 */

const initialState = useSession.getState();

const user: User = {
    id: "user-1",
    createdAt: "2026-10-20T12:00:00.000Z",
    updatedAt: "2026-10-20T12:00:00.000Z",
    deletedAt: null,
    name: "Bruno",
    baseCurrency: "CLP",
    timezone: "America/Santiago",
    uid: null,
    email: null,
};

let resendConfirmation: Mock;
let logIn: Mock;
let createAccountForCurrentUser: Mock;
let abandonSignUp: Mock;

beforeEach(() => {
    resendConfirmation = vi.fn().mockResolvedValue(undefined);
    logIn = vi.fn().mockResolvedValue(undefined);
    createAccountForCurrentUser = vi.fn().mockResolvedValue(undefined);
    abandonSignUp = vi.fn();

    useSession.setState(initialState, true);
    useSession.setState({
        status: "ready",
        user,
        pendingSignUp: { email: "bruno@correo.com", cloudFirst: true },
        resendConfirmation,
        logIn,
        createAccountForCurrentUser,
        abandonSignUp,
    });
});

/**
 * Renders the screen with a dashboard to land on once it lets the user in.
 */
function renderScreen(): void {
    render(
        <MemoryRouter initialEntries={["/confirmar"]}>
            <Routes>
                <Route path="/confirmar" element={<ConfirmEmail />} />
                <Route path="/dashboard" element={<h1>Resumen</h1>} />
            </Routes>
        </MemoryRouter>,
    );
}

describe("while the email is unconfirmed", () => {
    it("says which email it waits on, and what to do if the link was opened elsewhere", () => {
        renderScreen();

        expect(screen.getByRole("heading", { name: "Confirma tu correo" })).toBeVisible();
        expect(screen.getByText(/bruno@correo\.com/)).toBeVisible();
        expect(screen.getByText(/otro navegador o dispositivo/)).toBeVisible();
    });

    it("sends the link again and rests the button, as Supabase would refuse another right away", async () => {
        const person = userEvent.setup();
        renderScreen();

        await person.click(screen.getByRole("button", { name: "Reenviar correo" }));

        expect(resendConfirmation).toHaveBeenCalledWith("bruno@correo.com");
        expect(await screen.findByRole("button", { name: /Reenviar en \d+ s/ })).toBeDisabled();
        expect(screen.getByRole("status")).toHaveTextContent(/te llegará un enlace nuevo/);
    });

    it("shows why a resend failed instead of claiming it went out", async () => {
        resendConfirmation.mockRejectedValue(new Error("Espera un momento"));
        const person = userEvent.setup();
        renderScreen();

        await person.click(screen.getByRole("button", { name: "Reenviar correo" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("Espera un momento");
        expect(screen.getByRole("button", { name: "Reenviar correo" })).toBeEnabled();
    });
});

describe("confirmed on another device", () => {
    it("signs in with the pending email, which is how this device finds out", async () => {
        const person = userEvent.setup();
        renderScreen();

        await person.click(screen.getByRole("button", { name: "Ya lo confirmé" }));
        await person.type(screen.getByLabelText("Contraseña"), "12345678");
        await person.click(screen.getByRole("button", { name: "Entrar" }));

        expect(logIn).toHaveBeenCalledWith("bruno@correo.com", "12345678");
        expect(await screen.findByRole("heading", { name: "Resumen" })).toBeVisible();
    });

    it("says the email is still unconfirmed when it is", async () => {
        logIn.mockRejectedValue(
            new AuthApiError("Email not confirmed", 400, "email_not_confirmed"),
        );
        const person = userEvent.setup();
        renderScreen();

        await person.click(screen.getByRole("button", { name: "Ya lo confirmé" }));
        await person.type(screen.getByLabelText("Contraseña"), "12345678");
        await person.click(screen.getByRole("button", { name: "Entrar" }));

        expect(await screen.findByRole("alert")).toHaveTextContent(/todavía no está confirmado/);
    });
});

describe("leaving the wait", () => {
    it("signs up again with another email, still locked until that one is confirmed", async () => {
        const person = userEvent.setup();
        renderScreen();

        await person.click(screen.getByRole("button", { name: "Usar otro correo" }));
        await person.type(screen.getByLabelText("Correo"), "otro@correo.com");
        await person.type(screen.getByLabelText(/^Contraseña/), "Clave1234");
        await person.type(screen.getByLabelText("Repite la contraseña"), "Clave1234");
        await person.click(screen.getByRole("button", { name: "Crear cuenta" }));

        expect(createAccountForCurrentUser).toHaveBeenCalledWith(
            "otro@correo.com",
            "Clave1234",
            true,
        );
    });

    it("lets the app be used without an account, so a link that never comes traps nobody", async () => {
        const person = userEvent.setup();
        renderScreen();

        await person.click(screen.getByRole("button", { name: "Usar sin cuenta" }));

        expect(abandonSignUp).toHaveBeenCalled();
        expect(await screen.findByRole("heading", { name: "Resumen" })).toBeVisible();
    });
});
