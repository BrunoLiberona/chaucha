import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useForm, useWatch, type Control } from "react-hook-form";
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
import { SplitsFieldset, type SplitsForm } from "../components/splits";
import { dayToText, parseDay } from "../lib/dates";
import {
    INSTALLMENT_RELEASE_LABELS,
    cuotaClosing,
    cuotaMonth,
    cuotaNumber,
    cuotasOf,
    defaultCuotaValues,
    isEstimated,
    purchaseFigures,
    statementClosingIn,
} from "../lib/installments";
import { amountToText, formatMoney, parseAmount } from "../lib/money";
import { addMonths } from "../lib/recurrence";
import {
    installmentSchema,
    type InstallmentFormValues,
    type InstallmentValues,
} from "../lib/schemas";
import { BACK } from "../lib/scroll";
import { closingDate } from "../lib/statements";
import { timestampToDay } from "../lib/transactions";
import { selectableTypes, typeLabel } from "../lib/transactionTypes";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useHoldings, useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    Contact,
    CreditStatement,
    InstallmentPurchase,
    RecurringSplit,
    ScheduledOccurrence,
    TransactionType,
    User,
    YearMonth,
} from "../types";

/**
 * RF13: registering a purchase in installments (`/cuotas/nueva`), or seeing,
 * editing and deleting one (`/cuotas/:id`), with each of its cuotas: which
 * statement bills it, what it is worth, and whether it was confirmed.
 */
