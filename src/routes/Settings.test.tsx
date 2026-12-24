import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import Settings from "./Settings";
import { useAppVersion } from "../stores/appVersion";
import { useSession } from "../stores/session";
import type { User } from "../types";

/**
 * RF1 in settings: editing the preferences that drive every budget
 * calculation, creating an account from local mode, and signing out.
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

let savePreferences: Mock;
let createAccountForCurrentUser: Mock;
let logOut: Mock;
let changePassword: Mock;

beforeEach(() => {
    savePreferences = vi.fn().mockResolvedValue(undefined);
    createAccountForCurrentUser = vi.fn().mockResolvedValue(undefined);
    logOut = vi.fn().mockResolvedValue(null);
    changePassword = vi.fn().mockResolvedValue(undefined);

    useSession.setState(initialState, true);
    useSession.setState({
        status: "ready",
        user,
        cloudAvailable: true,
        savePreferences,
        createAccountForCurrentUser,
        logOut,
        changePassword,
    });
});

/**
 * Renders the screen inside a router, which the links and the back button need.
 */
function renderSettings(): void {
    render(
        <MemoryRouter>
            <Settings />
        </MemoryRouter>,
    );
}

describe("the Android app", () => {
    it("lleva a descargarla desde el navegador, y a actualizarla desde la app, con su versión", () => {
        renderSettings();
        expect(screen.getByRole("link", { name: /Descargar la app/ })).toHaveAttribute(
            "href",
            "/descargar",
        );

        cleanup();
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        useAppVersion.setState({ installed: 349 });
        renderSettings();
        expect(screen.queryByRole("link", { name: /Descargar la app/ })).not.toBeInTheDocument();
        expect(screen.getByRole("link", { name: /Actualizar la app/ })).toBeInTheDocument();
        expect(screen.getByText("1.349")).toBeInTheDocument();
    });
});

