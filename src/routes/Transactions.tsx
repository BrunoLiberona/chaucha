import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button } from "../components/form";
import { FilterPanel } from "../components/movementFilters";
import { PeriodFilter } from "../components/periodFilter";
import { format } from "date-fns";
import { es } from "date-fns/locale";
import { dayToText } from "../lib/dates";
import {
    filterMovements,
    hasFilters,
    readFilters,
    writeFilters,
    type MovementFilters,
} from "../lib/movementFilters";
import { useFilterSearch, useRememberSearch } from "../lib/listSearch";
import { formatMoney, signedMoney } from "../lib/money";
import { statementFigures } from "../lib/statements";
import { hasBreakdown, timestampToDay, transactionTotal } from "../lib/transactions";
import { formatYearMonth, typeLabel } from "../lib/transactionTypes";
import { transferLegs } from "../lib/transfers";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, TransactionType } from "../types";
import { buttonClass } from "../lib/styles";
import { EmptyState, PageHeader, PlusIcon } from "../components/ui";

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
    const [searchParams, replaceSearch] = useFilterSearch();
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
    const { timezone } = user;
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
     * Applies a change to the filters, on top of the latest ones written.
     */
    function change(changes: Partial<MovementFilters>): void {
        replaceSearch((current) => writeFilters({ ...readFilters(current, timezone), ...changes }));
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
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4 lg:max-w-3xl">
                <PageHeader
                    title="Movimientos"
                    actions={
                        <>
                            <Link
                                to="/movimientos/traspasos/nuevo"
                                className={buttonClass("secondary")}
                            >
                                <PlusIcon />
                                Nuevo traspaso
                            </Link>
                            <Link to="/movimientos/nueva" className={buttonClass()}>
                                <PlusIcon />
                                Nueva transacción
                            </Link>
                        </>
                    }
                />

                {statement && (
                    <div className="flex items-center justify-between gap-2 rounded-2xl border border-line bg-surface px-4 py-3 text-sm">
                        <Link
                            to={`/facturaciones/${statement.id}`}
                            className="text-ink-soft underline"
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

                {filters.statementId === null && (
                    <PeriodFilter
                        label="Período"
                        period={filters}
                        fallbackMonth={filters.month}
                        onChange={(changes) => {
                            change({ ...changes, month: changes.month ?? filters.month });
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

                {ready && shown.some(hasBreakdown) && (
                    <div className="flex justify-end">
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                                setShowItems(!showItems);
                            }}
                        >
                            {showItems ? "Contraer ítems" : "Expandir ítems"}
                        </Button>
                    </div>
                )}

                {!ready ? (
                    <p className="text-sm text-muted">Cargando…</p>
                ) : days.length === 0 ? (
                    <EmptyState
                        title={
                            transactions.length === 0
                                ? "Todavía no registras transacciones."
                                : hasFilters(filters)
                                  ? "Ningún movimiento coincide con los filtros."
                                  : `No hay movimientos en ${formatYearMonth(filters.month)}.`
                        }
                    />
                ) : (
                    <div className="overflow-hidden rounded-2xl border border-line bg-surface">
                        {days.map(({ day, transactions: ofDay }) => (
                            <section
                                key={day}
                                aria-labelledby={`day-${day}`}
                                className="border-t border-line first:border-t-0"
                            >
                                <h2
                                    id={`day-${day}`}
                                    className="bg-subtle px-4 py-2 text-xs font-medium text-muted first-letter:uppercase"
                                >
                                    {formatDay(day)}
                                </h2>
                                <ul className="divide-y divide-line">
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
                        ))}
                    </div>
                )}
            </div>
        </div>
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
        <li className="p-4 transition hover:bg-subtle">
            <Link
                to={`/movimientos/${transaction.id}`}
                className="flex items-center justify-between gap-4"
            >
                <div className="flex min-w-0 items-center gap-3">
                    <span aria-hidden="true" className="text-xl">
                        {typeIds.length === 1 && type ? type.icon : "🧾"}
                    </span>
                    <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{transaction.name}</p>
                        <p className="truncate text-sm text-ink-soft">
                            {accountName} · {category}
                        </p>
                    </div>
                </div>
                <p
                    className={`shrink-0 font-medium tabular-nums ${
                        total > 0 ? "text-positive" : "text-ink"
                    }`}
                >
                    {signedMoney(total, currency)}
                </p>
            </Link>

            {shown.length > 0 && (
                <ul
                    aria-label={`Ítems de ${transaction.name}`}
                    className="mt-2 ml-9 space-y-1 border-l border-line pl-3 text-sm text-ink-soft"
                >
                    {shown.map((item) => {
                        const itemType = types.find((candidate) => candidate.id === item.typeId);
                        return (
                            <li key={item.id} className="flex justify-between gap-3">
                                <span className="min-w-0 truncate">
                                    {item.name}
                                    {item.quantity > 1 && ` ×${String(item.quantity)}`}
                                    {itemType && (
                                        <span className="text-muted">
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
                                className="font-medium text-muted underline-offset-2 hover:text-ink hover:underline"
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
        <li className="p-4 transition hover:bg-subtle">
            <Link
                to={`/movimientos/traspasos/${transferId}`}
                className="flex items-center justify-between gap-4"
            >
                <div className="flex min-w-0 items-center gap-3">
                    <span aria-hidden="true" className="text-xl">
                        {type?.icon ?? "🔁"}
                    </span>
                    <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{from.name}</p>
                        <p className="truncate text-sm text-ink-soft">
                            {accountLabel(from.accountId, accounts)} →{" "}
                            {accountLabel(to.accountId, accounts)}
                        </p>
                    </div>
                </div>
                <p className="shrink-0 font-medium text-ink-soft tabular-nums">{amount}</p>
            </Link>
        </li>
    );
}
