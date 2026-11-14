import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link } from "react-router-dom";
import { Alert, AmountInput, Button, DateInput, Field, Input, Select } from "../components/form";
import { PeriodFilter } from "../components/periodFilter";
import { dayToText } from "../lib/dates";
import { backTo, useFilterSearch, useRememberSearch } from "../lib/listSearch";
import { NO_ACCOUNT } from "../lib/movementFilters";
import { amountToText, formatMoney } from "../lib/money";
import {
    filterOccurrences,
    hasOccurrenceFilters,
    readOccurrenceFilters,
    writeOccurrenceFilters,
    type OccurrenceFilters,
} from "../lib/occurrenceFilters";
import { occurrenceShares } from "../lib/recurrence";
import { occurrenceSchema, type OccurrenceFormValues, type OccurrenceValues } from "../lib/schemas";
import { timestampToDay } from "../lib/transactions";
import { TYPE_KIND_LABELS, isImplicit, typeLabel } from "../lib/transactionTypes";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    OccurrenceStatus,
    RecurringTransaction,
    ScheduledOccurrence,
    TransactionType,
    User,
} from "../types";
import { buttonClass } from "../lib/styles";
import { Badge, MoreLink, PageHeader, PencilIcon, PlusIcon, Tabs } from "../components/ui";

/**
 * RF7: the upcoming payments of the user's recurrences, pending by default, the
 * overdue ones marked, and what the section opens on. It opens on the current
 * month, with whatever is overdue from before (decision 151); every month at
 * once keeps the current one in view and folds the others away. Each
 * pending one can be paid, skipped, or moved to another day or amount; a
 * skipped one can come back. The filters live in the URL, so the monthly
 * summary can link to what a category has committed.
 */
