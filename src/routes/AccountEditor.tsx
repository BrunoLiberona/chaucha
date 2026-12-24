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
import {
    ACCOUNT_TYPE_LABELS,
    availableCredit,
    currencyLock,
    initialBalanceFor,
    openingFor,
    isCreditType,
    listedBalance,
    reservedInstallments,
    shownOn,
    splitAt,
    type Holdings,
} from "../lib/accounts";
import { COMMON_CURRENCIES } from "../lib/currencies";
import { dayToText, parseDay } from "../lib/dates";
import { INSTALLMENT_RELEASE_LABELS } from "../lib/installments";
import { amountToText, formatAmountInput, formatMoney, parseAmount } from "../lib/money";
import { accountSchema, type AccountFormValues, type AccountValues } from "../lib/schemas";
import { timestampToDay } from "../lib/transactions";
import { useLeave } from "../lib/visits";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useHoldings, useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import type { Account, CreditStatement, Currency } from "../types";
import { BackLink, PageHeader, TrashIcon } from "../components/ui";

/**
 * RF2: registering an account (`/cuentas/nueva`), or editing and deleting one
 * (`/cuentas/:id`).
 */
export default function AccountEditor(): JSX.Element {
    const { id } = useParams();
    const status = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const load = useAccounts((s) => s.load);
    const baseCurrency = useSession((s) => s.user?.baseCurrency ?? "CLP");
    const timezone = useSession((s) => s.user?.timezone ?? "UTC");
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);
    const recurringStatus = useRecurring((s) => s.status);
    const recurring = useRecurring((s) => s.recurring);
    const loadRecurring = useRecurring((s) => s.load);
    const savingsStatus = useSavings((s) => s.status);
    const savings = useSavings((s) => s.savings);
    const loadSavings = useSavings((s) => s.load);
    const installmentsStatus = useInstallments((s) => s.status);
    const purchases = useInstallments((s) => s.purchases);
    const loadInstallments = useInstallments((s) => s.load);
    const statementsStatus = useStatements((s) => s.status);
    const statements = useStatements((s) => s.statements);
    const loadStatements = useStatements((s) => s.load);
    const holdings = useHoldings();

    // The transactions, recurrences, savings and purchases in installments say
    // whether the currency can still change; the transactions and what the
    // purchases in installments hold, what the account shows today (decision
    // 95).
    useEffect(() => {
        void load();
        void loadTransactions();
        void loadRecurring();
        void loadSavings();
        void loadInstallments();
        void loadStatements();
    }, [load, loadTransactions, loadRecurring, loadSavings, loadInstallments, loadStatements]);

    const ready = [
        status,
        transactionsStatus,
        recurringStatus,
        savingsStatus,
        installmentsStatus,
        statementsStatus,
    ].every((s) => s === "ready");

    // Deleted accounts are not editable: they are restored from the list first.
    const account = accounts.find((candidate) => candidate.id === id && !candidate.deletedAt);
    const locked = account
        ? (currencyLock(account.id, transactions, recurring, savings) ??
          (purchases.some((purchase) => purchase.accountId === account.id)
              ? "Tiene compras en cuotas"
              : null))
        : null;
    const title = id ? "Editar cuenta" : "Nueva cuenta";

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader title={title} back={<BackLink to="/cuentas" />} />

                {!ready && <p className="text-sm text-muted">Cargando…</p>}

                {ready && id && !account && (
                    <Alert tone="info">
                        Esa cuenta no existe o está eliminada.{" "}
                        <Link to="/cuentas" className="font-medium underline underline-offset-2">
                            Ver tus cuentas
                        </Link>
                    </Alert>
                )}

                {ready && (!id || account) && (
                    <>
                        {/* Keyed so that moving between accounts starts a fresh form. */}
                        <AccountForm
                            key={account?.id ?? "new"}
                            account={account}
                            accounts={accounts}
                            baseCurrency={baseCurrency}
                            locked={locked}
                            transactions={transactions}
                            statements={statements}
                            holdings={holdings}
                            timezone={timezone}
                        />
                        {account && <DeleteAccount account={account} />}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * The account's properties. The fields shown follow the chosen type: a balance
 * on debit accounts, a limit and the credit available on credit ones, and the
 * statement only on cards (decision 22). The currency is fixed once something
 * is recorded in it, and `locked` says what.
 *
 * The balance is asked as the bank shows it today, not as it started (decision
 * 95): the initial balance is worked out from it with the movements already
 * registered, and only when the figure or its day were edited, so changing
 * anything else leaves it as it was.
 */
function AccountForm({
    account,
    accounts,
    baseCurrency,
    locked,
    transactions,
    statements,
    holdings,
    timezone,
}: {
    account: Account | undefined;
    accounts: Account[];
    baseCurrency: Currency;
    locked: string | null;
    transactions: TransactionWithItems[];
    statements: CreditStatement[];
    holdings: Holdings;
    timezone: string;
}): JSX.Element {
    const leave = useLeave();
    const create = useAccounts((s) => s.create);
    const update = useAccounts((s) => s.update);
    const [failure, setFailure] = useState<string | null>(null);

    // What the account shows today, the figure the form starts from.
    const today = timestampToDay(new Date().toISOString(), timezone);
    const shownToday = account
        ? shownOn(account, today, transactions, statements, holdings, timezone)
        : null;

    const {
        register,
        handleSubmit,
        control,
        getValues,
        setValue,
        getFieldState,
        formState: { errors, isSubmitting, isSubmitSuccessful },
    } = useForm<AccountFormValues, unknown, AccountValues>({
        resolver: zodResolver(accountSchema),
        defaultValues: toFormValues(account, baseCurrency, shownToday, today),
    });
    const busy = isSaving(isSubmitting, isSubmitSuccessful, failure);
    const type = useWatch({ control, name: "type" });
    const currency = useWatch({ control, name: "currency" });
    const balance = useWatch({ control, name: "balance" });
    const asOf = useWatch({ control, name: "asOf" });
    const creditLimit = useWatch({ control, name: "creditLimit" });
    const installmentRelease = useWatch({ control, name: "installmentRelease" });
    const credit = isCreditType(type);

    /**
     * Rewrites the amounts already typed for a new currency or type: a switch to
     * CLP drops the decimals it lacks, and a credit account's debt has no sign.
     */
    function reformatAmounts(): void {
        const values = getValues();
        const negative = !isCreditType(values.type);
        setValue("balance", formatAmountInput(values.balance, values.currency, negative));
        setValue("creditLimit", formatAmountInput(values.creditLimit, values.currency, false));
    }

    // A card pays from another debit account, and sets money aside in one
    // (decision 126). A deleted one is offered only if the card already had
    // it, so an unrelated edit does not drop it silently.
    const payers = accounts.filter(
        (other) =>
            other.id !== account?.id &&
            !isCreditType(other.type) &&
            (!other.deletedAt || other.id === account?.paymentAccountId),
    );
    const setAsiders = accounts.filter(
        (other) =>
            other.id !== account?.id &&
            !isCreditType(other.type) &&
            (!other.deletedAt || other.id === account?.setAsideAccountId),
    );

    // The common currencies, plus whichever this account or the user already uses.
    const currencies = COMMON_CURRENCIES.map((option) => option.code);
    for (const extra of [account?.currency, baseCurrency]) {
        if (extra && !currencies.includes(extra)) currencies.push(extra);
    }

    /**
     * Works out the initial balance, stores the account and goes back to the list.
     */
    async function onSubmit({ shown, asOf, ...values }: AccountValues): Promise<void> {
        setFailure(null);

        // An untouched figure keeps the opening figures as stored: working
        // them out again would round them to what the field shows.
        const touched = getFieldState("balance").isDirty || getFieldState("asOf").isDirty;
        const opening =
            account && !touched
                ? { initialBalance: account.initialBalance, capitalFactor: account.capitalFactor }
                : openingFor(
                      {
                          id: account?.id ?? "",
                          creditLimit: values.creditLimit,
                          installmentRelease: values.installmentRelease,
                      },
                      shown,
                      asOf,
                      transactions,
                      statements,
                      holdings,
                      timezone,
                  );

        try {
            if (account) await update(account.id, { ...values, ...opening });
            else await create({ ...values, ...opening });
            await leave.back("/cuentas");
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
    }

    return (
        <Card title="Datos de la cuenta">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Nombre" error={errors.name?.message}>
                    <Input
                        {...register("name")}
                        maxLength={60}
                        placeholder="Cuenta RUT, Visa Signature…"
                    />
                </Field>

                <Field label="Banco o institución" error={errors.institution?.message}>
                    <Input
                        {...register("institution")}
                        maxLength={60}
                        list="institutions"
                        autoComplete="off"
                    />
                    <datalist id="institutions">
                        {[
                            "BancoEstado",
                            "Banco de Chile",
                            "Santander",
                            "BCI",
                            "Scotiabank",
                            "Itaú",
                            "Banco Falabella",
                            "Banco Ripley",
                            "BICE",
                            "Security",
                            "Consorcio",
                            "Banco Internacional",
                            "Coopeuch",
                            "Tenpo",
                            "Mercado Pago",
                            "MACH",
                        ].map((name) => (
                            <option key={name} value={name} />
                        ))}
                    </datalist>
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Tipo" error={errors.type?.message}>
                        <Select {...register("type", { onChange: reformatAmounts })}>
                            {Object.entries(ACCOUNT_TYPE_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>
                                    {label}
                                </option>
                            ))}
                        </Select>
                    </Field>

                    <Field
                        label="Moneda"
                        error={errors.currency?.message}
                        hint={locked ? `${locked}, así que su moneda ya no cambia.` : undefined}
                    >
                        {locked ? (
                            <Input {...register("currency")} readOnly />
                        ) : (
                            <Select {...register("currency", { onChange: reformatAmounts })}>
                                {currencies.map((code) => (
                                    <option key={code} value={code}>
                                        {code}
                                    </option>
                                ))}
                            </Select>
                        )}
                    </Field>
                </div>

                {credit && (
                    <Field label="Cupo" error={errors.creditLimit?.message}>
                        <AmountInput {...register("creditLimit")} currency={currency} />
                    </Field>
                )}

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                        label={credit ? "Disponible hoy" : "Saldo hoy"}
                        error={errors.balance?.message}
                        hint={
                            credit
                                ? `Lo que el banco muestra disponible del cupo, en ${currency}.`
                                : `Lo que el banco muestra en la cuenta, en ${currency}.`
                        }
                    >
                        <AmountInput
                            {...register("balance")}
                            currency={currency}
                            allowNegative={!credit}
                            placeholder="0"
                        />
                    </Field>

                    <Field
                        label="Según el banco al"
                        error={errors.asOf?.message}
                        hint="El día en que el banco mostraba ese saldo. Si todavía no muestra tus últimos movimientos, pon el último día que sí los haga."
                    >
                        <DateInput
                            {...register("asOf")}
                            onPick={(text) => {
                                setValue("asOf", text, { shouldDirty: true });
                            }}
                        />
                    </Field>
                </div>

                {account && (
                    <Derivation
                        account={{
                            ...account,
                            type,
                            installmentRelease: type === "CREDIT_CARD" ? installmentRelease : null,
                        }}
                        currency={currency}
                        balance={balance}
                        asOf={asOf}
                        creditLimit={creditLimit}
                        transactions={transactions}
                        statements={statements}
                        holdings={holdings}
                        timezone={timezone}
                    />
                )}

                {!credit && (
                    <label className="flex items-start gap-3">
                        <input
                            {...register("countsInSurplus")}
                            type="checkbox"
                            className="mt-0.5 size-4 accent-primary"
                        />
                        <span>
                            <span className="block text-sm font-medium text-ink-soft">
                                Cuenta para excedentes
                            </span>
                            <span className="block text-xs text-muted">
                                Lo que tenga al cierre de cada mes se muestra como excedente en el
                                resumen del mes siguiente, aparte de tu ingreso.
                                {currency !== baseCurrency &&
                                    ` Solo cuenta mientras esté en ${baseCurrency}.`}
                            </span>
                        </span>
                    </label>
                )}

                {type === "CREDIT_CARD" && (
                    <>
                        <div className="grid gap-4 sm:grid-cols-2">
                            <Field
                                label="Día de facturación"
                                error={errors.statementClosingDay?.message}
                            >
                                <Input
                                    {...register("statementClosingDay")}
                                    inputMode="numeric"
                                    maxLength={2}
                                />
                            </Field>
                            <Field label="Día de pago" error={errors.paymentDueDay?.message}>
                                <Input
                                    {...register("paymentDueDay")}
                                    inputMode="numeric"
                                    maxLength={2}
                                />
                            </Field>
                        </div>

                        <Field
                            label="Cuenta de pago"
                            error={errors.paymentAccountId?.message}
                            hint="Desde dónde se pagan sus facturaciones."
                        >
                            <Select {...register("paymentAccountId")}>
                                <option value="">Sin cuenta de pago</option>
                                {payers.map((payer) => (
                                    <option key={payer.id} value={payer.id}>
                                        {payer.name}
                                        {payer.deletedAt ? " (eliminada)" : ""}
                                    </option>
                                ))}
                            </Select>
                        </Field>

                        <Field
                            label="Cuenta de apartado"
                            error={errors.setAsideAccountId?.message}
                            hint="Donde vas apartando cada semana lo que gastas con la tarjeta, para pagarla desde ahí."
                        >
                            <Select {...register("setAsideAccountId")}>
                                <option value="">Sin cuenta de apartado</option>
                                {setAsiders.map((other) => (
                                    <option key={other.id} value={other.id}>
                                        {other.name}
                                        {other.deletedAt ? " (eliminada)" : ""}
                                    </option>
                                ))}
                            </Select>
                        </Field>

                        <Field
                            label="Compras en cuotas"
                            error={errors.installmentRelease?.message}
                            hint="Cómo te devuelve el banco el cupo que toma una compra en cuotas."
                        >
                            <Select {...register("installmentRelease")}>
                                {Object.entries(INSTALLMENT_RELEASE_LABELS).map(
                                    ([value, label]) => (
                                        <option key={value} value={value}>
                                            {label}
                                        </option>
                                    ),
                                )}
                            </Select>
                        </Field>
                    </>
                )}

                {failure && <Alert>{failure}</Alert>}

                <SaveBar>
                    <Button type="submit" disabled={busy}>
                        {busy ? "Guardando…" : account ? "Guardar cambios" : "Agregar cuenta"}
                    </Button>
                </SaveBar>
            </form>
        </Card>
    );
}

/**
 * The form's starting text: the account as stored, or a blank one in the
 * user's base currency. The balance is what the account shows today
 * (decision 95), the credit still available on a credit account.
 */
function toFormValues(
    account: Account | undefined,
    baseCurrency: Currency,
    shownToday: number | null,
    today: string,
): AccountFormValues {
    if (!account || shownToday === null) {
        return {
            name: "",
            institution: "",
            type: "CHECKING",
            currency: baseCurrency,
            balance: "",
            asOf: dayToText(today),
            today,
            creditLimit: "",
            statementClosingDay: "",
            paymentDueDay: "",
            paymentAccountId: "",
            installmentRelease: "GRADUAL",
            setAsideAccountId: "",
            countsInSurplus: false,
        };
    }

    return {
        name: account.name,
        institution: account.institution,
        type: account.type,
        currency: account.currency,
        // A debit zero shows as the blank placeholder, so typing needs no
        // erasing first; nothing available on a card is still a figure.
        balance:
            shownToday === 0 && !isCreditType(account.type)
                ? ""
                : amountToText(shownToday, account.currency),
        asOf: dayToText(today),
        today,
        creditLimit:
            account.creditLimit === null ? "" : amountToText(account.creditLimit, account.currency),
        statementClosingDay: account.statementClosingDay?.toString() ?? "",
        paymentDueDay: account.paymentDueDay?.toString() ?? "",
        paymentAccountId: account.paymentAccountId ?? "",
        installmentRelease: account.installmentRelease ?? "GRADUAL",
        setAsideAccountId: account.setAsideAccountId ?? "",
        countsInSurplus: account.countsInSurplus,
    };
}

/**
 * How the initial balance comes out of what was typed, for an account that
 * already has something registered (decision 95): what it discounts, and what
 * the list will show when movements after the day typed keep counting.
 * Nothing while the figures do not read.
 */
function Derivation({
    account,
    currency,
    balance,
    asOf,
    creditLimit,
    transactions,
    statements,
    holdings,
    timezone,
}: {
    account: Account;
    currency: Currency;
    balance: string;
    asOf: string;
    creditLimit: string;
    transactions: TransactionWithItems[];
    statements: CreditStatement[];
    holdings: Holdings;
    timezone: string;
}): JSX.Element | null {
    const credit = isCreditType(account.type);
    const shown = parseAmount(balance.trim() === "" ? "0" : balance, currency);
    const limit = parseAmount(creditLimit, currency);
    const day = parseDay(asOf);
    if ("error" in shown || "error" in day || (credit && "error" in limit)) return null;

    const sized = {
        ...account,
        creditLimit: credit && "value" in limit ? limit.value : null,
        capitalFactor: 0,
    };
    const { upTo, after } = splitAt(account.id, day.value, transactions, statements, timezone);
    const held = credit ? reservedInstallments(sized, holdings, day.value, day.value) : 0;
    if (upTo.length === 0 && after.length === 0 && held === 0) return null;

    const gap = initialBalanceFor(
        sized,
        shown.value,
        day.value,
        transactions,
        statements,
        holdings,
        timezone,
    );
    const opening = openingFor(
        sized,
        shown.value,
        day.value,
        transactions,
        statements,
        holdings,
        timezone,
    );
    const initialBalance = opening.initialBalance;
    const opened = { ...sized, ...opening };

    // What the list will show, with everything registered and every cuota to come.
    const today = timestampToDay(new Date().toISOString(), timezone);
    const listed = listedBalance(opened, transactions, holdings, today);
    const listedShown =
        availableCredit(
            sized,
            listed,
            credit ? reservedInstallments(opened, holdings, undefined, today) : 0,
        ) ?? listed;

    const count = (n: number): string => `${String(n)} movimiento${n === 1 ? "" : "s"}`;
    return (
        <p className="rounded-lg bg-subtle px-3 py-2 text-sm text-ink-soft">
            {credit ? "Deuda inicial calculada: " : "Saldo inicial calculado: "}
            <span className="font-medium text-ink tabular-nums">
                {formatMoney(credit ? -initialBalance : initialBalance, currency)}
            </span>
            . Descuenta {count(upTo.length)} hasta el {dayToText(day.value)}
            {held > 0 && ` y ${formatMoney(held, currency)} que toman las compras en cuotas`}.
            {opening.capitalFactor !== 0 &&
                ` Las compras con interés toman ${formatMoney(Math.abs(gap), currency)} ${gap < 0 ? "más" : "menos"} de lo estimado, una diferencia que se irá a medida que las pagues.`}
            {after.length > 0 &&
                ` La lista mostrará ${formatMoney(listedShown, currency)}, con ${count(after.length)} posterior${after.length === 1 ? "" : "es"}.`}
        </p>
    );
}

/**
 * Logical deletion, behind a confirmation that says what it keeps.
 */
function DeleteAccount({ account }: { account: Account }): JSX.Element {
    const leave = useLeave();
    const remove = useAccounts((s) => s.remove);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the account and goes back to where it was opened from.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(account.id);
            await leave.back("/cuentas");
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo eliminar");
        }
    }

    return (
        <Card
            title="Eliminar cuenta"
            description="Deja de aparecer al elegir una cuenta, en saldos y en totales. Sus transacciones se conservan y siguen contando en el presupuesto de su mes."
        >
            {confirming ? (
                <div className="space-y-3">
                    <p className="text-sm text-ink-soft">
                        ¿Eliminar <strong>{account.name}</strong>? Podrás restaurarla desde la lista
                        de cuentas.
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
                    Eliminar cuenta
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
