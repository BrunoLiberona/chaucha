import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import Onboarding from "./Onboarding";
import { detectTimezone } from "../lib/currencies";
import { useSession } from "../stores/session";

/**
 * RF1 through the interface: the first entry asks whether to create an account,
 * and neither path lets anyone in without a name, a base currency and a time
 * zone.
 *
 * The store's actions are replaced with spies. What is under test here is the
 * form — its validation, its two paths and what it ends up sending — while the
 * database and the cloud have their own tests.
 */

const initialState = useSession.getState();

let startLocal: Mock;
let register: Mock;

beforeEach(() => {
    startLocal = vi.fn().mockResolvedValue(undefined);
    register = vi.fn().mockResolvedValue(undefined);

    useSession.setState(initialState, true);
    useSession.setState({ status: "ready", cloudAvailable: true, startLocal, register });
});

/**
 * Renders the screen inside a router, which the redirect after signing up needs.
 */
function renderOnboarding(): void {
    render(
        <MemoryRouter>
            <Onboarding />
        </MemoryRouter>,
    );
}

describe("choosing how to start", () => {
    it("offers both paths on first entry", () => {
        renderOnboarding();

        expect(screen.getByRole("button", { name: /Crear una cuenta/ })).toBeEnabled();
        expect(screen.getByRole("button", { name: /Usar sin cuenta/ })).toBeEnabled();
    });

    it("disables the account path and explains why when there are no credentials", () => {
        useSession.setState({ cloudAvailable: false });
        renderOnboarding();

        expect(screen.getByRole("button", { name: /Crear una cuenta/ })).toBeDisabled();
        expect(screen.getByText(/Falta configurar las credenciales de Supabase/)).toBeVisible();
        // Local mode is never blocked by a missing cloud.
        expect(screen.getByRole("button", { name: /Usar sin cuenta/ })).toBeEnabled();
    });

    it("goes back to the choice from the form", async () => {
        const user = userEvent.setup();
        renderOnboarding();

        await user.click(screen.getByRole("button", { name: /Usar sin cuenta/ }));
        await user.click(screen.getByRole("button", { name: "Atrás" }));

        expect(screen.getByRole("heading", { name: "Bienvenido" })).toBeVisible();
    });
});

describe("local path", () => {
    it("asks for no credentials", async () => {
        const user = userEvent.setup();
        renderOnboarding();

        await user.click(screen.getByRole("button", { name: /Usar sin cuenta/ }));

        expect(screen.getByLabelText("Nombre")).toBeVisible();
        expect(screen.queryByLabelText("Correo")).toBeNull();
        expect(screen.queryByLabelText("Contraseña")).toBeNull();
    });

    it("refuses to continue without a name", async () => {
        const user = userEvent.setup();
        renderOnboarding();

        await user.click(screen.getByRole("button", { name: /Usar sin cuenta/ }));
        await user.click(screen.getByRole("button", { name: "Empezar" }));

        expect(await screen.findByText("Necesitamos un nombre para empezar")).toBeVisible();
        expect(startLocal).not.toHaveBeenCalled();
    });

    it("registers the user on the device with the chosen preferences", async () => {
        const user = userEvent.setup();
        renderOnboarding();

        await user.click(screen.getByRole("button", { name: /Usar sin cuenta/ }));
        await user.type(screen.getByLabelText("Nombre"), "Bruno");
        await user.selectOptions(screen.getByLabelText(/Moneda base/), "CLP");
        await user.click(screen.getByRole("button", { name: "Empezar" }));

        expect(startLocal).toHaveBeenCalledWith({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: detectTimezone(),
        });
    });
});

