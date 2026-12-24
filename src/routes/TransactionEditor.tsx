import type { JSX } from "react";
import { useEffect, useState } from "react";
import {
    useFieldArray,
    useForm,
    useWatch,
    type Control,
    type FieldErrors,
    type UseFormSetValue,
} from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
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
import { COMMON_CURRENCIES } from "../lib/currencies";
import { dayToText, parseDay } from "../lib/dates";
import { paymentBlock, remaining } from "../lib/debts";
import { backTo, rememberedSearch } from "../lib/listSearch";
import {
    amountToText,
    formatAmountInput,
    formatMoney,
    parseAmount,
    parsePercent,
} from "../lib/money";
import { cuotaNumber, statementClosingIn } from "../lib/installments";
import { occurrenceShares } from "../lib/recurrence";
import {
    transactionSchema,
    type TransactionFormValues,
    type TransactionValues,
} from "../lib/schemas";
import { dayToTimestamp, hasBreakdown, latestRate, timestampToDay } from "../lib/transactions";
import { TYPE_KIND_LABELS, selectableTypes, typeLabel } from "../lib/transactionTypes";
import { origin, useLeave } from "../lib/visits";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    Contact,
    Debt,
    InstallmentPurchase,
    RecurringSplit,
    RecurringTransaction,
    ScheduledOccurrence,
    TransactionType,
    TypeKind,
    User,
} from "../types";
import { BackLink, PageHeader, Segmented, TrashIcon } from "../components/ui";
import { ContactSelect } from "../components/contactSelect";
import { MovementKind } from "../components/movementKind";
import { PendingMatches } from "../components/pendingMatches";
import type { MovementDraft } from "../lib/pendingMatches";

/**
 * An occurrence about to be paid, with its recurrence and splits (RF7), or a
 * cuota about to be confirmed, with its purchase in installments, its splits
 * and the statement it is billed in (RF13).
 */
interface Payable {
    occurrence: ScheduledOccurrence;
    recurring: Pick<RecurringTransaction, "id" | "accountId" | "typeId" | "name" | "currency">;
    splits: RecurringSplit[];
    purchase: InstallmentPurchase | null;
    statementId: string;
}

/**
 * What a new movement already said when the user chose to register it as the
 * payment of something pending instead (decision 162), as the link carries
 * it: the amount, the day as YYYY-MM-DD and the account.
 */
interface Carried {
    amount: string | null;
    day: string | null;
    accountId: string | null;
}

/**
 * RF4: registering a transaction (`/movimientos/nueva`), or editing and
 * deleting one (`/movimientos/:id`). Each item may be shared with people of
 * the circle, which makes debts owed to the user.
 *
 * RF7: paying an occurrence of a recurrence (`/movimientos/nueva?instancia=`)
 * starts from what it projected, its splits included, and the user can change
 * anything before saving. RF13: so does confirming a cuota of a purchase in
 * installments, on its card and in its statement.
 *
 * RF9: paying a debt (`/movimientos/nueva?deuda=`) starts from what is still
 * owed, in the debt's currency, from any account (RF11).
 *
 * Either one reached from a new movement that looked like it starts from the
 * amount, day and account that movement already had (decision 162).
 *
 * RF11: a transaction may be in a currency other than its account's, and then
 * says what reached the account. A rate to type starts from the last one used
 * for that currency.
 */
