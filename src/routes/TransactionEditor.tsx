import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useFieldArray, useForm, useWatch, type UseFormSetValue } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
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
import { amountToText, formatAmountInput, formatMoney, parseAmount } from "../lib/money";
import {
    transactionSchema,
    type TransactionFormValues,
    type TransactionValues,
} from "../lib/schemas";
import { dayToTimestamp, hasBreakdown, timestampToDay } from "../lib/transactions";
import { TYPE_KIND_LABELS, selectableTypes, typeLabel } from "../lib/transactionTypes";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, TransactionType, TypeKind, User } from "../types";

/**
 * RF4: registering a transaction (`/movimientos/nueva`), or editing and
 * deleting one (`/movimientos/:id`).
 */
export default function TransactionEditor(): JSX.Element | null {
    const { id } = useParams();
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

    useEffect(() => {
        void loadTransactions();
        void loadAccounts();
        void loadTypes();
    }, [loadTransactions, loadAccounts, loadTypes]);

    if (!user) return null;

    const ready = [transactionsStatus, accountsStatus, typesStatus].every((s) => s === "ready");
    const transaction = transactions.find((candidate) => candidate.id === id);
    const hasAccounts = accounts.some((account) => !account.deletedAt);

    // A leg of a transfer is edited through its transfer (RF5).
    if (transaction?.transferId) {
        return <Navigate to={`/movimientos/traspasos/${transaction.transferId}`} replace />;
    }

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">
                        {id ? "Editar transacción" : "Nueva transacción"}
                    </h1>
                    <Link
                        to="/movimientos"
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                {!ready && <p className="text-sm text-slate-500">Cargando…</p>}

                {ready && id && !transaction && (
                    <Alert tone="info">
                        Esa transacción no existe o fue eliminada.{" "}
                        <Link
                            to="/movimientos"
                            className="font-medium underline underline-offset-2"
                        >
                            Ver tus movimientos
                        </Link>
                    </Alert>
                )}

                {ready && !id && !hasAccounts && (
                    <Alert tone="info">
                        Para registrar una transacción necesitas una cuenta.{" "}
                        <Link
                            to="/cuentas/nueva"
                            className="font-medium underline underline-offset-2"
                        >
                            Crear una cuenta
                        </Link>
                    </Alert>
                )}

                {ready && (transaction ?? (!id && hasAccounts)) && (
                    <>
                        {/* Keyed so that moving between transactions starts a fresh form. */}
                        <TransactionForm
                            key={transaction?.id ?? "new"}
                            transaction={transaction}
                            accounts={accounts}
                            types={types}
                            user={user}
                        />
                        {transaction && <DeleteTransaction transaction={transaction} />}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * The transaction's properties. A single category and amount by default; the
 * breakdown into items shows only when the user asks for it, or when the
 * transaction already has one.
 */
function TransactionForm({
    transaction,
    accounts,
    types,
    user,
}: {
    transaction: TransactionWithItems | undefined;
    accounts: Account[];
    types: TransactionType[];
    user: User;
}): JSX.Element {
    const navigate = useNavigate();
    const create = useTransactions((s) => s.create);
    const update = useTransactions((s) => s.update);
    const [failure, setFailure] = useState<string | null>(null);

    const initial = toFormValues(transaction, accounts, user);
    const {
        register,
        handleSubmit,
        control,
        getValues,
        setValue,
        formState: { errors, isSubmitting },
    } = useForm<TransactionFormValues, unknown, TransactionValues>({
        resolver: zodResolver(transactionSchema),
        defaultValues: initial,
    });
    const { fields, append, remove } = useFieldArray({ control, name: "items" });
    const [split, currency, direction, items] = useWatch({
        control,
        name: ["split", "currency", "direction", "items"],
    });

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

    /**
     * Follows a new account: its currency becomes the transaction's, and the
     * amounts already typed are rewritten for it.
     */
    function changeAccount(accountId: string): void {
        const account = accounts.find((candidate) => candidate.id === accountId);
        if (!account) return;
        setValue("currency", account.currency);
        getValues("items").forEach((item, index) => {
            setValue(
                itemField(index, "amount"),
                formatAmountInput(item.amount, account.currency, false),
            );
        });
    }

    /**
     * Stores the transaction and goes back to the list. An unchanged day keeps
     * the stored instant, so editing the name does not move it within the day.
     */
    async function onSubmit(values: TransactionValues): Promise<void> {
        setFailure(null);
        const timestamp =
            transaction && values.day === timestampToDay(transaction.timestamp, user.timezone)
                ? transaction.timestamp
                : dayToTimestamp(values.day, user.timezone);
        const input = { ...values, timestamp };
        try {
            if (transaction) await update(transaction.id, input);
            else await create(input);
            // Back to the month it landed in, which may not be the current one.
            await navigate(`/movimientos?mes=${values.day.slice(0, 7)}`);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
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

                <fieldset>
                    <legend className="mb-1.5 text-sm font-medium text-slate-700">
                        Movimiento
                    </legend>
                    <div className="grid grid-cols-2 gap-2">
                        {(
                            [
                                ["OUT", "Sale de la cuenta"],
                                ["IN", "Entra a la cuenta"],
                            ] as const
                        ).map(([value, label]) => (
                            <label
                                key={value}
                                className={`cursor-pointer rounded-lg border px-3 py-2 text-center text-sm transition ${
                                    direction === value
                                        ? "border-slate-900 bg-slate-900 text-white"
                                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                                }`}
                            >
                                <input
                                    {...register("direction")}
                                    type="radio"
                                    value={value}
                                    className="sr-only"
                                />
                                {label}
                            </label>
                        ))}
                    </div>
                </fieldset>

                {split ? (
                    <fieldset className="space-y-3">
                        <legend className="mb-1.5 text-sm font-medium text-slate-700">Ítems</legend>
                        {fields.map((field, index) => (
                            <div
                                key={field.id}
                                role="group"
                                aria-label={`Ítem ${String(index + 1)}`}
                                className="space-y-3 rounded-lg border border-slate-200 p-3"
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
                            <p className="text-sm text-slate-600">
                                Total{" "}
                                <strong className="text-slate-900 tabular-nums">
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

                {currency !== user.baseCurrency && (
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

                {failure && <Alert>{failure}</Alert>}

                <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting
                        ? "Guardando…"
                        : transaction
                          ? "Guardar cambios"
                          : "Registrar transacción"}
                </Button>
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
    return { id: "", name: "", typeId, quantity: "1", amount: "" };
}

/**
 * The form's starting text: the transaction as stored, or a blank one for
 * today on the first active account. A breakdown shows as such when there is
 * more than one line, or when its only line differs from the transaction.
 */
function toFormValues(
    transaction: TransactionWithItems | undefined,
    accounts: Account[],
    user: User,
): TransactionFormValues {
    if (!transaction) {
        const account = accounts.find((candidate) => !candidate.deletedAt);
        const currency = account?.currency ?? user.baseCurrency;
        return {
            name: "",
            day: dayToText(timestampToDay(new Date().toISOString(), user.timezone)),
            accountId: account?.id ?? "",
            currency,
            baseCurrency: user.baseCurrency,
            exchangeRate: "",
            direction: "OUT",
            split: false,
            items: [blankItem("")],
        };
    }

    const [first] = transaction.items;
    const total = transaction.items.reduce((sum, item) => sum + item.amount, 0);
    return {
        name: transaction.name,
        day: dayToText(timestampToDay(transaction.timestamp, user.timezone)),
        accountId: transaction.accountId ?? "",
        currency: first.currency,
        baseCurrency: user.baseCurrency,
        exchangeRate:
            first.currency === user.baseCurrency
                ? ""
                : new Intl.NumberFormat("es-CL", {
                      maximumFractionDigits: 6,
                      useGrouping: false,
                  }).format(first.exchangeRate),
        direction: total > 0 ? "IN" : "OUT",
        split: hasBreakdown(transaction),
        items: transaction.items.map((item) => ({
            id: item.id,
            name: item.name,
            typeId: item.typeId,
            quantity: String(item.quantity),
            amount: amountToText(Math.abs(item.amount), item.currency),
        })),
    };
}

/**
 * Deletion, behind a confirmation: unlike accounts and categories, a deleted
 * transaction cannot be restored.
 */
function DeleteTransaction({ transaction }: { transaction: TransactionWithItems }): JSX.Element {
    const navigate = useNavigate();
    const remove = useTransactions((s) => s.remove);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the transaction and goes back to the list.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(transaction.id);
            await navigate("/movimientos");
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
                    <p className="text-sm text-slate-700">
                        ¿Eliminar <strong>{transaction.name}</strong>? No se puede deshacer.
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
