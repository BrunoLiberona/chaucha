import type { JSX } from "react";
import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { ScrollKeeper } from "./components/scroll";
import { onAuthChange } from "./services/auth";
import { readPendingInvite } from "./lib/pendingInvite";
import { onOtherTabs, startOver } from "./lib/tabs";
import { startSync } from "./services/sync";
import AccountEditor from "./routes/AccountEditor";
import Accounts from "./routes/Accounts";
import ConfirmEmail from "./routes/ConfirmEmail";
import Connect from "./routes/Connect";
import ContactEditor from "./routes/ContactEditor";
import Contacts from "./routes/Contacts";
import Dashboard from "./routes/Dashboard";
import DebtEditor from "./routes/DebtEditor";
import Debts from "./routes/Debts";
import ForgotPassword from "./routes/ForgotPassword";
import InstallmentEditor from "./routes/InstallmentEditor";
import Installments from "./routes/Installments";
import Occurrences from "./routes/Occurrences";
import Notifications from "./routes/Notifications";
import Onboarding from "./routes/Onboarding";
import Recurring from "./routes/Recurring";
import RecurringEditor from "./routes/RecurringEditor";
import ResetPassword from "./routes/ResetPassword";
import SavingEditor from "./routes/SavingEditor";
import Savings from "./routes/Savings";
import Settings from "./routes/Settings";
import SignIn from "./routes/SignIn";
import StatementDetail from "./routes/StatementDetail";
import Statements from "./routes/Statements";
import Sync from "./routes/Sync";
import TransactionEditor from "./routes/TransactionEditor";
import TransactionTypeEditor from "./routes/TransactionTypeEditor";
import Transactions from "./routes/Transactions";
import TransactionTypes from "./routes/TransactionTypes";
import TransferEditor from "./routes/TransferEditor";
import { useAccounts } from "./stores/accounts";
import { useContacts } from "./stores/contacts";
import { useDebts } from "./stores/debts";
import { useInstallments } from "./stores/installments";
import { useNotifications } from "./stores/notifications";
import { useRecurring } from "./stores/recurring";
import { useSavings } from "./stores/savings";
import { useSession } from "./stores/session";
import { useStatements } from "./stores/statements";
import { useSync } from "./stores/sync";
import { useTransactions } from "./stores/transactions";
import { useTransactionTypes } from "./stores/transactionTypes";

// The design system specimen exists only in development, out of the production bundle.
const Design = import.meta.env.DEV ? lazy(() => import("./routes/Design")) : null;

/**
 * Waiting screen shown while it is resolved whether this device already had a
 * user.
 */
function Loading(): JSX.Element {
    return (
        <div className="flex min-h-dvh items-center justify-center bg-canvas">
            <p className="text-sm text-muted">Cargando…</p>
        </div>
    );
}

/**
 * RF1: with no user on the device there is no entering the application, only
 * onboarding. Whether that user has an account is irrelevant — local mode
 * blocks nothing. What does is an account created from onboarding that is
 * still waiting on its email (decision 81).
 */
function RequireUser({ children }: { children: React.ReactNode }): JSX.Element {
    const status = useSession((s) => s.status);
    const user = useSession((s) => s.user);
    const locked = useSession((s) => s.pendingSignUp?.cloudFirst ?? false);
    const location = useLocation();

    if (status === "loading") return <Loading />;
    if (!user) return <Navigate to="/bienvenida" replace state={{ from: location }} />;
    if (locked) return <Navigate to="/confirmar" replace />;
    return <>{children}</>;
}

/** The waiting screen is only for a sign-up that locks the app. */
function RequireLockedSignUp({ children }: { children: React.ReactNode }): JSX.Element {
    const status = useSession((s) => s.status);
    const user = useSession((s) => s.user);
    const locked = useSession((s) => s.pendingSignUp?.cloudFirst ?? false);

    if (status === "loading") return <Loading />;
    if (!user) return <Navigate to="/bienvenida" replace />;
    if (!locked) return <Navigate to="/dashboard" replace />;
    return <>{children}</>;
}

/** The other way around: whoever already has a user does not go back to onboarding. */
function RequireNoUser({ children }: { children: React.ReactNode }): JSX.Element {
    const status = useSession((s) => s.status);
    const user = useSession((s) => s.user);

    if (status === "loading") return <Loading />;
    if (user) return <Navigate to="/dashboard" replace />;
    return <>{children}</>;
}

