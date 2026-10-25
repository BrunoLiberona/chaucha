import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Alert, Button, Card, Field, Input, Select } from "../components/form";
import { dayToText } from "../lib/dates";
import { DEBT_DIRECTION_LABELS, DEBT_PERMISSION_LABELS, remaining } from "../lib/debts";
import { formatMoney } from "../lib/money";
import { projectedShares } from "../lib/recurrence";
import { BACK } from "../lib/scroll";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { isLocalOnly, type Contact, type Debt, type DebtPermission } from "../types";

/**
 * RF8: one person of the circle (`/personas/:id`). Their name, their
 * connection to an account of the App (RF12b), the debts with them still
 * open (RF9), what the recurrences shared with them will owe them occurrence
 * by occurrence (RF7), and deleting them.
 */
export default function ContactEditor(): JSX.Element | null {
    const { id } = useParams();
    const user = useSession((s) => s.user);
    const status = useContacts((s) => s.status);
    const contacts = useContacts((s) => s.contacts);
    const load = useContacts((s) => s.load);
    const recurringStatus = useRecurring((s) => s.status);
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const splits = useRecurring((s) => s.splits);
    const loadRecurring = useRecurring((s) => s.load);
    const debtsStatus = useDebts((s) => s.status);
    const debts = useDebts((s) => s.debts);
    const loadDebts = useDebts((s) => s.load);

    useEffect(() => {
        void load();
        void loadRecurring();
        void loadDebts();
    }, [load, loadRecurring, loadDebts]);

    if (!user) return null;

    const ready = status === "ready" && recurringStatus === "ready" && debtsStatus === "ready";
    const contact = contacts.find((candidate) => candidate.id === id && !candidate.deletedAt);
    const projected = contact ? projectedShares(contact.id, recurring, occurrences, splits) : [];
    const total = projected.reduce((sum, { share }) => sum + share.baseAmount, 0);
    const sharedCount = new Set(
        splits
            .filter((split) => split.contactId === contact?.id)
            .map((split) => split.recurringTransactionId),
    ).size;

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">
                        {contact?.name ?? "Persona"}
                    </h1>
                    <Link
                        to="/personas"
                        state={BACK}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                {!ready && <p className="text-sm text-slate-500">Cargando…</p>}

                {ready && !contact && (
                    <Alert tone="info">
                        Esa persona no existe o fue eliminada.{" "}
                        <Link to="/personas" className="font-medium underline underline-offset-2">
                            Ver tus personas
                        </Link>
                    </Alert>
                )}

                {ready && contact && (
                    <>
                        {/* Keyed so that moving between people starts a fresh form. */}
                        <RenameContact key={contact.id} contact={contact} />

                        <ContactConnection
                            key={`${contact.id}-connection`}
                            contact={contact}
                            localOnly={isLocalOnly(user)}
                        />

                        <ContactDebts
                            contact={contact}
                            debts={debts.filter(
                                (debt) =>
                                    debt.contactId === contact.id &&
                                    !debt.deletedAt &&
                                    (debt.status === "OPEN" || debt.status === "PARTIALLY_PAID"),
                            )}
                            baseCurrency={user.baseCurrency}
                        />

                        <Card
                            title="Te deberá por recurrencias"
                            description="Lo que le toca de las instancias pendientes que comparten. La deuda nace recién al pagar cada una."
                        >
                            {projected.length === 0 ? (
                                <p className="text-sm text-slate-600">
                                    No comparte ninguna instancia pendiente contigo.
                                </p>
                            ) : (
                                <>
                                    <ul
                                        aria-label="Instancias compartidas"
                                        className="divide-y divide-slate-100 text-sm"
                                    >
                                        {projected.map(
                                            ({ occurrence, recurring: parent, share }) => (
                                                <li
                                                    key={occurrence.id}
                                                    className="flex justify-between gap-3 py-2"
                                                >
                                                    <span className="text-slate-700">
                                                        {dayToText(occurrence.date)} · {parent.name}
                                                    </span>
                                                    <span className="shrink-0 text-slate-900 tabular-nums">
                                                        {formatMoney(share.amount, parent.currency)}
                                                    </span>
                                                </li>
                                            ),
                                        )}
                                    </ul>
                                    <p className="mt-3 border-t border-slate-100 pt-3 text-sm text-slate-600">
                                        En total{" "}
                                        <strong className="text-slate-900 tabular-nums">
                                            {formatMoney(total, user.baseCurrency)}
                                        </strong>
                                    </p>
                                </>
                            )}
                        </Card>

                        <DeleteContact contact={contact} sharedCount={sharedCount} />
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * The debts with the person still open, and the balance they leave in the
 * base currency: what they owe the user minus what the user owes them.
 */
function ContactDebts({
    contact,
    debts,
    baseCurrency,
}: {
    contact: Contact;
    debts: Debt[];
    baseCurrency: string;
}): JSX.Element {
    const balance = debts.reduce(
        (sum, debt) =>
            sum + (debt.direction === "RECEIVABLE" ? 1 : -1) * remaining(debt) * debt.exchangeRate,
        0,
    );

    return (
        <Card title="Deudas">
            {debts.length === 0 ? (
                <p className="text-sm text-slate-600">No tienen deudas pendientes.</p>
            ) : (
                <>
                    <ul
                        aria-label="Deudas pendientes"
                        className="divide-y divide-slate-100 text-sm"
                    >
                        {debts.map((debt) => (
                            <li key={debt.id}>
                                <Link
                                    to={`/deudas/${debt.id}`}
                                    className="flex justify-between gap-3 py-2 text-slate-700 hover:text-slate-900"
                                >
                                    <span>
                                        {DEBT_DIRECTION_LABELS[debt.direction]} · {debt.name}
                                        {debt.dueDate && ` · vence ${dayToText(debt.dueDate)}`}
                                    </span>
                                    <span className="shrink-0 text-slate-900 tabular-nums">
                                        {formatMoney(remaining(debt), debt.currency)}
                                    </span>
                                </Link>
                            </li>
                        ))}
                    </ul>
                    <p className="mt-3 border-t border-slate-100 pt-3 text-sm text-slate-600">
                        {balance >= 0 ? "Te debe" : "Le debes"}{" "}
                        <strong className="text-slate-900 tabular-nums">
                            {formatMoney(Math.abs(balance), baseCurrency)}
                        </strong>
                    </p>
                </>
            )}
            <div className="mt-3 flex flex-wrap gap-3 text-sm">
                <Link
                    to={`/deudas/nueva?persona=${contact.id}`}
                    className="font-medium text-slate-900 underline underline-offset-2"
                >
                    Nueva deuda
                </Link>
                <Link
                    to={`/deudas?persona=${contact.id}&estado=todas`}
                    className="text-slate-600 underline underline-offset-2 hover:text-slate-900"
                >
                    Ver todas sus deudas
                </Link>
            </div>
        </Card>
    );
}

/**
 * The person's connection to an account of the App (RF8, RF12b): inviting
 * them with a one-time link (decision 110), the invitation waiting for an
 * answer, what they may do to the user once linked, and unlinking them. All of
 * it needs the cloud; the link comes back down with the next pull.
 */
function ContactConnection({
    contact,
    localOnly,
}: {
    contact: Contact;
    localOnly: boolean;
}): JSX.Element {
    const setPermission = useContacts((s) => s.setPermission);
    const invite = useContacts((s) => s.invite);
    const cancelInvite = useContacts((s) => s.cancelInvite);
    const unlink = useContacts((s) => s.unlink);
    const [permission, setChosen] = useState<DebtPermission>(
        contact.status === "ACCEPTED" ? contact.debtPermission : "MANUAL_REVIEW",
    );
    const [link, setLink] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
        null,
    );

    /**
     * Runs a step against the cloud, saying why it failed.
     */
    async function run(step: () => Promise<void>): Promise<void> {
        setBusy(true);
        setMessage(null);
        try {
            await step();
        } catch (error) {
            setMessage({
                tone: "error",
                text: error instanceof Error ? error.message : "No se pudo completar",
            });
        } finally {
            setBusy(false);
        }
    }

    if (localOnly) {
        return (
            <Card title="Cuenta en la App">
                <p className="text-sm text-slate-600">
                    Para conectarte con su cuenta de la App necesitas una cuenta tuya.{" "}
                    <Link to="/ajustes" className="font-medium underline underline-offset-2">
                        Crearla en Ajustes
                    </Link>
                </p>
            </Card>
        );
    }

    return (
        <Card title="Cuenta en la App">
            <div className="space-y-3">
                <p className="text-sm text-slate-700">
                    {
                        {
                            ACCEPTED:
                                "Conectada con su cuenta de la App: las deudas que tengan se comparten.",
                            PENDING: "Invitación enviada: esperando que la acepte.",
                            REJECTED: "Rechazó la invitación.",
                            NONE: "Si usa la App, invítala para compartir sus deudas. El enlace funciona una vez y vence en 7 días.",
                        }[contact.status]
                    }
                </p>

                <Field label="Lo que puede hacerte" hint="Cuando te adjudique una deuda">
                    <Select
                        value={permission}
                        onChange={(event) => {
                            const chosen = event.target.value as DebtPermission;
                            setChosen(chosen);
                            if (contact.status === "ACCEPTED") {
                                void run(async () => {
                                    await setPermission(contact.id, chosen);
                                    setMessage({ tone: "success", text: "Guardado" });
                                });
                            }
                        }}
                    >
                        {(Object.keys(DEBT_PERMISSION_LABELS) as DebtPermission[]).map((option) => (
                            <option key={option} value={option}>
                                {DEBT_PERMISSION_LABELS[option]}
                            </option>
                        ))}
                    </Select>
                </Field>

                {link && (
                    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
                        <p className="text-slate-700">Mándale este enlace:</p>
                        <p className="font-mono text-xs break-all text-slate-900">{link}</p>
                        <Button
                            variant="secondary"
                            onClick={() =>
                                void navigator.clipboard.writeText(link).then(() => {
                                    setCopied(true);
                                })
                            }
                        >
                            {copied ? "Copiado" : "Copiar enlace"}
                        </Button>
                    </div>
                )}

                {message && <Alert tone={message.tone}>{message.text}</Alert>}

                {contact.status === "ACCEPTED" && confirming && (
                    <div className="space-y-2 text-sm text-slate-700">
                        <p>
                            ¿Desvincular a <strong>{contact.name}</strong>? Dejan de estar
                            conectados y se le avisa. Las deudas que ya tienen se quedan, cada uno
                            con la suya.
                        </p>
                        <div className="flex gap-2">
                            <Button
                                disabled={busy}
                                onClick={() =>
                                    void run(async () => {
                                        await unlink(contact.id);
                                        setConfirming(false);
                                    })
                                }
                            >
                                Desvincular
                            </Button>
                            <Button
                                variant="secondary"
                                onClick={() => {
                                    setConfirming(false);
                                }}
                            >
                                Cancelar
                            </Button>
                        </div>
                    </div>
                )}
                {contact.status === "ACCEPTED" && !confirming && (
                    <Button
                        variant="secondary"
                        onClick={() => {
                            setConfirming(true);
                        }}
                    >
                        Desvincular
                    </Button>
                )}
                {contact.status !== "ACCEPTED" && (
                    <div className="flex flex-wrap gap-2">
                        <Button
                            disabled={busy}
                            onClick={() =>
                                void run(async () => {
                                    setLink(await invite(contact.id, permission));
                                    setCopied(false);
                                })
                            }
                        >
                            {contact.status === "NONE" ? "Invitar a la App" : "Generar otro enlace"}
                        </Button>
                        {contact.status === "PENDING" && (
                            <Button
                                variant="secondary"
                                disabled={busy}
                                onClick={() =>
                                    void run(async () => {
                                        await cancelInvite(contact.id);
                                        setLink(null);
                                    })
                                }
                            >
                                Cancelar invitación
                            </Button>
                        )}
                    </div>
                )}
            </div>
        </Card>
    );
}

/**
 * The person's name.
 */
function RenameContact({ contact }: { contact: Contact }): JSX.Element {
    const update = useContacts((s) => s.update);
    const [name, setName] = useState(contact.name);
    const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
        null,
    );

    /**
     * Stores the new name.
     */
    async function save(): Promise<void> {
        setMessage(null);
        try {
            await update(contact.id, { name });
            setMessage({ tone: "success", text: "Guardado" });
        } catch (error) {
            setMessage({
                tone: "error",
                text: error instanceof Error ? error.message : "No se pudo guardar",
            });
        }
    }

    return (
        <Card title="Datos de la persona">
            <form
                className="space-y-3"
                onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                }}
            >
                <Field label="Nombre">
                    <Input
                        value={name}
                        maxLength={60}
                        onChange={(event) => {
                            setName(event.target.value);
                        }}
                    />
                </Field>
                {message && <Alert tone={message.tone}>{message.text}</Alert>}
                <Button type="submit">Guardar cambios</Button>
            </form>
        </Card>
    );
}