describe("account path", () => {
    it("asks for credentials on top of the profile", async () => {
        const user = userEvent.setup();
        renderOnboarding();

        await user.click(screen.getByRole("button", { name: /Crear una cuenta/ }));

        expect(screen.getByLabelText("Correo")).toBeVisible();
        expect(screen.getByLabelText("Contraseña")).toBeVisible();
    });

    it("reports every missing field at once", async () => {
        const user = userEvent.setup();
        renderOnboarding();

        await user.click(screen.getByRole("button", { name: /Crear una cuenta/ }));
        await user.type(screen.getByLabelText("Nombre"), "Bruno");
        await user.click(screen.getByRole("button", { name: "Empezar" }));

        expect(await screen.findByText("Correo inválido")).toBeVisible();
        expect(screen.getByText("Mínimo 8 caracteres")).toBeVisible();
        expect(register).not.toHaveBeenCalled();
    });

    it("lets the browser stop a malformed email before Zod ever sees it", async () => {
        const user = userEvent.setup();
        renderOnboarding();

        await user.click(screen.getByRole("button", { name: /Crear una cuenta/ }));
        await user.type(screen.getByLabelText("Nombre"), "Bruno");
        await user.type(screen.getByLabelText("Correo"), "bruno@");
        await user.type(screen.getByLabelText("Contraseña"), "12345678");
        await user.click(screen.getByRole("button", { name: "Empezar" }));

        // The field is `type="email"`, so native constraint validation refuses
        // the submit and shows its own bubble. Nothing reaches the resolver:
        // the "Correo inválido" message only surfaces for an empty email.
        expect(screen.getByLabelText("Correo")).toBeInvalid();
        expect(screen.queryByText("Correo inválido")).toBeNull();
        expect(register).not.toHaveBeenCalled();
    });

    it("signs up with the profile and the credentials", async () => {
        const user = userEvent.setup();
        renderOnboarding();

        await user.click(screen.getByRole("button", { name: /Crear una cuenta/ }));
        await user.type(screen.getByLabelText("Nombre"), "Bruno");
        await user.selectOptions(screen.getByLabelText(/Moneda base/), "CLP");
        await user.type(screen.getByLabelText("Correo"), "bruno@correo.com");
        await user.type(screen.getByLabelText("Contraseña"), "12345678");
        await user.click(screen.getByRole("button", { name: "Empezar" }));

        expect(register).toHaveBeenCalledWith(
            { name: "Bruno", baseCurrency: "CLP", timezone: detectTimezone() },
            "bruno@correo.com",
            "12345678",
        );
    });

    it("shows the failure instead of leaving the user stuck", async () => {
        register.mockRejectedValue(new Error("El correo ya está en uso"));
        const user = userEvent.setup();
        renderOnboarding();

        await user.click(screen.getByRole("button", { name: /Crear una cuenta/ }));
        await user.type(screen.getByLabelText("Nombre"), "Bruno");
        await user.type(screen.getByLabelText("Correo"), "bruno@correo.com");
        await user.type(screen.getByLabelText("Contraseña"), "12345678");
        await user.click(screen.getByRole("button", { name: "Empezar" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("El correo ya está en uso");
    });

    it("lets the user carry on while the confirmation email is pending (RF1)", async () => {
        const user = userEvent.setup();
        renderOnboarding();

        await user.click(screen.getByRole("button", { name: /Crear una cuenta/ }));
        useSession.setState({ awaitingEmailConfirmation: true });

        expect(await screen.findByRole("heading", { name: "Revisa tu correo" })).toBeVisible();
        expect(screen.getByRole("button", { name: "Continuar" })).toBeEnabled();
    });

    it("does not promise an email that may not come when the address already has an account", async () => {
        const user = userEvent.setup();
        renderOnboarding();

        await user.click(screen.getByRole("button", { name: /Crear una cuenta/ }));
        useSession.setState({ awaitingEmailConfirmation: true });

        expect(await screen.findByText(/Si ese correo no tenía cuenta/)).toBeVisible();
        expect(screen.queryByText(/Te enviamos/)).not.toBeInTheDocument();
        expect(screen.getByRole("link", { name: "inicia sesión" })).toHaveAttribute(
            "href",
            "/entrar",
        );
        expect(screen.getByRole("link", { name: "recupera tu contraseña" })).toHaveAttribute(
            "href",
            "/recuperar",
        );
    });
});