export default function Occurrences(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const status = useRecurring((s) => s.status);
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const splits = useRecurring((s) => s.splits);
    const contacts = useContacts((s) => s.contacts);
    const loadContacts = useContacts((s) => s.load);
    const load = useRecurring((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);
    const [searchParams, replaceSearch] = useFilterSearch();
    useRememberSearch("/recurrentes", searchParams);

    // The transactions are read to link each paid occurrence to its payment.
    useEffect(() => {
        void load();
        void loadAccounts();
        void loadTypes();
        void loadTransactions();
        void loadContacts();
    }, [load, loadAccounts, loadTypes, loadTransactions, loadContacts]);

    if (!user) return null;

    const ready = [status, accountsStatus, typesStatus, transactionsStatus].every(
        (s) => s === "ready",
    );
    const today = timestampToDay(new Date().toISOString(), user.timezone);
    const month = today.slice(0, 7);
    const filters = readOccurrenceFilters(searchParams, month);

    // An overdue pending one still asks for something, so the current month
    // keeps it in view, ahead of its own.
    const thisMonth = filters.month === month && filters.from === null && filters.to === null;
    const overdueBefore = thisMonth
        ? filterOccurrences(occurrences, recurring, { ...filters, month: null }, types).filter(
              (o) => o.status === "PENDING" && o.date < `${month}-01`,
          )
        : [];
    const shown = [...overdueBefore, ...filterOccurrences(occurrences, recurring, filters, types)];

    // Every month at once folds the others away, the overdue ones excepted.
    const grouped = filters.month === null && filters.from === null && filters.to === null;
    const past = grouped
        ? shown.filter((o) => o.date.slice(0, 7) < month && o.status !== "PENDING")
        : [];
    const future = grouped ? shown.filter((o) => o.date.slice(0, 7) > month) : [];
    const current = shown.filter((o) => !past.includes(o) && !future.includes(o));

    /**
     * Applies a change to the filters, on top of the latest ones written.
     */
    function change(changes: Partial<OccurrenceFilters>): void {
        replaceSearch((current) =>
            writeOccurrenceFilters({ ...readOccurrenceFilters(current, month), ...changes }, month),
        );
    }

    // The rows of a group of occurrences, each with what can be done to it. An
    // arrow, so it keeps the user known to be there.
    const list = (items: ScheduledOccurrence[]): JSX.Element => {
        return (
            <ul className="divide-y divide-line">
                {items.map((occurrence) => {
                    const parent = recurring.find(
                        (candidate) => candidate.id === occurrence.recurringTransactionId,
                    );
                    const payment = transactions.find(
                        (transaction) => transaction.scheduledOccurrenceId === occurrence.id,
                    );
                    return (
                        parent && (
                            <OccurrenceRow
                                key={occurrence.id}
                                occurrence={occurrence}
                                recurring={parent}
                                types={types}
                                paymentId={payment?.id ?? null}
                                shares={occurrenceShares(
                                    occurrence,
                                    splits.filter(
                                        (split) => split.recurringTransactionId === parent.id,
                                    ),
                                )
                                    .map((share) => ({
                                        ...share,
                                        name:
                                            contacts.find(
                                                (contact) => contact.id === share.contactId,
                                            )?.name ?? "",
                                    }))
                                    .sort((a, b) => a.name.localeCompare(b.name, "es"))}
                                today={today}
                                user={user}
                            />
                        )
                    );
                })}
            </ul>
        );
    };

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4 lg:max-w-3xl">
                <PageHeader
                    title="Pagos recurrentes"
                    actions={
                        <Link to="/recurrentes/nueva" className={buttonClass()}>
                            <PlusIcon />
                            Nuevo pago recurrente
                        </Link>
                    }
                />

                <RecurringTabs current="upcoming" />

                <Field label="Estado">
                    <Select
                        value={filters.status ?? ""}
                        onChange={(event) => {
                            change({
                                status: (event.target.value || null) as OccurrenceStatus | null,
                            });
                        }}
                    >
                        <option value="PENDING">Pendientes</option>
                        <option value="PAID">Pagados</option>
                        <option value="SKIPPED">Omitidos</option>
                        <option value="">Todos</option>
                    </Select>
                </Field>

                <PeriodFilter
                    label="Vencimiento"
                    period={filters}
                    fallbackMonth={month}
                    allowAll
                    onChange={change}
                />

                {ready && (
                    <FilterPanel
                        filters={filters}
                        recurring={recurring}
                        types={types}
                        accounts={accounts}
                        onChange={change}
                    />
                )}

                {!ready ? (
                    <p className="text-sm text-muted">Cargando…</p>
                ) : shown.length === 0 ? (
                    <section className="rounded-2xl border border-line bg-surface p-6">
                        <p className="text-sm text-ink-soft">
                            {recurring.length === 0
                                ? "Todavía no registras pagos recurrentes, como el arriendo o el sueldo."
                                : "Ningún pago coincide con los filtros."}
                        </p>
                    </section>
                ) : (
                    <>
                        {past.length > 0 && (
                            <details className="rounded-2xl border border-line bg-surface">
                                <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink-soft">
                                    Meses anteriores ({past.length})
                                </summary>
                                {list(past)}
                            </details>
                        )}
                        <section
                            aria-label={grouped ? "Este mes" : undefined}
                            className="rounded-2xl border border-line bg-surface"
                        >
                            {current.length > 0 ? (
                                list(current)
                            ) : (
                                <p className="p-6 text-sm text-ink-soft">Nada este mes.</p>
                            )}
                        </section>
                        {future.length > 0 && (
                            <details className="rounded-2xl border border-line bg-surface">
                                <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink-soft">
                                    Próximos meses ({future.length})
                                </summary>
                                {list(future)}
                            </details>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * The two views of the section: the payments one by one, each with its date,
 * and the recurring payments that generate them, which is where whatever all
 * of them share is changed. The list of recurring payments shows it too.
 */
export function RecurringTabs({ current }: { current: "upcoming" | "setup" }): JSX.Element {
    return (
        <Tabs
            label="Vista"
            items={[
                {
                    to: backTo("/recurrentes"),
                    label: "Próximos pagos",
                    current: current === "upcoming",
                },
                { to: "/recurrentes/todas", label: "Configuración", current: current === "setup" },
            ]}
        />
    );
}

/**
 * The filters beyond the status and the period, folded away until the user
 * opens them, or open when the URL already brings some.
 */
function FilterPanel({
    filters,
    recurring,
    types,
    accounts,
    onChange,
}: {
    filters: OccurrenceFilters;
    recurring: RecurringTransaction[];
    types: TransactionType[];
    accounts: Account[];
    onChange: (changes: Partial<OccurrenceFilters>) => void;
}): JSX.Element {
    const narrowed = hasOccurrenceFilters({ ...filters, month: null, from: null, to: null });
    const [open, setOpen] = useState(narrowed);
    // A hidden "Otros" is offered as its parent, which takes in its recurrences.
    const used = types
        .filter((type) => !isImplicit(type))
        .filter((type) =>
            recurring.some(
                (candidate) => candidate.typeId === type.id || type.id === parentOf(candidate),
            ),
        )
        .sort((a, b) => typeLabel(a, types).localeCompare(typeLabel(b, types), "es"));

    /**
     * The parent of a recurrence's category, so filtering by it is offered.
     */
    function parentOf(candidate: RecurringTransaction): string | null {
        return types.find((type) => type.id === candidate.typeId)?.parentId ?? null;
    }

    /**
     * Empties every filter of the panel, keeping the status and the period.
     */
    function clear(): void {
        onChange({
            typeId: null,
            accountId: null,
            recurringId: null,
            name: "",
        });
    }

    return (
        <details
            open={open}
            onToggle={(event) => {
                setOpen(event.currentTarget.open);
            }}
            className="rounded-2xl border border-line bg-surface"
        >
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink-soft">
                Filtros
            </summary>
            <div className="space-y-4 px-4 pb-4">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Nombre">
                        <Input
                            value={filters.name}
                            maxLength={80}
                            onChange={(event) => {
                                onChange({ name: event.target.value });
                            }}
                        />
                    </Field>

                    <Field label="Pago recurrente">
                        <Select
                            value={filters.recurringId ?? ""}
                            onChange={(event) => {
                                onChange({ recurringId: event.target.value || null });
                            }}
                        >
                            <option value="">Todos</option>
                            {recurring.map((candidate) => (
                                <option key={candidate.id} value={candidate.id}>
                                    {candidate.name}
                                </option>
                            ))}
                        </Select>
                    </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Categoría">
                        <Select
                            value={filters.typeId ?? ""}
                            onChange={(event) => {
                                onChange({ typeId: event.target.value || null });
                            }}
                        >
                            <option value="">Todas</option>
                            {(["EXPENSE", "INCOME"] as const).map((kind) => (
                                <optgroup key={kind} label={TYPE_KIND_LABELS[kind]}>
                                    {used
                                        .filter((candidate) => candidate.kind === kind)
                                        .map((candidate) => (
                                            <option key={candidate.id} value={candidate.id}>
                                                {candidate.icon} {typeLabel(candidate, types)}
                                                {candidate.deletedAt ? " (eliminada)" : ""}
                                            </option>
                                        ))}
                                </optgroup>
                            ))}
                        </Select>
                    </Field>

                    <Field label="Cuenta">
                        <Select
                            value={filters.accountId ?? ""}
                            onChange={(event) => {
                                onChange({ accountId: event.target.value || null });
                            }}
                        >
                            <option value="">Todas</option>
                            {accounts.map((account) => (
                                <option key={account.id} value={account.id}>
                                    {account.name}
                                    {account.deletedAt ? " (eliminada)" : ""}
                                </option>
                            ))}
                            <option value={NO_ACCOUNT}>Sin cuenta (purgada)</option>
                        </Select>
                    </Field>
                </div>

                {narrowed && (
                    <Button type="button" variant="ghost" onClick={clear}>
                        Limpiar filtros
                    </Button>
                )}
            </div>
        </details>
    );
}

/**
 * One occurrence: its recurrence, due date, amount and status, with what can
 * be done to it in that status. Changing it touches only this one; the way to
 * its recurrence is beside it, for what should change in all that come.
 */
function OccurrenceRow({
    occurrence,
    recurring,
    types,
    paymentId,
    shares,
    today,
    user,
}: {
    occurrence: ScheduledOccurrence;
    recurring: RecurringTransaction;
    types: TransactionType[];
    paymentId: string | null;
    /** What other people get of it, by name and in that order, when its recurrence is shared. */
    shares: { name: string; amount: number }[];
    today: string;
    user: User;
}): JSX.Element {
    const skip = useRecurring((s) => s.skip);
    const unskip = useRecurring((s) => s.unskip);
    const [editing, setEditing] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    const type = types.find((candidate) => candidate.id === recurring.typeId);
    const overdue = occurrence.status === "PENDING" && occurrence.date < today;
    const income = type?.kind === "INCOME";

    // In the masculine: the user sees each one as a payment.
    const statusLabels: Record<OccurrenceStatus, string> = {
        PENDING: "Pendiente",
        PAID: "Pagado",
        SKIPPED: "Omitido",
    };

    /**
     * Runs an action on the occurrence, showing whatever the repository refuses.
     */
    async function run(action: (id: string) => Promise<void>): Promise<void> {
        setFailure(null);
        try {
            await action(occurrence.id);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo completar");
        }
    }

    return (
        <li className="space-y-2 p-4">
            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                    <p className="flex items-center gap-2 font-medium text-ink">
                        <span aria-hidden="true">{type?.icon}</span>
                        <span className="truncate">{recurring.name}</span>
                    </p>
                    <p className="text-sm text-ink-soft">
                        {dayToText(occurrence.date)}
                        {occurrence.date !== occurrence.scheduledDate &&
                            ` (era el ${dayToText(occurrence.scheduledDate)})`}
                        {type ? ` · ${typeLabel(type, types)}` : ""}
                    </p>
                    {shares.length > 0 && (
                        <p className="text-xs text-muted">
                            Tu parte{" "}
                            {formatMoney(
                                occurrence.amount -
                                    shares.reduce((sum, share) => sum + share.amount, 0),
                                recurring.currency,
                            )}
                            {shares.map(
                                (share) =>
                                    ` · ${share.name} ${formatMoney(share.amount, recurring.currency)}`,
                            )}
                        </p>
                    )}
                </div>
                <div className="shrink-0 text-right">
                    <p
                        className={`font-medium tabular-nums ${income ? "text-positive" : "text-ink"}`}
                    >
                        {formatMoney(occurrence.amount, recurring.currency)}
                    </p>
                    <Badge
                        tone={
                            overdue
                                ? "danger"
                                : occurrence.status === "PENDING"
                                  ? "pending"
                                  : occurrence.status === "PAID"
                                    ? "positive"
                                    : "neutral"
                        }
                    >
                        {overdue ? "Atrasado" : statusLabels[occurrence.status]}
                    </Badge>
                </div>
            </div>

            {occurrence.status === "PENDING" && !editing && (
                <div className="flex flex-wrap gap-1">
                    <Link
                        to={`/movimientos/nueva?instancia=${occurrence.id}`}
                        className={buttonClass("primary", "sm")}
                    >
                        {income ? "Registrar" : "Pagar"}
                    </Link>
                    <Button type="button" variant="ghost" size="sm" onClick={() => void run(skip)}>
                        Omitir
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                            setEditing(true);
                        }}
                    >
                        <PencilIcon />
                        Editar solo este
                    </Button>
                </div>
            )}
            {occurrence.status === "PENDING" && editing && (
                <OccurrenceForm
                    occurrence={occurrence}
                    currency={recurring.currency}
                    user={user}
                    onDone={() => {
                        setEditing(false);
                    }}
                />
            )}
            {occurrence.status === "SKIPPED" && (
                <Button type="button" variant="ghost" size="sm" onClick={() => void run(unskip)}>
                    Deshacer omisión
                </Button>
            )}
            <div className="flex flex-wrap gap-x-4 gap-y-1">
                {occurrence.status === "PAID" && paymentId && (
                    <MoreLink to={`/movimientos/${paymentId}`}>Ver transacción</MoreLink>
                )}
                <MoreLink to={`/recurrentes/${recurring.id}?desde=proximos`}>
                    Configuración
                </MoreLink>
            </div>
            {failure && <Alert>{failure}</Alert>}
        </li>
    );
}

/**
 * The day and amount of one occurrence, changed without touching its
 * recurrence.
 */
function OccurrenceForm({
    occurrence,
    currency,
    user,
    onDone,
}: {
    occurrence: ScheduledOccurrence;
    currency: string;
    user: User;
    onDone: () => void;
}): JSX.Element {
    const editOccurrence = useRecurring((s) => s.editOccurrence);
    const [failure, setFailure] = useState<string | null>(null);
    const {
        register,
        handleSubmit,
        setValue,
        formState: { errors, isSubmitting },
    } = useForm<OccurrenceFormValues, unknown, OccurrenceValues>({
        resolver: zodResolver(occurrenceSchema),
        defaultValues: {
            date: dayToText(occurrence.date),
            amount: amountToText(occurrence.amount, currency),
            currency,
        },
    });

    /**
     * Stores the occurrence's new day and amount.
     */
    async function onSubmit(values: OccurrenceValues): Promise<void> {
        setFailure(null);
        try {
            await editOccurrence(occurrence.id, values);
            onDone();
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
    }

    return (
        <form
            onSubmit={handleSubmit(onSubmit)}
            aria-label="Editar este pago"
            className="space-y-3 rounded-lg border border-line p-3"
        >
            <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Fecha" error={errors.date?.message}>
                    <DateInput
                        {...register("date")}
                        onPick={(text) => {
                            setValue("date", text, { shouldValidate: true });
                        }}
                    />
                </Field>
                <Field label={`Monto (${currency})`} error={errors.amount?.message}>
                    <AmountInput {...register("amount")} currency={currency} />
                </Field>
            </div>
            <p className="text-xs text-muted">
                Cambia solo este pago; los demás siguen su configuración.
                {currency !== user.baseCurrency &&
                    ` Se proyecta con el último tipo de cambio de ${currency}.`}
            </p>
            {failure && <Alert>{failure}</Alert>}
            <div className="flex gap-2">
                <Button type="submit" disabled={isSubmitting}>
                    Guardar
                </Button>
                <Button type="button" variant="secondary" onClick={onDone}>
                    Cancelar
                </Button>
            </div>
        </form>
    );
}
