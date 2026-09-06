import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import App from "./App";
import { useSession } from "./stores/session";
import type { User } from "./types";

/**
 * Route guards. These are the rules that decide who sees what, and getting them
 * wrong either locks a legitimate user out or lets someone into a screen with no
 * data behind it.
 *
 * The session is set by hand instead of booted for real: what is under test is
 * the redirect each state produces, and every action already has its own tests.
 */
vi.mock("./services/auth", () => ({
    getSession: vi.fn(),
    signUp: vi.fn(),
    signIn: vi.fn(),
    signOut: vi.fn(),
    onAuthChange: vi.fn(),
}));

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

beforeEach(() => {
    useSession.setState(initialState, true);
    // `bootstrap` runs on mount; it has its own tests, and leaving the real one
    // here would race every assertion.
    useSession.setState({ bootstrap: vi.fn(), handleAuthChange: vi.fn() });
});

/**
 * Renders the application as if the browser had been opened at that path.
 */
function renderAt(path: string): void {
    window.history.pushState({}, "", path);
    render(<App />);
}

describe("while the device is still being resolved", () => {
    it("waits instead of deciding with half the information", () => {
        renderAt("/dashboard");

        expect(screen.getByText("Cargando…")).toBeVisible();
    });
});

describe("with no user on the device", () => {
    beforeEach(() => {
        useSession.setState({ status: "ready", user: null });
    });

    it("sends the dashboard to onboarding", () => {
        renderAt("/dashboard");

        expect(screen.getByRole("heading", { name: "Bienvenido" })).toBeVisible();
    });

    it("sends settings to onboarding too", () => {
        renderAt("/ajustes");

        expect(screen.getByRole("heading", { name: "Bienvenido" })).toBeVisible();
    });

    it("still allows signing in, for someone who has an account on another device", () => {
        renderAt("/entrar");

        expect(screen.getByRole("heading", { name: "Inicia sesión" })).toBeVisible();
    });
});

describe("with a local user", () => {
    beforeEach(() => {
        useSession.setState({ status: "ready", user });
    });

    it("opens the dashboard", () => {
        renderAt("/dashboard");

        expect(screen.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
    });

    it("does not go back to onboarding", () => {
        renderAt("/bienvenida");

        expect(screen.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
    });

    it("allows signing in on top of local data, which RF1 treats as a migration", () => {
        renderAt("/entrar");

        expect(screen.getByRole("heading", { name: "Inicia sesión" })).toBeVisible();
    });

    it("lands the root on the dashboard", () => {
        renderAt("/");

        expect(screen.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
    });

    it("sends an unknown path to the dashboard", () => {
        renderAt("/no-existe");

        expect(screen.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
    });

    it("reports local mode on the dashboard", () => {
        renderAt("/dashboard");

        expect(screen.getByText("Modo local — solo en este dispositivo")).toBeVisible();
    });
});

describe("with an account signed in", () => {
    beforeEach(() => {
        useSession.setState({
            status: "ready",
            user: { ...user, uid: "auth-uid", email: "bruno@correo.com" },
            isSignedIn: true,
        });
    });

    it("has nothing to do on the sign-in screen", () => {
        renderAt("/entrar");

        expect(screen.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
    });

    it("reports that it is syncing", () => {
        renderAt("/dashboard");

        expect(screen.getByText("Sincronizando con tu cuenta")).toBeVisible();
    });
});
