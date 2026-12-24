import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useParams } from "react-router-dom";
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
import { dayToText } from "../lib/dates";
import { amountToText, formatAmountInput, formatMoney } from "../lib/money";
import {
    OCCURRENCE_STATUS_LABELS,
    RECURRENCE_LABELS,
    SCHEDULE_STATUS_LABELS,
} from "../lib/recurrence";
import {
    SAVING_MODE_DESCRIPTIONS,
    SAVING_MODE_LABELS,
    describeFunding,
    occurrenceAmount,
    overlapsWith,
    savingsByMonth,
    type MonthSavings,
} from "../lib/savings";
import {
    occurrenceSchema,
    savingSchema,
    type OccurrenceFormValues,
    type OccurrenceValues,
    type SavingFormValues,
    type SavingValues,
} from "../lib/schemas";
import { latestRate, timestampToDay } from "../lib/transactions";
import { useAccounts } from "../stores/accounts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    Recurrence,
    SavingAmountMode,
    SavingSchedule,
    ScheduledOccurrence,
    TransactionItem,
    User,
    YearMonth,
} from "../types";
import { BackLink, PageHeader, PencilIcon, Segmented, TrashIcon } from "../components/ui";
import { buttonClass } from "../lib/styles";
import { useLeave } from "../lib/visits";

/**
 * RF10: registering a saving (`/ahorros/nuevo`), or seeing, editing, pausing
 * and deleting one with its occurrences (`/ahorros/:id`).
 */
