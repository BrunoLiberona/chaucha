import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AmountInput, Button, DateInput, Field, Input, Select } from "../components/form";
import { MonthPicker } from "../components/monthPicker";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { dayToText, parseDay } from "../lib/dates";
import {
    NO_ACCOUNT,
    filterMovements,
    hasFilters,
    readFilters,
    writeFilters,
    type MovementFilters,
} from "../lib/movementFilters";
import { backTo, useRememberSearch } from "../lib/listSearch";
import { amountToText, formatMoney, parseAmount } from "../lib/money";
import { BACK } from "../lib/scroll";
import { statementFigures } from "../lib/statements";
import { hasBreakdown, timestampToDay, transactionTotal } from "../lib/transactions";
import { TYPE_KIND_LABELS, formatYearMonth, typeLabel } from "../lib/transactionTypes";
import { transferLegs } from "../lib/transfers";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, TransactionType, TypeKind, User } from "../types";

/**
 * RF4: the user's transactions, newest first and grouped by the day they fall
 * on where the user lives. A transfer shows as a single movement (RF5).
 *
 * RF6: one month at a time, or a range of days, narrowed by the filters. They
 * live in the URL, so the monthly summary can link to a category's movements.
 */
export default function Transactions(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const status = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const load = useTransactions((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);
    const statementsStatus = useStatements((s) => s.status);
    const statements = useStatements((s) => s.statements);
    const payments = useStatements((s) => s.payments);
    const loadStatements = useStatements((s) => s.load);

    // Breakdowns show under their transaction until the user collapses them all.
    const [showItems, setShowItems] = useState(true);
    const [searchParams, setSearchParams] = useSearchParams();
    useRememberSearch("/movimientos", searchParams);

    // Rows name their account and category, so those are read first, and
    // the statements for filtering on one.
    useEffect(() => {
        void load();
        void loadAccounts();
        void loadTypes();
        void loadStatements();
    }, [load, loadAccounts, loadTypes, loadStatements]);

    if (!user) return null;

    const ready = [status, accountsStatus, typesStatus, statementsStatus].every(
        (s) => s === "ready",
    );
    const filters = readFilters(searchParams, user.timezone);

    // The statement filtered on, with the movements it holds.
    const statement = statements.find((candidate) => candidate.id === filters.statementId);
    const card = accounts.find((account) => account.id === statement?.accountId);
    const inStatement = new Set(
        statement && card
            ? statementFigures(
                  statement,
                  card,
                  statements,
                  transactions,
                  payments,
                  user.timezone,
                  timestampToDay(new Date().toISOString(), user.timezone),
              ).movements.map((transaction) => transaction.id)
            : [],
    );
    const shown = filterMovements(transactions, filters, types, user.timezone, inStatement);

    /**
     * Applies a change to the filters, replacing the URL rather than piling
     * up history on every keystroke.
     */
    function change(changes: Partial<MovementFilters>): void {
        setSearchParams(writeFilters({ ...filters, ...changes }), { replace: true });
    }

    // The legs of each transfer, which show together as one row.
    const legsOf = new Map<string, TransactionWithItems[]>();
    for (const transaction of shown) {
        if (transaction.transferId === null) continue;
        legsOf.set(transaction.transferId, [
            ...(legsOf.get(transaction.transferId) ?? []),
            transaction,
        ]);
    }

    // Consecutive transactions of the same day share a heading; the list is
    // already sorted newest first. A transfer takes the place of its first
    // leg, and both legs share the instant, so they fall on the same day.
    const days: { day: string; transactions: TransactionWithItems[] }[] = [];
    for (const transaction of shown) {
        if (transaction.transferId && legsOf.get(transaction.transferId)?.[0] !== transaction) {
            continue;
        }
        const day = timestampToDay(transaction.timestamp, user.timezone);
        const last = days.at(-1);
        if (last?.day === day) last.transactions.push(transaction);
        else days.push({ day, transactions: [transaction] });
    }

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">Movimientos</h1>
                    <Link
                        to={backTo("/dashboard")}
                        state={BACK}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-2">
                        <Link
                            to="/movimientos/nueva"
                            className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                        >
                            Nueva transacción
                        </Link>
                        <Link
                            to="/movimientos/traspasos/nuevo"
                            className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                        >
                            Nuevo traspaso
                        </Link>
                    </div>
                    {ready && shown.some(hasBreakdown) && (
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                                setShowItems(!showItems);
                            }}
                        >
                            {showItems ? "Contraer ítems" : "Expandir ítems"}
                        </Button>
                    )}
                </div>

                {statement && (
                    <div className="flex items-center justify-between gap-2 rounded-2xl bg-white px-4 py-3 text-sm shadow-sm">
                        <Link
                            to={`/facturaciones/${statement.id}`}
                            className="text-slate-700 underline"
                        >
                            Facturación del {dayToText(statement.startDate)} al{" "}
                            {dayToText(statement.endDate)} de{" "}
                            {accounts.find((account) => account.id === statement.accountId)?.name}
                        </Link>
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                                change({ statementId: null });
                            }}
                        >
                            Quitar
                        </Button>
                    </div>
                )}

                {filters.statementId === null && filters.from === null && filters.to === null && (
                    <MonthPicker
                        month={filters.month}
                        onChange={(month) => {
                            change({ month });
                        }}
                    />
                )}

                {ready && (
                    <FilterPanel
                        filters={filters}
                        types={types}
                        accounts={accounts}
                        user={user}
                        onChange={change}
                    />
                )}

                {!ready ? (
                    <p className="text-sm text-slate-500">Cargando…</p>
                ) : days.length === 0 ? (
                    <section className="rounded-2xl bg-white p-6 shadow-sm">
                        <p className="text-sm text-slate-600">
                            {transactions.length === 0
                                ? "Todavía no registras transacciones."
                                : hasFilters(filters)
                                  ? "Ningún movimiento coincide con los filtros."
                                  : `No hay movimientos en ${formatYearMonth(filters.month)}.`}
                        </p>
                    </section>
                ) : (
                    days.map(({ day, transactions: ofDay }) => (
                        <section
                            key={day}
                            aria-labelledby={`day-${day}`}
                            className="rounded-2xl bg-white shadow-sm"
                        >
                            <h2
                                id={`day-${day}`}
                                className="px-4 pt-4 text-sm font-medium text-slate-500 first-letter:uppercase"
                            >
                                {formatDay(day)}
                            </h2>
                            <ul className="divide-y divide-slate-100">
                                {ofDay.map((transaction) => {
                                    const legs = transaction.transferId
                                        ? transferLegs(legsOf.get(transaction.transferId) ?? [])
                                        : null;
                                    return legs && transaction.transferId ? (
                                        <TransferRow
                                            key={transaction.transferId}
                                            transferId={transaction.transferId}
                                            {...legs}
                                            accounts={accounts}
                                            types={types}
                                        />
                                    ) : (
                                        <TransactionRow
                                            key={transaction.id}
                                            transaction={transaction}
                                            accounts={accounts}
                                            types={types}
                                            showItems={showItems}
                                        />
                                    );
                                })}
                            </ul>
                        </section>
                    ))
                )}
            </div>
        </div>
    );
}