/**
 * Deletion, behind a confirmation that says which agreements stay in force:
 * the person leaves the pickers, but their splits keep applying (decision
 * 46). It can be undone from the list.
 */
function DeleteContact({
    contact,
    sharedCount,
}: {
    contact: Contact;
    sharedCount: number;
}): JSX.Element {
    const navigate = useNavigate();
    const remove = useContacts((s) => s.remove);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the person and goes back to the list.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(contact.id);
            await navigate("/personas");
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo eliminar");
        }
    }

    return (
        <Card
            title="Eliminar persona"
            description="Deja de aparecer al elegir a alguien. Podrás restaurarla desde la lista."
        >
            {confirming ? (
                <div className="space-y-3">
                    <p className="text-sm text-slate-700">
                        ¿Eliminar a <strong>{contact.name}</strong>?
                        {sharedCount > 0 &&
                            ` Comparte ${String(sharedCount)} ${
                                sharedCount === 1 ? "recurrencia" : "recurrencias"
                            } contigo, y su parte sigue vigente hasta que la quites.`}
                    </p>
                    <div className="flex gap-2">
                        <Button onClick={() => void confirm()}>Eliminar</Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setConfirming(false);
                            }}
                        >
                            Cancelar
                        </Button>
                    </div>
                </div>
            ) : (
                <Button
                    variant="secondary"
                    onClick={() => {
                        setConfirming(true);
                    }}
                >
                    Eliminar persona
                </Button>
            )}
            {failure && (
                <div className="mt-3">
                    <Alert>{failure}</Alert>
                </div>
            )}
        </Card>
    );
}
