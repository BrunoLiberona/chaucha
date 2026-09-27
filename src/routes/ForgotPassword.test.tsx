import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import ForgotPassword from "./ForgotPassword";
import { useSession } from "../stores/session";
import type { User } from "../types";

/**
 * Asking for a recovery link. The answer must be the same whether or not the
 * email has an account, or the form becomes a way to find out who uses the app;
 * but it also must not promise an email that will never arrive.
 */

const initialState = useSession.getState();

const localUser: User = {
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

let requestPasswordReset: Mock;

beforeEach(() => {
    requestPasswordReset = vi.fn().mockResolvedValue(undefined);
    useSession.setState(initialState, true);
    useSession.setState({ status: "ready", user: null, requestPasswordReset });
});

/**
 * Renders the screen inside a router, which the links need.
 */
function renderForgotPassword(): void {
    render(
        <MemoryRouter>
            <ForgotPassword />
        </MemoryRouter>,
    );
}

describe("asking for a recovery link", () => {
    it("refuses an email that is not one", async () => {
        const user = userEvent.setup();
        renderForgotPassword();

        await user.click(screen.getByRole("button", { name: "Enviar enlace" }));

        expect(await screen.findByText("Correo inválido")).toBeVisible();
        expect(requestPasswordReset).not.toHaveBeenCalled();
    });

    it("sends the request for the email typed", async () => {
        const user = userEvent.setup();
        renderForgotPassword();

        await user.type(screen.getByLabelText("Correo"), "bruno@correo.com");
        await user.click(screen.getByRole("button", { name: "Enviar enlace" }));

        expect(requestPasswordReset).toHaveBeenCalledWith("bruno@correo.com");
    });

    it("answers without revealing whether the email has an account", async () => {
        const user = userEvent.setup();
        renderForgotPassword();

        await user.type(screen.getByLabelText("Correo"), "bruno@correo.com");
        await user.click(screen.getByRole("button", { name: "Enviar enlace" }));

        const answer = await screen.findByRole("status");
        expect(answer).toHaveTextContent(/Si ese correo tiene una cuenta/);
        expect(answer).not.toHaveTextContent(/Te enviamos/);
    });

    it("shows the failure instead of pretending the link went out", async () => {
        requestPasswordReset.mockRejectedValue(new Error("Email rate limit exceeded"));
        const user = userEvent.setup();
        renderForgotPassword();

        await user.type(screen.getByLabelText("Correo"), "bruno@correo.com");
        await user.click(screen.getByRole("button", { name: "Enviar enlace" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("Email rate limit exceeded");
        expect(screen.queryByRole("status")).not.toBeInTheDocument();
    });
});

describe("on a device that was already in use", () => {
    it("warns that following the link replaces the local data, as signing in does", () => {
        useSession.setState({ user: localUser });
        renderForgotPassword();

        expect(screen.getByText(/se reemplazarán por los de la cuenta/)).toBeVisible();
    });
});

describe("on a fresh device", () => {
    it("warns about nothing, because there is nothing to lose", () => {
        renderForgotPassword();

        expect(screen.queryByText(/se reemplazarán/)).not.toBeInTheDocument();
    });
});
