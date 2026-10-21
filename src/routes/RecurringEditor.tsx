import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useFieldArray, useForm, useWatch, type Control, type FieldErrors } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
    Alert,
    AmountInput,
    Button,
    Card,
    DateInput,
    Field,
    Input,
    Select,
} from "../components/form";
import { dayToText } from "../lib/dates";
import {
    amountToText,
    formatAmountInput,
    formatMoney,
    parseAmount,
    parsePercent,
} from "../lib/money";
import { RECURRENCE_LABELS, SCHEDULE_STATUS_LABELS, occurrenceShares } from "../lib/recurrence";
import { recurringSchema, type RecurringFormValues, type RecurringValues } from "../lib/schemas";
import { BACK } from "../lib/scroll";
import { latestRate, timestampToDay } from "../lib/transactions";
import { TYPE_KIND_LABELS, selectableTypes, typeLabel } from "../lib/transactionTypes";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    Contact,
    Recurrence,
    RecurringSplit,
    RecurringTransaction,
    TransactionItem,
    TransactionType,
    User,
} from "../types";

/**
 * RF7: registering a recurring transaction (`/recurrentes/nueva`), or
 * editing, pausing and deleting one (`/recurrentes/:id`).
 */
export default function RecurringEditor(): JSX.Element | null {
    const { id } = useParams();
    const user = useSession((s) => s.user);
    const status = useRecurring((s) => s.status);
    const recurringList = useRecurring((s) => s.recurring);
    const splits = useRecurring((s) => s.splits);
    const load = useRecurring((s) => s.load);
    const contactsStatus = useContacts((s) => s.status);
    const contacts = useContacts((s) => s.contacts);
    const loadContacts = useContacts((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);

    // The transactions are read for the last rate of each currency, and the
    // people for the splits.
    useEffect(() => {
        void load();
        void loadAccounts();
        void loadTypes();
        void loadTransactions();
        void loadContacts();
    }, [load, loadAccounts, loadTypes, loadTransactions, loadContacts]);

    if (!user) return null;

    const ready = [status, accountsStatus, typesStatus, transactionsStatus, contactsStatus].every(
        (s) => s === "ready",
    );
    const recurring = recurringList.find((candidate) => candidate.id === id);
    const hasAccounts = accounts.some((account) => !account.deletedAt);
    const items = transactions.flatMap((transaction) => transaction.items);

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">
                        {id ? "Editar recurrencia" : "Nueva recurrencia"}
                    </h1>
                    <Link
                        to="/recurrentes/todas"
                        state={BACK}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                {!ready && <p className="text-sm text-slate-500">Cargando…</p>}

                {ready && id && !recurring && (
                    <Alert tone="info">
                        Esa recurrencia no existe o fue eliminada.{" "}
                        <Link
                            to="/recurrentes/todas"
                            className="font-medium underline underline-offset-2"
                        >
                            Ver tus recurrencias
                        </Link>
                    </Alert>
                )}

                {ready && !id && !hasAccounts && (
                    <Alert tone="info">
                        Para registrar una recurrencia necesitas una cuenta.{" "}
                        <Link
                            to="/cuentas/nueva"
                            className="font-medium underline underline-offset-2"
                        >
                            Crear una cuenta
                        </Link>
                    </Alert>
                )}

                {ready && (recurring ?? (!id && hasAccounts)) && (
                    <>
                        {recurring && <RecurringStatus recurring={recurring} />}
                        {/* Keyed so that moving between recurrences starts a fresh form. */}
                        <RecurringForm
                            key={recurring?.id ?? "new"}
                            recurring={recurring}
                            accounts={accounts}
                            types={types}
                            items={items}
                            contacts={contacts}
                            splits={splits.filter(
                                (split) => split.recurringTransactionId === recurring?.id,
                            )}
                            user={user}
                        />
                        {recurring && <DeleteRecurring recurring={recurring} />}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * Where the recurrence stands, with its pause or resume, and a way to its
 * occurrences.
 */
function RecurringStatus({ recurring }: { recurring: RecurringTransaction }): JSX.Element {
    const pause = useRecurring((s) => s.pause);
    const resume = useRecurring((s) => s.resume);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Pauses or resumes the recurrence, showing whatever the repository refuses.
     */
    async function toggle(): Promise<void> {
        setFailure(null);
        try {
            if (recurring.status === "PAUSED") await resume(recurring.id);
            else await pause(recurring.id);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo completar");
        }
    }

    return (
        <Card
            title={`Estado: ${SCHEDULE_STATUS_LABELS[recurring.status].toLowerCase()}`}
            description={
                recurring.status === "PAUSED"
                    ? "No genera instancias mientras está pausada."
                    : recurring.status === "FINISHED"
                      ? "Ya no quedan instancias por venir ni por pagar."
                      : undefined
            }
        >
            <div className="flex flex-wrap gap-2">
                {recurring.status !== "FINISHED" && (
                    <Button type="button" variant="secondary" onClick={() => void toggle()}>
                        {recurring.status === "PAUSED" ? "Reanudar" : "Pausar"}
                    </Button>
                )}
                <Link
                    to={`/recurrentes?recurrencia=${recurring.id}&estado=todas`}
                    className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900"
                >
                    Ver sus instancias
                </Link>
            </div>
            {failure && (
                <div className="mt-3">
                    <Alert>{failure}</Alert>
                </div>
            )}
        </Card>
    );
}

/**
 * The recurrence's properties. The currency is the account's; the rate is
 * asked only when nothing else can project that currency (decision 44). An
 * expense can be split with people of the circle (RF7, RF8).
 */
function RecurringForm({
    recurring,
    accounts,
    types,
    items,
    contacts,
    splits,
    user,
}: {
    recurring: RecurringTransaction | undefined;
    accounts: Account[];
    types: TransactionType[];
    items: TransactionItem[];
    contacts: Contact[];
    splits: RecurringSplit[];
    user: User;
}): JSX.Element {
    const navigate = useNavigate();
    const create = useRecurring((s) => s.create);
    const update = useRecurring((s) => s.update);
    const [failure, setFailure] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        control,
        getValues,
        setValue,
        formState: { errors, isSubmitting },
    } = useForm<RecurringFormValues, unknown, RecurringValues>({
        resolver: zodResolver(recurringSchema),
        defaultValues: toFormValues(recurring, accounts, types, items, splits, user),
    });
    const [currency, ending, askRate, shared, card] = useWatch({
        control,
        name: ["currency", "ending", "askRate", "shared", "card"],
    });

    // Active accounts, plus the recurrence's own if it was deleted since.
    const accountOptions = accounts.filter(
        (account) => !account.deletedAt || account.id === recurring?.accountId,
    );

    // Expense and income leaves, plus the recurrence's own if it no longer is one.
    const selectable = selectableTypes(types).filter((type) => type.kind !== "TRANSFER");
    const own = types.find((type) => type.id === recurring?.typeId);
    const typeOptions = own && !selectable.includes(own) ? [...selectable, own] : selectable;

    /**
     * Follows a new account: its currency becomes the recurrence's, the amount
     * is rewritten for it, and the rate is asked if none is known for it.
     */
    function changeAccount(accountId: string): void {
        const account = accounts.find((candidate) => candidate.id === accountId);
        if (!account) return;
        setValue("currency", account.currency);
        setValue("card", account.type === "CREDIT_CARD");
        setValue("amount", formatAmountInput(getValues("amount"), account.currency, false));
        setValue("askRate", latestRate(items, account.currency) === null);
    }

    /**
     * Stores the recurrence and goes back to the list.
     */
    async function onSubmit(values: RecurringValues): Promise<void> {
        setFailure(null);
        try {
            if (recurring) await update(recurring.id, values);
            else await create(values);
            await navigate("/recurrentes/todas");
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
    }

    const kinds = (["EXPENSE", "INCOME"] as const).filter((kind) =>
        typeOptions.some((type) => type.kind === kind),
    );
    const known = currency === user.baseCurrency ? null : latestRate(items, currency);

    return (
        <Card title="Datos de la recurrencia">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Nombre" error={errors.name?.message}>
                    <Input {...register("name")} maxLength={80} placeholder="Arriendo, sueldo…" />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Categoría" error={errors.typeId?.message}>
                        <Select
                            {...register("typeId", {
                                onChange: (event: { target: { value: string } }) => {
                                    // Only an expense is split with other people.
                                    const kind = types.find(
                                        (type) => type.id === event.target.value,
                                    )?.kind;
                                    setValue("shared", kind === "EXPENSE");
                                },
                            })}
                        >
                            <option value="">Elige una categoría</option>
                            {kinds.map((kind) => (
                                <optgroup key={kind} label={TYPE_KIND_LABELS[kind]}>
                                    {typeOptions
                                        .filter((type) => type.kind === kind)
                                        .map((type) => (
                                            <option key={type.id} value={type.id}>
                                                {type.icon} {typeLabel(type, types)}
                                                {type.deletedAt ? " (eliminada)" : ""}
                                            </option>
                                        ))}
                                </optgroup>
                            ))}
                        </Select>
                    </Field>

                    <Field label="Cuenta predeterminada" error={errors.accountId?.message}>
                        <Select
                            {...register("accountId", {
                                onChange: (event: { target: { value: string } }) => {
                                    changeAccount(event.target.value);
                                },
                            })}
                        >
                            {recurring?.accountId === null && (
                                <option value="">Sin cuenta (purgada)</option>
                            )}
                            {accountOptions.map((account) => (
                                <option key={account.id} value={account.id}>
                                    {account.name}
                                    {account.deletedAt ? " (eliminada)" : ""}
                                </option>
                            ))}
                        </Select>
                    </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label={`Monto predeterminado (${currency})`}
                        error={errors.amount?.message}
                    >
                        <AmountInput {...register("amount")} currency={currency} placeholder="0" />
                    </Field>

                    <Field label="Se repite" error={errors.recurrence?.message}>
                        <Select {...register("recurrence")}>
                            {(Object.keys(RECURRENCE_LABELS) as Recurrence[]).map((recurrence) => (
                                <option key={recurrence} value={recurrence}>
                                    {RECURRENCE_LABELS[recurrence]}
                                </option>
                            ))}
                        </Select>
                    </Field>
                </div>

                <Field label="Fecha de inicio" error={errors.startDate?.message}>
                    <DateInput
                        {...register("startDate")}
                        onPick={(text) => {
                            setValue("startDate", text, { shouldValidate: true });
                        }}
                    />
                </Field>

                {card && shared && (
                    <div>
                        <label className="flex items-start gap-3">
                            <input
                                {...register("installment", {
                                    onChange: (event: { target: { checked: boolean } }) => {
                                        // A purchase in installments ends after its cuotas.
                                        if (
                                            event.target.checked &&
                                            getValues("ending") === "NEVER"
                                        ) {
                                            setValue("ending", "COUNT");
                                        }
                                    },
                                })}
                                type="checkbox"
                                className="mt-0.5 size-4 accent-slate-900"
                            />
                            <span>
                                <span className="block text-sm font-medium text-slate-700">
                                    Compra en cuotas
                                </span>
                                <span className="block text-xs text-slate-500">
                                    El cupo de la tarjeta reserva desde ya todas las cuotas que
                                    faltan, como lo hace el banco.
                                </span>
                            </span>
                        </label>
                        {errors.installment?.message && (
                            <span role="alert" className="mt-1.5 block text-xs text-red-600">
                                {errors.installment.message}
                            </span>
                        )}
                    </div>
                )}

                <fieldset>
                    <legend className="mb-1.5 text-sm font-medium text-slate-700">Termina</legend>
                    <div className="grid grid-cols-3 gap-2">
                        {(
                            [
                                ["NEVER", "Nunca"],
                                ["DATE", "En una fecha"],
                                ["COUNT", "Tras N veces"],
                            ] as const
                        ).map(([value, label]) => (
                            <label
                                key={value}
                                className={`cursor-pointer rounded-lg border px-3 py-2 text-center text-sm transition ${
                                    ending === value
                                        ? "border-slate-900 bg-slate-900 text-white"
                                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                                }`}
                            >
                                <input
                                    {...register("ending")}
                                    type="radio"
                                    value={value}
                                    className="sr-only"
                                />
                                {label}
                            </label>
                        ))}
                    </div>
                </fieldset>

                {ending === "DATE" && (
                    <Field label="Fecha de término" error={errors.endDate?.message}>
                        <DateInput
                            {...register("endDate")}
                            onPick={(text) => {
                                setValue("endDate", text, { shouldValidate: true });
                            }}
                        />
                    </Field>
                )}

                {ending === "COUNT" && (
                    <Field
                        label="Número de repeticiones"
                        error={errors.totalRepetitions?.message}
                        hint="Contando la primera. Las omitidas también cuentan."
                    >
                        <Input
                            {...register("totalRepetitions")}
                            inputMode="numeric"
                            maxLength={4}
                        />
                    </Field>
                )}

                {shared && (
                    <SplitsFieldset
                        control={control}
                        errors={errors}
                        contacts={contacts}
                        splits={splits}
                        currency={currency}
                    />
                )}

                {currency !== user.baseCurrency &&
                    (askRate ? (
                        <Field
                            label="Tipo de cambio"
                            error={errors.referenceRate?.message}
                            hint={`Cuántos ${user.baseCurrency} vale 1 ${currency}, para proyectar las instancias.`}
                        >
                            <Input
                                {...register("referenceRate")}
                                inputMode="decimal"
                                autoComplete="off"
                            />
                        </Field>
                    ) : (
                        known !== null && (
                            <p className="text-sm text-slate-600">
                                Las instancias se proyectan con el último tipo de cambio que usaste
                                en {currency}: {formatRate(known)} {user.baseCurrency}.
                            </p>
                        )
                    ))}

                {failure && <Alert>{failure}</Alert>}

                <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting
                        ? "Guardando…"
                        : recurring
                          ? "Guardar cambios"
                          : "Registrar recurrencia"}
                </Button>
            </form>
        </Card>
    );
}

/**
 * Who else each occurrence is partly for, as a fixed amount or a percentage,
 * and what that leaves as the user's own part. People are the active ones,
 * plus any deleted one the recurrence already shared with.
 */
function SplitsFieldset({
    control,
    errors,
    contacts,
    splits,
    currency,
}: {
    control: Control<RecurringFormValues, unknown, RecurringValues>;
    errors: FieldErrors<RecurringFormValues>;
    contacts: Contact[];
    splits: RecurringSplit[];
    currency: string;
}): JSX.Element {
    const { fields, append, remove } = useFieldArray({ control, name: "splits" });
    const [amount, rows] = useWatch({ control, name: ["amount", "splits"] });
    const options = contacts.filter(
        (contact) => !contact.deletedAt || splits.some((split) => split.contactId === contact.id),
    );

    // The user's own part of an occurrence of the default amount, once
    // everything typed reads as a value.
    const total = parseAmount(amount, currency);
    const parsed = rows.map((row) => ({
        contactId: row.contactId,
        mode: row.mode,
        parsed: row.mode === "PERCENT" ? parsePercent(row.value) : parseAmount(row.value, currency),
    }));
    const own =
        "value" in total && parsed.every((row) => "value" in row.parsed)
            ? total.value -
              occurrenceShares(
                  { amount: total.value, exchangeRate: 1 },
                  parsed.map((row) => ({
                      contactId: row.contactId,
                      mode: row.mode,
                      value: "value" in row.parsed ? row.parsed.value : 0,
                      deletedAt: null,
                  })),
              ).reduce((sum, share) => sum + share.amount, 0)
            : null;

    return (
        <fieldset className="space-y-3">
            <legend className="mb-1.5 text-sm font-medium text-slate-700">Reparto</legend>
            <p className="text-sm text-slate-600">
                La parte de cada instancia que es de otra persona. Solo tu parte cuenta en el
                presupuesto.
            </p>
            {fields.map((field, index) => (
                <div
                    key={field.id}
                    role="group"
                    aria-label={`Parte ${String(index + 1)}`}
                    className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-3"
                >
                    <Field label="Persona" error={errors.splits?.[index]?.contactId?.message}>
                        <Select
                            {...control.register(
                                `splits.${String(index)}.contactId` as `splits.${number}.contactId`,
                            )}
                        >
                            <option value="">Elige una persona</option>
                            {options.map((contact) => (
                                <option key={contact.id} value={contact.id}>
                                    {contact.name}
                                    {contact.deletedAt ? " (eliminada)" : ""}
                                </option>
                            ))}
                        </Select>
                    </Field>
                    <Field label="Cómo">
                        <Select
                            {...control.register(
                                `splits.${String(index)}.mode` as `splits.${number}.mode`,
                            )}
                        >
                            <option value="PERCENT">Porcentaje</option>
                            <option value="FIXED">Monto fijo</option>
                        </Select>
                    </Field>
                    <Field
                        label={rows[index]?.mode === "FIXED" ? `Monto (${currency})` : "Porcentaje"}
                        error={errors.splits?.[index]?.value?.message}
                    >
                        {rows[index]?.mode === "FIXED" ? (
                            <AmountInput
                                {...control.register(
                                    `splits.${String(index)}.value` as `splits.${number}.value`,
                                )}
                                currency={currency}
                            />
                        ) : (
                            <Input
                                {...control.register(
                                    `splits.${String(index)}.value` as `splits.${number}.value`,
                                )}
                                inputMode="decimal"
                                autoComplete="off"
                            />
                        )}
                    </Field>
                    <div className="sm:col-span-3">
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                                remove(index);
                            }}
                        >
                            Quitar
                        </Button>
                    </div>
                </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2">
                {options.some((contact) => !contact.deletedAt) ? (
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                            append({ contactId: "", mode: "PERCENT", value: "" });
                        }}
                    >
                        Repartir con alguien
                    </Button>
                ) : (
                    <p className="text-sm text-slate-600">
                        Para repartir, agrega primero a alguien a{" "}
                        <Link to="/personas" className="font-medium underline underline-offset-2">
                            tus personas
                        </Link>
                        .
                    </p>
                )}
                {fields.length > 0 && own !== null && (
                    <p className="text-sm text-slate-600">
                        Tu parte{" "}
                        <strong className="text-slate-900 tabular-nums">
                            {formatMoney(own, currency)}
                        </strong>
                    </p>
                )}
            </div>
        </fieldset>
    );
}

/**
 * A rate as the form writes it: decimal comma, no grouping, up to six
 * decimals.
 */
function formatRate(rate: number): string {
    return new Intl.NumberFormat("es-CL", {
        maximumFractionDigits: 6,
        useGrouping: false,
    }).format(rate);
}

/**
 * The form's starting text: the recurrence as stored, or a monthly one from
 * today on the first active account.
 */
function toFormValues(
    recurring: RecurringTransaction | undefined,
    accounts: Account[],
    types: TransactionType[],
    items: TransactionItem[],
    splits: RecurringSplit[],
    user: User,
): RecurringFormValues {
    if (!recurring) {
        const account = accounts.find((candidate) => !candidate.deletedAt);
        const currency = account?.currency ?? user.baseCurrency;
        return {
            name: "",
            accountId: account?.id ?? "",
            typeId: "",
            currency,
            baseCurrency: user.baseCurrency,
            askRate: latestRate(items, currency) === null,
            referenceRate: "",
            amount: "",
            recurrence: "MONTHLY",
            startDate: dayToText(timestampToDay(new Date().toISOString(), user.timezone)),
            ending: "NEVER",
            endDate: "",
            totalRepetitions: "",
            shared: false,
            card: account?.type === "CREDIT_CARD",
            installment: false,
            splits: [],
        };
    }

    // A card purged since keeps it a purchase in installments.
    const account = accounts.find((candidate) => candidate.id === recurring.accountId);

    return {
        name: recurring.name,
        accountId: recurring.accountId ?? "",
        typeId: recurring.typeId,
        currency: recurring.currency,
        baseCurrency: user.baseCurrency,
        askRate: latestRate(items, recurring.currency) === null,
        referenceRate: recurring.referenceRate === null ? "" : formatRate(recurring.referenceRate),
        amount: amountToText(recurring.amount, recurring.currency),
        recurrence: recurring.recurrence,
        startDate: dayToText(recurring.startDate),
        ending:
            recurring.endDate !== null
                ? "DATE"
                : recurring.totalRepetitions !== null
                  ? "COUNT"
                  : "NEVER",
        endDate: recurring.endDate === null ? "" : dayToText(recurring.endDate),
        totalRepetitions:
            recurring.totalRepetitions === null ? "" : String(recurring.totalRepetitions),
        shared: types.find((type) => type.id === recurring.typeId)?.kind === "EXPENSE",
        card: account ? account.type === "CREDIT_CARD" : recurring.isInstallment,
        installment: recurring.isInstallment,
        splits: splits.map((split) => ({
            contactId: split.contactId,
            mode: split.mode,
            value:
                split.mode === "FIXED"
                    ? amountToText(split.value, recurring.currency)
                    : String(split.value).replace(".", ","),
        })),
    };
}

/**
 * Deletion, behind a confirmation: it cannot be undone, and takes the pending
 * occurrences with it.
 */
function DeleteRecurring({ recurring }: { recurring: RecurringTransaction }): JSX.Element {
    const navigate = useNavigate();
    const remove = useRecurring((s) => s.remove);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the recurrence and goes back to the list.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(recurring.id);
            await navigate("/recurrentes/todas");
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo eliminar");
        }
    }

    return (
        <Card
            title="Eliminar recurrencia"
            description="Se eliminan sus instancias pendientes. Las ya pagadas y sus transacciones se conservan."
        >
            {confirming ? (
                <div className="space-y-3">
                    <p className="text-sm text-slate-700">
                        ¿Eliminar <strong>{recurring.name}</strong>? No se puede deshacer.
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
                    Eliminar recurrencia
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
