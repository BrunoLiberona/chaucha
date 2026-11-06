import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Alert, Button, Card, Field, Input } from "../components/form";
import { projectedCuotaShares } from "../lib/installments";
import { formatMoney } from "../lib/money";
import { projectedShares } from "../lib/recurrence";
import type { ContactPurgePreview } from "../repositories/contacts";
import { useContacts } from "../stores/contacts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import type { Contact } from "../types";
import { PageHeader, PlusIcon } from "../components/ui";

/**
 * RF8: the people of the user's circle, each with what the shared recurrences
 * and purchases in installments will owe them, a way to add someone, and the
 * deleted ones apart, where they can be restored or purged. `?nueva` opens
 * with someone being added, as the phone's plus does (decision 157).
 */
export default function Contacts(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const [searchParams, setSearchParams] = useSearchParams();
    const [added, setAdding] = useState(false);
    const adding = added || searchParams.has("nueva");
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

    // What each person will be owed comes from the recurrences and the
    // purchases in installments.
    useEffect(() => {
        void load();
        void loadRecurring();
        void loadInstallments();
    }, [load, loadRecurring, loadInstallments]);

    if (!user) return null;

    const active = contacts.filter((contact) => !contact.deletedAt);
    const deleted = contacts.filter((contact) => contact.deletedAt);
    const ready =
        status === "ready" && recurringStatus === "ready" && installmentsStatus === "ready";

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4 lg:max-w-3xl">
                <PageHeader
                    title="Personas"
                    actions={
                        ready && (
                            <Button
                                type="button"
                                onClick={() => {
                                    setAdding(true);
                                }}
                            >
                                <PlusIcon />
                                Nueva persona
                            </Button>
                        )
                    }
                />

                {!ready ? (
                    <p className="text-sm text-muted">Cargando…</p>
                ) : (
                    <>
                        {adding && (
                            <NewContact
                                onClose={() => {
                                    setAdding(false);
                                    setSearchParams({}, { replace: true });
                                }}
                            />
                        )}

                        <section className="rounded-2xl border border-line bg-surface">
                            {active.length === 0 ? (
                                <p className="p-6 text-sm text-ink-soft">
                                    Todavía no agregas a nadie a tu círculo.
                                </p>
                            ) : (
                                <ul className="divide-y divide-line">
                                    {active.map((contact) => {
                                        const owed = [
                                            ...projectedShares(
                                                contact.id,
                                                recurring,
                                                occurrences,
                                                splits,
                                            ),
                                            ...projectedCuotaShares(
                                                contact.id,
                                                purchases,
                                                cuotas,
                                                purchaseSplits,
                                            ),
                                        ].reduce((sum, { share }) => sum + share.baseAmount, 0);
                                        return (
                                            <li key={contact.id}>
                                                <Link
                                                    to={`/personas/${contact.id}`}
                                                    className="flex items-center justify-between gap-4 p-4 transition hover:bg-subtle"
                                                >
                                                    <p className="truncate font-medium text-ink">
                                                        {contact.name}
                                                    </p>
                                                    {owed > 0 && (
                                                        <p className="shrink-0 text-right text-sm text-ink-soft">
                                                            Te deberá{" "}
                                                            <span className="font-medium text-ink tabular-nums">
                                                                {formatMoney(
                                                                    owed,
                                                                    user.baseCurrency,
                                                                )}
                                                            </span>
                                                        </p>
                                                    )}
                                                </Link>
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </section>

                        {deleted.length > 0 && <DeletedContacts deleted={deleted} />}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * Adding someone takes only a name. It opens from the header above the list
 * and stays open, empty, for the next one until closed.
 */
function NewContact({ onClose }: { onClose: () => void }): JSX.Element {
    const create = useContacts((s) => s.create);
    const [name, setName] = useState("");
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Adds the person and empties the field for the next one.
     */
    async function add(): Promise<void> {
        setFailure(null);
        try {
            await create({ name });
            setName("");
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo agregar");
        }
    }

    return (
        <form
            className="space-y-3 rounded-2xl border border-line bg-surface p-4"
            onSubmit={(event) => {
                event.preventDefault();
                void add();
            }}
        >
            <Field label="Nombre de la persona">
                <Input
                    autoFocus
                    value={name}
                    maxLength={60}
                    placeholder="Ana, Beto…"
                    onChange={(event) => {
                        setName(event.target.value);
                    }}
                />
            </Field>
            {failure && <Alert>{failure}</Alert>}
            <div className="flex flex-wrap gap-2">
                <Button type="submit">Agregar persona</Button>
                <Button type="button" variant="ghost" onClick={onClose}>
                    Cerrar
                </Button>
            </div>
        </form>
    );
}

/**
 * Deleted people no longer show in pickers, but can still be restored, or
 * purged for good after saying what goes with them. A person with open debts
 * cannot be purged, and the confirmation says so instead of offering it.
 */
function DeletedContacts({ deleted }: { deleted: Contact[] }): JSX.Element {
    const restore = useContacts((s) => s.restore);
    const purge = useContacts((s) => s.purge);
    const purgePreview = useContacts((s) => s.purgePreview);
    const [confirming, setConfirming] = useState<({ id: string } & ContactPurgePreview) | null>(
        null,
    );
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Runs an action on a deleted person, showing whatever the repository refuses.
     */
    async function run(action: () => Promise<void>): Promise<void> {
        setFailure(null);
        try {
            await action();
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo completar");
        }
    }

    return (
        <Card
            title="Eliminadas"
            description="No aparecen al elegir a alguien, pero su nombre se sigue viendo donde ya estaba."
        >
            <ul className="space-y-3">
                {deleted.map((contact) => (
                    <li key={contact.id} className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                            <p className="truncate text-ink">{contact.name}</p>
                            <div className="flex shrink-0 gap-1">
                                <Button
                                    variant="ghost"
                                    onClick={() => void run(() => restore(contact.id))}
                                >
                                    Restaurar
                                </Button>
                                <Button
                                    variant="ghost"
                                    onClick={() =>
                                        void run(async () => {
                                            const preview = await purgePreview(contact.id);
                                            setConfirming({ id: contact.id, ...preview });
                                        })
                                    }
                                >
                                    Purgar
                                </Button>
                            </div>
                        </div>
                        {confirming?.id === contact.id && confirming.openDebts > 0 && (
                            <div className="space-y-2 rounded-lg border border-line bg-subtle p-3 text-sm text-ink-soft">
                                <p>
                                    <strong>{contact.name}</strong> tiene{" "}
                                    {confirming.openDebts === 1
                                        ? "una deuda abierta"
                                        : `${String(confirming.openDebts)} deudas abiertas`}
                                    . Sáldalas o anúlalas antes de purgarla.{" "}
                                    <Link
                                        to={`/deudas?persona=${contact.id}`}
                                        className="font-medium underline underline-offset-2"
                                    >
                                        Ver sus deudas
                                    </Link>
                                </p>
                                <Button
                                    variant="secondary"
                                    onClick={() => {
                                        setConfirming(null);
                                    }}
                                >
                                    Entendido
                                </Button>
                            </div>
                        )}
                        {confirming?.id === contact.id && confirming.openDebts === 0 && (
                            <div className="space-y-2 rounded-lg border border-danger-line bg-danger-soft p-3 text-sm text-danger">
                                <p>
                                    ¿Purgar a <strong>{contact.name}</strong> para siempre? No se
                                    puede deshacer.
                                    {confirming.splits > 0 &&
                                        ` Se quita su parte de ${String(confirming.splits)} ${
                                            confirming.splits === 1 ? "recurrencia" : "recurrencias"
                                        }, que vuelve a ser tuya.`}
                                    {confirming.settledDebts > 0 &&
                                        ` ${
                                            confirming.settledDebts === 1
                                                ? "Su deuda saldada se conserva"
                                                : `Sus ${String(confirming.settledDebts)} deudas saldadas se conservan`
                                        } sin persona.`}
                                    {contact.linkedUserId &&
                                        " Se rompe la conexión con su cuenta de la App, y se le avisa."}
                                </p>
                                <div className="flex gap-2">
                                    <Button
                                        variant="danger"
                                        onClick={() =>
                                            void run(async () => {
                                                await purge(contact.id);
                                                setConfirming(null);
                                            })
                                        }
                                    >
                                        Purgar
                                    </Button>
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            setConfirming(null);
                                        }}
                                    >
                                        Cancelar
                                    </Button>
                                </div>
                            </div>
                        )}
                    </li>
                ))}
            </ul>
            {failure && (
                <div className="mt-3">
                    <Alert>{failure}</Alert>
                </div>
            )}
        </Card>
    );
}