describe("preferences", () => {
    it("starts from what the user already has stored", () => {
        renderSettings();

        expect(screen.getByLabelText("Nombre")).toHaveValue("Bruno");
        expect(screen.getByLabelText(/Moneda base/)).toHaveValue("CLP");
        expect(screen.getByLabelText(/Zona horaria/)).toHaveValue("America/Santiago");
    });

    it("keeps saving disabled until something actually changes", async () => {
        const user = userEvent.setup();
        renderSettings();

        expect(screen.getByRole("button", { name: "Guardar" })).toBeDisabled();

        await user.type(screen.getByLabelText("Nombre"), " L.");

        expect(screen.getByRole("button", { name: "Guardar" })).toBeEnabled();
    });

    it("saves the three preferences together and confirms it", async () => {
        const user = userEvent.setup();
        renderSettings();

        await user.selectOptions(screen.getByLabelText(/Moneda base/), "USD");
        await user.click(screen.getByRole("button", { name: "Guardar" }));

        expect(savePreferences).toHaveBeenCalledWith({
            name: "Bruno",
            baseCurrency: "USD",
            timezone: "America/Santiago",
        });
        expect(await screen.findByText("Preferencias guardadas.")).toBeVisible();
    });

    it("refuses to save without a name", async () => {
        const user = userEvent.setup();
        renderSettings();

        await user.clear(screen.getByLabelText("Nombre"));
        await user.click(screen.getByRole("button", { name: "Guardar" }));

        expect(await screen.findByText("Necesitamos un nombre para empezar")).toBeVisible();
        expect(savePreferences).not.toHaveBeenCalled();
    });

    it("shows the failure when the save does not go through", async () => {
        savePreferences.mockRejectedValue(new Error("No se pudo guardar"));
        const user = userEvent.setup();
        renderSettings();

        await user.selectOptions(screen.getByLabelText(/Moneda base/), "USD");
        await user.click(screen.getByRole("button", { name: "Guardar" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("No se pudo guardar");
    });
});

describe("appearance", () => {
    it("starts on the device's own mode, and keeps the one the user picks", async () => {
        const user = userEvent.setup();
        renderSettings();
        expect(screen.getByRole("radio", { name: "Automático" })).toBeChecked();

        await user.click(screen.getByRole("radio", { name: "Oscuro" }));

        expect(screen.getByRole("radio", { name: "Oscuro" })).toBeChecked();
        expect(document.documentElement.dataset.theme).toBe("dark");
        expect(localStorage.getItem("theme")).toBe("dark");
    });
});

describe("creating an account from local mode (RF1)", () => {
    it("offers it while there is no account and the cloud is configured", () => {
        renderSettings();

        expect(screen.getByRole("heading", { name: "Crear una cuenta" })).toBeVisible();
        expect(screen.getByText(/Tus datos de este dispositivo se conservan/)).toBeVisible();
    });

    it("hides it when there are no credentials configured", () => {
        useSession.setState({ cloudAvailable: false });
        renderSettings();

        expect(screen.queryByRole("heading", { name: "Crear una cuenta" })).toBeNull();
    });

    it("signs up with the credentials, keeping the device's data", async () => {
        const user = userEvent.setup();
        renderSettings();

        await user.type(screen.getByLabelText("Correo"), "bruno@correo.com");
        await user.type(screen.getByLabelText(/^Contraseña/), "Clave1234");
        await user.type(screen.getByLabelText("Repite la contraseña"), "Clave1234");
        await user.click(screen.getByRole("button", { name: "Crear cuenta" }));

        expect(createAccountForCurrentUser).toHaveBeenCalledWith("bruno@correo.com", "Clave1234");
    });

    it("explains the wait without revealing or promising anything about the email", () => {
        useSession.setState({ pendingSignUp: { email: "bruno@correo.com", cloudFirst: false } });
        renderSettings();

        // Supabase answers the same for an email that already has an account, and
        // then sends nothing: the message has to hold true in both cases.
        const message = screen.getByText(/Si ese correo no tenía cuenta/);
        expect(message).toBeVisible();
        expect(message).not.toHaveTextContent(/Te enviamos/);
        expect(screen.getByRole("link", { name: "inicia sesión" })).toHaveAttribute(
            "href",
            "/entrar",
        );
        expect(screen.getByRole("link", { name: "recupera tu contraseña" })).toHaveAttribute(
            "href",
            "/recuperar",
        );
        expect(screen.queryByRole("button", { name: "Crear cuenta" })).toBeNull();
    });

    it("keeps offering the link while it waits, even after a reload", async () => {
        const resendConfirmation = vi.fn().mockResolvedValue(undefined);
        useSession.setState({
            pendingSignUp: { email: "bruno@correo.com", cloudFirst: false },
            resendConfirmation,
        });
        const person = userEvent.setup();
        renderSettings();

        expect(screen.getByText(/bruno@correo\.com/)).toBeVisible();
        await person.click(screen.getByRole("button", { name: "Reenviar correo" }));

        expect(resendConfirmation).toHaveBeenCalledWith("bruno@correo.com");
    });

    it("lets the user start over with another email", async () => {
        const abandonSignUp = vi.fn();
        useSession.setState({
            pendingSignUp: { email: "bruno@correo.com", cloudFirst: false },
            abandonSignUp,
        });
        const person = userEvent.setup();
        renderSettings();

        await person.click(screen.getByRole("button", { name: "Usar otro correo" }));

        expect(abandonSignUp).toHaveBeenCalled();
    });
});

describe("with an account", () => {
    beforeEach(() => {
        useSession.setState({
            user: { ...user, uid: "auth-uid", email: "bruno@correo.com" },
            isSignedIn: true,
        });
    });

    it("shows which account is signed in and no longer offers to create one", () => {
        renderSettings();

        expect(screen.getByText(/Sesión iniciada como bruno@correo.com/)).toBeVisible();
        expect(screen.queryByRole("heading", { name: "Crear una cuenta" })).toBeNull();
    });

    it("signs out", async () => {
        const user = userEvent.setup();
        renderSettings();

        await user.click(screen.getByRole("button", { name: "Cerrar sesión" }));

        expect(logOut).toHaveBeenCalled();
    });

    it("says what would be lost when something could not go up, and waits by default", async () => {
        // Signing out wipes the replica, the only copy of what has not gone up.
        logOut.mockResolvedValue({ pending: 3, refused: 1 });
        const user = userEvent.setup();
        renderSettings();

        await user.click(screen.getByRole("button", { name: "Cerrar sesión" }));

        expect(await screen.findByText(/Quedan 3 cambios sin subir/)).toBeVisible();
        expect(screen.getByText(/1 cambio fue rechazado por la nube/)).toBeVisible();
        expect(screen.getByText(/Si cierras sesión ahora, se pierden/)).toBeVisible();

        await user.click(screen.getByRole("button", { name: "Esperar" }));
        expect(logOut).toHaveBeenLastCalledWith(false);
    });

    it("signs out anyway once the user says so", async () => {
        logOut.mockResolvedValueOnce({ pending: 2, refused: 0 }).mockResolvedValueOnce(null);
        const user = userEvent.setup();
        renderSettings();

        await user.click(screen.getByRole("button", { name: "Cerrar sesión" }));
        await user.click(await screen.findByRole("button", { name: "Cerrar igual" }));

        expect(logOut).toHaveBeenLastCalledWith(true);
    });

    it("changes the password and confirms it", async () => {
        const person = userEvent.setup();
        renderSettings();

        await person.type(screen.getByLabelText(/^Contraseña nueva/), "NuevaClave1");
        await person.type(screen.getByLabelText("Repite la contraseña nueva"), "NuevaClave1");
        await person.click(screen.getByRole("button", { name: "Cambiar contraseña" }));

        expect(changePassword).toHaveBeenCalledWith("NuevaClave1");
        expect(await screen.findByText("Contraseña actualizada.")).toBeVisible();
        expect(screen.getByLabelText(/^Contraseña nueva/)).toHaveValue("");
        expect(screen.getByLabelText("Repite la contraseña nueva")).toHaveValue("");
    });

    it("refuses a new password typed differently the second time", async () => {
        const person = userEvent.setup();
        renderSettings();

        await person.type(screen.getByLabelText(/^Contraseña nueva/), "NuevaClave1");
        await person.type(screen.getByLabelText("Repite la contraseña nueva"), "NuevaClave2");
        await person.click(screen.getByRole("button", { name: "Cambiar contraseña" }));

        expect(await screen.findByText("Las contraseñas no coinciden")).toBeVisible();
        expect(changePassword).not.toHaveBeenCalled();
    });

    it("refuses a password shorter than the account allows", async () => {
        const person = userEvent.setup();
        renderSettings();

        await person.type(screen.getByLabelText(/^Contraseña nueva/), "corta");
        await person.click(screen.getByRole("button", { name: "Cambiar contraseña" }));

        expect(await screen.findByText("Mínimo 8 caracteres")).toBeVisible();
        expect(changePassword).not.toHaveBeenCalled();
    });

    it("shows why a change was rejected instead of confirming it", async () => {
        changePassword.mockRejectedValue(new Error("New password should be different"));
        const person = userEvent.setup();
        renderSettings();

        await person.type(screen.getByLabelText(/^Contraseña nueva/), "LaMisma123");
        await person.type(screen.getByLabelText("Repite la contraseña nueva"), "LaMisma123");
        await person.click(screen.getByRole("button", { name: "Cambiar contraseña" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("should be different");
        expect(screen.queryByText("Contraseña actualizada.")).not.toBeInTheDocument();
    });
});

describe("with an account whose session ended", () => {
    beforeEach(() => {
        useSession.setState({
            user: { ...user, uid: "auth-uid", email: "bruno@correo.com" },
            isSignedIn: false,
        });
    });

    it("asks to sign in again instead of offering to create an account it already has", () => {
        renderSettings();

        expect(screen.getByText(/Tu sesión se cerró/)).toBeVisible();
        expect(screen.getByRole("link", { name: "Inicia sesión" })).toHaveAttribute(
            "href",
            "/entrar",
        );
        expect(screen.queryByRole("heading", { name: "Crear una cuenta" })).toBeNull();
    });

    it("offers no password change, which needs a live session", () => {
        renderSettings();

        expect(screen.queryByRole("button", { name: "Cambiar contraseña" })).toBeNull();
    });
});

describe("changing the password without an account", () => {
    it("is not offered, because there is no password to change", () => {
        renderSettings();

        expect(screen.queryByRole("button", { name: "Cambiar contraseña" })).toBeNull();
    });
});
