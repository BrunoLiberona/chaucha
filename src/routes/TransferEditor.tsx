import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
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
import { dayToText } from "../lib/dates";
import { backTo, rememberedSearch } from "../lib/listSearch";
import { amountToText, formatAmountInput, formatMoney, parseAmount } from "../lib/money";
import {
    SAVING_MODE_LABELS,
    describeFunding,
    occurrenceAmount,
    savingsByMonth,
} from "../lib/savings";
import { cuotaNumber, cuotasOf, isEstimated, purchasesMissingValues } from "../lib/installments";
import { isCuotaSetAside, setAsidePlan, type SetAsideWeek } from "../lib/setAsides";
import { cuotaIds, pendingCuotas, statementFigures } from "../lib/statements";
import { transferSchema, type TransferFormValues, type TransferValues } from "../lib/schemas";
import { dayToTimestamp, latestRate, timestampToDay } from "../lib/transactions";
import { selectableTypes, typeLabel } from "../lib/transactionTypes";
import { transferLegs } from "../lib/transfers";
import { origin, useLeave } from "../lib/visits";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useDebts } from "../stores/debts";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useInstallments } from "../stores/installments";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    CreditStatement,
    InstallmentPurchase,
    SavingSchedule,
    ScheduledOccurrence,
    TransactionType,
    User,
} from "../types";
import { BackLink, PageHeader, TrashIcon } from "../components/ui";
import { MovementKind } from "../components/movementKind";

/** The two legs of a stored transfer, as the form reads them. */
interface Legs {
    id: string;
    from: TransactionWithItems;
    to: TransactionWithItems;
}

/**
 * An occurrence of a saving about to be executed (RF10), with its saving and
 * what it comes to now, in the saving's currency.
 */
interface Executable {
    occurrence: ScheduledOccurrence;
    saving: SavingSchedule;
    amount: number;
}

/**
 * A card statement about to be paid (RF2), with its card and what is left to
 * pay of it, in the card's currency.
 */
interface Payable {
    statement: CreditStatement;
    card: Account;
    remaining: number;
}

/**
 * A week of a card statement about to be set aside (decision 126), with the
 * card, the account it is set aside in, and what is left of the week, in the
 * card's currency.
 */
interface Keepable {
    statement: CreditStatement;
    card: Account;
    keeper: Account;
    week: SetAsideWeek;
    left: number;
}

/**
 * RF5: registering a transfer between two accounts
 * (`/movimientos/traspasos/nuevo`), or editing and deleting one
 * (`/movimientos/traspasos/:id`).
 *
 * RF10: executing an occurrence of a saving
 * (`/movimientos/traspasos/nuevo?ahorro=`) starts from its accounts and from
 * what it comes to now, resolved against its month, and the user can change
 * anything before saving.
 *
 * RF2: paying a card statement (`/movimientos/traspasos/nuevo?facturacion=`)
 * starts from the card's set-aside account, or else its paying one, towards
 * the card, for what is left to pay of it.
 *
 * Setting a week of a statement aside
 * (`/movimientos/traspasos/nuevo?apartado=&semana=`) starts from the card's
 * paying account, towards its set-aside one, for what is left of the week
 * (decision 126); `semana=cuotas` sets aside its cuotas (decision 128).
 */