export default function TransactionEditor(): JSX.Element | null {
    const { id } = useParams();
    const [searchParams] = useSearchParams();
    const occurrenceId = id ? null : searchParams.get("instancia");
    const debtId = id ? null : searchParams.get("deuda");
    const carried: Carried = {
        amount: searchParams.get("monto"),
        day: searchParams.get("dia"),
        accountId: searchParams.get("cuenta"),
    };
    const user = useSession((s) => s.user);
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);
    const recurringStatus = useRecurring((s) => s.status);
    const recurringList = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const splits = useRecurring((s) => s.splits);
    const loadRecurring = useRecurring((s) => s.load);
    const installmentsStatus = useInstallments((s) => s.status);
    const purchases = useInstallments((s) => s.purchases);
    const cuotas = useInstallments((s) => s.cuotas);
    const installmentSplits = useInstallments((s) => s.splits);
    const loadInstallments = useInstallments((s) => s.load);
    const contactsStatus = useContacts((s) => s.status);
    const contacts = useContacts((s) => s.contacts);
    const loadContacts = useContacts((s) => s.load);
    const debtsStatus = useDebts((s) => s.status);
    const debts = useDebts((s) => s.debts);
    const loadDebts = useDebts((s) => s.load);
    const statementsStatus = useStatements((s) => s.status);
    const statements = useStatements((s) => s.statements);
    const loadStatements = useStatements((s) => s.load);

    // The recurrences and purchases in installments are read for the
    // occurrence being paid, or the one an existing transaction paid; the
    // people and debts for what its items share, and the debt it pays; the
    // statements for a card's.
    useEffect(() => {
        void loadTransactions();
        void loadAccounts();
        void loadTypes();
        void loadRecurring();
        void loadInstallments();
        void loadContacts();
        void loadDebts();
        void loadStatements();
    }, [
        loadTransactions,
        loadAccounts,
        loadTypes,
        loadRecurring,
        loadInstallments,
        loadContacts,
        loadDebts,
        loadStatements,
    ]);

    if (!user) return null;

    const ready = [
        transactionsStatus,
        accountsStatus,
        typesStatus,
        recurringStatus,
        installmentsStatus,
        contactsStatus,
        debtsStatus,
        statementsStatus,
    ].every((s) => s === "ready");
    const transaction = transactions.find((candidate) => candidate.id === id);
    const hasAccounts = accounts.some((account) => !account.deletedAt);

    // The occurrence this transaction pays, or paid, with its recurrence or
    // its purchase in installments. A cuota is confirmed once its statement
    // has begun.
    const occurrence = [...occurrences, ...cuotas].find(
        (candidate) => candidate.id === (occurrenceId ?? transaction?.scheduledOccurrenceId),
    );
    const purchase = purchases.find(
        (candidate) => candidate.id === occurrence?.installmentPurchaseId,
    );
    const recurring =
        purchase ??
        recurringList.find((candidate) => candidate.id === occurrence?.recurringTransactionId);
    const billedIn =
        purchase && occurrence
            ? statementClosingIn(
                  purchase.accountId,
                  occurrence.scheduledDate.slice(0, 7),
                  statements,
              )
            : null;
    const payable: Payable | undefined =
        occurrenceId !== null &&
        occurrence?.status === "PENDING" &&
        recurring &&
        (!purchase || billedIn)
            ? {
                  occurrence,
                  recurring,
                  splits: [...splits, ...installmentSplits].filter(
                      (split) =>
                          (split.recurringTransactionId ?? split.installmentPurchaseId) ===
                          recurring.id,
                  ),
                  purchase: purchase ?? null,
                  statementId: billedIn?.id ?? "",
              }
            : undefined;

    // The debt this transaction pays, or paid: a new payment needs one still
    // owed, with a person, and accepted if the user had to answer it.
    const debt = debts.find(
        (candidate) => candidate.id === (debtId ?? transaction?.paidDebtId) && !candidate.deletedAt,
    );
    const blocked = debt ? paymentBlock(debt) : null;
    const owed =
        debtId !== null &&
        debt !== undefined &&
        (debt.status === "OPEN" || debt.status === "PARTIALLY_PAID") &&
        debt.contactId !== null &&
        blocked === null
            ? debt
            : undefined;

    // The last rate the user typed for each currency, suggested for the next.
    const items = transactions.flatMap((candidate) => candidate.items);
    const lastRate = (currency: string): number | null => latestRate(items, currency);

    // A payment of a debt is edited as part of it: opened directly, it goes
    // back there, where what is left shows, and not to the list of movements.
    const paidDebt = transaction?.paidDebtId ? debt : undefined;
    const home = paidDebt ? `/deudas/${paidDebt.id}` : null;

    // A leg of a transfer is edited through its transfer (RF5).
    if (transaction?.transferId) {
        return <Navigate to={`/movimientos/traspasos/${transaction.transferId}`} replace />;
    }

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader
                    title={
                        id
                            ? paidDebt
                                ? paidDebt.direction === "RECEIVABLE"
                                    ? "Editar cobro"
                                    : "Editar pago"
                                : "Editar transacción"
                            : occurrenceId
                              ? purchase
                                  ? "Confirmar cuota"
                                  : "Pago recurrente"
                              : debtId
                                ? debt?.direction === "RECEIVABLE"
                                    ? "Cobrar deuda"
                                    : "Pagar deuda"
                                : "Nuevo movimiento"
                    }
                    back={
                        <BackLink
                            to={
                                debtId
                                    ? `/deudas/${debtId}`
                                    : (home ??
                                      (purchase && occurrenceId
                                          ? `/cuotas/${purchase.id}`
                                          : backTo(occurrenceId ? "/recurrentes" : "/movimientos")))
                            }
                        />
                    }
                />

                {!id && !occurrenceId && !debtId && <MovementKind selected="transaction" />}

                {!ready && <p className="text-sm text-muted">Cargando…</p>}

                {ready && id && !transaction && (
                    <Alert tone="info">
                        Esa transacción no existe o fue eliminada.{" "}
                        <Link
                            to={backTo("/movimientos")}
                            className="font-medium underline underline-offset-2"
                        >
                            Ver tus movimientos
                        </Link>
                    </Alert>
                )}

                {ready && occurrenceId && !payable && purchase && (
                    <Alert tone="info">
                        {occurrence?.status === "PENDING"
                            ? "La facturación de esa cuota todavía no empieza."
                            : "Esa cuota ya no está pendiente."}{" "}
                        <Link
                            to={`/cuotas/${purchase.id}`}
                            className="font-medium underline underline-offset-2"
                        >
                            Ver la compra
                        </Link>
                    </Alert>
                )}

                {ready && occurrenceId && !payable && !purchase && (
                    <Alert tone="info">
                        Ese pago ya no está pendiente.{" "}
                        <Link
                            to={backTo("/recurrentes")}
                            className="font-medium underline underline-offset-2"
                        >
                            Ver los próximos pagos
                        </Link>
                    </Alert>
                )}

                {ready && purchase && occurrence && (payable ?? transaction) && (
                    <Alert tone="info">
                        {payable ? "Cuota" : "Confirmó la cuota"}{" "}
                        {cuotaNumber(purchase, occurrence)} de {purchase.installments} de{" "}
                        <strong>{purchase.name}</strong>. Se cobra en la facturación de la tarjeta;
                        lo que pagas desde otra cuenta es la facturación, no la cuota.
                    </Alert>
                )}

                {ready && !purchase && recurring && occurrence && (payable ?? transaction) && (
                    <Alert tone="info">
                        {payable ? "Pago" : "Es el pago"} del {dayToText(occurrence.scheduledDate)}{" "}
                        de <strong>{recurring.name}</strong>.
                    </Alert>
                )}

                {ready && debtId && !owed && (
                    <Alert tone="info">
                        {debt?.contactId === null
                            ? "Esa deuda no tiene persona: asígnale una antes de pagarla."
                            : debt?.status === "OPEN" || debt?.status === "PARTIALLY_PAID"
                              ? blocked === "UNANSWERED"
                                  ? "Acepta esa deuda antes de registrarle pagos."
                                  : blocked === "REJECTED"
                                    ? "Esa deuda está rechazada."
                                    : "Esa deuda ya no está pendiente."
                              : "Esa deuda ya no está pendiente."}{" "}
                        <Link
                            to={backTo("/deudas")}
                            className="font-medium underline underline-offset-2"
                        >
                            Ver tus deudas
                        </Link>
                    </Alert>
                )}

                {ready && debt && (owed ?? transaction) && (
                    <Alert tone="info">
                        {owed
                            ? debt.direction === "PAYABLE"
                                ? "Pago de la deuda"
                                : "Cobro de la deuda"
                            : debt.direction === "PAYABLE"
                              ? "Pagó la deuda"
                              : "Cobró la deuda"}{" "}
                        <Link
                            to={`/deudas/${debt.id}`}
                            className="font-medium underline underline-offset-2"
                        >
                            {debt.name}
                        </Link>
                        {owed &&
                            `, de la que ${owed.direction === "PAYABLE" ? "debes" : "te deben"} ${formatMoney(remaining(owed), owed.currency)}`}
                        .
                    </Alert>
                )}

                {ready && !id && !hasAccounts && (
                    <Alert tone="info">
                        Para registrar una transacción necesitas una cuenta bancaria.{" "}
                        <Link
                            to="/cuentas/nueva"
                            className="font-medium underline underline-offset-2"
                        >
                            Agregar una cuenta bancaria
                        </Link>
                    </Alert>
                )}

                {ready &&
                    (transaction ??
                        (!id &&
                            hasAccounts &&
                            (!occurrenceId || payable) &&
                            (!debtId || owed))) && (
                        <>
                            {/* Keyed so that moving between transactions starts a fresh form. */}
                            <TransactionForm
                                key={transaction?.id ?? occurrenceId ?? debtId ?? "new"}
                                transaction={transaction}
                                payable={payable}
                                debt={owed ?? paidDebt}
                                home={home}
                                accounts={accounts}
                                types={types}
                                contacts={contacts}
                                debts={debts}
                                user={user}
                                lastRate={lastRate}
                                carried={carried}
                            />
                            {transaction && (
                                <DeleteTransaction
                                    transaction={transaction}
                                    home={home}
                                    shared={
                                        debts.filter(
                                            (candidate) =>
                                                !candidate.deletedAt &&
                                                transaction.items.some(
                                                    (item) => item.id === candidate.originId,
                                                ),
                                        ).length
                                    }
                                />
                            )}
                        </>
                    )}
            </div>
        </div>
    );
}