/**
 * Signing in is allowed on top of a local user: that is the case of someone who
 * already had an account and started using the app without it on another
 * device. What makes no sense is signing in twice.
 */
function RequireSignedOut({ children }: { children: React.ReactNode }): JSX.Element {
    const status = useSession((s) => s.status);
    const isSignedIn = useSession((s) => s.isSignedIn);

    if (status === "loading") return <Loading />;
    if (isSignedIn) return <Navigate to="/dashboard" replace />;
    return <>{children}</>;
}

/**
 * RF12b. Opens again the invitation kept while the user signed in or created
 * an account (decision 121), once there is a session and the app is not
 * waiting on an email confirmation. Only from where signing in or up lands,
 * so a user who left the invitation unanswered is not pulled back to it from
 * every screen; `/conectar` forgets it once answered or left.
 */
function ResumeInvite(): null {
    const isSignedIn = useSession((s) => s.isSignedIn);
    const locked = useSession((s) => s.pendingSignUp?.cloudFirst ?? false);
    const location = useLocation();
    const navigate = useNavigate();

    useEffect(() => {
        const landings = ["/", "/dashboard", "/entrar", "/bienvenida", "/confirmar", "/ajustes"];
        if (!isSignedIn || locked || !landings.includes(location.pathname)) return;
        const token = readPendingInvite();
        if (token) void navigate(`/conectar#${token}`, { replace: true });
    }, [isSignedIn, locked, location.pathname, navigate]);

    return null;
}

/**
 * Application root: boots the session and defines the route map.
 */