/**
 * The filters beyond the month, folded away until the user opens them, or
 * open when the URL already brings some. The fields keep the text as typed and
 * apply it once it reads as a value, so a half-typed amount or day does not
 * empty the list.
 */
function FilterPanel({
    filters,
    types,
    accounts,
    user,
    onChange,
}: {
    filters: MovementFilters;
    types: TransactionType[];
    accounts: Account[];
    user: User;
    onChange: (changes: Partial<MovementFilters>) => void;
}): JSX.Element {
    const kinds = Object.keys(TYPE_KIND_LABELS) as TypeKind[];
    const sorted = [...types].sort((a, b) =>
        typeLabel(a, types).localeCompare(typeLabel(b, types), "es"),
    );
    // Open or folded is the user's call; the URL's filters only set how it starts.
    const [open, setOpen] = useState(hasFilters(filters));
    const [texts, setTexts] = useState({
        name: filters.name,
        from: filters.from === null ? "" : dayToText(filters.from),
        to: filters.to === null ? "" : dayToText(filters.to),
        min: filters.min === null ? "" : amountToText(filters.min, user.baseCurrency),
        max: filters.max === null ? "" : amountToText(filters.max, user.baseCurrency),
    });

    /**
     * Keeps a field's text and applies it when it reads as a value: empty
     * means no filter, and anything unreadable leaves the filter as it was.
     */
    function type(field: keyof typeof texts, text: string): void {
        setTexts({ ...texts, [field]: text });
        if (field === "name") {
            onChange({ name: text });
        } else if (text.trim() === "") {
            onChange({ [field]: null });
        } else if (field === "from" || field === "to") {
            const parsed = parseDay(text);
            if ("value" in parsed) onChange({ [field]: parsed.value });
        } else {
            const parsed = parseAmount(text, user.baseCurrency);
            if ("value" in parsed) onChange({ [field]: parsed.value });
        }
    }

    /**
     * Empties every field and filter, keeping the month.
     */
    function clear(): void {
        setTexts({ name: "", from: "", to: "", min: "", max: "" });
        onChange({
            from: null,
            to: null,
            statementId: null,
            name: "",
            typeId: null,
            accountId: null,
            min: null,
            max: null,
        });
    }

    return (
        <details
            open={open}
            onToggle={(event) => {
                setOpen(event.currentTarget.open);
            }}
            className="rounded-2xl bg-white shadow-sm"
        >
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-slate-700">
                Filtros
            </summary>
            <div className="space-y-4 px-4 pb-4">
                <Field label="Nombre">
                    <Input
                        value={texts.name}
                        maxLength={80}
                        onChange={(event) => {
                            type("name", event.target.value);
                        }}
                    />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Categoría">
                        <Select
                            value={filters.typeId ?? ""}
                            onChange={(event) => {
                                onChange({ typeId: event.target.value || null });
                            }}
                        >
                            <option value="">Todas</option>
                            {kinds.map((kind) => (
                                <optgroup key={kind} label={TYPE_KIND_LABELS[kind]}>
                                    {sorted
                                        .filter((candidate) => candidate.kind === kind)
                                        .map((candidate) => (
                                            <option key={candidate.id} value={candidate.id}>
                                                {candidate.icon} {typeLabel(candidate, types)}
                                                {candidate.deletedAt ? " (eliminada)" : ""}
                                            </option>
                                        ))}
                                </optgroup>
                            ))}
                        </Select>
                    </Field>

                    <Field label="Cuenta">
                        <Select
                            value={filters.accountId ?? ""}
                            onChange={(event) => {
                                onChange({ accountId: event.target.value || null });
                            }}
                        >
                            <option value="">Todas</option>
                            {accounts.map((account) => (
                                <option key={account.id} value={account.id}>
                                    {account.name}
                                    {account.deletedAt ? " (eliminada)" : ""}
                                </option>
                            ))}
                            <option value={NO_ACCOUNT}>Sin cuenta (purgada)</option>
                        </Select>
                    </Field>
                </div>

                {/* A range of days replaces the month while either end is set. */}
                <div className="grid gap-4 sm:grid-cols-2">
                    {(
                        [
                            ["from", "Desde"],
                            ["to", "Hasta"],
                        ] as const
                    ).map(([field, label]) => (
                        <Field key={field} label={label}>
                            <DateInput
                                value={texts[field]}
                                onChange={(event) => {
                                    type(field, event.target.value);
                                }}
                                onPick={(text) => {
                                    type(field, text);
                                }}
                            />
                        </Field>
                    ))}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    {(
                        [
                            ["min", "Monto mínimo"],
                            ["max", "Monto máximo"],
                        ] as const
                    ).map(([field, label]) => (
                        <Field key={field} label={label}>
                            <AmountInput
                                currency={user.baseCurrency}
                                value={texts[field]}
                                onChange={(event) => {
                                    type(field, event.target.value);
                                }}
                            />
                        </Field>
                    ))}
                </div>

                {hasFilters(filters) && (
                    <Button type="button" variant="ghost" onClick={clear}>
                        Limpiar filtros
                    </Button>
                )}
            </div>
        </details>
    );
}

