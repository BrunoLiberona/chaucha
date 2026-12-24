import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Alert, Button, Card, Field, Input, Select } from "../components/form";
import { dayToText } from "../lib/dates";
import { DEBT_DIRECTION_LABELS, DEBT_PERMISSION_LABELS, remaining } from "../lib/debts";
import { projectedCuotaShares } from "../lib/installments";
import { formatMoney, parseRate } from "../lib/money";
import { overlappingRecurrence, projectedShares } from "../lib/recurrence";
import { selectableTypes, typeLabel } from "../lib/transactionTypes";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import {
    isLocalOnly,
    type Contact,
    type Debt,
    type DebtPermission,
    type SharedSeries,
    type User,
} from "../types";
import { BackLink, PageHeader, TrashIcon } from "../components/ui";
import { shareMessage } from "../lib/share";
import { useLeave } from "../lib/visits";

/**
 * RF8: one person of the circle (`/personas/:id`). Their name, their
 * connection to an account of the App (RF12b), what they split with the user
 * from their own recurrences and purchases (decision 119), the debts with them
 * still open (RF9), what the recurrences and purchases in installments shared
 * with them will owe them occurrence by occurrence and cuota by cuota (RF7,
 * RF13), and deleting them.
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
    const installmentsStatus = useInstallments((s) => s.status);
    const purchases = useInstallments((s) => s.purchases);
    const cuotas = useInstallments((s) => s.cuotas);
    const purchaseSplits = useInstallments((s) => s.splits);
    const loadInstallments = useInstallments((s) => s.load);
    const debtsStatus = useDebts((s) => s.status);
    const debts = useDebts((s) => s.debts);
    const series = useDebts((s) => s.series);
    const loadDebts = useDebts((s) => s.load);
    const loadTypes = useTransactionTypes((s) => s.load);

    useEffect(() => {
        void load();
        void loadRecurring();
        void loadInstallments();
        void loadDebts();
        void loadTypes();
    }, [load, loadRecurring, loadInstallments, loadDebts, loadTypes]);

    if (!user) return null;

    const ready =
        status === "ready" &&
        recurringStatus === "ready" &&
        installmentsStatus === "ready" &&
        debtsStatus === "ready";
    const contact = contacts.find((candidate) => candidate.id === id && !candidate.deletedAt);

    // What the shared occurrences and cuotas will owe them, merged by due date.
    const projected = contact
        ? [
              ...projectedShares(contact.id, recurring, occurrences, splits),
              ...projectedCuotaShares(contact.id, purchases, cuotas, purchaseSplits),
          ].sort((a, b) => a.occurrence.date.localeCompare(b.occurrence.date))
        : [];
    const total = projected.reduce((sum, { share }) => sum + share.baseAmount, 0);

    // What stays in force if they are deleted.
    const sharedCount = new Set(
        splits
            .filter((split) => split.contactId === contact?.id)
            .map((split) => split.recurringTransactionId),
    ).size;
    const sharedPurchases = purchases.filter(
        (purchase) =>
            !purchase.deletedAt &&
            purchaseSplits.some(
                (split) =>
                    split.installmentPurchaseId === purchase.id && split.contactId === contact?.id,
            ),
    ).length;

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader title={contact?.name ?? "Persona"} back={<BackLink to="/personas" />} />

                {!ready && <p className="text-sm text-muted">Cargando…</p>}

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

                        {series
                            .filter((one) => one.contactId === contact.id && !one.deletedAt)
                            .map((one) => (
                                <SharedWithYou
                                    key={one.id}
                                    series={one}
                                    who={contact.name}
                                    user={user}
                                />
                            ))}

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
                            title="Te deberá por recurrencias y cuotas"
                            description="Lo que le toca de las instancias y cuotas pendientes que comparten. La deuda nace recién al pagar cada una."
                        >
                            {projected.length === 0 ? (
                                <p className="text-sm text-ink-soft">
                                    No comparte ninguna instancia ni cuota pendiente contigo.
                                </p>
                            ) : (
                                <>
                                    <ul
                                        aria-label="Instancias compartidas"
                                        className="divide-y divide-line text-sm"
                                    >
                                        {projected.map(
                                            ({ occurrence, name, currency, estimated, share }) => (
                                                <li
                                                    key={occurrence.id}
                                                    className="flex justify-between gap-3 py-2"
                                                >
                                                    <span className="text-ink-soft">
                                                        {dayToText(occurrence.date)} · {name}
                                                    </span>
                                                    <span className="shrink-0 text-ink tabular-nums">
                                                        {formatMoney(share.amount, currency)}
                                                        {estimated && (
                                                            <span className="ml-1 text-xs text-muted">
                                                                estimado
                                                            </span>
                                                        )}
                                                    </span>
                                                </li>
                                            ),
                                        )}
                                    </ul>
                                    <p className="mt-3 border-t border-line pt-3 text-sm text-ink-soft">
                                        En total{" "}
                                        <strong className="text-ink tabular-nums">
                                            {formatMoney(total, user.baseCurrency)}
                                        </strong>
                                    </p>
                                </>
                            )}
                        </Card>

                        <DeleteContact
                            contact={contact}
                            sharedCount={sharedCount}
                            sharedPurchases={sharedPurchases}
                        />
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * A recurrence or purchase the person splits with the user (decision 119):
 * the user's part of each occurrence still to pay, the answer, the category
 * it counts in, and the rate when it is in another currency. Accepted, those
 * parts commit their months until each is paid and its debt arrives. A
 * recurrence of the user's own that looks like it is pointed out (decision
 * 120), to remove it or set the warning aside.
 */