function App(): JSX.Element {
    const bootstrap = useSession((s) => s.bootstrap);
    const handleAuthChange = useSession((s) => s.handleAuthChange);
    const accountUid = useSession((s) => s.user?.uid ?? null);

    useEffect(() => {
        void bootstrap();
        return onAuthChange((session) => {
            void handleAuthChange(session);
        });
    }, [bootstrap, handleAuthChange]);

    // RF12: while an account backs the device, its changes keep going up. Not
    // `isSignedIn`: opened offline, the session cannot be confirmed and the
    // app starts as local, but its writes still have to go up on reconnecting.
    useEffect(
        () =>
            accountUid
                ? startSync({
                      pulled: reloadAfterPull,
                      status: (status) => void useSync.getState().update(status),
                  })
                : undefined,
        [accountUid],
    );

    // Signing out in another tab wiped the replica this one still holds in
    // memory: starting over is the only way back to what is on the device.
    useEffect(
        () =>
            onOtherTabs((message) => {
                if (message === "signed-out") startOver();
            }),
        [],
    );

    return (
        <BrowserRouter>
            <ScrollKeeper />
            <ResumeInvite />
            <Routes>
                <Route path="/" element={<Navigate to="/dashboard" replace />} />
                <Route
                    path="/bienvenida"
                    element={
                        <RequireNoUser>
                            <Onboarding />
                        </RequireNoUser>
                    }
                />
                <Route
                    path="/confirmar"
                    element={
                        <RequireLockedSignUp>
                            <ConfirmEmail />
                        </RequireLockedSignUp>
                    }
                />
                <Route
                    path="/entrar"
                    element={
                        <RequireSignedOut>
                            <SignIn />
                        </RequireSignedOut>
                    }
                />
                <Route
                    path="/recuperar"
                    element={
                        <RequireSignedOut>
                            <ForgotPassword />
                        </RequireSignedOut>
                    }
                />
                {/* Unguarded: the recovery link may open on a device with no user yet,
                    and the screen itself tells a valid link from an expired one. */}
                <Route path="/restablecer" element={<ResetPassword />} />
                <Route
                    path="/dashboard"
                    element={
                        <RequireUser>
                            <Dashboard />
                        </RequireUser>
                    }
                />
                <Route
                    path="/cuentas"
                    element={
                        <RequireUser>
                            <Accounts />
                        </RequireUser>
                    }
                />
                <Route
                    path="/cuentas/nueva"
                    element={
                        <RequireUser>
                            <AccountEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/cuentas/:id"
                    element={
                        <RequireUser>
                            <AccountEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/cuentas/:id/facturaciones"
                    element={
                        <RequireUser>
                            <Statements />
                        </RequireUser>
                    }
                />
                <Route
                    path="/facturaciones/:id"
                    element={
                        <RequireUser>
                            <StatementDetail />
                        </RequireUser>
                    }
                />
                <Route
                    path="/categorias"
                    element={
                        <RequireUser>
                            <TransactionTypes />
                        </RequireUser>
                    }
                />
                <Route
                    path="/categorias/nueva"
                    element={
                        <RequireUser>
                            <TransactionTypeEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/categorias/:id"
                    element={
                        <RequireUser>
                            <TransactionTypeEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/movimientos"
                    element={
                        <RequireUser>
                            <Transactions />
                        </RequireUser>
                    }
                />
                <Route
                    path="/movimientos/nueva"
                    element={
                        <RequireUser>
                            <TransactionEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/movimientos/traspasos/nuevo"
                    element={
                        <RequireUser>
                            <TransferEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/movimientos/traspasos/:id"
                    element={
                        <RequireUser>
                            <TransferEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/movimientos/:id"
                    element={
                        <RequireUser>
                            <TransactionEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/recurrentes"
                    element={
                        <RequireUser>
                            <Occurrences />
                        </RequireUser>
                    }
                />
                <Route
                    path="/recurrentes/nueva"
                    element={
                        <RequireUser>
                            <RecurringEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/recurrentes/todas"
                    element={
                        <RequireUser>
                            <Recurring />
                        </RequireUser>
                    }
                />
                <Route
                    path="/recurrentes/:id"
                    element={
                        <RequireUser>
                            <RecurringEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/deudas"
                    element={
                        <RequireUser>
                            <Debts />
                        </RequireUser>
                    }
                />
                <Route
                    path="/deudas/nueva"
                    element={
                        <RequireUser>
                            <DebtEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/deudas/:id"
                    element={
                        <RequireUser>
                            <DebtEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/ahorros"
                    element={
                        <RequireUser>
                            <Savings />
                        </RequireUser>
                    }
                />
                <Route
                    path="/ahorros/nuevo"
                    element={
                        <RequireUser>
                            <SavingEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/ahorros/:id"
                    element={
                        <RequireUser>
                            <SavingEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/cuotas"
                    element={
                        <RequireUser>
                            <Installments />
                        </RequireUser>
                    }
                />
                <Route
                    path="/cuotas/nueva"
                    element={
                        <RequireUser>
                            <InstallmentEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/cuotas/:id"
                    element={
                        <RequireUser>
                            <InstallmentEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/personas"
                    element={
                        <RequireUser>
                            <Contacts />
                        </RequireUser>
                    }
                />
                <Route
                    path="/personas/:id"
                    element={
                        <RequireUser>
                            <ContactEditor />
                        </RequireUser>
                    }
                />
                <Route
                    path="/ajustes"
                    element={
                        <RequireUser>
                            <Settings />
                        </RequireUser>
                    }
                />
                <Route
                    path="/sincronizacion"
                    element={
                        <RequireUser>
                            <Sync />
                        </RequireUser>
                    }
                />
                <Route
                    path="/conectar"
                    element={
                        // Open without a user too: it asks for an account first
                        // and keeps the invitation meanwhile (decision 121).
                        <Connect />
                    }
                />
                <Route
                    path="/avisos"
                    element={
                        <RequireUser>
                            <Notifications />
                        </RequireUser>
                    }
                />
                {Design && (
                    <Route
                        path="/diseno"
                        element={
                            <Suspense fallback={<Loading />}>
                                <Design />
                            </Suspense>
                        }
                    />
                )}
                <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Routes>
        </BrowserRouter>
    );
}

/**
 * Brings what is on screen up to date after a pull changed the replica (RF12):
 * the user, and each list some screen already loaded. The rest read the
 * replica when they are opened.
 *
 * A list still on its first load may have read the replica before the pull
 * wrote it, and would finish with what was there before: it loads again once
 * that load is done.
 */
function reloadAfterPull(): void {
    void useSession.getState().reloadUser();
    const stores: ReloadableStore[] = [
        useAccounts,
        useTransactionTypes,
        useTransactions,
        useRecurring,
        useContacts,
        useDebts,
        useSavings,
        useStatements,
        useInstallments,
        useNotifications,
    ];
    for (const store of stores) {
        const { status, load } = store.getState();
        if (status === "ready") void load();
        if (status !== "loading") continue;
        const stop = store.subscribe((state) => {
            if (state.status !== "ready") return;
            stop();
            void state.load();
        });
    }
}

/** What `reloadAfterPull` needs of a list's store. */
interface ReloadableStore {
    getState(): Reloadable;
    subscribe(listener: (state: Reloadable) => void): () => void;
}

/** A list that loads, and says whether it did. */
interface Reloadable {
    status: "idle" | "loading" | "ready";
    load: () => Promise<void>;
}

export default App;
