import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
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
import { amountToText, formatAmountInput } from "../lib/money";
import { transferSchema, type TransferFormValues, type TransferValues } from "../lib/schemas";
import { dayToTimestamp, timestampToDay } from "../lib/transactions";
import { selectableTypes, typeLabel } from "../lib/transactionTypes";
import { transferLegs } from "../lib/transfers";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, TransactionType, User } from "../types";

/** The two legs of a stored transfer, as the form reads them. */
interface Legs {
    id: string;
    from: TransactionWithItems;
    to: TransactionWithItems;
}

/**
 * RF5: registering a transfer between two accounts
 * (`/movimientos/traspasos/nuevo`), or editing and deleting one
 * (`/movimientos/traspasos/:id`).
 */
export default function TransferEditor(): JSX.Element | null {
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
    const pair = id
        ? transferLegs(transactions.filter((transaction) => transaction.transferId === id))
        : null;
    const legs = id && pair ? { id, ...pair } : undefined;
    const hasAccounts = accounts.filter((account) => !account.deletedAt).length >= 2;

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">
                        {id ? "Editar traspaso" : "Nuevo traspaso"}
                    </h1>
                    <Link
                        to="/movimientos"
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                {!ready && <p className="text-sm text-slate-500">Cargando…</p>}

                {ready && id && !legs && (
                    <Alert tone="info">
                        Ese traspaso no existe o fue eliminado.{" "}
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
                        Para registrar un traspaso necesitas al menos dos cuentas.{" "}
                        <Link
                            to="/cuentas/nueva"
                            className="font-medium underline underline-offset-2"
                        >
                            Crear una cuenta
                        </Link>
                    </Alert>
                )}

                {ready && (legs ?? (!id && hasAccounts)) && (
                    <>
                        {/* Keyed so that moving between transfers starts a fresh form. */}
                        <TransferForm
                            key={legs?.id ?? "new"}
                            legs={legs}
                            accounts={accounts}
                            types={types}
                            user={user}
                        />
                        {legs && <DeleteTransfer legs={legs} />}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * The transfer's properties: where the money leaves from and where it goes,
 * how much, and when. What arrives is asked apart only across currencies.
 */
function TransferForm({
    legs,
    accounts,
    types,
    user,
}: {
    legs: Legs | undefined;
    accounts: Account[];
    types: TransactionType[];
    user: User;
}): JSX.Element {
    const navigate = useNavigate();
    const create = useTransactions((s) => s.createTransfer);
    const update = useTransactions((s) => s.updateTransfer);
    const [failure, setFailure] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        control,
        getValues,
        setValue,
        formState: { errors, isSubmitting },
    } = useForm<TransferFormValues, unknown, TransferValues>({
        resolver: zodResolver(transferSchema),
        defaultValues: toFormValues(legs, accounts, types, user),
    });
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
     * the amount typed for it is rewritten in it.
     */
    function changeAccount(side: "from" | "to", accountId: string): void {
        const account = accounts.find((candidate) => candidate.id === accountId);
        if (!account) return;
        const field = side === "from" ? "amount" : "received";
        setValue(side === "from" ? "fromCurrency" : "toCurrency", account.currency);
        setValue(field, formatAmountInput(getValues(field), account.currency, false));
    }

    /**
     * Stores the transfer and goes back to the list. An unchanged day keeps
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
            if (legs) await update(legs.id, input);
            else await create(input);
            // Back to the month it landed in, which may not be the current one.
            await navigate(`/movimientos?mes=${values.day.slice(0, 7)}`);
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

                <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting ? "Guardando…" : legs ? "Guardar cambios" : "Registrar traspaso"}
                </Button>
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
 * The form's starting text: the transfer as its legs store it, or a blank one
 * for today from the first active account to the second, in the Traspaso
 * category.
 */
function toFormValues(
    legs: Legs | undefined,
    accounts: Account[],
    types: TransactionType[],
    user: User,
): TransferFormValues {
    if (!legs) {
        const [from, to] = accounts.filter((account) => !account.deletedAt);
        const wildcard = types.find((type) => type.isSystem && type.kind === "TRANSFER");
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
            baseRate: "",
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
        baseRate: new Intl.NumberFormat("es-CL", {
            maximumFractionDigits: 6,
            useGrouping: false,
        }).format(sent.exchangeRate),
    };
}

/**
 * Deletion of the whole transfer, behind a confirmation: neither leg can be
 * deleted alone, and a deleted transfer cannot be restored.
 */
function DeleteTransfer({ legs }: { legs: Legs }): JSX.Element {
    const navigate = useNavigate();
    const remove = useTransactions((s) => s.removeTransfer);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the transfer and goes back to the list.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(legs.id);
            await navigate("/movimientos");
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
                    <p className="text-sm text-slate-700">
                        ¿Eliminar <strong>{legs.from.name}</strong>? No se puede deshacer.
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
