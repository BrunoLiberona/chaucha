import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Alert, Button, Card, Field, Input, Select } from "../components/form";
import { DEBT_PERMISSION_LABELS } from "../lib/debts";
import { previewInvite, type InvitePreview } from "../services/connections";
import { useContacts } from "../stores/contacts";
import { useSession } from "../stores/session";
import { isLocalOnly, type DebtPermission } from "../types";

/**
 * RF8, RF12b: answering an invitation (`/conectar#<token>`, decision 110).
 * The token travels in the hash, so it never reaches a server's logs. The
 * user sees who invites them, picks which person of their circle that is, or
 * adds a new one, and what that person may do to them, and accepts or
 * rejects.
 */
export default function Connect(): JSX.Element | null {
    const location = useLocation();
    const navigate = useNavigate();
    const user = useSession((s) => s.user);
    const status = useContacts((s) => s.status);
    const contacts = useContacts((s) => s.contacts);
    const load = useContacts((s) => s.load);
    const accept = useContacts((s) => s.accept);
    const reject = useContacts((s) => s.reject);
    const token = location.hash.slice(1);
    const [preview, setPreview] = useState<InvitePreview | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const [contactId, setContactId] = useState("");
    const [name, setName] = useState("");
    const [permission, setPermission] = useState<DebtPermission>("MANUAL_REVIEW");
    const [busy, setBusy] = useState(false);
    const [rejected, setRejected] = useState(false);
    const localOnly = !user || isLocalOnly(user);

    useEffect(() => {
        void load();
    }, [load]);

    useEffect(() => {
        if (localOnly || !token) return;
        previewInvite(token).then(
            (answer) => {
                setPreview(answer);
                setName(answer.name ?? "");
            },
            (error: unknown) => {
                setFailure(error instanceof Error ? error.message : "No se pudo leer el enlace");
            },
        );
    }, [localOnly, token]);

    if (!user) return null;

    /**
     * Runs the answer, saying why it failed.
     */
    async function answer(step: () => Promise<void>): Promise<void> {
        setBusy(true);
        setFailure(null);
        try {
            await step();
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
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">Invitación</h1>
                    <Link
                        to="/personas"
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                {localOnly && (
                    <Alert tone="info">
                        Para aceptar una invitación necesitas una cuenta de la App.{" "}
                        <Link to="/ajustes" className="font-medium underline underline-offset-2">
                            Crearla en Ajustes
                        </Link>{" "}
                        y vuelve a abrir el enlace.
                    </Alert>
                )}

                {!localOnly && !token && <Alert tone="info">El enlace no es válido.</Alert>}

                {!localOnly && token && !preview && !failure && (
                    <p className="text-sm text-slate-500">Cargando…</p>
                )}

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
                            <Field
                                label="Lo que puede hacerte"
                                hint="Cuando te adjudique una deuda"
                            >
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
            </div>
        </div>
    );
}