/**
 * A day as a heading, such as "martes 29 de septiembre". The year shows only
 * when it is not the current one.
 */
function formatDay(day: string): string {
    const [year, month, date] = day.split("-").map(Number);
    const sameYear = year === new Date().getFullYear();
    return format(
        new Date(year, month - 1, date),
        sameYear ? "EEEE d 'de' MMMM" : "EEEE d 'de' MMMM 'de' yyyy",
        { locale: es },
    );
}

/**
 * One transaction: its name, where it happened and in what category, and its
 * signed total. Deleted accounts and categories keep showing their names (RF2,
 * RF3); a purged account leaves the transaction without one.
 */
function TransactionRow({
    transaction,
    accounts,
    types,
    showItems,
}: {
    transaction: TransactionWithItems;
    accounts: Account[];
    types: TransactionType[];
    showItems: boolean;
}): JSX.Element {
    const accountName = accountLabel(transaction.accountId, accounts);

    // One category by name; a breakdown across several, by how many.
    const typeIds = [...new Set(transaction.items.map((item) => item.typeId))];
    const type = types.find((candidate) => candidate.id === typeIds[0]);
    const category =
        typeIds.length > 1
            ? `${String(typeIds.length)} categorías`
            : type
              ? `${typeLabel(type, types)}${type.deletedAt ? " (eliminada)" : ""}`
              : "Sin categoría";

    const total = transactionTotal(transaction.items);
    const currency = transaction.items[0]?.currency ?? "";

    // Three lines of the breakdown at first, so a long receipt does not take
    // over the list; the rest open from the list itself.
    const [allItems, setAllItems] = useState(false);
    const items = showItems && hasBreakdown(transaction) ? transaction.items : [];
    const shown = allItems ? items : items.slice(0, 3);
    const hidden = items.length - shown.length;

    // The link covers the transaction itself; the breakdown sits outside it,
    // since its button cannot live inside a link.
    return (
        <li className="p-4 transition hover:bg-slate-50">
            <Link
                to={`/movimientos/${transaction.id}`}
                className="flex items-center justify-between gap-4"
            >
                <div className="flex min-w-0 items-center gap-3">
                    <span aria-hidden="true" className="text-xl">
                        {typeIds.length === 1 && type ? type.icon : "🧾"}
                    </span>
                    <div className="min-w-0">
                        <p className="truncate font-medium text-slate-900">{transaction.name}</p>
                        <p className="truncate text-sm text-slate-600">
                            {accountName} · {category}
                        </p>
                    </div>
                </div>
                <p
                    className={`shrink-0 font-medium tabular-nums ${
                        total > 0 ? "text-emerald-700" : "text-slate-900"
                    }`}
                >
                    {signedMoney(total, currency)}
                </p>
            </Link>

            {shown.length > 0 && (
                <ul
                    aria-label={`Ítems de ${transaction.name}`}
                    className="mt-2 ml-9 space-y-1 border-l border-slate-200 pl-3 text-sm text-slate-600"
                >
                    {shown.map((item) => {
                        const itemType = types.find((candidate) => candidate.id === item.typeId);
                        return (
                            <li key={item.id} className="flex justify-between gap-3">
                                <span className="min-w-0 truncate">
                                    {item.name}
                                    {item.quantity > 1 && ` ×${String(item.quantity)}`}
                                    {itemType && (
                                        <span className="text-slate-400">
                                            {" "}
                                            · {typeLabel(itemType, types)}
                                        </span>
                                    )}
                                </span>
                                <span className="shrink-0 tabular-nums">
                                    {signedMoney(item.amount, item.currency)}
                                </span>
                            </li>
                        );
                    })}
                    {(hidden > 0 || allItems) && items.length > 3 && (
                        <li>
                            <button
                                type="button"
                                aria-expanded={allItems}
                                className="font-medium text-slate-500 underline-offset-2 hover:text-slate-900 hover:underline"
                                onClick={() => {
                                    setAllItems(!allItems);
                                }}
                            >
                                {allItems
                                    ? "Ver menos"
                                    : hidden === 1
                                      ? "Ver 1 ítem más"
                                      : `Ver ${String(hidden)} ítems más`}
                            </button>
                        </li>
                    )}
                </ul>
            )}
        </li>
    );
}

