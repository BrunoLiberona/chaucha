import type { JSX } from "react";
import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { CatchUpGate } from "./components/catchUp";
import { ScrollKeeper } from "./components/scroll";
import { Shell } from "./components/shell";
import { UpdateGate } from "./components/updateGate";
import { onAuthChange } from "./services/auth";
import { readPendingInvite } from "./lib/pendingInvite";
import { onOtherTabs, startOver } from "./lib/tabs";
import { startAppLinks } from "./services/appLinks";
import { startPush } from "./services/pushNotifications";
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
import Download from "./routes/Download";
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
import StatementCards from "./routes/StatementCards";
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
 * RF12b. In the Android app, receives the push notifications of the account
 * signed in (decision 152), opening `/avisos` from the one the user taps.
 */
function PushReceiver(): null {
    const isSignedIn = useSession((s) => s.isSignedIn);
    const navigate = useNavigate();

    // What was tapped is shown once its row came down, not before.
    useEffect(
        () =>
            isSignedIn
                ? startPush((route) => {
                      void useSync.getState().catchUp();
                      void navigate(route);
                  })
                : undefined,
        [isSignedIn, navigate],
    );

    return null;
}

/**
 * RF12b. In the Android app, opens inside it the links of the site that
 * Android hands over, such as an invitation (decision 159).
 */
function AppLinkReceiver(): null {
    const navigate = useNavigate();

    useEffect(
        () =>
            startAppLinks((route) => {
                void navigate(route);
            }),
        [navigate],
    );

    return null;
}

/**
 * Application root: boots the session and defines the route map.
 */
function App(): JSX.Element {
    const bootstrap = useSession((s) => s.bootstrap);
    const handleAuthChange = useSession((s) => s.handleAuthChange);
    const accountUid = useSession((s) => s.user?.uid ?? null);
    const isSignedIn = useSession((s) => s.isSignedIn);

    useEffect(() => {
        void bootstrap();
        return onAuthChange((session) => {
            void handleAuthChange(session);
        });
    }, [bootstrap, handleAuthChange]);

    // RF12: while an account backs the device, its changes keep going up. Not
    // `isSignedIn`: opened offline, the session cannot be confirmed and the
    // app starts as local, but its writes still have to go up on reconnecting.
    useEffect(() => {
        if (!accountUid) return undefined;
        const stop = startSync({
            pulled: reloadAfterPull,
            status: (status) => void useSync.getState().update(status),
        });

        // The screens wait again when the app comes back after a while away,
        // which is when others wrote (decision 154).
        let hiddenAt = 0;
        const onVisibility = (): void => {
            if (document.visibilityState === "hidden") hiddenAt = Date.now();
            else if (hiddenAt > 0 && Date.now() - hiddenAt > 60_000) {
                void useSync.getState().catchUp();
            }
        };
        document.addEventListener("visibilitychange", onVisibility);

        return () => {
            stop();
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, [accountUid]);

    // The screens wait for the first turn with a session (decision 154): on
    // opening the app, and on signing in again after the session closed,
    // which keeps the account and so the loop, but not what others wrote
    // meanwhile. Without a session a turn brings nothing to wait for.
    useEffect(() => {
        if (accountUid && isSignedIn) void useSync.getState().catchUp();
    }, [accountUid, isSignedIn]);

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
            <PushReceiver />
            <AppLinkReceiver />
            <UpdateGate>
                <CatchUpGate>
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
                        {/* Unguarded: it is shared with people who do not use the app yet. */}
                        <Route path="/descargar" element={<Download />} />
                        <Route
                            element={
                                <RequireUser>
                                    <Shell />
                                </RequireUser>
                            }
                        >
                            <Route path="/dashboard" element={<Dashboard />} />
                            <Route path="/cuentas" element={<Accounts />} />
                            <Route path="/cuentas/nueva" element={<AccountEditor />} />
                            <Route path="/cuentas/:id" element={<AccountEditor />} />
                            <Route path="/cuentas/:id/facturaciones" element={<Statements />} />
                            <Route path="/facturaciones" element={<StatementCards />} />
                            <Route path="/facturaciones/:id" element={<StatementDetail />} />
                            <Route path="/categorias" element={<TransactionTypes />} />
                            <Route path="/categorias/nueva" element={<TransactionTypeEditor />} />
                            <Route path="/categorias/:id" element={<TransactionTypeEditor />} />
                            <Route path="/movimientos" element={<Transactions />} />
                            <Route path="/movimientos/nueva" element={<TransactionEditor />} />
                            <Route
                                path="/movimientos/traspasos/nuevo"
                                element={<TransferEditor />}
                            />
                            <Route path="/movimientos/traspasos/:id" element={<TransferEditor />} />
                            <Route
                                path="/movimientos/programar"
                                element={<RecurringEditor once />}
                            />
                            <Route path="/movimientos/:id" element={<TransactionEditor />} />
                            <Route path="/recurrentes" element={<Occurrences />} />
                            <Route path="/recurrentes/nueva" element={<RecurringEditor />} />
                            <Route path="/recurrentes/todas" element={<Recurring />} />
                            <Route path="/recurrentes/:id" element={<RecurringEditor />} />
                            <Route path="/deudas" element={<Debts />} />
                            <Route path="/deudas/nueva" element={<DebtEditor />} />
                            <Route path="/deudas/:id" element={<DebtEditor />} />
                            <Route path="/ahorros" element={<Savings />} />
                            <Route path="/ahorros/nuevo" element={<SavingEditor />} />
                            <Route path="/ahorros/:id" element={<SavingEditor />} />
                            <Route path="/cuotas" element={<Installments />} />
                            <Route path="/cuotas/nueva" element={<InstallmentEditor />} />
                            <Route path="/cuotas/:id" element={<InstallmentEditor />} />
                            <Route path="/personas" element={<Contacts />} />
                            <Route path="/personas/:id" element={<ContactEditor />} />
                            <Route path="/ajustes" element={<Settings />} />
                            <Route path="/sincronizacion" element={<Sync />} />
                            <Route path="/avisos" element={<Notifications />} />
                        </Route>
                        <Route
                            path="/conectar"
                            element={
                                // Open without a user too: it asks for an account first
                                // and keeps the invitation meanwhile (decision 121).
                                <Connect />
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
                </CatchUpGate>
            </UpdateGate>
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
async function reloadAfterPull(): Promise<void> {
    const reloads: Promise<void>[] = [useSession.getState().reloadUser()];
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
        if (status === "ready") reloads.push(load());
        if (status !== "loading") continue;
        reloads.push(
            new Promise((resolve) => {
                const stop = store.subscribe((state) => {
                    if (state.status === "loading") return;
                    stop();
                    // A first load that failed leaves nothing to bring up to date.
                    if (state.status === "ready") void state.load().finally(resolve);
                    else resolve();
                });
            }),
        );
    }

    // Whoever waits for the turn sees the screens once they caught up.
    await Promise.allSettled(reloads);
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