export default function SavingEditor(): JSX.Element | null {
    const { id } = useParams();
    const user = useSession((s) => s.user);
    const status = useSavings((s) => s.status);
    const savings = useSavings((s) => s.savings);
    const savingOccurrences = useSavings((s) => s.occurrences);
    const load = useSavings((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const rules = useTransactionTypes((s) => s.rules);
    const monthBudgets = useTransactionTypes((s) => s.monthBudgets);
    const loadTypes = useTransactionTypes((s) => s.load);
    const recurringStatus = useRecurring((s) => s.status);
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const splits = useRecurring((s) => s.splits);
    const loadRecurring = useRecurring((s) => s.load);
    const installmentsStatus = useInstallments((s) => s.status);
    const purchases = useInstallments((s) => s.purchases);
    const cuotas = useInstallments((s) => s.cuotas);
    const installmentSplits = useInstallments((s) => s.splits);
    const loadInstallments = useInstallments((s) => s.load);
    const debtsStatus = useDebts((s) => s.status);
    const debts = useDebts((s) => s.debts);
    const sharedSeries = useDebts((s) => s.series);
    const sharedOccurrences = useDebts((s) => s.sharedOccurrences);
    const loadDebts = useDebts((s) => s.load);

    // The transactions give the last rate of each currency, and with the
    // rest, the month's figures a computed occurrence is resolved from.
    useEffect(() => {
        void load();
        void loadAccounts();
        void loadTransactions();
        void loadTypes();
        void loadRecurring();
        void loadInstallments();
        void loadDebts();
    }, [
        load,
        loadAccounts,
        loadTransactions,
        loadTypes,
        loadRecurring,
        loadInstallments,
        loadDebts,
    ]);

    if (!user) return null;

    const ready = [
        status,
        accountsStatus,
        transactionsStatus,
        typesStatus,
        recurringStatus,
        installmentsStatus,
        debtsStatus,
    ].every((s) => s === "ready");
    const saving = savings.find((candidate) => candidate.id === id);
    const hasAccounts = accounts.filter((account) => !account.deletedAt).length >= 2;
    const items = transactions.flatMap((transaction) => transaction.items);
    const own = savingOccurrences.filter((occurrence) => occurrence.savingScheduleId === id);
    const months =
        ready && saving
            ? savingsByMonth(
                  own.map((occurrence) => occurrence.date.slice(0, 7)),
                  {
                      types,
                      rules,
                      monthBudgets,
                      transactions,
                      scheduled: {
                          recurring,
                          purchases,
                          occurrences: [...occurrences, ...cuotas],
                          splits: [...splits, ...installmentSplits],
                          shared: { series: sharedSeries, occurrences: sharedOccurrences },
                      },
                      debts,
                      accounts,
                      timezone: user.timezone,
                      baseCurrency: user.baseCurrency,
                      savings,
                      occurrences: savingOccurrences,
                  },
              )
            : new Map<YearMonth, MonthSavings>();

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader
                    title={id ? (saving?.name ?? "Ahorro") : "Nuevo ahorro"}
                    back={<BackLink to="/ahorros" />}
                />

                {!ready && <p className="text-sm text-muted">Cargando…</p>}

                {ready && id && !saving && (
                    <Alert tone="info">
                        Ese ahorro no existe o fue eliminado.{" "}
                        <Link to="/ahorros" className="font-medium underline underline-offset-2">
                            Ver tus ahorros
                        </Link>
                    </Alert>
                )}

                {ready && !id && !hasAccounts && (
                    <Alert tone="info">
                        Un ahorro mueve plata entre dos de tus cuentas bancarias, así que necesitas
                        al menos dos.{" "}
                        <Link
                            to="/cuentas/nueva"
                            className="font-medium underline underline-offset-2"
                        >
                            Agregar una cuenta bancaria
                        </Link>
                    </Alert>
                )}

                {ready && saving && (
                    <>
                        <SavingStatus saving={saving} />
                        <SavingOccurrences
                            saving={saving}
                            occurrences={own}
                            months={months}
                            user={user}
                        />
                    </>
                )}

                {ready && (saving ?? (!id && hasAccounts)) && (
                    <>
                        {/* Keyed so that moving between savings starts a fresh form. */}
                        <SavingForm
                            key={saving?.id ?? "new"}
                            saving={saving}
                            savings={savings}
                            accounts={accounts}
                            items={items}
                            user={user}
                        />
                        {saving && <DeleteSaving saving={saving} />}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * Where the saving stands, with its pause or resume.
 */
function SavingStatus({ saving }: { saving: SavingSchedule }): JSX.Element {
    const pause = useSavings((s) => s.pause);
    const resume = useSavings((s) => s.resume);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Pauses or resumes the saving, showing whatever the repository refuses.
     */
    async function toggle(): Promise<void> {
        setFailure(null);
        try {
            if (saving.status === "PAUSED") await resume(saving.id);
            else await pause(saving.id);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo completar");
        }
    }

    return (
        <Card
            title={`Estado: ${SCHEDULE_STATUS_LABELS[saving.status].toLowerCase()}`}
            description={
                saving.status === "PAUSED"
                    ? "No genera instancias mientras está pausado."
                    : saving.status === "FINISHED"
                      ? "Ya no quedan instancias por venir ni por ahorrar."
                      : undefined
            }
        >
            {saving.status !== "FINISHED" && (
                <Button type="button" variant="secondary" onClick={() => void toggle()}>
                    {saving.status === "PAUSED" ? "Reanudar" : "Pausar"}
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

/**
 * The saving's occurrences that matter now: the overdue ones, the next
 * three, and the last three executed or skipped, each with what it comes to
 * and what can be done with it.
 */
function SavingOccurrences({
    saving,
    occurrences,
    months,
    user,
}: {
    saving: SavingSchedule;
    occurrences: ScheduledOccurrence[];
    months: Map<YearMonth, MonthSavings>;
    user: User;
}): JSX.Element {
    const today = timestampToDay(new Date().toISOString(), user.timezone);
    const pending = occurrences.filter((occurrence) => occurrence.status === "PENDING");
    const shown = [
        ...occurrences.filter((occurrence) => occurrence.status !== "PENDING").slice(-3),
        ...pending.filter((occurrence) => occurrence.date < today),
        ...pending.filter((occurrence) => occurrence.date >= today).slice(0, 3),
    ];

    return (
        <Card
            title="Instancias"
            description={
                saving.amountMode === "FIXED"
                    ? undefined
                    : `${SAVING_MODE_DESCRIPTIONS[saving.amountMode]} Lo que toca en cada una se recalcula hasta que la ahorras, y ahí queda fijo.`
            }
        >
            {shown.length === 0 ? (
                <p className="text-sm text-ink-soft">No tiene instancias por ahora.</p>
            ) : (
                <ul aria-label="Instancias del ahorro" className="divide-y divide-line">
                    {shown.map((occurrence) => {
                        const month = months.get(occurrence.date.slice(0, 7));
                        return (
                            <OccurrenceRow
                                key={occurrence.id}
                                occurrence={occurrence}
                                saving={saving}
                                amount={month ? occurrenceAmount(occurrence, saving, month) : 0}
                                overdue={occurrence.status === "PENDING" && occurrence.date < today}
                            />
                        );
                    })}
                </ul>
            )}
        </Card>
    );
}

/**
 * One occurrence: when, how much and in what state, with what can be done
 * with it. A pending one is executed, skipped or edited; a skipped one comes
 * back.
 */
function OccurrenceRow({
    occurrence,
    saving,
    amount,
    overdue,
}: {
    occurrence: ScheduledOccurrence;
    saving: SavingSchedule;
    amount: number;
    overdue: boolean;
}): JSX.Element {
    const skip = useSavings((s) => s.skip);
    const unskip = useSavings((s) => s.unskip);
    const [editing, setEditing] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Runs an action on the occurrence, showing whatever the repository refuses.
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
        <li className="space-y-2 py-3">
            <div className="flex items-center justify-between gap-3">
                <div className="text-sm">
                    <p className="font-medium text-ink">
                        {dayToText(occurrence.date)} · {formatMoney(amount, saving.currency)}
                    </p>
                    <p className={overdue ? "text-danger" : "text-muted"}>
                        {overdue ? "Atrasada" : OCCURRENCE_STATUS_LABELS[occurrence.status]}
                        {occurrence.status === "PAID" && " (ahorrada)"}
                        {occurrence.edited && occurrence.status === "PENDING" && " · editada"}
                    </p>
                    {saving.amountMode !== "FIXED" && occurrence.status !== "SKIPPED" && (
                        <p className="text-muted">
                            {describeFunding(saving.amountMode, occurrence.date.slice(0, 7))}
                        </p>
                    )}
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1">
                    {occurrence.status === "PENDING" && (
                        <>
                            <Link
                                to={`/movimientos/traspasos/nuevo?ahorro=${occurrence.id}`}
                                className={buttonClass("primary", "sm")}
                            >
                                Ahorrar
                            </Link>
                            <Button
                                variant="ghost"
                                onClick={() => void run(() => skip(occurrence.id))}
                            >
                                Omitir
                            </Button>
                            <Button
                                variant="ghost"
                                onClick={() => {
                                    setEditing(!editing);
                                }}
                            >
                                <PencilIcon />
                                Editar
                            </Button>
                        </>
                    )}
                    {occurrence.status === "SKIPPED" && (
                        <Button
                            variant="ghost"
                            onClick={() => void run(() => unskip(occurrence.id))}
                        >
                            Deshacer
                        </Button>
                    )}
                </div>
            </div>
            {editing && (
                <EditOccurrence
                    occurrence={occurrence}
                    saving={saving}
                    onDone={() => {
                        setEditing(false);
                    }}
                />
            )}
            {failure && <Alert>{failure}</Alert>}
        </li>
    );
}

/**
 * The day and amount of one occurrence, changed without touching its saving.
 * On a computed saving, leaving the amount empty keeps it computed.
 */
function EditOccurrence({
    occurrence,
    saving,
    onDone,
}: {
    occurrence: ScheduledOccurrence;
    saving: SavingSchedule;
    onDone: () => void;
}): JSX.Element {
    const editOccurrence = useSavings((s) => s.editOccurrence);
    const [failure, setFailure] = useState<string | null>(null);
    const computed = saving.amountMode !== "FIXED";
    const {
        register,
        handleSubmit,
        setValue,
        formState: { errors, isSubmitting },
    } = useForm<OccurrenceFormValues, unknown, OccurrenceValues>({
        resolver: zodResolver(occurrenceSchema),
        defaultValues: {
            date: dayToText(occurrence.date),
            amount: occurrence.amount > 0 ? amountToText(occurrence.amount, saving.currency) : "",
            currency: saving.currency,
            computed,
        },
    });

    /**
     * Stores the change and closes the form.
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
                <Field
                    label={`Monto (${saving.currency})`}
                    error={errors.amount?.message}
                    hint={computed ? "Vacío, se sigue calculando con su mes." : undefined}
                >
                    <AmountInput {...register("amount")} currency={saving.currency} />
                </Field>
            </div>
            {failure && <Alert>{failure}</Alert>}
            <div className="flex gap-2">
                <Button type="submit" disabled={isSubmitting}>
                    Guardar instancia
                </Button>
                <Button type="button" variant="secondary" onClick={onDone}>
                    Cancelar
                </Button>
            </div>
        </form>
    );
}

/**
 * The saving's properties. The currency is the destination's; the computed
 * modes exist only in the base currency (RF10), and the rate is asked only
 * for a fixed foreign amount nothing else can project (decision 44).
 */
function SavingForm({
    saving,
    savings,
    accounts,
    items,
    user,
}: {
    saving: SavingSchedule | undefined;
    savings: SavingSchedule[];
    accounts: Account[];
    items: TransactionItem[];
    user: User;
}): JSX.Element {
    const leave = useLeave();
    const create = useSavings((s) => s.create);
    const update = useSavings((s) => s.update);
    const [failure, setFailure] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        control,
        getValues,
        setValue,
        formState: { errors, isSubmitting, isSubmitSuccessful },
    } = useForm<SavingFormValues, unknown, SavingValues>({
        resolver: zodResolver(savingSchema),
        defaultValues: toFormValues(saving, accounts, items, user),
    });
    const busy = isSaving(isSubmitting, isSubmitSuccessful, failure);
    const [currency, amountMode, ending, askRate] = useWatch({
        control,
        name: ["currency", "amountMode", "ending", "askRate"],
    });

    // Active accounts, plus the ones the saving already has if deleted since.
    const accountOptions = (stored: string | null | undefined): Account[] =>
        accounts.filter((account) => !account.deletedAt || account.id === stored);

    /**
     * Follows a new destination: its currency becomes the saving's, the amount
     * is rewritten for it, and the rate is asked if none is known for it.
     */
    function changeDestination(accountId: string): void {
        const account = accounts.find((candidate) => candidate.id === accountId);
        if (!account) return;
        setValue("currency", account.currency);
        setValue("amount", formatAmountInput(getValues("amount"), account.currency, false));
        setValue("askRate", latestRate(items, account.currency) === null);
    }

    /**
     * Stores the saving: a new one goes to the list, an edited one back to
     * where it was opened from.
     */
    async function onSubmit(values: SavingValues): Promise<void> {
        setFailure(null);
        try {
            if (saving) {
                await update(saving.id, values);
                await leave.back("/ahorros");
            } else {
                await create(values);
                await leave.to("/ahorros");
            }
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
    }

    const fixed = amountMode === "FIXED";

    // A new saving that would take money another one already takes.
    const overlapping = saving
        ? []
        : savings.filter(
              (other) =>
                  !other.deletedAt &&
                  other.status !== "FINISHED" &&
                  overlapsWith(other, { amountMode }),
          );

    return (
        <Card title="Datos del ahorro">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Nombre" error={errors.name?.message}>
                    <Input
                        {...register("name")}
                        maxLength={80}
                        placeholder="Fondo de emergencia, vacaciones…"
                    />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Desde" error={errors.sourceAccountId?.message}>
                        <Select {...register("sourceAccountId")}>
                            {saving?.sourceAccountId === null && (
                                <option value="">Sin cuenta (purgada)</option>
                            )}
                            {accountOptions(saving?.sourceAccountId).map((account) => (
                                <option key={account.id} value={account.id}>
                                    {account.name}
                                    {account.deletedAt ? " (eliminada)" : ""}
                                </option>
                            ))}
                        </Select>
                    </Field>
                    <Field label="Hacia" error={errors.accountId?.message}>
                        <Select
                            {...register("accountId", {
                                onChange: (event: { target: { value: string } }) => {
                                    changeDestination(event.target.value);
                                },
                            })}
                        >
                            {saving?.accountId === null && (
                                <option value="">Sin cuenta (purgada)</option>
                            )}
                            {accountOptions(saving?.accountId).map((account) => (
                                <option key={account.id} value={account.id}>
                                    {account.name}
                                    {account.deletedAt ? " (eliminada)" : ""}
                                </option>
                            ))}
                        </Select>
                    </Field>
                </div>

                <Field label="Cuánto" error={errors.amountMode?.message}>
                    <Select {...register("amountMode")}>
                        {(Object.keys(SAVING_MODE_LABELS) as SavingAmountMode[]).map((mode) => (
                            <option key={mode} value={mode}>
                                {SAVING_MODE_LABELS[mode]}
                            </option>
                        ))}
                    </Select>
                </Field>

                {fixed ? (
                    <Field label={`Monto (${currency})`} error={errors.amount?.message}>
                        <AmountInput {...register("amount")} currency={currency} placeholder="0" />
                    </Field>
                ) : (
                    <>
                        <p className="text-sm text-ink-soft">
                            {SAVING_MODE_DESCRIPTIONS[amountMode]} Si hay varios en el mismo mes que
                            sacan de la misma plata, cada uno toma lo que dejan los anteriores.
                        </p>
                        {overlapping.length > 0 && (
                            <Alert tone="info">
                                Ya tienes{" "}
                                {overlapping.map((other, index) => (
                                    <span key={other.id}>
                                        {index > 0 &&
                                            (index === overlapping.length - 1 ? " y " : ", ")}
                                        <strong>{other.name}</strong> (
                                        {SAVING_MODE_LABELS[other.amountMode].toLowerCase()})
                                    </span>
                                ))}
                                , que en parte cuenta la misma plata: lo que no gastas del
                                presupuesto queda en tus cuentas y te sobra del ingreso. Si ahorras
                                con los dos, podrías ahorrar dos veces lo mismo.
                            </Alert>
                        )}
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field
                                label={`Mínimo (${user.baseCurrency})`}
                                error={errors.minAmount?.message}
                                hint="Opcional. Se ahorra aunque no sobre."
                            >
                                <AmountInput
                                    {...register("minAmount")}
                                    currency={user.baseCurrency}
                                />
                            </Field>
                            <Field
                                label={`Tope (${user.baseCurrency})`}
                                error={errors.maxAmount?.message}
                                hint="Opcional."
                            >
                                <AmountInput
                                    {...register("maxAmount")}
                                    currency={user.baseCurrency}
                                />
                            </Field>
                        </div>
                    </>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Se repite" error={errors.recurrence?.message}>
                        <Select {...register("recurrence")}>
                            {(Object.keys(RECURRENCE_LABELS) as Recurrence[]).map((recurrence) => (
                                <option key={recurrence} value={recurrence}>
                                    {RECURRENCE_LABELS[recurrence]}
                                </option>
                            ))}
                        </Select>
                    </Field>
                    <Field label="Fecha de inicio" error={errors.startDate?.message}>
                        <DateInput
                            {...register("startDate")}
                            onPick={(text) => {
                                setValue("startDate", text, { shouldValidate: true });
                            }}
                        />
                    </Field>
                </div>

                <fieldset>
                    <legend className="mb-1.5 text-sm font-medium text-ink-soft">Termina</legend>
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

                {ending === "DATE" && (
                    <Field label="Fecha límite" error={errors.endDate?.message}>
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

                {fixed && currency !== user.baseCurrency && askRate && (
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
                )}

                {failure && <Alert>{failure}</Alert>}

                <SaveBar>
                    <Button type="submit" disabled={busy}>
                        {busy ? "Guardando…" : saving ? "Guardar cambios" : "Registrar ahorro"}
                    </Button>
                </SaveBar>
            </form>
        </Card>
    );
}

/**
 * The form's starting text: the saving as stored, or a fixed monthly one from
 * today, from the first active account into the first savings account (or the
 * second active one).
 */
function toFormValues(
    saving: SavingSchedule | undefined,
    accounts: Account[],
    items: TransactionItem[],
    user: User,
): SavingFormValues {
    const surplusAccounts = accounts
        .filter((account) => account.countsInSurplus && !account.deletedAt)
        .map((account) => account.id);
    const rate = (value: number): string =>
        new Intl.NumberFormat("es-CL", { maximumFractionDigits: 6, useGrouping: false }).format(
            value,
        );

    if (!saving) {
        const active = accounts.filter((account) => !account.deletedAt);
        const to = active.find((account) => account.type === "SAVINGS") ?? active[1];
        const from = active.find((account) => account.id !== to.id) ?? active[0];
        return {
            surplusAccountIds: surplusAccounts,
            name: "",
            accountId: to.id,
            sourceAccountId: from.id,
            currency: to.currency,
            baseCurrency: user.baseCurrency,
            askRate: latestRate(items, to.currency) === null,
            referenceRate: "",
            amountMode: "FIXED",
            amount: "",
            minAmount: "",
            maxAmount: "",
            recurrence: "MONTHLY",
            startDate: dayToText(timestampToDay(new Date().toISOString(), user.timezone)),
            ending: "NEVER",
            endDate: "",
            totalRepetitions: "",
        };
    }

    return {
        surplusAccountIds: surplusAccounts,
        name: saving.name,
        accountId: saving.accountId ?? "",
        sourceAccountId: saving.sourceAccountId ?? "",
        currency: saving.currency,
        baseCurrency: user.baseCurrency,
        askRate: latestRate(items, saving.currency) === null,
        referenceRate: saving.referenceRate === null ? "" : rate(saving.referenceRate),
        amountMode: saving.amountMode,
        amount: saving.amount === null ? "" : amountToText(saving.amount, saving.currency),
        minAmount:
            saving.minAmount === null ? "" : amountToText(saving.minAmount, user.baseCurrency),
        maxAmount:
            saving.maxAmount === null ? "" : amountToText(saving.maxAmount, user.baseCurrency),
        recurrence: saving.recurrence,
        startDate: dayToText(saving.startDate),
        ending:
            saving.endDate !== null ? "DATE" : saving.totalRepetitions !== null ? "COUNT" : "NEVER",
        endDate: saving.endDate === null ? "" : dayToText(saving.endDate),
        totalRepetitions: saving.totalRepetitions === null ? "" : String(saving.totalRepetitions),
    };
}

/**
 * Deletion, behind a confirmation: it cannot be undone, and takes the pending
 * occurrences with it.
 */
function DeleteSaving({ saving }: { saving: SavingSchedule }): JSX.Element {
    const leave = useLeave();
    const remove = useSavings((s) => s.remove);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the saving and goes back to where it was opened from.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(saving.id);
            await leave.back("/ahorros");
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo eliminar");
        }
    }

    return (
        <Card
            title="Eliminar ahorro"
            description="Se eliminan sus instancias pendientes. Lo ya ahorrado y sus traspasos se conservan."
        >
            {confirming ? (
                <div className="space-y-3">
                    <p className="text-sm text-ink-soft">
                        ¿Eliminar <strong>{saving.name}</strong>? No se puede deshacer.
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
                    Eliminar ahorro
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