function SharedWithYou({
    series,
    who,
    user,
}: {
    series: SharedSeries;
    who: string;
    user: User;
}): JSX.Element {
    const parts = useDebts((s) => s.sharedOccurrences);
    const answerSeries = useDebts((s) => s.answerSeries);
    const setSeriesType = useDebts((s) => s.setSeriesType);
    const dismissOverlap = useDebts((s) => s.dismissOverlap);
    const types = useTransactionTypes((s) => s.types);
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const removeRecurring = useRecurring((s) => s.remove);
    const [rate, setRate] = useState(
        series.currency === user.baseCurrency ? "" : String(series.exchangeRate).replace(".", ","),
    );
    const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
        null,
    );
    const pending = parts.filter(
        (part) => part.seriesId === series.id && !part.deletedAt && part.status === "PENDING",
    );
    const lookalike = overlappingRecurrence(series, parts, recurring, occurrences, types);
    const categories = selectableTypes(types).filter((type) => type.kind === "EXPENSE");

    /**
     * Runs a step, saying why it failed.
     */
    async function run(step: () => Promise<void>): Promise<void> {
        setMessage(null);
        try {
            await step();
        } catch (error) {
            setMessage({
                tone: "error",
                text: error instanceof Error ? error.message : "No se pudo completar",
            });
        }
    }

    /**
     * Gives the user's answer, reading their rate when the series needs one.
     */
    function reply(answer: "ACCEPTED" | "REJECTED"): void {
        void run(async () => {
            let exchangeRate = 1;
            if (series.currency !== user.baseCurrency) {
                const parsed = parseRate(rate);
                if ("error" in parsed) throw new Error(parsed.error);
                exchangeRate = parsed.value;
            }
            await answerSeries(series.id, answer, exchangeRate);
        });
    }

    return (
        <Card
            title={`Te comparte «${series.name}»`}
            description={`Tu parte de cada pago. Cuando ${who} lo pague, te llega como deuda.`}
        >
            <div className="space-y-3">
                <p className="text-sm text-ink-soft">
                    {
                        {
                            PENDING:
                                "Espera tu respuesta. Mientras tanto no cuenta en tu presupuesto.",
                            ACCEPTED: "La aceptaste: cada parte cuenta en el mes en que vence.",
                            REJECTED: "La rechazaste: no cuenta en tu presupuesto.",
                        }[series.approvalStatus]
                    }
                </p>

                {pending.length > 0 && (
                    <ul aria-label="Tus partes" className="divide-y divide-line text-sm">
                        {pending.slice(0, 6).map((part) => (
                            <li key={part.id} className="flex justify-between gap-3 py-2">
                                <span className="text-ink-soft">{dayToText(part.date)}</span>
                                <span className="shrink-0 text-ink tabular-nums">
                                    {formatMoney(part.amount, series.currency)}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}

                {lookalike && (
                    <div className="space-y-2 rounded-lg border border-pending-line bg-pending-soft p-3 text-sm text-pending">
                        <p>
                            Puede que ya lo tengas como tu recurrencia «{lookalike.name}». Si es lo
                            mismo, contaría dos veces.
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                variant="secondary"
                                onClick={() =>
                                    void run(async () => {
                                        await removeRecurring(lookalike.id);
                                        setMessage({
                                            tone: "success",
                                            text: `Quitaste «${lookalike.name}»: sus pendientes se fueron y las pagadas se quedan.`,
                                        });
                                    })
                                }
                            >
                                Quitar mi recurrencia
                            </Button>
                            <Button
                                variant="ghost"
                                onClick={() => void run(() => dismissOverlap(series.id))}
                            >
                                No es lo mismo
                            </Button>
                        </div>
                    </div>
                )}

                <Field label="Categoría">
                    <Select
                        value={series.typeId}
                        onChange={(event) => {
                            const typeId = event.target.value;
                            void run(async () => {
                                await setSeriesType(series.id, typeId);
                            });
                        }}
                    >
                        {[
                            ...categories,
                            ...types.filter(
                                (type) => type.id === series.typeId && !categories.includes(type),
                            ),
                        ].map((type) => (
                            <option key={type.id} value={type.id}>
                                {type.icon} {typeLabel(type, types)}
                            </option>
                        ))}
                    </Select>
                </Field>

                {series.currency !== user.baseCurrency && series.approvalStatus !== "ACCEPTED" && (
                    <Field
                        label="Tipo de cambio"
                        hint={`Cuántos ${user.baseCurrency} vale 1 ${series.currency}.`}
                    >
                        <Input
                            value={rate}
                            inputMode="decimal"
                            autoComplete="off"
                            onChange={(event) => {
                                setRate(event.target.value);
                            }}
                        />
                    </Field>
                )}

                {message && <Alert tone={message.tone}>{message.text}</Alert>}

                <div className="flex flex-wrap gap-2">
                    {series.approvalStatus !== "ACCEPTED" && (
                        <Button
                            onClick={() => {
                                reply("ACCEPTED");
                            }}
                        >
                            Aceptar
                        </Button>
                    )}
                    {series.approvalStatus !== "REJECTED" && (
                        <Button
                            variant="secondary"
                            onClick={() => {
                                reply("REJECTED");
                            }}
                        >
                            Rechazar
                        </Button>
                    )}
                </div>
            </div>
        </Card>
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
                <p className="text-sm text-ink-soft">No tienen deudas pendientes.</p>
            ) : (
                <>
                    <ul aria-label="Deudas pendientes" className="divide-y divide-line text-sm">
                        {debts.map((debt) => (
                            <li key={debt.id}>
                                <Link
                                    to={`/deudas/${debt.id}`}
                                    className="flex justify-between gap-3 py-2 text-ink-soft hover:text-ink"
                                >
                                    <span>
                                        {DEBT_DIRECTION_LABELS[debt.direction]} · {debt.name}
                                        {debt.dueDate && ` · vence ${dayToText(debt.dueDate)}`}
                                    </span>
                                    <span className="shrink-0 text-ink tabular-nums">
                                        {formatMoney(remaining(debt), debt.currency)}
                                    </span>
                                </Link>
                            </li>
                        ))}
                    </ul>
                    <p className="mt-3 border-t border-line pt-3 text-sm text-ink-soft">
                        {balance >= 0 ? "Te debe" : "Le debes"}{" "}
                        <strong className="text-ink tabular-nums">
                            {formatMoney(Math.abs(balance), baseCurrency)}
                        </strong>
                    </p>
                </>
            )}
            <div className="mt-3 flex flex-wrap gap-3 text-sm">
                <Link
                    to={`/deudas/nueva?persona=${contact.id}`}
                    className="font-medium text-ink underline underline-offset-2"
                >
                    Nueva deuda
                </Link>
                <Link
                    to={`/deudas?persona=${contact.id}&estado=todas`}
                    className="text-ink-soft underline underline-offset-2 hover:text-ink"
                >
                    Ver todas sus deudas
                </Link>
            </div>
        </Card>
    );
}

/**
 * The person's connection to an account of the App (RF8, RF12b): inviting
 * them with a one-time link (decision 110), sent with a message of the
 * user's through the system's share sheet (decision 159), the invitation
 * waiting for an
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
    const [note, setNote] = useState(
        `Hola ${contact.name}, te invito a Chaucha para que llevemos juntos lo que nos debemos: lo que anote uno le llega al otro. Ábrelo desde este enlace, que sirve una vez y vence en 7 días:`,
    );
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
                <p className="text-sm text-ink-soft">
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
                <p className="text-sm text-ink-soft">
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
                    <div className="space-y-3 rounded-lg border border-line bg-subtle p-3 text-sm">
                        <Field label="Mensaje" hint="El enlace va al final.">
                            <textarea
                                value={note}
                                rows={4}
                                maxLength={500}
                                className="w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-ink outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/15"
                                onChange={(event) => {
                                    setNote(event.target.value);
                                }}
                            />
                        </Field>
                        <p className="font-mono text-xs break-all text-ink">{link}</p>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                onClick={() =>
                                    void shareMessage(
                                        `${note.trim()}\n${link}`,
                                        "Invitar a Chaucha",
                                    ).then((outcome) => {
                                        if (outcome !== "copied") return;
                                        setMessage({
                                            tone: "success",
                                            text: "Mensaje copiado, con el enlace: pégalo donde quieras mandárselo.",
                                        });
                                    })
                                }
                            >
                                Compartir
                            </Button>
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
                    </div>
                )}

                {message && <Alert tone={message.tone}>{message.text}</Alert>}

                {contact.status === "ACCEPTED" && confirming && (
                    <div className="space-y-2 text-sm text-ink-soft">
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
                        variant="danger"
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
 * the person leaves the pickers, but their splits of recurrences and
 * purchases in installments keep applying (decision 46). It can be undone
 * from the list.
 */
function DeleteContact({
    contact,
    sharedCount,
    sharedPurchases,
}: {
    contact: Contact;
    sharedCount: number;
    sharedPurchases: number;
}): JSX.Element {
    const leave = useLeave();
    const remove = useContacts((s) => s.remove);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    // What they share with the user, in words.
    const shared = [
        sharedCount > 0 &&
            `${String(sharedCount)} ${sharedCount === 1 ? "recurrencia" : "recurrencias"}`,
        sharedPurchases > 0 &&
            `${String(sharedPurchases)} ${
                sharedPurchases === 1 ? "compra en cuotas" : "compras en cuotas"
            }`,
    ].filter(Boolean);

    /**
     * Deletes the person and goes back to where it was opened from.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(contact.id);
            await leave.back("/personas");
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
                    <p className="text-sm text-ink-soft">
                        ¿Eliminar a <strong>{contact.name}</strong>?
                        {shared.length > 0 &&
                            ` Comparte ${shared.join(" y ")} contigo, y su parte sigue vigente hasta que la quites.`}
                    </p>
                    <div className="flex gap-2">
                        <Button variant="danger" onClick={() => void confirm()}>
                            <TrashIcon />
                            Eliminar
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
            ) : (
                <Button
                    variant="danger"
                    onClick={() => {
                        setConfirming(true);
                    }}
                >
                    <TrashIcon />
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
