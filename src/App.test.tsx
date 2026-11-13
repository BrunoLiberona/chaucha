import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import { startOver } from "./lib/tabs";
import { startSync, syncAndWait } from "./services/sync";
import { useAccounts } from "./stores/accounts";
import { useContacts } from "./stores/contacts";
import { useDebts } from "./stores/debts";
import { useInstallments } from "./stores/installments";
import { useRecurring } from "./stores/recurring";
import { useSavings } from "./stores/savings";
import { useSession } from "./stores/session";
import { useTransactions } from "./stores/transactions";
import { useTransactionTypes } from "./stores/transactionTypes";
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

// The sync loop has its own tests; here only what the app hands it matters.
vi.mock("./services/sync", () => ({
    startSync: vi.fn(() => () => undefined),
    syncAndWait: vi.fn(() => Promise.resolve()),
    syncNow: vi.fn(),
}));

// jsdom cannot navigate; what matters is that the app starts over.
vi.mock("./lib/tabs", async (original) => ({
    ...(await original<object>()),
    startOver: vi.fn(),
}));

const initialState = useSession.getState();
const initialTransactions = useTransactions.getState();
const initialTypes = useTransactionTypes.getState();
const initialRecurring = useRecurring.getState();
const initialInstallments = useInstallments.getState();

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

    // Stores that never loaded, so the dashboard's first load goes through
    // `loading` and the wait below sees it end.
    useTransactions.setState(initialTransactions, true);
    useTransactionTypes.setState(initialTypes, true);
    useRecurring.setState(initialRecurring, true);
    useInstallments.setState(initialInstallments, true);
});

