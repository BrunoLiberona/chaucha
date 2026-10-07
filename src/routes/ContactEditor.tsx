import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Alert, Button, Card, Field, Input } from "../components/form";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { projectedShares } from "../lib/recurrence";
import { useContacts } from "../stores/contacts";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import type { Contact } from "../types";

/**
 * RF8: one person of the circle (`/personas/:id`). Their name, what the
 * recurrences shared with them will owe them occurrence by occurrence (RF7),
 * and deleting them.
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

    useEffect(() => {
        void load();
        void loadRecurring();
    }, [load, loadRecurring]);

    if (!user) return null;

    const ready = status === "ready" && recurringStatus === "ready";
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
 * The person's name, which is the only thing about them until RF12.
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
