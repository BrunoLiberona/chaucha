import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useSearchParams } from "react-router-dom";
import { Alert, AmountInput, Button, DateInput, Field, Input, Select } from "../components/form";
import { dayToText, parseDay } from "../lib/dates";
import { backTo, useRememberSearch } from "../lib/listSearch";
import { NO_ACCOUNT } from "../lib/movementFilters";
import { amountToText, formatMoney } from "../lib/money";
import {
    filterOccurrences,
    hasOccurrenceFilters,
    readOccurrenceFilters,
    writeOccurrenceFilters,
    type OccurrenceFilters,
} from "../lib/occurrenceFilters";
import { OCCURRENCE_STATUS_LABELS, occurrenceShares } from "../lib/recurrence";
import { occurrenceSchema, type OccurrenceFormValues, type OccurrenceValues } from "../lib/schemas";
import { BACK } from "../lib/scroll";
import { timestampToDay } from "../lib/transactions";
import { TYPE_KIND_LABELS, typeLabel } from "../lib/transactionTypes";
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

/**
 * RF7: the occurrences of the user's recurrences, pending by default, the
 * overdue ones marked, and what the section opens on. This month stays in
 * view with whatever is overdue from before; earlier and later months are
 * folded away, unless a range of days already says which ones to see. Each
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
    const [searchParams, setSearchParams] = useSearchParams();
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
    const filters = readOccurrenceFilters(searchParams);
    const shown = filterOccurrences(occurrences, recurring, filters, types);
    const today = timestampToDay(new Date().toISOString(), user.timezone);

    // An overdue pending one still asks for something, so it is not folded away.
    const month = today.slice(0, 7);
    const grouped = filters.from === null && filters.to === null;
    const past = grouped
        ? shown.filter((o) => o.date.slice(0, 7) < month && o.status !== "PENDING")
        : [];
    const future = grouped ? shown.filter((o) => o.date.slice(0, 7) > month) : [];
    const current = shown.filter((o) => !past.includes(o) && !future.includes(o));

    /**
     * Applies a change to the filters, replacing the URL rather than piling
     * up history on every keystroke.
     */
    function change(changes: Partial<OccurrenceFilters>): void {
        setSearchParams(writeOccurrenceFilters({ ...filters, ...changes }), { replace: true });
    }

    // The rows of a group of occurrences, each with what can be done to it. An
    // arrow, so it keeps the user known to be there.
    const list = (items: ScheduledOccurrence[]): JSX.Element => {
        return (
            <ul className="divide-y divide-slate-100">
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
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">Recurrentes</h1>
                    <Link
                        to={backTo("/dashboard")}
                        state={BACK}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                <div className="flex flex-wrap gap-2">
                    <Link
                        to="/recurrentes/nueva"
                        className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                    >
                        Nueva recurrencia
                    </Link>
                    <Link
                        to="/recurrentes/todas"
                        className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                    >
                        Ver recurrencias
                    </Link>
                </div>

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
                        <option value="PAID">Pagadas</option>
                        <option value="SKIPPED">Omitidas</option>
                        <option value="">Todas</option>
                    </Select>
                </Field>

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
                    <p className="text-sm text-slate-500">Cargando…</p>
                ) : shown.length === 0 ? (
                    <section className="rounded-2xl bg-white p-6 shadow-sm">
                        <p className="text-sm text-slate-600">
                            {recurring.length === 0
                                ? "Todavía no registras transacciones recurrentes."
                                : "Ninguna instancia coincide con los filtros."}
                        </p>
                    </section>
                ) : (
                    <>
                        {past.length > 0 && (
                            <details className="rounded-2xl bg-white shadow-sm">
                                <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700">
                                    Meses anteriores ({past.length})
                                </summary>
                                {list(past)}
                            </details>
                        )}
                        <section
                            aria-label={grouped ? "Este mes" : undefined}
                            className="rounded-2xl bg-white shadow-sm"
                        >
                            {current.length > 0 ? (
                                list(current)
                            ) : (
                                <p className="p-6 text-sm text-slate-600">Nada este mes.</p>
                            )}
                        </section>
                        {future.length > 0 && (
                            <details className="rounded-2xl bg-white shadow-sm">
                                <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700">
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
 * The filters beyond the status, folded away until the user opens them, or
 * open when the URL already brings some. The days keep the text as typed and
 * apply it once it reads as a day.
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
    const [open, setOpen] = useState(hasOccurrenceFilters(filters));
    const [texts, setTexts] = useState({
        name: filters.name,
        from: filters.from === null ? "" : dayToText(filters.from),
        to: filters.to === null ? "" : dayToText(filters.to),
    });
    const used = types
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
     * Keeps a field's text and applies it when it reads as a value: empty
     * means no filter, and a half-typed day leaves the filter as it was.
     */
    function type(field: keyof typeof texts, text: string): void {
        setTexts({ ...texts, [field]: text });
        if (field === "name") {
            onChange({ name: text });
        } else if (text.trim() === "") {
            onChange({ [field]: null });
        } else {
            const parsed = parseDay(text);
            if ("value" in parsed) onChange({ [field]: parsed.value });
        }
    }

    /**
     * Empties every field and filter, keeping the status.
     */
    function clear(): void {
        setTexts({ name: "", from: "", to: "" });
        onChange({
            from: null,
            to: null,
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
            className="rounded-2xl bg-white shadow-sm"
        >
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700">
                Filtros
            </summary>
            <div className="space-y-4 px-4 pb-4">
                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Nombre">
                        <Input
                            value={texts.name}
                            maxLength={80}
                            onChange={(event) => {
                                type("name", event.target.value);
                            }}
                        />
                    </Field>

                    <Field label="Recurrencia">
                        <Select
                            value={filters.recurringId ?? ""}
                            onChange={(event) => {
                                onChange({ recurringId: event.target.value || null });
                            }}
                        >
                            <option value="">Todas</option>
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

                <div className="grid gap-4 sm:grid-cols-2">
                    {(
                        [
                            ["from", "Desde"],
                            ["to", "Hasta"],
                        ] as const
                    ).map(([field, label]) => (
                        <Field key={field} label={label}>
                            <DateInput
                                value={texts[field]}
                                onChange={(event) => {
                                    type(field, event.target.value);
                                }}
                                onPick={(text) => {
                                    type(field, text);
                                }}
                            />
                        </Field>
                    ))}
                </div>

                {hasOccurrenceFilters(filters) && (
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
 * be done to it in that status.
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
                    <p className="flex items-center gap-2 font-medium text-slate-900">
                        <span aria-hidden="true">{type?.icon}</span>
                        <span className="truncate">{recurring.name}</span>
                    </p>
                    <p className="text-sm text-slate-600">
                        {dayToText(occurrence.date)}
                        {occurrence.date !== occurrence.scheduledDate &&
                            ` (era el ${dayToText(occurrence.scheduledDate)})`}
                        {type ? ` · ${typeLabel(type, types)}` : ""}
                    </p>
                    {shares.length > 0 && (
                        <p className="text-xs text-slate-500">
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
                        className={`font-medium tabular-nums ${income ? "text-emerald-700" : "text-slate-900"}`}
                    >
                        {formatMoney(occurrence.amount, recurring.currency)}
                    </p>
                    <p
                        className={`text-xs ${overdue ? "font-medium text-amber-700" : "text-slate-500"}`}
                    >
                        {overdue ? "Atrasada" : OCCURRENCE_STATUS_LABELS[occurrence.status]}
                    </p>
                </div>
            </div>

            {occurrence.status === "PENDING" && !editing && (
                <div className="flex flex-wrap gap-1">
                    <Link
                        to={`/movimientos/nueva?instancia=${occurrence.id}`}
                        className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                    >
                        {income ? "Registrar" : "Pagar"}
                    </Link>
                    <Button type="button" variant="ghost" onClick={() => void run(skip)}>
                        Omitir
                    </Button>
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                            setEditing(true);
                        }}
                    >
                        Editar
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
                <Button type="button" variant="ghost" onClick={() => void run(unskip)}>
                    Deshacer omisión
                </Button>
            )}
            {occurrence.status === "PAID" && paymentId && (
                <Link
                    to={`/movimientos/${paymentId}`}
                    className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                >
                    Ver transacción
                </Link>
            )}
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
            aria-label="Editar instancia"
            className="space-y-3 rounded-lg border border-slate-200 p-3"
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
            {currency !== user.baseCurrency && (
                <p className="text-xs text-slate-500">
                    Se proyecta con el último tipo de cambio de {currency}.
                </p>
            )}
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
