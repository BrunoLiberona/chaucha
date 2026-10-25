import type { JSX, ReactNode } from "react";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Alert, Button, Card, Field, Input, Select } from "../components/form";
import { DEBT_PERMISSION_LABELS } from "../lib/debts";
import { rememberPendingInvite } from "../lib/pendingInvite";
import { previewInvite, type InvitePreview } from "../services/connections";
import { useContacts } from "../stores/contacts";
import { useSession } from "../stores/session";
import type { DebtPermission, User } from "../types";

/**
 * RF8, RF12b: answering an invitation (`/conectar#<token>`, decision 110).
 * The token travels in the hash, so it never reaches a server's logs. The
 * user sees who invites them, picks which person of their circle that is, or
 * adds a new one, and what that person may do to them, and accepts or
 * rejects.
 *
 * Without a session it first asks whether the user has an account, and sends
 * them to sign in or to create one, keeping the invitation for when they are
 * back with a session (decision 121).
 */
export default function Connect(): JSX.Element {
    const location = useLocation();
    const sessionStatus = useSession((s) => s.status);
    const user = useSession((s) => s.user);
    const isSignedIn = useSession((s) => s.isSignedIn);
    const locked = useSession((s) => s.pendingSignUp?.cloudFirst ?? false);
    const token = location.hash.slice(1);

    if (sessionStatus === "loading") {
        return (
            <div className="flex min-h-dvh items-center justify-center bg-slate-100">
                <p className="text-sm text-slate-500">Cargando…</p>
            </div>
        );
    }
    if (!token) {
        return (
            <Page>
                <Alert tone="info">El enlace no es válido.</Alert>
            </Page>
        );
    }
    if (!isSignedIn || !user?.uid || locked) {
        return <SignInFirst token={token} user={user} locked={locked} />;
    }
    return <AnswerInvite token={token} />;
}

/**
 * The invitation screen's frame. Going back leaves the invitation behind.
 */
function Page({ children }: { children: ReactNode }): JSX.Element {
    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">Invitación</h1>
                    <Link
                        to="/personas"
                        onClick={() => {
                            rememberPendingInvite(null);
                        }}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>
                {children}
            </div>
        </div>
    );
}

/**
 * An invitation opened without a usable session. On a device whose account's
 * session closed, it signs in again; on one with no user, or used without an
 * account, it asks whether the user has one, and sends them to sign in or to
 * create one, in onboarding or, keeping what is on the device, in Settings.
 * Either way the invitation is kept, and opens again once there is a session
 * (decision 121).
 */
function SignInFirst({
    token,
    user,
    locked,
}: {
    token: string;
    user: User | null;
    locked: boolean;
}): JSX.Element {
    const navigate = useNavigate();

    useEffect(() => {
        rememberPendingInvite(token);
    }, [token]);

    return (
        <Page>
            <Card
                title="Te invitaron a conectarte"
                description="Para responder la invitación necesitas entrar con tu cuenta de la App. Después se abre sola."
            >
                {locked && (
                    <p className="text-sm text-slate-700">
                        Confirma tu correo para seguir: busca el enlace que te mandamos.{" "}
                        <Link to="/confirmar" className="font-medium underline underline-offset-2">
                            Ver la confirmación
                        </Link>
                    </p>
                )}
                {!locked && user?.uid && (
                    <div className="space-y-3">
                        <p className="text-sm text-slate-700">Tu sesión se cerró.</p>
                        <Button onClick={() => void navigate("/entrar")}>Iniciar sesión</Button>
                    </div>
                )}
                {!locked && !user?.uid && (
                    <div className="space-y-3">
                        <p className="text-sm text-slate-700">¿Ya tienes cuenta en la App?</p>
                        <div className="flex flex-wrap gap-2">
                            <Button onClick={() => void navigate("/entrar")}>
                                Sí, iniciar sesión
                            </Button>
                            <Button
                                variant="secondary"
                                onClick={() => void navigate(user ? "/ajustes" : "/bienvenida")}
                            >
                                No, crear una cuenta
                            </Button>
                        </div>
                        {user && (
                            <p className="text-sm text-slate-500">
                                La creas en Ajustes, y lo que tienes en este dispositivo pasa a tu
                                cuenta.
                            </p>
                        )}
                    </div>
                )}
            </Card>
        </Page>
    );
}

/**
 * The invitation itself, for a signed-in user. Answered, or no longer
 * answerable, it is not kept for later.
 */
