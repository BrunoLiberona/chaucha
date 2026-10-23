import type { JSX } from "react";
import { useEffect } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { BACK } from "../lib/scroll";
import { STATEMENT_STATE_LABELS, statementFigures } from "../lib/statements";
import { timestampToDay } from "../lib/transactions";
import { useAccounts } from "../stores/accounts";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";

/**
 * RF2: the statements of one card, newest first, with what each billed, what
 * was paid of it and where it stands.
 */
export default function Statements(): JSX.Element | null {
    const { id } = useParams();
    const user = useSession((s) => s.user);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);
    const status = useStatements((s) => s.status);
    const statements = useStatements((s) => s.statements);
    const payments = useStatements((s) => s.payments);
    const load = useStatements((s) => s.load);

    useEffect(() => {
        void loadAccounts();
        void loadTransactions();
        void load();
    }, [loadAccounts, loadTransactions, load]);

    if (!user) return null;
    if ([accountsStatus, transactionsStatus, status].some((s) => s !== "ready")) {
        return <p className="p-8 text-sm text-slate-500">Cargando…</p>;
    }

    const card = accounts.find((account) => account.id === id);
    if (!card || card.deletedAt || card.type !== "CREDIT_CARD") {
        return <Navigate to="/cuentas" replace />;
    }
    const today = timestampToDay(new Date().toISOString(), user.timezone);
    const own = statements.filter((statement) => statement.accountId === card.id).reverse();

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                        <h1 className="text-xl font-semibold text-slate-900">Facturaciones</h1>
                        <p className="truncate text-sm text-slate-600">{card.name}</p>
                    </div>
                    <Link
                        to="/cuentas"
                        state={BACK}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                <section className="rounded-2xl bg-white shadow-sm">
                    {card.statementClosingDay === null && (
                        <p className="p-6 text-sm text-slate-600">
                            Indica el día de facturación de la tarjeta para ver sus períodos.{" "}
                            <Link to={`/cuentas/${card.id}`} className="font-medium underline">
                                Editar la tarjeta
                            </Link>
                        </p>
                    )}
                    {card.statementClosingDay !== null && own.length === 0 && (
                        <p className="p-6 text-sm text-slate-600">Todavía no hay períodos.</p>
                    )}
                    {own.length > 0 && (
                        <ul className="divide-y divide-slate-100">
                            {own.map((statement) => {
                                const figures = statementFigures(
                                    statement,
                                    card,
                                    statements,
                                    transactions,
                                    payments,
                                    user.timezone,
                                    today,
                                );
                                const remaining = figures.billed - figures.paid;
                                return (
                                    <li key={statement.id}>
                                        <Link
                                            to={`/facturaciones/${statement.id}`}
                                            className="flex items-start justify-between gap-4 p-4 transition hover:bg-slate-50"
                                        >
                                            <div className="min-w-0">
                                                <p className="font-medium text-slate-900">
                                                    {dayToText(statement.startDate)} al{" "}
                                                    {dayToText(statement.endDate)}
                                                </p>
                                                <p className="text-sm text-slate-600">
                                                    {STATEMENT_STATE_LABELS[figures.state]}
                                                    {statement.dueDate &&
                                                        ` · vence el ${dayToText(statement.dueDate)}`}
                                                </p>
                                            </div>
                                            <div className="shrink-0 text-right">
                                                <p className="font-medium text-slate-900 tabular-nums">
                                                    {formatMoney(figures.billed, card.currency)}
                                                </p>
                                                {figures.state === "PARTIALLY_PAID" && (
                                                    <p className="text-xs text-slate-500">
                                                        faltan{" "}
                                                        {formatMoney(remaining, card.currency)}
                                                    </p>
                                                )}
                                            </div>
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>
            </div>
        </div>
    );
}