afterEach(async () => {
    // The dashboard reads the month from the replica as it opens (RF6); let
    // that finish before the replica is wiped for the next test.
    await waitFor(() => {
        expect(useTransactions.getState().status).not.toBe("loading");
        expect(useTransactionTypes.getState().status).not.toBe("loading");
        expect(useRecurring.getState().status).not.toBe("loading");
        expect(useInstallments.getState().status).not.toBe("loading");
    });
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

        expect(screen.getByRole("heading", { name: "Te damos la bienvenida" })).toBeVisible();
    });

    it("sends settings to onboarding too", () => {
        renderAt("/ajustes");

        expect(screen.getByRole("heading", { name: "Te damos la bienvenida" })).toBeVisible();
    });

    it("still allows signing in, for someone who has an account on another device", () => {
        renderAt("/entrar");

        expect(screen.getByRole("heading", { name: "Inicia sesión" })).toBeVisible();
    });

    it("allows asking for a recovery link, for someone locked out on a new device", () => {
        renderAt("/recuperar");

        expect(screen.getByRole("heading", { name: "Recupera tu contraseña" })).toBeVisible();
    });

    it("keeps the recovery landing instead of sending it to onboarding", () => {
        renderAt("/restablecer");

        expect(screen.getByRole("heading", { name: "Elige una contraseña nueva" })).toBeVisible();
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

describe("with a sign-up waiting on its email (decision 81)", () => {
    it("locks the app when the account was the way in", () => {
        useSession.setState({
            status: "ready",
            user,
            pendingSignUp: { email: "bruno@correo.com", cloudFirst: true },
        });

        renderAt("/ajustes");

        expect(screen.getByRole("heading", { name: "Confirma tu correo" })).toBeVisible();
    });

    it("blocks nothing for whoever signed up from local mode", () => {
        useSession.setState({
            status: "ready",
            user,
            pendingSignUp: { email: "bruno@correo.com", cloudFirst: false },
        });

        renderAt("/dashboard");

        expect(screen.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
    });

    it("leaves the waiting screen once there is nothing to wait on", () => {
        useSession.setState({ status: "ready", user });

        renderAt("/confirmar");

        expect(screen.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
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

    it("has nothing to recover either", () => {
        renderAt("/recuperar");

        expect(screen.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
    });

    it("stays on the recovery landing, where the link signed it in to set the password", () => {
        renderAt("/restablecer");

        expect(screen.getByLabelText(/Contraseña nueva/)).toBeVisible();
    });

    it("says how the device is doing with the cloud, and leads to the detail", () => {
        renderAt("/dashboard");

        expect(screen.getByRole("link", { name: "Al día" })).toHaveAttribute(
            "href",
            "/sincronizacion",
        );
    });

    it("reloads the user and the lists on screen after a pull brought something", async () => {
        // What came from another device has to show without reopening the
        // screen; lists no screen loaded read the replica when opened.
        renderAt("/dashboard");
        await waitFor(() => {
            expect(useTransactions.getState().status).toBe("ready");
        });
        const reloadUser = vi.fn().mockResolvedValue(undefined);
        const reloadTransactions = vi.fn().mockResolvedValue(undefined);
        const loadDebts = vi.fn().mockResolvedValue(undefined);
        useSession.setState({ reloadUser });
        useTransactions.setState({ load: reloadTransactions });
        useDebts.setState({ status: "idle", load: loadDebts });
        const idle = (): Promise<void> => Promise.resolve();
        useAccounts.setState({ load: idle });
        useTransactionTypes.setState({ load: idle });
        useRecurring.setState({ load: idle });
        useContacts.setState({ load: idle });
        useSavings.setState({ load: idle });
        useInstallments.setState({ load: idle });

        const [handlers] = vi.mocked(startSync).mock.lastCall ?? [];
        void handlers?.pulled();

        expect(reloadUser).toHaveBeenCalled();
        expect(reloadTransactions).toHaveBeenCalled();
        expect(loadDebts).not.toHaveBeenCalled();
    });

    it("loads again a list still on its first load when a pull lands, once that load is done", async () => {
        // A screen opened by a full navigation loads its lists while the
        // sync's first turn pulls: the load may read the replica before the
        // pull writes it and finish with what was there before, and no later
        // turn brings anything new to reload it with.
        renderAt("/dashboard");
        await waitFor(() => {
            expect(useTransactions.getState().status).toBe("ready");
        });
        const idle = (): Promise<void> => Promise.resolve();
        useSession.setState({ reloadUser: idle });
        useAccounts.setState({ load: idle });
        useTransactionTypes.setState({ load: idle });
        useTransactions.setState({ load: idle });
        useDebts.setState({ load: idle });
        useContacts.setState({ load: idle });
        useSavings.setState({ load: idle });
        useInstallments.setState({ load: idle });
        const loadRecurring = vi.fn().mockResolvedValue(undefined);
        useRecurring.setState({ status: "loading", load: loadRecurring });

        const [handlers] = vi.mocked(startSync).mock.lastCall ?? [];
        void handlers?.pulled();
        expect(loadRecurring).not.toHaveBeenCalled();

        useRecurring.setState({ status: "ready" });
        expect(loadRecurring).toHaveBeenCalledTimes(1);
        useRecurring.setState({ status: "ready" });
        expect(loadRecurring).toHaveBeenCalledTimes(1);
    });
});

describe("with an account whose session closed (decision 122)", () => {
    beforeEach(() => {
        useSession.setState({
            status: "ready",
            user: { ...user, uid: "auth-uid", email: "bruno@correo.com" },
            isSignedIn: false,
        });
    });

    it("says so on the dashboard instead of claiming to be up to date, and offers to sign in", () => {
        renderAt("/dashboard");

        expect(screen.getByText(/Tu sesión se cerró/)).toBeVisible();
        expect(screen.getByRole("link", { name: "Iniciar sesión" })).toHaveAttribute(
            "href",
            "/entrar",
        );
        expect(screen.queryByRole("link", { name: "Al día" })).not.toBeInTheDocument();
    });

    it("waits for what is new once signed in again, as on opening the app (decision 154)", () => {
        // The account is the same, so the sync loop never stopped: only the
        // session came back, and what others wrote meanwhile is still up there.
        renderAt("/dashboard");
        expect(syncAndWait).not.toHaveBeenCalled();

        act(() => {
            useSession.setState({ isSignedIn: true });
        });

        expect(syncAndWait).toHaveBeenCalledTimes(1);
    });
});

describe("an invitation link (decision 121)", () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it("opens with no user on the device, asking for an account", () => {
        useSession.setState({ status: "ready" });
        renderAt("/conectar#abc");

        expect(screen.getByText("¿Ya tienes cuenta en la App?")).toBeVisible();
    });

    it("opens again once signed in, from where signing in lands", async () => {
        localStorage.setItem(
            "pending-invite",
            JSON.stringify({ token: "abc", savedAt: new Date().toISOString() }),
        );
        useSession.setState({
            status: "ready",
            user: { ...user, uid: "auth-uid", email: "bruno@correo.com" },
            isSignedIn: true,
        });
        renderAt("/dashboard");

        await waitFor(() => {
            expect(window.location.pathname + window.location.hash).toBe("/conectar#abc");
        });
        expect(screen.getByRole("heading", { name: "Invitación" })).toBeVisible();
    });

    it("does not pull the user back to it from any other screen", () => {
        localStorage.setItem(
            "pending-invite",
            JSON.stringify({ token: "abc", savedAt: new Date().toISOString() }),
        );
        useSession.setState({
            status: "ready",
            user: { ...user, uid: "auth-uid", email: "bruno@correo.com" },
            isSignedIn: true,
        });
        renderAt("/personas");

        expect(window.location.pathname).toBe("/personas");
    });
});

describe("other tabs", () => {
    it("starts over when another tab signed out and wiped the replica", async () => {
        // This tab would otherwise keep the user in memory, writing to a
        // replica that is gone.
        useSession.setState({ status: "ready", user });
        renderAt("/dashboard");

        const otherTab = new BroadcastChannel("payments-app");
        otherTab.postMessage({ from: "other-tab", message: "signed-out" });
        otherTab.close();

        await waitFor(() => {
            expect(startOver).toHaveBeenCalled();
        });
    });
});