export default function InstallmentEditor(): JSX.Element | null {
    const { id } = useParams();
    const user = useSession((s) => s.user);
    const status = useInstallments((s) => s.status);
    const purchases = useInstallments((s) => s.purchases);
    const cuotas = useInstallments((s) => s.cuotas);
    const splits = useInstallments((s) => s.splits);
    const load = useInstallments((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);
    const contactsStatus = useContacts((s) => s.status);
    const contacts = useContacts((s) => s.contacts);
    const loadContacts = useContacts((s) => s.load);
    const statementsStatus = useStatements((s) => s.status);
    const statements = useStatements((s) => s.statements);
    const loadStatements = useStatements((s) => s.load);
    const transactionsStatus = useTransactions((s) => s.status);
    const loadTransactions = useTransactions((s) => s.load);
    const recurringStatus = useRecurring((s) => s.status);
    const loadRecurring = useRecurring((s) => s.load);

    // The cards' statements say where each cuota is billed, and with the
    // transactions, whether it was paid; the people are for the splits.
    useEffect(() => {
        void load();
        void loadAccounts();
        void loadTypes();
        void loadContacts();
        void loadStatements();
        void loadTransactions();
        void loadRecurring();
    }, [
        load,
        loadAccounts,
        loadTypes,
        loadContacts,
        loadStatements,
        loadTransactions,
        loadRecurring,
    ]);

    if (!user) return null;

    const ready = [
        status,
        accountsStatus,
        typesStatus,
        contactsStatus,
        statementsStatus,
        transactionsStatus,
        recurringStatus,
    ].every((s) => s === "ready");
    const purchase = purchases.find((candidate) => candidate.id === id);
    const cards = accounts.filter(
        (account) =>
            account.type === "CREDIT_CARD" &&
            account.currency === user.baseCurrency &&
            (!account.deletedAt || account.id === purchase?.accountId),
    );
    const ownCuotas = purchase ? cuotasOf(purchase, cuotas) : [];

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">
                        {id ? "Compra en cuotas" : "Nueva compra en cuotas"}
                    </h1>
                    <Link
                        to="/cuotas"
                        state={BACK}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                {!ready && <p className="text-sm text-slate-500">Cargando…</p>}

                {ready && id && !purchase && (
                    <Alert tone="info">
                        Esa compra no existe o fue eliminada.{" "}
                        <Link to="/cuotas" className="font-medium underline underline-offset-2">
                            Ver tus compras en cuotas
                        </Link>
                    </Alert>
                )}

                {ready && !id && cards.length === 0 && (
                    <Alert tone="info">
                        Para registrar una compra en cuotas necesitas una tarjeta de crédito en{" "}
                        {user.baseCurrency}.{" "}
                        <Link
                            to="/cuentas/nueva"
                            className="font-medium underline underline-offset-2"
                        >
                            Registrar una tarjeta
                        </Link>
                    </Alert>
                )}

                {ready && (purchase ?? (!id && cards.length > 0)) && (
                    <>
                        {purchase && (
                            <CuotasCard
                                purchase={purchase}
                                cuotas={ownCuotas}
                                card={accounts.find((account) => account.id === purchase.accountId)}
                                statements={statements}
                            />
                        )}
                        {/* Keyed so that moving between purchases starts a fresh form. */}
                        <InstallmentForm
                            key={purchase?.id ?? "new"}
                            purchase={purchase}
                            cuotas={ownCuotas}
                            cards={cards}
                            types={types}
                            contacts={contacts}
                            splits={splits.filter(
                                (split) => split.installmentPurchaseId === purchase?.id,
                            )}
                            statements={statements}
                            user={user}
                        />
                        {purchase && <DeleteInstallment purchase={purchase} />}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * Where a purchase stands, and each of its cuotas: the statement that bills
 * it, its value, an estimate while unknown (decision 99), and whether it was
 * billed before the purchase was registered, confirmed, waiting in an open
 * or closed statement to be confirmed, or still to come.
 */
function CuotasCard({
    purchase,
    cuotas,
    card,
    statements,
}: {
    purchase: InstallmentPurchase;
    cuotas: ScheduledOccurrence[];
    card: Account | undefined;
    statements: CreditStatement[];
}): JSX.Element {
    const holdings = useHoldings();
    const transactions = useTransactions((s) => s.transactions);
    const release = card?.installmentRelease ?? "GRADUAL";
    const figures = purchaseFigures(purchase, cuotas, release, holdings.settled);
    const money = (amount: number): string => formatMoney(amount, purchase.currency);

    return (
        <Card
            title={purchase.name}
            description={`${card?.name ?? "Sin tarjeta"} · ${INSTALLMENT_RELEASE_LABELS[release].toLowerCase()}. Cada cuota se cobra en la facturación de la tarjeta; lo que pagas desde otra cuenta es la facturación.`}
        >
            <dl className="grid grid-cols-2 gap-3 text-sm">
                {(
                    [
                        ["Monto de la compra", money(purchase.amount)],
                        ["Toma del cupo", money(figures.held)],
                        [
                            `Cobrado (${String(figures.billed)} de ${String(purchase.installments)})`,
                            money(figures.paid),
                        ],
                        [figures.estimated ? "Falta (estimado)" : "Falta", money(figures.left)],
                    ] as const
                ).map(([label, value]) => (
                    <div key={label}>
                        <dt className="text-slate-500">{label}</dt>
                        <dd className="font-medium text-slate-900 tabular-nums">{value}</dd>
                    </div>
                ))}
            </dl>

            <ul className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
                {cuotas.map((cuota) => {
                    const month = cuota.scheduledDate.slice(0, 7);
                    const statement = statementClosingIn(purchase.accountId, month, statements);
                    const closing = card ? cuotaClosing(card, month, statements) : cuota.date;
                    const confirmation = transactions.find(
                        (transaction) =>
                            transaction.scheduledOccurrenceId === cuota.id &&
                            !transaction.deletedAt,
                    );
                    return (
                        <li
                            key={cuota.id}
                            className="flex items-center justify-between gap-4 py-2 text-sm"
                        >
                            <span className="min-w-0">
                                <span className="block text-slate-900">
                                    Cuota {cuotaNumber(purchase, cuota)}
                                    <span className="ml-2 text-slate-500">
                                        facturación del {dayToText(closing)}
                                        {cuota.date !== closing &&
                                            `, se paga el ${dayToText(cuota.date)}`}
                                    </span>
                                </span>
                                <span className="block text-xs text-slate-500">
                                    {cuota.status === "SKIPPED"
                                        ? "Cobrada antes de registrarla"
                                        : cuota.status === "PAID"
                                          ? "Confirmada"
                                          : statement
                                            ? "Por confirmar"
                                            : "Por cobrar"}
                                </span>
                            </span>
                            <span className="flex shrink-0 items-center gap-3">
                                <span className="text-slate-900 tabular-nums">
                                    {money(cuota.amount)}
                                    {isEstimated(purchase, cuota) && (
                                        <span className="ml-1 text-xs text-slate-500">
                                            estimado
                                        </span>
                                    )}
                                </span>
                                {cuota.status === "PENDING" && statement && (
                                    <Link
                                        to={`/movimientos/nueva?instancia=${cuota.id}`}
                                        className="font-medium text-slate-600 underline hover:text-slate-900"
                                    >
                                        Confirmar
                                    </Link>
                                )}
                                {confirmation && (
                                    <Link
                                        to={`/movimientos/${confirmation.id}`}
                                        className="font-medium text-slate-600 underline hover:text-slate-900"
                                    >
                                        Ver
                                    </Link>
                                )}
                            </span>
                        </li>
                    );
                })}
            </ul>
        </Card>
    );
}

/**
 * The purchase's properties. The statement of the next cuota to bill is
 * chosen among the card's, the open one and a few still to come; the first
 * cuota's follows from it and the cuotas billed before (decision 102). Only
 * cards in the base currency hold purchases in installments.
 *
 * The value of the cuota may stay empty while unknown, or be typed cuota by
 * cuota when they differ; editing a purchase leaves alone what was confirmed.
 */
function InstallmentForm({
    purchase,
    cuotas,
    cards,
    types,
    contacts,
    splits,
    statements,
    user,
}: {
    purchase: InstallmentPurchase | undefined;
    cuotas: ScheduledOccurrence[];
    cards: Account[];
    types: TransactionType[];
    contacts: Contact[];
    splits: RecurringSplit[];
    statements: CreditStatement[];
    user: User;
}): JSX.Element {
    const navigate = useNavigate();
    const create = useInstallments((s) => s.create);
    const update = useInstallments((s) => s.update);
    const [failure, setFailure] = useState<string | null>(null);
    const today = timestampToDay(new Date().toISOString(), user.timezone);

    const {
        register,
        handleSubmit,
        control,
        getValues,
        setValue,
        getFieldState,
        formState: { errors, isSubmitting },
    } = useForm<InstallmentFormValues, unknown, InstallmentValues>({
        resolver: zodResolver(installmentSchema),
        defaultValues: toFormValues(purchase, cuotas, splits, cards, statements, user, today),
    });
    const [accountId, purchaseDate, installments, prior, unequal, cuotaAmount, amount, nextMonth] =
        useWatch({
            control,
            name: [
                "accountId",
                "purchaseDate",
                "installments",
                "priorInstallments",
                "unequal",
                "cuotaAmount",
                "amount",
                "nextMonth",
            ],
        });
    const card = cards.find((candidate) => candidate.id === accountId);
    const confirmed = cuotas.some((cuota) => cuota.status === "PAID");
    const count = Math.min(99, Math.max(0, Number.parseInt(installments, 10) || 0));
    const priorCount = Math.max(0, Number.parseInt(prior, 10) || 0);

    // Expense leaves, plus the purchase's own if it no longer is one.
    const selectable = selectableTypes(types).filter((type) => type.kind === "EXPENSE");
    const own = types.find((type) => type.id === purchase?.typeId);
    const typeOptions = own && !selectable.includes(own) ? [...selectable, own] : selectable;

    // The statements the next cuota can be billed in.
    const day = parseDay(purchaseDate);
    const bought = "value" in day ? day.value : today;
    const months = card ? billingMonths(card, bought, today, statements) : [];
    if (nextMonth !== "" && !months.includes(nextMonth)) months.unshift(nextMonth);

    /**
     * Proposes again the statement of the next cuota for what changed, until
     * the user picks one.
     */
    function suggest(): void {
        if (getFieldState("nextMonth").isDirty) return;
        const values = getValues();
        const chosen = cards.find((candidate) => candidate.id === values.accountId);
        const parsed = parseDay(values.purchaseDate);
        if (!chosen) return;
        setValue(
            "nextMonth",
            suggestedMonth(
                chosen,
                "value" in parsed ? parsed.value : today,
                Number.parseInt(values.priorInstallments, 10) > 0,
                today,
                statements,
            ),
        );
    }

    /**
     * Stores the purchase and goes back to the list.
     */
    async function onSubmit({ keepAvailable, ...values }: InstallmentValues): Promise<void> {
        setFailure(null);
        try {
            if (purchase) {
                await update(purchase.id, values);
                await navigate(`/cuotas/${purchase.id}`);
            } else {
                // Asked only of a purchase made before the card was registered.
                const chosen = cards.find((candidate) => candidate.id === values.accountId);
                const registered = chosen ? timestampToDay(chosen.createdAt, user.timezone) : "";
                await create({
                    ...values,
                    keepAvailable: keepAvailable && values.purchaseDate < registered,
                });
                await navigate("/cuotas");
            }
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
    }

    // What each cuota is worth for the user's own part: its value, or the
    // estimate.
    const total = parseAmount(amount, user.baseCurrency);
    const shareBase =
        !unequal && cuotaAmount.trim() !== ""
            ? cuotaAmount
            : "value" in total && count > 0
              ? amountToText(
                    defaultCuotaValues({
                        amount: total.value,
                        installments: count,
                        cuotaAmount: null,
                        currency: user.baseCurrency,
                    })[0],
                    user.baseCurrency,
                )
              : "";
    const registeredDay = card ? timestampToDay(card.createdAt, user.timezone) : today;

    return (
        <Card title={purchase ? "Editar compra" : "Datos de la compra"}>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Nombre" error={errors.name?.message}>
                    <Input
                        {...register("name")}
                        maxLength={80}
                        placeholder="Notebook, refrigerador…"
                    />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Tarjeta"
                        error={errors.accountId?.message}
                        hint={confirmed ? "Ya hay cuotas confirmadas en ella." : undefined}
                    >
                        <Select {...register("accountId", { onChange: suggest })}>
                            {cards
                                .filter((option) => !confirmed || option.id === purchase?.accountId)
                                .map((option) => (
                                    <option key={option.id} value={option.id}>
                                        {option.name}
                                        {option.deletedAt ? " (eliminada)" : ""}
                                    </option>
                                ))}
                        </Select>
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

                {card?.statementClosingDay === null && (
                    <Alert tone="info">
                        {card.name} no tiene día de facturación, y sin él no hay dónde cobrar las
                        cuotas.{" "}
                        <Link
                            to={`/cuentas/${card.id}`}
                            className="font-medium underline underline-offset-2"
                        >
                            Indicarlo
                        </Link>
                    </Alert>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Fecha de compra" error={errors.purchaseDate?.message}>
                        <DateInput
                            {...register("purchaseDate", { onChange: suggest })}
                            onPick={(text) => {
                                setValue("purchaseDate", text, { shouldValidate: true });
                                suggest();
                            }}
                        />
                    </Field>

                    <Field
                        label="Monto de la compra"
                        error={errors.amount?.message}
                        hint="Lo que descuenta del cupo, sin intereses."
                    >
                        <AmountInput {...register("amount")} currency={user.baseCurrency} />
                    </Field>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Número de cuotas" error={errors.installments?.message}>
                        <Input {...register("installments")} inputMode="numeric" maxLength={2} />
                    </Field>

                    <Field
                        label="Cuotas ya cobradas"
                        error={errors.priorInstallments?.message}
                        hint="Las que el banco facturó antes de registrarla aquí."
                    >
                        <Input
                            {...register("priorInstallments", { onChange: suggest })}
                            inputMode="numeric"
                            maxLength={2}
                        />
                    </Field>
                </div>

                <Field
                    label={
                        priorCount > 0
                            ? `Cuota ${String(priorCount + 1)} se cobra en`
                            : "Primera cuota se cobra en"
                    }
                    error={errors.nextMonth?.message}
                >
                    <Select {...register("nextMonth")}>
                        {card &&
                            months
                                .filter((month) => !confirmed || month === nextMonth)
                                .map((month) => (
                                    <option key={month} value={month}>
                                        Facturación que cierra el{" "}
                                        {dayToText(cuotaClosing(card, month, statements))}
                                    </option>
                                ))}
                    </Select>
                </Field>

                <label className="flex items-start gap-3">
                    <input
                        {...register("unequal")}
                        type="checkbox"
                        className="mt-0.5 size-4 accent-slate-900"
                    />
                    <span className="text-sm text-slate-700">Las cuotas no son de igual valor</span>
                </label>

                {unequal ? (
                    <fieldset className="space-y-2">
                        <legend className="mb-1.5 text-sm font-medium text-slate-700">
                            Valor de cada cuota
                        </legend>
                        <p className="text-sm text-slate-600">
                            Con intereses, como las cobra el banco. Deja vacías las que aún no
                            conoces.
                        </p>
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                            {Array.from({ length: count }, (_, index) => (
                                <Field
                                    key={index}
                                    label={`Cuota ${String(index + 1)}${index < priorCount ? " (cobrada)" : ""}`}
                                    error={errors.values?.[index]?.message}
                                >
                                    <AmountInput
                                        {...register(
                                            `values.${String(index)}` as `values.${number}`,
                                        )}
                                        currency={user.baseCurrency}
                                    />
                                </Field>
                            ))}
                        </div>
                    </fieldset>
                ) : (
                    <Field
                        label="Valor de la cuota"
                        error={errors.cuotaAmount?.message}
                        hint="Con intereses. Si aún no lo sabes, déjalo vacío: cada cuota cuenta como el monto dividido por las cuotas, estimado."
                    >
                        <AmountInput {...register("cuotaAmount")} currency={user.baseCurrency} />
                    </Field>
                )}

                {!purchase && card && bought < registeredDay && (
                    <label className="flex items-start gap-3">
                        <input
                            {...register("keepAvailable")}
                            type="checkbox"
                            className="mt-0.5 size-4 accent-slate-900"
                        />
                        <span>
                            <span className="block text-sm font-medium text-slate-700">
                                El disponible que registré de {card.name} ya la descontaba
                            </span>
                            <span className="block text-xs text-slate-500">
                                La compra es anterior al registro de la tarjeta. Márcalo solo si el
                                disponible que escribiste entonces ya la descontaba: así no cambia.
                                Si no, la compra lo toma como cualquier otra.
                            </span>
                        </span>
                    </label>
                )}

                <SplitsFieldset
                    control={control as unknown as Control<SplitsForm>}
                    errors={errors}
                    contacts={contacts}
                    splits={splits}
                    currency={user.baseCurrency}
                    amount={shareBase}
                    description="La parte de cada cuota que es de otra persona. Solo tu parte cuenta en el presupuesto."
                />

                {failure && <Alert>{failure}</Alert>}

                <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting
                        ? "Guardando…"
                        : purchase
                          ? "Guardar cambios"
                          : "Registrar compra"}
                </Button>
            </form>
        </Card>
    );
}

/**
 * The month a statement of the card holding `day` closes in: the live one
 * whose period holds it, or the one the closing day proposes.
 */
function holdingMonth(card: Account, day: string, statements: CreditStatement[]): YearMonth {
    const held = statements.find(
        (statement) =>
            statement.accountId === card.id &&
            statement.startDate <= day &&
            day <= statement.endDate,
    );
    if (held) return held.endDate.slice(0, 7);
    const month = day.slice(0, 7);
    return closingDate(month, card.statementClosingDay ?? 31) >= day
        ? month
        : addMonths(`${month}-01`, 1).slice(0, 7);
}

/**
 * Where the next cuota of a purchase is billed unless the user says
 * otherwise: in the statement after the one holding the purchase, as banks
 * usually do, or in the open one for a purchase already being billed.
 */
function suggestedMonth(
    card: Account,
    bought: string,
    started: boolean,
    today: string,
    statements: CreditStatement[],
): YearMonth {
    if (started) return holdingMonth(card, today, statements);
    return cuotaMonth(holdingMonth(card, bought, statements), 2);
}

/**
 * The statements a cuota can be billed in, by the month they close in: from
 * the one holding the purchase to three after the one open today.
 */
function billingMonths(
    card: Account,
    bought: string,
    today: string,
    statements: CreditStatement[],
): YearMonth[] {
    const first = holdingMonth(card, bought < today ? bought : today, statements);
    const last = cuotaMonth(holdingMonth(card, today, statements), 4);
    const months: YearMonth[] = [];
    for (let month = first; month <= last; month = cuotaMonth(month, 2)) months.push(month);
    return months;
}

/**
 * The form's starting text: the purchase as stored, its cuotas typed one by
 * one when their values were, or a blank one bought today on the first card.
 */
function toFormValues(
    purchase: InstallmentPurchase | undefined,
    cuotas: ScheduledOccurrence[],
    splits: RecurringSplit[],
    cards: Account[],
    statements: CreditStatement[],
    user: User,
    today: string,
): InstallmentFormValues {
    if (!purchase) {
        const card = cards.find((candidate) => !candidate.deletedAt);
        return {
            name: "",
            accountId: card?.id ?? "",
            typeId: "",
            currency: user.baseCurrency,
            purchaseDate: dayToText(today),
            amount: "",
            installments: "",
            priorInstallments: "0",
            nextMonth: card ? suggestedMonth(card, today, false, today, statements) : "",
            cuotaAmount: "",
            unequal: false,
            values: [],
            keepAvailable: false,
            splits: [],
        };
    }

    // Typed one by one when any cuota has a value of its own.
    const unequal = cuotas.some((cuota) => cuota.edited);
    const values = Array.from({ length: purchase.installments }, (_, index) => {
        const cuota = cuotas.find((candidate) => cuotaNumber(purchase, candidate) === index + 1);
        if (!cuota || isEstimated(purchase, cuota)) return "";
        return amountToText(cuota.amount, purchase.currency);
    });
    return {
        name: purchase.name,
        accountId: purchase.accountId,
        typeId: purchase.typeId,
        currency: purchase.currency,
        purchaseDate: dayToText(purchase.purchaseDate),
        amount: amountToText(purchase.amount, purchase.currency),
        installments: String(purchase.installments),
        priorInstallments: String(purchase.priorInstallments),
        nextMonth: cuotaMonth(purchase.firstMonth, purchase.priorInstallments + 1),
        cuotaAmount:
            purchase.cuotaAmount === null
                ? ""
                : amountToText(purchase.cuotaAmount, purchase.currency),
        unequal,
        values,
        keepAvailable: false,
        splits: splits.map((split) => ({
            contactId: split.contactId,
            mode: split.mode,
            value:
                split.mode === "PERCENT"
                    ? String(split.value).replace(".", ",")
                    : amountToText(split.value, purchase.currency),
        })),
    };
}

/**
 * Deleting a purchase, behind a confirmation that says what it keeps.
 */
function DeleteInstallment({ purchase }: { purchase: InstallmentPurchase }): JSX.Element {
    const navigate = useNavigate();
    const remove = useInstallments((s) => s.remove);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the purchase and goes back to the list.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(purchase.id);
            await navigate("/cuotas");
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo eliminar");
        }
    }

    return (
        <Card
            title="Eliminar compra"
            description="Devuelve a la tarjeta el cupo que tomaba. Las cuotas ya confirmadas se conservan con sus transacciones."
        >
            {confirming ? (
                <div className="space-y-3">
                    <p className="text-sm text-slate-700">
                        ¿Eliminar <strong>{purchase.name}</strong>? No se puede deshacer.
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
                    Eliminar compra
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