function AnswerInvite({ token }: { token: string }): JSX.Element {
    const navigate = useNavigate();
    const status = useContacts((s) => s.status);
    const contacts = useContacts((s) => s.contacts);
    const load = useContacts((s) => s.load);
    const accept = useContacts((s) => s.accept);
    const reject = useContacts((s) => s.reject);
    const [preview, setPreview] = useState<InvitePreview | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [contactId, setContactId] = useState("");
    const [name, setName] = useState("");
    const [permission, setPermission] = useState<DebtPermission>("MANUAL_REVIEW");
    const [busy, setBusy] = useState(false);
    const [rejected, setRejected] = useState(false);

    useEffect(() => {
        void load();
    }, [load]);

    useEffect(() => {
        previewInvite(token).then(
            (answer) => {
                setPreview(answer);
                setName(answer.name ?? "");
                if (answer.status !== "PENDING") rememberPendingInvite(null);
            },
            (error: unknown) => {
                setFailure(error instanceof Error ? error.message : "No se pudo leer el enlace");
            },
        );
    }, [token]);

    /**
     * Runs the answer, saying why it failed.
     */
    async function answer(step: () => Promise<void>): Promise<void> {
        setBusy(true);
        setFailure(null);
        try {
            await step();
            rememberPendingInvite(null);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo completar");
        } finally {
            setBusy(false);
        }
    }

    // People that can still be linked: alive and with no account behind.
    const free = contacts.filter((contact) => !contact.deletedAt && !contact.linkedUserId);
    const states: Record<string, string> = {
        OWN: "Es tu propia invitación: mándasela a la otra persona.",
        ANSWERED: "Ese enlace ya se usó o se canceló.",
        EXPIRED: "El enlace venció. Pide uno nuevo.",
        CONNECTED: "Ya estás conectado con esa cuenta.",
        INVALID: "El enlace no es válido.",
    };

    return (
        <Page>
            {!preview && !failure && <p className="text-sm text-slate-500">Cargando…</p>}

            {rejected && <Alert tone="info">Rechazaste la invitación.</Alert>}

            {preview && preview.status !== "PENDING" && !rejected && (
                <Alert tone="info">{states[preview.status]}</Alert>
            )}

            {preview?.status === "PENDING" && !rejected && status === "ready" && (
                <Card
                    title={`${preview.name ?? "Alguien"} te invita a conectarte`}
                    description="Las deudas entre ustedes se compartirán: cada uno las ve en su App. No verá tus cuentas, categorías ni movimientos."
                >
                    <form
                        className="space-y-3"
                        onSubmit={(event) => {
                            event.preventDefault();
                            void answer(async () => {
                                const contact = await accept(token, {
                                    contactId: contactId || null,
                                    name,
                                    permission,
                                });
                                await navigate(`/personas/${contact.id}`);
                            });
                        }}
                    >
                        <Field label="¿Quién es en tus personas?">
                            <Select
                                value={contactId}
                                onChange={(event) => {
                                    setContactId(event.target.value);
                                }}
                            >
                                <option value="">Una persona nueva</option>
                                {free.map((contact) => (
                                    <option key={contact.id} value={contact.id}>
                                        {contact.name}
                                    </option>
                                ))}
                            </Select>
                        </Field>
                        {!contactId && (
                            <Field label="Nombre">
                                <Input
                                    value={name}
                                    maxLength={60}
                                    onChange={(event) => {
                                        setName(event.target.value);
                                    }}
                                />
                            </Field>
                        )}
                        <Field label="Lo que puede hacerte" hint="Cuando te adjudique una deuda">
                            <Select
                                value={permission}
                                onChange={(event) => {
                                    setPermission(event.target.value as DebtPermission);
                                }}
                            >
                                {(Object.keys(DEBT_PERMISSION_LABELS) as DebtPermission[]).map(
                                    (option) => (
                                        <option key={option} value={option}>
                                            {DEBT_PERMISSION_LABELS[option]}
                                        </option>
                                    ),
                                )}
                            </Select>
                        </Field>
                        <div className="flex gap-2">
                            <Button type="submit" disabled={busy}>
                                Aceptar
                            </Button>
                            <Button
                                type="button"
                                variant="secondary"
                                disabled={busy}
                                onClick={() =>
                                    void answer(async () => {
                                        await reject(token);
                                        setRejected(true);
                                    })
                                }
                            >
                                Rechazar
                            </Button>
                        </div>
                    </form>
                </Card>
            )}

            {failure && <Alert>{failure}</Alert>}
        </Page>
    );
}
