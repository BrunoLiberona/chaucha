import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Alert, AmountInput, Button, Card, Field, Input, Select } from "../components/form";
import { ACCOUNT_TYPE_LABELS, currencyLock, isCreditType } from "../lib/accounts";
import { COMMON_CURRENCIES } from "../lib/currencies";
import { amountToText, formatAmountInput } from "../lib/money";
import { accountSchema, type AccountFormValues, type AccountValues } from "../lib/schemas";
import { BACK } from "../lib/scroll";
import { useAccounts } from "../stores/accounts";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import type { Account, Currency } from "../types";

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
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);
    const recurringStatus = useRecurring((s) => s.status);
    const recurring = useRecurring((s) => s.recurring);
    const loadRecurring = useRecurring((s) => s.load);
    const savingsStatus = useSavings((s) => s.status);
    const savings = useSavings((s) => s.savings);
    const loadSavings = useSavings((s) => s.load);

    // The transactions, recurrences and savings say whether the currency can
    // still change.
    useEffect(() => {
        void load();
        void loadTransactions();
        void loadRecurring();
        void loadSavings();
    }, [load, loadTransactions, loadRecurring, loadSavings]);

    const ready = [status, transactionsStatus, recurringStatus, savingsStatus].every(
        (s) => s === "ready",
    );

    // Deleted accounts are not editable: they are restored from the list first.
    const account = accounts.find((candidate) => candidate.id === id && !candidate.deletedAt);
    const locked = account ? currencyLock(account.id, transactions, recurring, savings) : null;
    const title = id ? "Editar cuenta" : "Nueva cuenta";

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
                    <Link
                        to="/cuentas"
                        state={BACK}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                {!ready && <p className="text-sm text-slate-500">Cargando…</p>}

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
 * on debit accounts, a limit and an initial debt on credit ones, and the
 * statement only on cards (decision 22). The currency is fixed once something
 * is recorded in it, and `locked` says what.
 */
function AccountForm({
    account,
    accounts,
    baseCurrency,
    locked,
}: {
    account: Account | undefined;
    accounts: Account[];
    baseCurrency: Currency;
    locked: string | null;
}): JSX.Element {
    const navigate = useNavigate();
    const create = useAccounts((s) => s.create);
    const update = useAccounts((s) => s.update);
    const [failure, setFailure] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        control,
        getValues,
        setValue,
        formState: { errors, isSubmitting },
    } = useForm<AccountFormValues, unknown, AccountValues>({
        resolver: zodResolver(accountSchema),
        defaultValues: toFormValues(account, baseCurrency),
    });
    const type = useWatch({ control, name: "type" });
    const currency = useWatch({ control, name: "currency" });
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

    // A card pays from another debit account. A deleted one is offered only if
    // the card already had it, so an unrelated edit does not drop it silently.
    const payers = accounts.filter(
        (other) =>
            other.id !== account?.id &&
            !isCreditType(other.type) &&
            (!other.deletedAt || other.id === account?.paymentAccountId),
    );

    // The common currencies, plus whichever this account or the user already uses.
    const currencies = COMMON_CURRENCIES.map((option) => option.code);
    for (const extra of [account?.currency, baseCurrency]) {
        if (extra && !currencies.includes(extra)) currencies.push(extra);
    }

    /**
     * Stores the account and goes back to the list.
     */
    async function onSubmit(values: AccountValues): Promise<void> {
        setFailure(null);
        try {
            if (account) await update(account.id, values);
            else await create(values);
            await navigate("/cuentas");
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

                <Field
                    label={credit ? "Deuda inicial" : "Saldo inicial"}
                    error={errors.balance?.message}
                    hint={
                        credit
                            ? `Lo ya usado del cupo al empezar a registrarla, en ${currency}.`
                            : `Lo que tiene la cuenta al empezar a registrarla, en ${currency}.`
                    }
                >
                    <AmountInput
                        {...register("balance")}
                        currency={currency}
                        allowNegative={!credit}
                        placeholder="0"
                    />
                </Field>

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
                    </>
                )}

                {failure && <Alert>{failure}</Alert>}

                <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting ? "Guardando…" : account ? "Guardar cambios" : "Crear cuenta"}
                </Button>
            </form>
        </Card>
    );
}

/**
 * The form's starting text: the account as stored, or a blank one in the
 * user's base currency. A credit account's balance is shown as the positive
 * debt it represents (decision 21).
 */
function toFormValues(account: Account | undefined, baseCurrency: Currency): AccountFormValues {
    if (!account) {
        return {
            name: "",
            institution: "",
            type: "CHECKING",
            currency: baseCurrency,
            balance: "",
            creditLimit: "",
            statementClosingDay: "",
            paymentDueDay: "",
            paymentAccountId: "",
        };
    }

    const balance = isCreditType(account.type) ? -account.initialBalance : account.initialBalance;
    return {
        name: account.name,
        institution: account.institution,
        type: account.type,
        currency: account.currency,
        // A zero shows as the blank placeholder, so typing needs no erasing first.
        balance: balance === 0 ? "" : amountToText(balance, account.currency),
        creditLimit:
            account.creditLimit === null ? "" : amountToText(account.creditLimit, account.currency),
        statementClosingDay: account.statementClosingDay?.toString() ?? "",
        paymentDueDay: account.paymentDueDay?.toString() ?? "",
        paymentAccountId: account.paymentAccountId ?? "",
    };
}

/**
 * Logical deletion, behind a confirmation that says what it keeps.
 */
function DeleteAccount({ account }: { account: Account }): JSX.Element {
    const navigate = useNavigate();
    const remove = useAccounts((s) => s.remove);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the account and goes back to the list, where it shows as deleted.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(account.id);
            await navigate("/cuentas");
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo eliminar");
        }
    }

    return (
        <Card
            title="Eliminar cuenta"
            description="Deja de aparecer en selectores, saldos y totales. Sus transacciones se conservan y siguen contando en el presupuesto de su mes."
        >
            {confirming ? (
                <div className="space-y-3">
                    <p className="text-sm text-slate-700">
                        ¿Eliminar <strong>{account.name}</strong>? Podrás restaurarla desde la lista
                        de cuentas.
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