/**
 * An account by name, marked when it was deleted (RF2); a purged one is gone.
 */
function accountLabel(accountId: string | null, accounts: Account[]): string {
    const account = accounts.find((candidate) => candidate.id === accountId);
    return account ? `${account.name}${account.deletedAt ? " (eliminada)" : ""}` : "Sin cuenta";
}

/**
 * A transfer as one movement (RF5): from which account to which, and how much
 * moved. It is neither spending nor income, so the amount carries no sign;
 * across currencies it shows what left and what arrived.
 */
function TransferRow({
    transferId,
    from,
    to,
    accounts,
    types,
}: {
    transferId: string;
    from: TransactionWithItems;
    to: TransactionWithItems;
    accounts: Account[];
    types: TransactionType[];
}): JSX.Element {
    const [sent] = from.items;
    const [arrived] = to.items;
    const type = types.find((candidate) => candidate.id === sent.typeId);
    const leaving = formatMoney(-sent.amount, sent.currency);
    const amount =
        sent.currency === arrived.currency
            ? leaving
            : `${leaving} → ${formatMoney(arrived.amount, arrived.currency)}`;

    return (
        <li className="p-4 transition hover:bg-slate-50">
            <Link
                to={`/movimientos/traspasos/${transferId}`}
                className="flex items-center justify-between gap-4"
            >
                <div className="flex min-w-0 items-center gap-3">
                    <span aria-hidden="true" className="text-xl">
                        {type?.icon ?? "🔁"}
                    </span>
                    <div className="min-w-0">
                        <p className="truncate font-medium text-slate-900">{from.name}</p>
                        <p className="truncate text-sm text-slate-600">
                            {accountLabel(from.accountId, accounts)} →{" "}
                            {accountLabel(to.accountId, accounts)}
                        </p>
                    </div>
                </div>
                <p className="shrink-0 font-medium text-slate-600 tabular-nums">{amount}</p>
            </Link>
        </li>
    );
}

/**
 * An amount with its sign in front, "-$25.990" or "+$900.000": the Chilean
 * format puts the minus after the currency sign, which reads worse.
 */
function signedMoney(amount: number, currency: string): string {
    const sign = amount > 0 ? "+" : amount < 0 ? "-" : "";
    return sign + formatMoney(Math.abs(amount), currency);
}
