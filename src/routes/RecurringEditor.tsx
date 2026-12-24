import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useForm, useWatch, type Control } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
    Alert,
    AmountInput,
    Button,
    Card,
    DateInput,
    Field,
    Input,
    SaveBar,
    Select,
} from "../components/form";
import { isSaving } from "../lib/submit";
import { SplitsFieldset, type SplitsForm } from "../components/splits";
import { dayToText } from "../lib/dates";
import { backTo } from "../lib/listSearch";
import { amountToText, formatAmountInput } from "../lib/money";
import { RECURRENCE_LABELS, isScheduledOnce } from "../lib/recurrence";
import { recurringSchema, type RecurringFormValues, type RecurringValues } from "../lib/schemas";
import { latestRate, timestampToDay } from "../lib/transactions";
import { TYPE_KIND_LABELS, selectableTypes, typeLabel } from "../lib/transactionTypes";
import { origin, useLeave } from "../lib/visits";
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
    ScheduleStatus,
    RecurringTransaction,
    TransactionItem,
    TransactionType,
    User,
} from "../types";
import { BackLink, MoreLink, PageHeader, Segmented, TrashIcon } from "../components/ui";
import { MovementKind } from "../components/movementKind";

/**
 * RF7: registering a recurring transaction (`/recurrentes/nueva`), or
 * editing, pausing and deleting one (`/recurrentes/:id`). Opened from an
 * upcoming payment (`?desde=proximos`), it goes back there; otherwise to the
 * list of recurring payments.
 *
 * `once` schedules a movement for one day instead (`/movimientos/programar`,
 * decision 156): a recurrence of a single repetition, without the fields of
 * how it repeats. Saving it goes to the upcoming payments, where it waits.
 * An existing one opens in the same way, whatever route reached it.
 */