/**
 * The transaction's properties. A single category and amount by default; the
 * breakdown into items shows only when the user asks for it, or when the
 * transaction already has one. A debt's payment stays in the debt's currency
 * and moves money the way the debt goes; once saved, it goes back to
 * where it was opened from, or to `home`.
 */
function TransactionForm({
    transaction,
    payable,
    debt,
    home,
    accounts,
    types,
    contacts,
    debts,
    user,
    lastRate,
    carried,
}: {
    transaction: TransactionWithItems | undefined;
    payable: Payable | undefined;
    debt: Debt | undefined;
    home: string | null;
    accounts: Account[];
    types: TransactionType[];
    contacts: Contact[];
    debts: Debt[];
    user: User;
    lastRate: (currency: string) => number | null;
    carried: Carried;
}): JSX.Element {
    const leave = useLeave();
    const create = useTransactions((s) => s.create);
    const update = useTransactions((s) => s.update);
    const pay = useRecurring((s) => s.pay);
    const confirmCuota = useInstallments((s) => s.confirm);
    const payDebt = useDebts((s) => s.pay);
    const statements = useStatements((s) => s.statements);
    const loadStatements = useStatements((s) => s.load);
    const [failure, setFailure] = useState<string | null>(null);

    const initial = toFormValues(
        transaction,
        payable,
        debt,
        accounts,
        types,
        debts,
        user,
        lastRate,
        carried,
    );
    const {
        register,
        handleSubmit,
        control,
        getValues,
        setValue,
        formState: { errors, isSubmitting, isSubmitSuccessful },
    } = useForm<TransactionFormValues, unknown, TransactionValues>({
        resolver: zodResolver(transactionSchema),
        defaultValues: initial,
    });
    const busy = isSaving(isSubmitting, isSubmitSuccessful, failure);
    const { fields, append, remove } = useFieldArray({ control, name: "items" });
    const [split, currency, accountCurrency, direction, items, accountId, dayText, name] = useWatch(
        {
            control,
            name: [
                "split",
                "currency",
                "accountCurrency",
                "direction",
                "items",
                "accountId",
                "day",
                "name",
            ],
        },
    );

    // On a card, the statement it goes in: by its date unless moved by hand
    // (RF2), the newest first.
    const cardStatements = statements
        .filter((statement) => statement.accountId === accountId)
        .reverse();

    // In another currency than the account's, what reached it is asked; the
    // rate to the base currency only when that does not already say it.
    const converts = accountCurrency !== "" && currency !== accountCurrency;
    const asksRate =
        currency !== user.baseCurrency && !(converts && accountCurrency === user.baseCurrency);

    // Active accounts, plus the transaction's own if it was deleted since.
    const accountOptions = accounts.filter(
        (account) => !account.deletedAt || account.id === transaction?.accountId,
    );

    // Selectable categories, plus any the transaction already uses that no
    // longer are, so an unrelated edit does not change them.
    const used = new Set(transaction?.items.map((item) => item.typeId));
    const selectable = selectableTypes(types);
    const typeOptions = [
        ...selectable,
        ...types.filter((type) => used.has(type.id) && !selectable.includes(type)),
    ];

    // The base currency, the accounts' and the common ones, each once.
    const currencies = [
        ...new Set([
            user.baseCurrency,
            initial.currency,
            ...accountOptions.map((account) => account.currency),
            ...COMMON_CURRENCIES.map((option) => option.code),
        ]),
    ];

    /**
     * Follows a new account: what was charged is rewritten in its currency,
     * and its currency becomes the transaction's, except for a debt's payment,
     * which stays in the debt's.
     */
    function changeAccount(accountId: string): void {
        const account = accounts.find((candidate) => candidate.id === accountId);
        if (!account) return;
        setValue("accountCurrency", account.currency);
        setValue("statementId", "");
        setValue("charged", formatAmountInput(getValues("charged"), account.currency, false));
        if (!debt) changeCurrency(account.currency);
    }

    /**
     * Follows a new currency: the amounts already typed are rewritten for it,
     * and the rate starts from the last one used for it.
     */
    function changeCurrency(next: string): void {
        setValue("currency", next);
        getValues("items").forEach((item, index) => {
            setValue(itemField(index, "amount"), formatAmountInput(item.amount, next, false));
        });
        const rate = lastRate(next);
        setValue("exchangeRate", rate === null ? "" : formatRate(rate));
    }

    /**
     * Stores the transaction and leaves the form. An unchanged day keeps
     * the stored instant, so editing the name does not move it within the day.
     */
    async function onSubmit(values: TransactionValues): Promise<void> {
        setFailure(null);
        const timestamp =
            transaction && values.day === timestampToDay(transaction.timestamp, user.timezone)
                ? transaction.timestamp
                : dayToTimestamp(values.day, user.timezone);
        // A line that can no longer be shared leaves its people, whatever the
        // hidden rows still hold.
        const input = {
            ...values,
            timestamp,
            items: values.items.map((item, index) => ({
                ...item,
                shares: shareable(index) ? item.shares : [],
            })),
        };
        try {
            if (payable?.purchase) {
                // Back to the purchase or the statement, which show what is left.
                await confirmCuota(payable.occurrence.id, input);
                await loadStatements();
                await leave.back(`/cuotas/${payable.purchase.id}`);
                return;
            }
            if (payable) {
                // Back to the occurrences, where the next one to pay is.
                await pay(payable.occurrence.id, input);
                await leave.back(backTo("/recurrentes"));
                return;
            }
            if (debt && !transaction) {
                // Back to the debt, which shows what is left.
                await payDebt(debt.id, input);
                await leave.back(`/deudas/${debt.id}`);
                return;
            }
            if (transaction) await update(transaction.id, input);
            else await create(input);
            await loadStatements();

            // An edited one goes back to where it was opened from.
            const from = origin()?.pathname ?? home;
            if (transaction && from !== null && from !== "/movimientos") {
                await leave.back(home ?? backTo("/movimientos"));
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

    /**
     * Whether a line can be shared with other people: an expense leaving the
     * account, also when it pays a debt the user owes (RF4, decision 80).
     */
    function shareable(index: number): boolean {
        const kind = types.find((type) => type.id === items[index]?.typeId)?.kind;
        return direction === "OUT" && kind === "EXPENSE";
    }

    // What the breakdown adds up to, as typed so far.
    const total = items.reduce((sum, item) => {
        const parsed = parseAmount(item.amount, currency);
        return "value" in parsed ? sum + parsed.value : sum;
    }, 0);

    return (
        <Card title="Datos de la transacción">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Nombre" error={errors.name?.message}>
                    <Input
                        {...register("name")}
                        maxLength={80}
                        placeholder="Supermercado, sueldo…"
                    />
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

                    <Field label="Cuenta" error={errors.accountId?.message}>
                        <Select
                            {...register("accountId", {
                                onChange: (event: { target: { value: string } }) => {
                                    changeAccount(event.target.value);
                                },
                            })}
                        >
                            {transaction?.accountId === null && (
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

                {cardStatements.length > 0 && (
                    <Field
                        label="Facturación"
                        hint="Si el banco la cargó en otro período, muévela aquí."
                    >
                        <Select {...register("statementId")}>
                            <option value="">Según la fecha</option>
                            {cardStatements.map((statement) => (
                                <option key={statement.id} value={statement.id}>
                                    {dayToText(statement.startDate)} al{" "}
                                    {dayToText(statement.endDate)}
                                </option>
                            ))}
                        </Select>
                    </Field>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label="Moneda"
                        hint={debt ? "La de la deuda." : undefined}
                        error={errors.currency?.message}
                    >
                        {debt ? (
                            <Input {...register("currency")} readOnly />
                        ) : (
                            <Select
                                {...register("currency", {
                                    onChange: (event: { target: { value: string } }) => {
                                        changeCurrency(event.target.value);
                                    },
                                })}
                            >
                                {currencies.map((code) => (
                                    <option key={code} value={code}>
                                        {code}
                                    </option>
                                ))}
                            </Select>
                        )}
                    </Field>

                    {converts && (
                        <Field
                            label={`Cargado a la cuenta (${accountCurrency})`}
                            hint="Lo que la cuenta mostró, en su moneda."
                            error={errors.charged?.message}
                        >
                            <AmountInput
                                {...register("charged")}
                                currency={accountCurrency}
                                placeholder="0"
                            />
                        </Field>
                    )}
                </div>

                {/* A debt's payment goes the debt's way, which cannot turn around. */}
                {debt ? (
                    <p className="text-sm text-ink-soft">
                        {direction === "OUT"
                            ? "Sale de la cuenta: es un pago de la deuda."
                            : "Entra a la cuenta: es un cobro de la deuda."}
                    </p>
                ) : (
                    <fieldset>
                        <legend className="mb-1.5 text-sm font-medium text-ink-soft">
                            Movimiento
                        </legend>
                        <Segmented
                            options={[
                                ["OUT", "Sale de la cuenta"],
                                ["IN", "Entra a la cuenta"],
                            ]}
                            selected={direction}
                            input={register("direction")}
                        />
                    </fieldset>
                )}

                {split ? (
                    <fieldset className="space-y-3">
                        <legend className="mb-1.5 text-sm font-medium text-ink-soft">Ítems</legend>
                        {fields.map((field, index) => (
                            <div
                                key={field.id}
                                role="group"
                                aria-label={`Ítem ${String(index + 1)}`}
                                className="space-y-3 rounded-lg border border-line p-3"
                            >
                                <Field
                                    label="Nombre del ítem"
                                    error={errors.items?.[index]?.name?.message}
                                >
                                    <Input {...register(itemField(index, "name"))} maxLength={80} />
                                </Field>
                                <TypeSelect
                                    index={index}
                                    options={typeOptions}
                                    types={types}
                                    register={register}
                                    setValue={setValue}
                                    error={errors.items?.[index]?.typeId?.message}
                                />
                                <div className="grid grid-cols-3 gap-3">
                                    <Field
                                        label="Cantidad"
                                        error={errors.items?.[index]?.quantity?.message}
                                    >
                                        <Input
                                            {...register(itemField(index, "quantity"))}
                                            inputMode="numeric"
                                            maxLength={4}
                                        />
                                    </Field>
                                    <div className="col-span-2">
                                        <Field
                                            label={`Monto (${currency})`}
                                            error={errors.items?.[index]?.amount?.message}
                                        >
                                            <AmountInput
                                                {...register(itemField(index, "amount"))}
                                                currency={currency}
                                                placeholder="0"
                                            />
                                        </Field>
                                    </div>
                                </div>
                                {shareable(index) && (
                                    <SharesFieldset
                                        index={index}
                                        control={control}
                                        setValue={setValue}
                                        errors={errors}
                                        contacts={contacts}
                                        currency={currency}
                                    />
                                )}
                                {fields.length > 1 && (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        onClick={() => {
                                            remove(index);
                                        }}
                                    >
                                        Quitar ítem
                                    </Button>
                                )}
                            </div>
                        ))}

                        <div className="flex items-center justify-between gap-2">
                            <div className="flex gap-1">
                                <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => {
                                        append(blankItem(getValues("items.0.typeId")));
                                    }}
                                >
                                    Agregar ítem
                                </Button>
                                {fields.length === 1 && (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        onClick={() => {
                                            setValue("split", false);
                                        }}
                                    >
                                        Un solo monto
                                    </Button>
                                )}
                            </div>
                            <p className="text-sm text-ink-soft">
                                Total{" "}
                                <strong className="text-ink tabular-nums">
                                    {formatMoney(total, currency)}
                                </strong>
                            </p>
                        </div>
                    </fieldset>
                ) : (
                    <>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <TypeSelect
                                index={0}
                                options={typeOptions}
                                types={types}
                                register={register}
                                setValue={setValue}
                                error={errors.items?.[0]?.typeId?.message}
                            />
                            <Field
                                label={`Monto (${currency})`}
                                error={errors.items?.[0]?.amount?.message}
                            >
                                <AmountInput
                                    {...register("items.0.amount")}
                                    currency={currency}
                                    placeholder="0"
                                />
                            </Field>
                        </div>
                        {shareable(0) && (
                            <SharesFieldset
                                index={0}
                                control={control}
                                setValue={setValue}
                                errors={errors}
                                contacts={contacts}
                                currency={currency}
                            />
                        )}
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                                // The single line becomes the first item, named
                                // after the transaction until the user renames it.
                                setValue("items.0.name", getValues("name"));
                                setValue("split", true);
                            }}
                        >
                            Dividir en ítems
                        </Button>
                    </>
                )}

                {asksRate && (
                    <Field
                        label="Tipo de cambio"
                        error={errors.exchangeRate?.message}
                        hint={`Cuántos ${user.baseCurrency} vale 1 ${currency}.`}
                    >
                        <Input
                            {...register("exchangeRate")}
                            inputMode="decimal"
                            autoComplete="off"
                        />
                    </Field>
                )}

                {direction === "OUT" && (
                    <label className="flex items-start gap-3">
                        <input
                            {...register("fromSavings")}
                            type="checkbox"
                            className="mt-0.5 size-4 accent-primary"
                        />
                        <span>
                            <span className="block text-sm font-medium text-ink-soft">
                                Lo pagué con ahorros
                            </span>
                            <span className="block text-xs text-muted">
                                Sale de plata que ya tenías guardada, no de la del mes: no cuenta en
                                el presupuesto ni en lo que queda del ingreso. El saldo de la cuenta
                                cambia igual; para cubrirlo, haz un traspaso desde tus ahorros.
                            </span>
                        </span>
                    </label>
                )}

                {!transaction && !payable && !debt && (
                    <PendingMatches
                        draft={draftOf(direction, currency, name, items, dayText, accountId)}
                    />
                )}

                {failure && <Alert>{failure}</Alert>}

                <SaveBar>
                    <Button type="submit" disabled={busy}>
                        {busy
                            ? "Guardando…"
                            : transaction
                              ? "Guardar cambios"
                              : payable || debt?.direction === "PAYABLE"
                                ? "Registrar pago"
                                : debt
                                  ? "Registrar cobro"
                                  : "Registrar transacción"}
                    </Button>
                </SaveBar>
            </form>
        </Card>
    );
}

/**
 * The category of one line, grouped by kind. Choosing an expense or an income
 * also sets which way the money moves, which the user can still flip; a
 * transfer type says nothing about it.
 */
function TypeSelect({
    index,
    options,
    types,
    register,
    setValue,
    error,
}: {
    index: number;
    options: TransactionType[];
    types: TransactionType[];
    register: ReturnType<
        typeof useForm<TransactionFormValues, unknown, TransactionValues>
    >["register"];
    setValue: UseFormSetValue<TransactionFormValues>;
    error: string | undefined;
}): JSX.Element {
    const kinds = Object.keys(TYPE_KIND_LABELS) as TypeKind[];

    return (
        <Field label="Categoría" error={error}>
            <Select
                {...register(itemField(index, "typeId"), {
                    onChange: (event: { target: { value: string } }) => {
                        const kind = types.find((type) => type.id === event.target.value)?.kind;
                        if (kind === "EXPENSE") setValue("direction", "OUT");
                        if (kind === "INCOME") setValue("direction", "IN");
                    },
                })}
            >
                <option value="">Elige una categoría</option>
                {kinds.map((kind) => (
                    <optgroup key={kind} label={TYPE_KIND_LABELS[kind]}>
                        {options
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
    );
}

/**
 * Who else a line is partly for (RF4), as a fixed amount or a percentage of
 * it, and what that leaves as the user's own part. Each part becomes a debt
 * owed to the user, which only the user's part counts in the budget, due on
 * the day the user says, if any. People are the active ones, plus any deleted
 * one the line already shared with.
 */
function SharesFieldset({
    index,
    control,
    setValue,
    errors,
    contacts,
    currency,
}: {
    index: number;
    control: Control<TransactionFormValues, unknown, TransactionValues>;
    setValue: UseFormSetValue<TransactionFormValues>;
    errors: FieldErrors<TransactionFormValues>;
    contacts: Contact[];
    currency: string;
}): JSX.Element {
    const name = `items.${String(index)}.shares` as `items.${number}.shares`;
    const { fields, append, remove } = useFieldArray({ control, name });
    const [amount, rows] = useWatch({
        control,
        name: [`items.${String(index)}.amount` as `items.${number}.amount`, name],
    });
    const options = contacts.filter(
        (contact) => !contact.deletedAt || rows.some((row) => row.contactId === contact.id),
    );

    // The user's own part, once everything typed reads as a value.
    const line = parseAmount(amount, currency);
    const parts = rows.map((row) =>
        row.mode === "PERCENT" ? parsePercent(row.value) : parseAmount(row.value, currency),
    );
    const own =
        "value" in line && parts.every((part) => "value" in part)
            ? line.value -
              rows.reduce((sum, row, position) => {
                  const part = parts[position];
                  const value = "value" in part ? part.value : 0;
                  return sum + (row.mode === "PERCENT" ? (line.value * value) / 100 : value);
              }, 0)
            : null;

    /**
     * The form path of one field of one part.
     */
    function shareField(
        position: number,
        field: "contactId" | "mode" | "value" | "dueDate",
    ): `items.${number}.shares.${number}.${typeof field}` {
        return `${name}.${String(position)}.${field}` as `items.${number}.shares.${number}.${typeof field}`;
    }

    return (
        <fieldset className="space-y-3">
            <legend className="mb-1.5 text-sm font-medium text-ink-soft">Adjudicar</legend>
            {fields.map((field, position) => (
                <div
                    key={field.id}
                    role="group"
                    aria-label={`Parte ${String(position + 1)}`}
                    className="grid gap-3 rounded-lg border border-line p-3 sm:grid-cols-3"
                >
                    <ContactSelect
                        field={control.register(shareField(position, "contactId"))}
                        error={errors.items?.[index]?.shares?.[position]?.contactId?.message}
                    >
                        <option value="">Elige una persona</option>
                        {options.map((contact) => (
                            <option key={contact.id} value={contact.id}>
                                {contact.name}
                                {contact.deletedAt ? " (eliminada)" : ""}
                            </option>
                        ))}
                    </ContactSelect>
                    <Field label="Cómo">
                        <Select {...control.register(shareField(position, "mode"))}>
                            <option value="FIXED">Monto fijo</option>
                            <option value="PERCENT">Porcentaje</option>
                        </Select>
                    </Field>
                    <Field
                        label={
                            rows[position]?.mode === "PERCENT"
                                ? "Porcentaje"
                                : `Monto (${currency})`
                        }
                        error={errors.items?.[index]?.shares?.[position]?.value?.message}
                    >
                        {rows[position]?.mode === "PERCENT" ? (
                            <Input
                                {...control.register(shareField(position, "value"))}
                                inputMode="decimal"
                                autoComplete="off"
                            />
                        ) : (
                            <AmountInput
                                {...control.register(shareField(position, "value"))}
                                currency={currency}
                            />
                        )}
                    </Field>
                    <div className="sm:col-span-2">
                        <Field
                            label="Fecha límite"
                            hint="Opcional. Para quien la debe, es la fecha límite para pagarla."
                            error={errors.items?.[index]?.shares?.[position]?.dueDate?.message}
                        >
                            <DateInput
                                {...control.register(shareField(position, "dueDate"))}
                                onPick={(text) => {
                                    setValue(shareField(position, "dueDate"), text, {
                                        shouldValidate: true,
                                    });
                                }}
                            />
                        </Field>
                    </div>
                    <div className="flex items-end sm:col-span-1">
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                                remove(position);
                            }}
                        >
                            Quitar
                        </Button>
                    </div>
                </div>
            ))}
            {errors.items?.[index]?.shares?.message && (
                <p className="text-sm text-danger">{errors.items[index].shares.message}</p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                        append({
                            id: "",
                            contactId: "",
                            mode: "FIXED",
                            value: "",
                            dueDate: "",
                        });
                    }}
                >
                    Adjudicar a alguien
                </Button>
                {fields.length > 0 && own !== null && (
                    <p className="text-sm text-ink-soft">
                        Tu parte{" "}
                        <strong className="text-ink tabular-nums">
                            {formatMoney(own, currency)}
                        </strong>
                    </p>
                )}
            </div>
        </fieldset>
    );
}

/**
 * What a new movement says so far, for what it may really be (decisions 158
 * and 162): the lines that read as amounts added up, its name and its lines',
 * its day and its account.
 */
function draftOf(
    direction: "OUT" | "IN",
    currency: string,
    name: string,
    items: TransactionFormValues["items"],
    dayText: string,
    accountId: string,
): MovementDraft {
    const amounts = items
        .map((item) => parseAmount(item.amount, currency))
        .flatMap((parsed) => ("value" in parsed ? [parsed.value] : []));
    const total = amounts.reduce((sum, amount) => sum + amount, 0);
    const day = parseDay(dayText);
    return {
        direction,
        amount: total > 0 ? total : null,
        currency,
        names: [name, ...items.map((item) => item.name)].filter((typed) => typed.trim() !== ""),
        day: "value" in day ? day.value : null,
        accountId,
    };
}

/**
 * The form path of one field of one line, typed as React Hook Form expects it.
 */
function itemField<F extends keyof TransactionFormValues["items"][number]>(
    index: number,
    field: F,
): `items.${number}.${F}` {
    return `items.${String(index)}.${field}` as `items.${number}.${F}`;
}

/**
 * An empty line of the breakdown, in the category of the first one, which is
 * the usual case when splitting a purchase.
 */
function blankItem(typeId: string): TransactionFormValues["items"][number] {
    return { id: "", name: "", typeId, quantity: "1", amount: "", shares: [] };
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
 * The form's starting text: the transaction as stored, what an occurrence
 * being paid projected with its splits, what is left of a debt being paid, or
 * a blank one for today on the first active account. A breakdown shows as
 * such when there is more than one line, or when its only line differs from
 * the transaction. A new rate starts from the last one used for its currency.
 */
function toFormValues(
    transaction: TransactionWithItems | undefined,
    payable: Payable | undefined,
    debt: Debt | undefined,
    accounts: Account[],
    types: TransactionType[],
    debts: Debt[],
    user: User,
    lastRate: (currency: string) => number | null,
    carried: Carried,
): TransactionFormValues {
    // What the movement the user came from already said: an amount that reads
    // as one, a real day, and an active account in the payment's currency.
    const carriedAmount = Number(carried.amount);
    const amountOf = (fallback: number): number =>
        carried.amount !== null && Number.isFinite(carriedAmount) && carriedAmount > 0
            ? carriedAmount
            : fallback;
    const carriedDay = carried.day === null ? null : parseDay(dayToText(carried.day));
    const dayOf = (fallback: string): string =>
        carriedDay !== null && "value" in carriedDay ? carriedDay.value : fallback;
    const carriedAccount = (paidIn: string): Account | undefined =>
        accounts.find(
            (candidate) =>
                candidate.id === carried.accountId &&
                !candidate.deletedAt &&
                candidate.currency === paidIn,
        );

    if (debt && !transaction) {
        // Out of the account for a debt the user owes, into it for one owed
        // to them, in the debt's category, currency and for what is left. Its
        // own rate stands in until some rate was typed for its currency.
        const account =
            carriedAccount(debt.currency) ?? accounts.find((candidate) => !candidate.deletedAt);
        return {
            name: debt.name,
            day: dayToText(dayOf(timestampToDay(new Date().toISOString(), user.timezone))),
            accountId: account?.id ?? "",
            accountCurrency: account?.currency ?? "",
            statementId: "",
            currency: debt.currency,
            baseCurrency: user.baseCurrency,
            exchangeRate:
                debt.currency === user.baseCurrency
                    ? ""
                    : formatRate(lastRate(debt.currency) ?? debt.exchangeRate),
            charged: "",
            direction: debt.direction === "PAYABLE" ? "OUT" : "IN",
            split: false,
            fromSavings: false,
            items: [
                {
                    ...blankItem(debt.typeId),
                    name: debt.name,
                    amount: amountToText(amountOf(remaining(debt)), debt.currency),
                },
            ],
        };
    }

    if (payable) {
        // On its account while it is active, signed by its category's kind.
        const { occurrence, recurring } = payable;
        const account =
            carriedAccount(recurring.currency) ??
            accounts.find(
                (candidate) => candidate.id === recurring.accountId && !candidate.deletedAt,
            ) ??
            accounts.find((candidate) => !candidate.deletedAt);
        const currency = account?.currency ?? recurring.currency;
        const kind = types.find((type) => type.id === recurring.typeId)?.kind;
        const name = payable.purchase
            ? `${recurring.name}, cuota ${String(cuotaNumber(payable.purchase, occurrence))} de ${String(payable.purchase.installments)}`
            : recurring.name;
        return {
            name,
            day: dayToText(dayOf(occurrence.date)),
            accountId: account?.id ?? "",
            accountCurrency: currency,
            statementId: payable.statementId,
            currency,
            baseCurrency: user.baseCurrency,
            exchangeRate: currency === user.baseCurrency ? "" : formatRate(occurrence.exchangeRate),
            charged: "",
            direction: kind === "INCOME" ? "IN" : "OUT",
            split: false,
            fromSavings: false,
            items: [
                {
                    id: "",
                    name,
                    typeId: recurring.typeId,
                    quantity: "1",
                    amount: amountToText(amountOf(occurrence.amount), currency),
                    // The splits as agreed, a fixed part already scaled to
                    // the occurrence when they ask for more (decision 49),
                    // and a percentage left as one, so it follows what is
                    // actually paid.
                    shares:
                        kind === "EXPENSE"
                            ? occurrenceShares(occurrence, payable.splits).map((share) => {
                                  const split = payable.splits.find(
                                      (candidate) => candidate.contactId === share.contactId,
                                  );
                                  return split?.mode === "PERCENT"
                                      ? {
                                            id: "",
                                            contactId: share.contactId,
                                            mode: "PERCENT" as const,
                                            value: String(split.value).replace(".", ","),
                                            dueDate: dayToText(occurrence.date),
                                        }
                                      : {
                                            id: "",
                                            contactId: share.contactId,
                                            mode: "FIXED" as const,
                                            value: amountToText(share.amount, currency),
                                            dueDate: dayToText(occurrence.date),
                                        };
                              })
                            : [],
                },
            ],
        };
    }

    if (!transaction) {
        const account = accounts.find((candidate) => !candidate.deletedAt);
        const currency = account?.currency ?? user.baseCurrency;
        const rate = currency === user.baseCurrency ? null : lastRate(currency);
        return {
            name: "",
            day: dayToText(timestampToDay(new Date().toISOString(), user.timezone)),
            accountId: account?.id ?? "",
            accountCurrency: currency,
            statementId: "",
            currency,
            baseCurrency: user.baseCurrency,
            exchangeRate: rate === null ? "" : formatRate(rate),
            charged: "",
            direction: "OUT",
            split: false,
            fromSavings: false,
            items: [blankItem("")],
        };
    }

    // What reached the account, when it was in another currency.
    const [first] = transaction.items;
    const total = transaction.items.reduce((sum, item) => sum + item.amount, 0);
    const account = accounts.find((candidate) => candidate.id === transaction.accountId);
    return {
        name: transaction.name,
        day: dayToText(timestampToDay(transaction.timestamp, user.timezone)),
        accountId: transaction.accountId ?? "",
        accountCurrency: account?.currency ?? "",
        statementId: transaction.statementId ?? "",
        currency: first.currency,
        baseCurrency: user.baseCurrency,
        exchangeRate: first.currency === user.baseCurrency ? "" : formatRate(first.exchangeRate),
        charged:
            account && transaction.accountRate !== null
                ? amountToText(Math.abs(total) * transaction.accountRate, account.currency)
                : "",
        direction: total > 0 ? "IN" : "OUT",
        split: hasBreakdown(transaction),
        fromSavings: transaction.fromSavings,
        items: transaction.items.map((item) => ({
            id: item.id,
            name: item.name,
            typeId: item.typeId,
            quantity: String(item.quantity),
            amount: amountToText(Math.abs(item.amount), item.currency),
            // Each part as the amount it became.
            shares: debts
                .filter((candidate) => candidate.originId === item.id && !candidate.deletedAt)
                .map((candidate) => ({
                    id: candidate.id,
                    contactId: candidate.contactId ?? "",
                    mode: "FIXED" as const,
                    value: amountToText(candidate.amount, candidate.currency),
                    dueDate: candidate.dueDate ? dayToText(candidate.dueDate) : "",
                })),
        })),
    };
}

/**
 * Deletion, behind a confirmation: unlike accounts and categories, a deleted
 * transaction cannot be restored. The debts adjudicated from its items go
 * with it, and the confirmation says how many.
 */
function DeleteTransaction({
    transaction,
    home,
    shared,
}: {
    transaction: TransactionWithItems;
    home: string | null;
    shared: number;
}): JSX.Element {
    const leave = useLeave();
    const remove = useTransactions((s) => s.remove);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the transaction and goes back to where it was opened from.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(transaction.id);

            // A debt adjudicated from it is gone too, and is not gone back to.
            const orphan = home === null && (origin()?.pathname.startsWith("/deudas/") ?? false);
            if (orphan) await leave.to(backTo("/movimientos"));
            else await leave.back(home ?? backTo("/movimientos"));
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo eliminar");
        }
    }

    return (
        <Card
            title="Eliminar transacción"
            description="Se elimina con todo su desglose y deja de contar en el saldo de su cuenta."
        >
            {confirming ? (
                <div className="space-y-3">
                    <p className="text-sm text-ink-soft">
                        ¿Eliminar <strong>{transaction.name}</strong>?
                        {shared > 0 &&
                            ` Se ${shared === 1 ? "elimina la deuda adjudicada" : `eliminan las ${String(shared)} deudas adjudicadas`} desde ella, aunque sus cobros se conservan.`}{" "}
                        No se puede deshacer.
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
                    Eliminar transacción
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