export default function TransferEditor(): JSX.Element | null {
    const { id } = useParams();
    const [searchParams] = useSearchParams();
    const occurrenceId = id ? null : searchParams.get("ahorro");
    const statementId = id ? null : searchParams.get("facturacion");
    const keptId = id ? null : searchParams.get("apartado");
    const weekFrom = searchParams.get("semana");
    const user = useSession((s) => s.user);
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const rules = useTransactionTypes((s) => s.rules);
    const monthBudgets = useTransactionTypes((s) => s.monthBudgets);
    const loadTypes = useTransactionTypes((s) => s.load);
    const savingsStatus = useSavings((s) => s.status);
    const savings = useSavings((s) => s.savings);
    const savingOccurrences = useSavings((s) => s.occurrences);
    const loadSavings = useSavings((s) => s.load);
    const recurringStatus = useRecurring((s) => s.status);
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const splits = useRecurring((s) => s.splits);
    const loadRecurring = useRecurring((s) => s.load);
    const debtsStatus = useDebts((s) => s.status);
    const debts = useDebts((s) => s.debts);
    const sharedSeries = useDebts((s) => s.series);
    const sharedOccurrences = useDebts((s) => s.sharedOccurrences);
    const loadDebts = useDebts((s) => s.load);
    const statementsStatus = useStatements((s) => s.status);
    const statements = useStatements((s) => s.statements);
    const payments = useStatements((s) => s.payments);
    const setAsides = useStatements((s) => s.setAsides);
    const loadStatements = useStatements((s) => s.load);
    const installmentsStatus = useInstallments((s) => s.status);
    const purchases = useInstallments((s) => s.purchases);
    const cuotas = useInstallments((s) => s.cuotas);
    const installmentSplits = useInstallments((s) => s.splits);
    const loadInstallments = useInstallments((s) => s.load);

    // The savings, recurrences and debts are read to resolve what an
    // occurrence being executed comes to, from its month's figures, and the
    // statements for what is left to pay of one.
    useEffect(() => {
        void loadTransactions();
        void loadAccounts();
        void loadTypes();
        void loadSavings();
        void loadRecurring();
        void loadDebts();
        void loadStatements();
        void loadInstallments();
    }, [
        loadTransactions,
        loadAccounts,
        loadTypes,
        loadSavings,
        loadRecurring,
        loadDebts,
        loadStatements,
        loadInstallments,
    ]);

    if (!user) return null;

    const ready = [
        transactionsStatus,
        accountsStatus,
        typesStatus,
        savingsStatus,
        recurringStatus,
        debtsStatus,
        statementsStatus,
        installmentsStatus,
    ].every((s) => s === "ready");
    const pair = id
        ? transferLegs(transactions.filter((transaction) => transaction.transferId === id))
        : null;
    const legs = id && pair ? { id, ...pair } : undefined;
    const hasAccounts = accounts.filter((account) => !account.deletedAt).length >= 2;

    // The occurrence being executed, while it is pending, with what its month
    // resolves it to.
    const occurrence = savingOccurrences.find(
        (candidate) => candidate.id === occurrenceId && candidate.status === "PENDING",
    );
    const saving = savings.find((candidate) => candidate.id === occurrence?.savingScheduleId);
    let executable: Executable | undefined;
    if (ready && occurrence && saving) {
        const month = occurrence.date.slice(0, 7);
        const resolved = savingsByMonth([month], {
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
        }).get(month);
        executable = {
            occurrence,
            saving,
            amount: resolved ? occurrenceAmount(occurrence, saving, resolved) : 0,
        };
    }

    // The statement being paid, while its card is active, and the one a
    // stored transfer pays.
    const statement = statements.find((candidate) => candidate.id === statementId);
    const card = accounts.find(
        (account) => account.id === statement?.accountId && !account.deletedAt,
    );
    let payable: Payable | undefined;
    if (ready && statement && card) {
        const today = timestampToDay(new Date().toISOString(), user.timezone);
        const figures = statementFigures(
            statement,
            card,
            statements,
            transactions,
            payments,
            pendingCuotas(statement, purchases, recurring, [...occurrences, ...cuotas]),
            user.timezone,
            today,
        );
        payable = { statement, card, remaining: figures.left };
    }

    // The purchases in installments whose cuota values are asked before
    // paying this statement, the first one with a cuota of theirs (RF13).
    const missing = payable
        ? purchasesMissingValues(payable.statement, payable.card, purchases, cuotas)
        : [];
    const paidId = payments.find((payment) => payment.id === id)?.statementId;
    const paid = statements.find((candidate) => candidate.id === paidId);

    // The week being set aside, or the cuotas, while its card is active and
    // has a set-aside account (decisions 126 and 128).
    const kept = statements.find((candidate) => candidate.id === keptId);
    const keptCard = accounts.find(
        (account) => account.id === kept?.accountId && !account.deletedAt,
    );
    const keeper = accounts.find(
        (account) => account.id === keptCard?.setAsideAccountId && !account.deletedAt,
    );
    let keepable: Keepable | undefined;
    if (ready && kept && keptCard && keeper) {
        const today = timestampToDay(new Date().toISOString(), user.timezone);
        const pending = pendingCuotas(kept, purchases, recurring, [...occurrences, ...cuotas]);
        const { movements } = statementFigures(
            kept,
            keptCard,
            statements,
            transactions,
            payments,
            pending,
            user.timezone,
            today,
        );
        const plan = setAsidePlan(
            kept,
            movements,
            {
                ids: cuotaIds(recurring, [...occurrences, ...cuotas]),
                pending,
            },
            setAsides,
            transactions,
            user.timezone,
        );
        const week =
            weekFrom === "cuotas"
                ? plan.cuotas
                : plan.weeks.find((candidate) => candidate.from === weekFrom);
        if (week) {
            const left = Math.max(week.spent - week.setAside, 0);
            keepable = { statement: kept, card: keptCard, keeper, week, left };
        }
    }

    // What a stored set-aside sets aside for, and the statement holding it.
    const storedSetAside = setAsides.find((transfer) => transfer.id === id);
    const keptFor = accounts.find((account) => account.id === storedSetAside?.setAsideCardId);
    const keptIn = statements.find(
        (candidate) =>
            candidate.accountId === storedSetAside?.setAsideCardId &&
            storedSetAside.setAsideFrom !== null &&
            candidate.startDate <= storedSetAside.setAsideFrom &&
            storedSetAside.setAsideFrom <= candidate.endDate,
    );

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader
                    title={
                        id
                            ? "Editar traspaso entre cuentas"
                            : occurrenceId
                              ? "Ahorrar"
                              : statementId
                                ? "Pagar facturación"
                                : keptId
                                  ? "Abonar"
                                  : "Nuevo movimiento"
                    }
                    back={
                        <BackLink
                            to={
                                saving
                                    ? `/ahorros/${saving.id}`
                                    : (statementId ?? keptId)
                                      ? `/facturaciones/${statementId ?? keptId ?? ""}`
                                      : backTo("/movimientos")
                            }
                        />
                    }
                />

                {!id && !occurrenceId && !statementId && !keptId && (
                    <MovementKind selected="transfer" />
                )}

                {!ready && <p className="text-sm text-muted">Cargando…</p>}

                {ready && id && !legs && (
                    <Alert tone="info">
                        Ese traspaso no existe o fue eliminado.{" "}
                        <Link
                            to={backTo("/movimientos")}
                            className="font-medium underline underline-offset-2"
                        >
                            Ver tus movimientos
                        </Link>
                    </Alert>
                )}

                {ready && !id && !hasAccounts && (
                    <Alert tone="info">
                        Para registrar un traspaso necesitas al menos dos cuentas bancarias.{" "}
                        <Link
                            to="/cuentas/nueva"
                            className="font-medium underline underline-offset-2"
                        >
                            Agregar una cuenta bancaria
                        </Link>
                    </Alert>
                )}

                {ready && occurrenceId && !executable && (
                    <Alert tone="info">
                        Esa instancia ya no está pendiente.{" "}
                        <Link to="/ahorros" className="font-medium underline underline-offset-2">
                            Ver tus ahorros
                        </Link>
                    </Alert>
                )}

                {executable && <ExecutableNotice executable={executable} />}

                {ready && statementId && !payable && (
                    <Alert tone="info">
                        Esa facturación no existe o su tarjeta fue eliminada.{" "}
                        <Link
                            to="/facturaciones"
                            className="font-medium underline underline-offset-2"
                        >
                            Ver tus facturaciones
                        </Link>
                    </Alert>
                )}

                {payable && (
                    <Alert tone="info">
                        Pago de la facturación del {dayToText(payable.statement.startDate)} al{" "}
                        {dayToText(payable.statement.endDate)} de{" "}
                        <strong>{payable.card.name}</strong>: faltan{" "}
                        {formatMoney(payable.remaining, payable.card.currency)}.
                    </Alert>
                )}

                {ready && keptId && !keepable && (
                    <Alert tone="info">
                        {kept && keptCard && !keeper
                            ? `${keptCard.name} no tiene cuenta de apartado. `
                            : "Esa semana no es de una facturación vigente. "}
                        <Link
                            to={
                                kept && keptCard && !keeper
                                    ? `/cuentas/${keptCard.id}`
                                    : "/facturaciones"
                            }
                            className="font-medium underline underline-offset-2"
                        >
                            {kept && keptCard && !keeper
                                ? "Editar la tarjeta"
                                : "Ver tus facturaciones"}
                        </Link>
                    </Alert>
                )}

                {keepable && (
                    <Alert tone="info">
                        {weekFrom === "cuotas"
                            ? "Abono de las cuotas de la facturación"
                            : "Abono de la semana"}{" "}
                        del {dayToText(keepable.week.from)} al {dayToText(keepable.week.to)} de{" "}
                        <strong>{keepable.card.name}</strong> en {keepable.keeper.name}: faltan{" "}
                        {formatMoney(keepable.left, keepable.card.currency)}.
                    </Alert>
                )}

                {legs && storedSetAside?.setAsideFrom && storedSetAside.setAsideTo && keptFor && (
                    <Alert tone="info">
                        Abono para{" "}
                        {keptIn ? (
                            <Link
                                to={`/facturaciones/${keptIn.id}`}
                                className="font-medium underline underline-offset-2"
                            >
                                {keptFor.name}
                            </Link>
                        ) : (
                            <strong>{keptFor.name}</strong>
                        )}{" "}
                        {isCuotaSetAside(storedSetAside) ? "por las cuotas" : "por lo gastado"} del{" "}
                        {dayToText(storedSetAside.setAsideFrom)} al{" "}
                        {dayToText(storedSetAside.setAsideTo)}.
                    </Alert>
                )}

                {legs && paid && (
                    <Alert tone="info">
                        Paga la{" "}
                        <Link
                            to={`/facturaciones/${paid.id}`}
                            className="font-medium underline underline-offset-2"
                        >
                            facturación del {dayToText(paid.startDate)} al {dayToText(paid.endDate)}
                        </Link>
                        . Si cambias la cuenta de destino, deja de pagarla.
                    </Alert>
                )}

                {missing.map((purchase) => (
                    <CuotaValues
                        key={purchase.id}
                        purchase={purchase}
                        cuotas={cuotasOf(purchase, cuotas)}
                    />
                ))}

                {ready &&
                    missing.length === 0 &&
                    (legs ??
                        (!id &&
                            hasAccounts &&
                            (!occurrenceId || executable) &&
                            (!statementId || payable) &&
                            (!keptId || keepable))) && (
                        <>
                            {/* Keyed so that moving between transfers starts a fresh form. */}
                            <TransferForm
                                key={
                                    legs?.id ??
                                    occurrenceId ??
                                    statementId ??
                                    (keptId ? `${keptId}:${weekFrom ?? ""}` : "new")
                                }
                                legs={legs}
                                executable={executable}
                                payable={payable}
                                keepable={keepable}
                                accounts={accounts}
                                types={types}
                                user={user}
                                lastRate={(currency) =>
                                    latestRate(
                                        transactions.flatMap((transaction) => transaction.items),
                                        currency,
                                    )
                                }
                            />
                            {legs && <DeleteTransfer legs={legs} />}
                        </>
                    )}
            </div>
        </div>
    );
}