export default function RecurringEditor({ once = false }: { once?: boolean }): JSX.Element | null {
    const { id } = useParams();
    const [searchParams] = useSearchParams();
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
    const scheduled = recurring ? isScheduledOnce(recurring) : once;
    const home =
        searchParams.get("desde") === "proximos" || (scheduled && !recurring)
            ? backTo("/recurrentes")
            : "/recurrentes/todas";
    const hasAccounts = accounts.some((account) => !account.deletedAt);
    const items = transactions.flatMap((transaction) => transaction.items);

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader
                    title={
                        scheduled
                            ? id
                                ? "Editar movimiento programado"
                                : "Nuevo movimiento"
                            : id
                              ? "Editar pago recurrente"
                              : "Nuevo pago recurrente"
                    }
                    back={<BackLink to={once && !id ? backTo("/movimientos") : home} />}
                />

                {once && !id && <MovementKind selected="scheduled" />}

                {!ready && <p className="text-sm text-muted">Cargando…</p>}

                {ready && id && !recurring && (
                    <Alert tone="info">
                        Ese pago recurrente no existe o fue eliminado.{" "}
                        <Link
                            to="/recurrentes/todas"
                            className="font-medium underline underline-offset-2"
                        >
                            Ver tus pagos recurrentes
                        </Link>
                    </Alert>
                )}

                {ready && !id && !hasAccounts && (
                    <Alert tone="info">
                        Para{" "}
                        {scheduled ? "programar un movimiento" : "registrar un pago recurrente"}{" "}
                        necesitas una cuenta bancaria.{" "}
                        <Link
                            to="/cuentas/nueva"
                            className="font-medium underline underline-offset-2"
                        >
                            Agregar una cuenta bancaria
                        </Link>
                    </Alert>
                )}

                {ready && (recurring ?? (!id && hasAccounts)) && (
                    <>
                        {recurring && !scheduled && <RecurringStatus recurring={recurring} />}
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
                            home={home}
                            once={scheduled}
                        />
                        {recurring && (
                            <DeleteRecurring recurring={recurring} home={home} once={scheduled} />
                        )}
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

    // In the masculine, as the user sees it: a recurring payment.
    const statusLabels: Record<ScheduleStatus, string> = {
        ACTIVE: "activo",
        PAUSED: "pausado",
        FINISHED: "terminado",
    };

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
            title={`Estado: ${statusLabels[recurring.status]}`}
            description={
                recurring.status === "PAUSED"
                    ? "No genera próximos pagos mientras está pausado."
                    : recurring.status === "FINISHED"
                      ? "Ya no quedan pagos por venir ni por pagar."
                      : undefined
            }
        >
            <div className="flex flex-wrap gap-2">
                {recurring.status !== "FINISHED" && (
                    <Button type="button" variant="secondary" onClick={() => void toggle()}>
                        {recurring.status === "PAUSED" ? "Reanudar" : "Pausar"}
                    </Button>
                )}
                <MoreLink to={`/recurrentes?recurrencia=${recurring.id}&estado=todas`}>
                    Ver sus pagos
                </MoreLink>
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
 * expense can be split with people of the circle (RF7, RF8). A movement
 * scheduled `once` asks only for its day.
 */
function RecurringForm({
    recurring,
    accounts,
    types,
    items,
    contacts,
    splits,
    user,
    home,
    once,
}: {
    recurring: RecurringTransaction | undefined;
    accounts: Account[];
    types: TransactionType[];
    items: TransactionItem[];
    contacts: Contact[];
    splits: RecurringSplit[];
    user: User;
    /** Where saving goes back to. */
    home: string;
    once: boolean;
}): JSX.Element {
    const leave = useLeave();
    const create = useRecurring((s) => s.create);
    const update = useRecurring((s) => s.update);
    const [failure, setFailure] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        control,
        getValues,
        setValue,
        formState: { errors, isSubmitting, isSubmitSuccessful },
    } = useForm<RecurringFormValues, unknown, RecurringValues>({
        resolver: zodResolver(recurringSchema),
        defaultValues: toFormValues(recurring, accounts, types, items, splits, user, once),
    });
    const busy = isSaving(isSubmitting, isSubmitSuccessful, failure);
    const [currency, ending, askRate, shared, amount] = useWatch({
        control,
        name: ["currency", "ending", "askRate", "shared", "amount"],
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
        setValue("amount", formatAmountInput(getValues("amount"), account.currency, false));
        setValue("askRate", latestRate(items, account.currency) === null);
    }

    /**
     * Stores the recurrence and goes back to where it was opened from.
     */
    async function onSubmit(values: RecurringValues): Promise<void> {
        setFailure(null);
        try {
            if (recurring) await update(recurring.id, values);
            else await create(values);

            // A new one shows in either tab of its section, so it goes back to
            // the one it was created from; from anywhere else, to its list.
            const tabs = ["/recurrentes", "/recurrentes/todas"];
            if (recurring ?? tabs.includes(origin()?.pathname ?? "")) await leave.back(home);
            else await leave.to(home);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
    }

    const kinds = (["EXPENSE", "INCOME"] as const).filter((kind) =>
        typeOptions.some((type) => type.kind === kind),
    );
    const known = currency === user.baseCurrency ? null : latestRate(items, currency);

    return (
        <Card
            title={once ? "Datos del movimiento programado" : "Datos del pago recurrente"}
            description={
                once
                    ? "Queda en Próximos pagos y cuenta en el presupuesto del mes de su fecha. Ese día lo registras desde ahí, con el monto que haya sido."
                    : recurring
                      ? "Lo que cambies aquí se aplica a los próximos pagos. Los ya pagados, los omitidos y los que editaste uno por uno quedan como están."
                      : "Con esto se arman sus próximos pagos, hasta 12 meses adelante."
            }
        >
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Nombre" error={errors.name?.message}>
                    <Input
                        {...register("name")}
                        maxLength={80}
                        placeholder={once ? "Matrícula, bono…" : "Arriendo, sueldo…"}
                    />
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

                    <Field
                        label={once ? "Cuenta" : "Cuenta predeterminada"}
                        error={errors.accountId?.message}
                    >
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
                        label={once ? `Monto (${currency})` : `Monto predeterminado (${currency})`}
                        error={errors.amount?.message}
                    >
                        <AmountInput {...register("amount")} currency={currency} placeholder="0" />
                    </Field>

                    {!once && (
                        <Field label="Se repite" error={errors.recurrence?.message}>
                            <Select {...register("recurrence")}>
                                {(Object.keys(RECURRENCE_LABELS) as Recurrence[]).map(
                                    (recurrence) => (
                                        <option key={recurrence} value={recurrence}>
                                            {RECURRENCE_LABELS[recurrence]}
                                        </option>
                                    ),
                                )}
                            </Select>
                        </Field>
                    )}
                </div>

                <Field
                    label={once ? "Fecha" : "Fecha de inicio"}
                    error={errors.startDate?.message}
                    hint={
                        once
                            ? "El mes de esta fecha es el que cuenta en el presupuesto."
                            : undefined
                    }
                >
                    <DateInput
                        {...register("startDate")}
                        onPick={(text) => {
                            setValue("startDate", text, { shouldValidate: true });
                        }}
                    />
                </Field>

                {recurring?.isInstallment && (
                    <Alert tone="info">
                        Este pago recurrente es una compra en cuotas registrada antes de que
                        existiera su sección. Sigue tomando el cupo de la tarjeta;{" "}
                        <Link
                            to="/cuotas/nueva"
                            className="font-medium underline underline-offset-2"
                        >
                            regístrala en Compras en cuotas
                        </Link>{" "}
                        y elimínala aquí.
                    </Alert>
                )}

                {!once && (
                    <fieldset>
                        <legend className="mb-1.5 text-sm font-medium text-ink-soft">
                            Termina
                        </legend>
                        <Segmented
                            options={[
                                ["NEVER", "Nunca"],
                                ["DATE", "En una fecha"],
                                ["COUNT", "Tras N veces"],
                            ]}
                            selected={ending}
                            input={register("ending")}
                        />
                    </fieldset>
                )}

                {!once && ending === "DATE" && (
                    <Field label="Fecha de término" error={errors.endDate?.message}>
                        <DateInput
                            {...register("endDate")}
                            onPick={(text) => {
                                setValue("endDate", text, { shouldValidate: true });
                            }}
                        />
                    </Field>
                )}

                {!once && ending === "COUNT" && (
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
                        control={control as unknown as Control<SplitsForm>}
                        errors={errors}
                        contacts={contacts}
                        splits={splits}
                        currency={currency}
                        amount={amount}
                        description={
                            once
                                ? "La parte que es de otra persona. Solo tu parte cuenta en el presupuesto."
                                : "La parte de cada pago que es de otra persona. Solo tu parte cuenta en el presupuesto."
                        }
                    />
                )}

                {currency !== user.baseCurrency &&
                    (askRate ? (
                        <Field
                            label="Tipo de cambio"
                            error={errors.referenceRate?.message}
                            hint={`Cuántos ${user.baseCurrency} vale 1 ${currency}, para proyectar los próximos pagos.`}
                        >
                            <Input
                                {...register("referenceRate")}
                                inputMode="decimal"
                                autoComplete="off"
                            />
                        </Field>
                    ) : (
                        known !== null && (
                            <p className="text-sm text-ink-soft">
                                Los próximos pagos se proyectan con el último tipo de cambio que
                                usaste en {currency}: {formatRate(known)} {user.baseCurrency}.
                            </p>
                        )
                    ))}

                {failure && <Alert>{failure}</Alert>}

                <SaveBar>
                    <Button type="submit" disabled={busy}>
                        {busy
                            ? "Guardando…"
                            : recurring
                              ? "Guardar cambios"
                              : once
                                ? "Programar movimiento"
                                : "Registrar pago recurrente"}
                    </Button>
                </SaveBar>
            </form>
        </Card>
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
    once: boolean,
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
            ending: once ? "COUNT" : "NEVER",
            endDate: "",
            totalRepetitions: once ? "1" : "",
            shared: false,
            splits: [],
        };
    }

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
function DeleteRecurring({
    recurring,
    home,
    once,
}: {
    recurring: RecurringTransaction;
    home: string;
    once: boolean;
}): JSX.Element {
    const leave = useLeave();
    const remove = useRecurring((s) => s.remove);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the recurrence and goes back to where it was opened from.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(recurring.id);
            await leave.back(home);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo eliminar");
        }
    }

    return (
        <Card
            title={once ? "Eliminar movimiento programado" : "Eliminar pago recurrente"}
            description={
                once
                    ? "Si ya lo registraste, la transacción se conserva."
                    : "Se eliminan sus próximos pagos pendientes. Los ya pagados y sus transacciones se conservan."
            }
        >
            {confirming ? (
                <div className="space-y-3">
                    <p className="text-sm text-ink-soft">
                        ¿Eliminar <strong>{recurring.name}</strong>? No se puede deshacer.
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
                    {once ? "Eliminar movimiento programado" : "Eliminar pago recurrente"}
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