/**
 * The values of a purchase's cuotas, asked before paying the first statement
 * with one of them (RF13): what each cuota pays off of the purchase follows
 * from all of them (decision 103). The known ones are shown, and the missing
 * ones have to be typed before the payment can go ahead.
 */
function CuotaValues({
    purchase,
    cuotas,
}: {
    purchase: InstallmentPurchase;
    cuotas: ScheduledOccurrence[];
}): JSX.Element {
    const setValues = useInstallments((s) => s.setValues);
    const [typed, setTyped] = useState<Record<number, string>>({});
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Stores every missing value, once all of them read as amounts.
     */
    async function save(): Promise<void> {
        setFailure(null);
        const values = new Map<number, number>();
        for (const cuota of cuotas) {
            if (!isEstimated(purchase, cuota)) continue;
            const number = cuotaNumber(purchase, cuota);
            const parsed = parseAmount(typed[number] ?? "", purchase.currency);
            if ("error" in parsed || parsed.value <= 0) {
                setFailure(`Falta el valor de la cuota ${String(number)}`);
                return;
            }
            values.set(number, parsed.value);
        }
        try {
            await setValues(purchase.id, values);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
    }

    return (
        <Card
            title={`Valores de las cuotas de ${purchase.name}`}
            description="Esta facturación trae su primera cuota. Para saber cuánto cupo libera cada una, indica lo que vale cada cuota, con intereses, como la cobra el banco."
        >
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {cuotas.map((cuota) => {
                    const number = cuotaNumber(purchase, cuota);
                    return isEstimated(purchase, cuota) ? (
                        <Field key={cuota.id} label={`Cuota ${String(number)}`}>
                            <AmountInput
                                value={typed[number] ?? ""}
                                currency={purchase.currency}
                                onChange={(event) => {
                                    setTyped({ ...typed, [number]: event.target.value });
                                }}
                            />
                        </Field>
                    ) : (
                        <div key={cuota.id} className="text-sm">
                            <p className="text-muted">Cuota {number}</p>
                            <p className="font-medium text-ink tabular-nums">
                                {formatMoney(cuota.amount, purchase.currency)}
                            </p>
                        </div>
                    );
                })}
            </div>
            {failure && (
                <div className="mt-3">
                    <Alert>{failure}</Alert>
                </div>
            )}
            <div className="mt-3">
                <Button onClick={() => void save()}>Guardar valores</Button>
            </div>
        </Card>
    );
}

/**
 * Which occurrence of which saving is being executed, and what it comes to.
 * One that comes to nothing is better skipped than executed, and the notice
 * offers that.
 */
function ExecutableNotice({ executable }: { executable: Executable }): JSX.Element {
    const leave = useLeave();
    const skip = useSavings((s) => s.skip);
    const [failure, setFailure] = useState<string | null>(null);
    const { occurrence, saving, amount } = executable;

    /**
     * Skips the occurrence and goes back to its saving.
     */
    async function skipIt(): Promise<void> {
        setFailure(null);
        try {
            await skip(occurrence.id);
            await leave.back(`/ahorros/${saving.id}`);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo omitir");
        }
    }

    return (
        <Alert tone="info">
            <span className="block">
                Ahorro de la instancia del {dayToText(occurrence.scheduledDate)} de{" "}
                <strong>{saving.name}</strong>
                {saving.amountMode === "FIXED"
                    ? "."
                    : `: ${SAVING_MODE_LABELS[saving.amountMode].toLowerCase()}, ${formatMoney(amount, saving.currency)} ahora. ${describeFunding(saving.amountMode, occurrence.date.slice(0, 7))}.`}
            </span>
            {amount === 0 && (
                <span className="mt-2 block">
                    No queda nada que ahorrar.{" "}
                    <button
                        type="button"
                        className="font-medium underline underline-offset-2"
                        onClick={() => void skipIt()}
                    >
                        Omitir esta instancia
                    </button>
                </span>
            )}
            {failure && <span className="mt-2 block text-danger">{failure}</span>}
        </Alert>
    );
}

/**
 * The transfer's properties: where the money leaves from and where it goes,
 * how much, and when. What arrives is asked apart only across currencies, and
 * the origin's rate to the base currency, which starts from the last one used
 * for it (RF11), only when neither side is in the base currency.
 */
function TransferForm({
    legs,
    executable,
    payable,
    keepable,
    accounts,
    types,
    user,
    lastRate,
}: {
    legs: Legs | undefined;
    executable: Executable | undefined;
    payable: Payable | undefined;
    keepable: Keepable | undefined;
    accounts: Account[];
    types: TransactionType[];
    user: User;
    lastRate: (currency: string) => number | null;
}): JSX.Element {
    const leave = useLeave();
    const create = useTransactions((s) => s.createTransfer);
    const update = useTransactions((s) => s.updateTransfer);
    const execute = useSavings((s) => s.execute);
    const loadStatements = useStatements((s) => s.load);
    const [failure, setFailure] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        control,
        getValues,
        setValue,
        formState: { errors, isSubmitting, isSubmitSuccessful },
    } = useForm<TransferFormValues, unknown, TransferValues>({
        resolver: zodResolver(transferSchema),
        defaultValues: toFormValues(
            legs,
            executable,
            payable,
            keepable,
            accounts,
            types,
            user,
            lastRate,
        ),
    });
    const busy = isSaving(isSubmitting, isSubmitSuccessful, failure);
    const [fromCurrency, toCurrency] = useWatch({
        control,
        name: ["fromCurrency", "toCurrency"],
    });

    // Transfer categories, plus the one the transfer already has if it no
    // longer is, so an unrelated edit does not change it.
    const current = legs?.from.items[0].typeId;
    const selectable = selectableTypes(types);
    const typeOptions = types.filter(
        (type) => type.id === current || (type.kind === "TRANSFER" && selectable.includes(type)),
    );

    /**
     * Follows a new account on one side: its currency becomes that side's, and
     * the amount typed for it is rewritten in it. A new origin, or a rate not
     * typed yet, starts from the last one used for the origin's currency.
     */
    function changeAccount(side: "from" | "to", accountId: string): void {
        const account = accounts.find((candidate) => candidate.id === accountId);
        if (!account) return;
        const field = side === "from" ? "amount" : "received";
        setValue(side === "from" ? "fromCurrency" : "toCurrency", account.currency);
        setValue(field, formatAmountInput(getValues(field), account.currency, false));

        const origin = side === "from" ? account.currency : getValues("fromCurrency");
        if (origin !== user.baseCurrency && (side === "from" || getValues("baseRate") === "")) {
            const rate = lastRate(origin);
            setValue("baseRate", rate === null ? "" : formatRate(rate));
        }
    }

    /**
     * Stores the transfer and leaves the form. An unchanged day keeps
     * the stored instant, so editing the name does not move it within the day.
     */
    async function onSubmit(values: TransferValues): Promise<void> {
        setFailure(null);
        const stored = legs?.from.timestamp;
        const timestamp =
            stored && values.day === timestampToDay(stored, user.timezone)
                ? stored
                : dayToTimestamp(values.day, user.timezone);
        const input = { ...values, timestamp };
        try {
            if (executable) {
                // Back to the saving, where the next one to execute is.
                await execute(executable.occurrence.id, input);
                await leave.back(`/ahorros/${executable.saving.id}`);
                return;
            }
            if (payable) {
                // Back to the statement, which shows what is left of it.
                await create({ ...input, statementId: payable.statement.id });
                await loadStatements();
                await leave.back(`/facturaciones/${payable.statement.id}`);
                return;
            }
            if (keepable) {
                // Back to the statement, whose week now shows it.
                const { card, week } = keepable;
                await create({
                    ...input,
                    setAside: { cardId: card.id, from: week.from, to: week.to },
                });
                await loadStatements();
                await leave.back(`/facturaciones/${keepable.statement.id}`);
                return;
            }
            if (legs) await update(legs.id, input);
            else await create(input);
            await loadStatements();

            // An edited one goes back to where it was opened from.
            const from = origin()?.pathname ?? "/movimientos";
            if (legs && from !== "/movimientos") {
                await leave.back(backTo("/movimientos"));
                return;
            }

            // To the list as the user left it, on the month it landed in,
            // which may not be the current one.
            const search = rememberedSearch("/movimientos");
            search.set("mes", values.day.slice(0, 7));
            await leave.to(backTo("/movimientos", search));
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
    }

    const crossCurrency = fromCurrency !== toCurrency;

    return (
        <Card title="Datos del traspaso">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Nombre" error={errors.name?.message}>
                    <Input {...register("name")} maxLength={80} />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Fecha" error={errors.day?.message}>
                        <DateInput
                            {...register("day")}
                            onPick={(text) => {
                                setValue("day", text, { shouldValidate: true });
                            }}
                        />
                    </Field>

                    <Field label="Categoría" error={errors.typeId?.message}>
                        <Select {...register("typeId")}>
                            <option value="">Elige una categoría</option>
                            {typeOptions.map((type) => (
                                <option key={type.id} value={type.id}>
                                    {type.icon} {typeLabel(type, types)}
                                    {type.deletedAt ? " (eliminada)" : ""}
                                </option>
                            ))}
                        </Select>
                    </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Desde" error={errors.fromAccountId?.message}>
                        <AccountSelect
                            register={register("fromAccountId", {
                                onChange: (event: { target: { value: string } }) => {
                                    changeAccount("from", event.target.value);
                                },
                            })}
                            accounts={accounts}
                            stored={legs ? legs.from.accountId : undefined}
                        />
                    </Field>

                    <Field label="Hacia" error={errors.toAccountId?.message}>
                        <AccountSelect
                            register={register("toAccountId", {
                                onChange: (event: { target: { value: string } }) => {
                                    changeAccount("to", event.target.value);
                                },
                            })}
                            accounts={accounts}
                            stored={legs ? legs.to.accountId : undefined}
                        />
                    </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label={`${crossCurrency ? "Sale" : "Monto"} (${fromCurrency})`}
                        error={errors.amount?.message}
                    >
                        <AmountInput
                            {...register("amount")}
                            currency={fromCurrency}
                            placeholder="0"
                        />
                    </Field>

                    {crossCurrency && (
                        <Field label={`Llega (${toCurrency})`} error={errors.received?.message}>
                            <AmountInput
                                {...register("received")}
                                currency={toCurrency}
                                placeholder="0"
                            />
                        </Field>
                    )}
                </div>

                {fromCurrency !== user.baseCurrency && toCurrency !== user.baseCurrency && (
                    <Field
                        label="Tipo de cambio"
                        error={errors.baseRate?.message}
                        hint={`Cuántos ${user.baseCurrency} vale 1 ${fromCurrency}.`}
                    >
                        <Input {...register("baseRate")} inputMode="decimal" autoComplete="off" />
                    </Field>
                )}

                {failure && <Alert>{failure}</Alert>}

                <SaveBar>
                    <Button type="submit" disabled={busy}>
                        {busy
                            ? "Guardando…"
                            : legs
                              ? "Guardar cambios"
                              : executable
                                ? "Ahorrar"
                                : payable
                                  ? "Pagar"
                                  : keepable
                                    ? "Abonar"
                                    : "Registrar traspaso"}
                    </Button>
                </SaveBar>
            </form>
        </Card>
    );
}

/**
 * The accounts one side can take: the active ones, plus the one the transfer
 * already has on that side if it was deleted since. `stored` is null for a
 * side whose account was purged, and undefined for a new transfer.
 */
function AccountSelect({
    register,
    accounts,
    stored,
}: {
    register: ReturnType<
        ReturnType<typeof useForm<TransferFormValues, unknown, TransferValues>>["register"]
    >;
    accounts: Account[];
    stored: string | null | undefined;
}): JSX.Element {
    const options = accounts.filter((account) => !account.deletedAt || account.id === stored);

    return (
        <Select {...register}>
            {stored === null && <option value="">Sin cuenta (purgada)</option>}
            {options.map((account) => (
                <option key={account.id} value={account.id}>
                    {account.name}
                    {account.deletedAt ? " (eliminada)" : ""}
                </option>
            ))}
        </Select>
    );
}

/**
 * The form's starting text: the transfer as its legs store it; what a saving
 * being executed plans, between its accounts while they are active, on the
 * occurrence's day, in the Ahorro category; a statement's payment, for today
 * from the card's set-aside account, or its paying one, or another active
 * debit one, for what is left of it; a week's set-aside, for today from the
 * card's paying account, or another active debit one, into its set-aside
 * account for what is left of the week; or a blank one for today from the
 * first active account to the second, in the Traspaso category. A new rate
 * starts from the last one used for the origin's currency.
 */
function toFormValues(
    legs: Legs | undefined,
    executable: Executable | undefined,
    payable: Payable | undefined,
    keepable: Keepable | undefined,
    accounts: Account[],
    types: TransactionType[],
    user: User,
    lastRate: (currency: string) => number | null,
): TransferFormValues {
    /**
     * The origin's last rate, when neither side is in the base currency.
     */
    function suggestedRate(from: Account, to: Account): string {
        if (from.currency === user.baseCurrency || to.currency === user.baseCurrency) return "";
        const rate = lastRate(from.currency);
        return rate === null ? "" : formatRate(rate);
    }

    if (executable) {
        const { occurrence, saving, amount } = executable;
        const active = accounts.filter((account) => !account.deletedAt);
        const to = active.find((account) => account.id === saving.accountId) ?? active[1];
        const from =
            active.find((account) => account.id === saving.sourceAccountId) ??
            active.find((account) => account.id !== to.id) ??
            active[0];
        const category =
            types.find(
                (type) => type.name === "Ahorro" && type.kind === "TRANSFER" && !type.deletedAt,
            ) ?? types.find((type) => type.isSystem && type.kind === "TRANSFER");
        // What reaches the destination is what the saving planned; across
        // currencies, what leaves is for the user to say.
        const planned = amount > 0 ? amountToText(amount, to.currency) : "";
        return {
            name: saving.name,
            day: dayToText(occurrence.date),
            fromAccountId: from.id,
            toAccountId: to.id,
            fromCurrency: from.currency,
            toCurrency: to.currency,
            baseCurrency: user.baseCurrency,
            typeId: category?.id ?? "",
            amount: from.currency === to.currency ? planned : "",
            received: planned,
            baseRate: suggestedRate(from, to),
        };
    }

    const wildcard = types.find((type) => type.isSystem && type.kind === "TRANSFER");
    if (payable) {
        const { card, remaining } = payable;
        const active = accounts.filter((account) => !account.deletedAt && account.id !== card.id);
        const from =
            active.find((account) => account.id === card.setAsideAccountId) ??
            active.find((account) => account.id === card.paymentAccountId) ??
            active.find((account) => account.creditLimit === null) ??
            active[0];
        // What reaches the card is what is left; across currencies, what
        // leaves is for the user to say.
        const owed = remaining > 0 ? amountToText(remaining, card.currency) : "";
        return {
            name: `Pago ${card.name}`,
            day: dayToText(timestampToDay(new Date().toISOString(), user.timezone)),
            fromAccountId: from.id,
            toAccountId: card.id,
            fromCurrency: from.currency,
            toCurrency: card.currency,
            baseCurrency: user.baseCurrency,
            typeId: wildcard?.id ?? "",
            amount: from.currency === card.currency ? owed : "",
            received: owed,
            baseRate: suggestedRate(from, card),
        };
    }

    if (keepable) {
        const { card, keeper, left } = keepable;
        const active = accounts.filter(
            (account) => !account.deletedAt && account.id !== card.id && account.id !== keeper.id,
        );
        const from =
            active.find((account) => account.id === card.paymentAccountId) ??
            active.find((account) => account.creditLimit === null) ??
            active[0];
        // What reaches the set-aside account is what is left of the week.
        const owed = left > 0 ? amountToText(left, keeper.currency) : "";
        return {
            name: `Abono ${card.name}`,
            day: dayToText(timestampToDay(new Date().toISOString(), user.timezone)),
            fromAccountId: from.id,
            toAccountId: keeper.id,
            fromCurrency: from.currency,
            toCurrency: keeper.currency,
            baseCurrency: user.baseCurrency,
            typeId: wildcard?.id ?? "",
            amount: from.currency === keeper.currency ? owed : "",
            received: owed,
            baseRate: suggestedRate(from, keeper),
        };
    }

    if (!legs) {
        const [from, to] = accounts.filter((account) => !account.deletedAt);
        return {
            name: "Traspaso",
            day: dayToText(timestampToDay(new Date().toISOString(), user.timezone)),
            fromAccountId: from.id,
            toAccountId: to.id,
            fromCurrency: from.currency,
            toCurrency: to.currency,
            baseCurrency: user.baseCurrency,
            typeId: wildcard?.id ?? "",
            amount: "",
            received: "",
            baseRate: suggestedRate(from, to),
        };
    }

    const [sent] = legs.from.items;
    const [arrived] = legs.to.items;
    return {
        name: legs.from.name,
        day: dayToText(timestampToDay(legs.from.timestamp, user.timezone)),
        fromAccountId: legs.from.accountId ?? "",
        toAccountId: legs.to.accountId ?? "",
        fromCurrency: sent.currency,
        toCurrency: arrived.currency,
        baseCurrency: user.baseCurrency,
        typeId: sent.typeId,
        amount: amountToText(-sent.amount, sent.currency),
        received: amountToText(arrived.amount, arrived.currency),
        baseRate: formatRate(sent.exchangeRate),
    };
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
 * Deletion of the whole transfer, behind a confirmation: neither leg can be
 * deleted alone, and a deleted transfer cannot be restored.
 */
function DeleteTransfer({ legs }: { legs: Legs }): JSX.Element {
    const leave = useLeave();
    const remove = useTransactions((s) => s.removeTransfer);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the transfer and goes back to where it was opened from.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(legs.id);
            await leave.back(backTo("/movimientos"));
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo eliminar");
        }
    }

    return (
        <Card
            title="Eliminar traspaso"
            description="Se eliminan sus dos movimientos y el dinero vuelve a la cuenta de origen."
        >
            {confirming ? (
                <div className="space-y-3">
                    <p className="text-sm text-ink-soft">
                        ¿Eliminar <strong>{legs.from.name}</strong>? No se puede deshacer.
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
                    Eliminar traspaso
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
