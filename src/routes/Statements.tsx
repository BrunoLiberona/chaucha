import type { JSX } from "react";
import { useEffect } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { STATEMENT_STATE_LABELS, statementFigures } from "../lib/statements";
import { timestampToDay } from "../lib/transactions";
import { useAccounts } from "../stores/accounts";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { BackLink, PageHeader } from "../components/ui";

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
        return <p className="p-8 text-sm text-muted">Cargando…</p>;
    }

    const card = accounts.find((account) => account.id === id);
    if (!card || card.deletedAt || card.type !== "CREDIT_CARD") {
        return <Navigate to="/cuentas" replace />;
    }
    const today = timestampToDay(new Date().toISOString(), user.timezone);
    const own = statements.filter((statement) => statement.accountId === card.id).reverse();

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4 lg:max-w-3xl">
                <PageHeader
                    title="Facturaciones"
                    subtitle={card.name}
                    back={<BackLink to="/cuentas" />}
                />

                <section className="rounded-2xl border border-line bg-surface">
                    {card.statementClosingDay === null && (
                        <p className="p-6 text-sm text-ink-soft">
                            Indica el día de facturación de la tarjeta para ver sus períodos.{" "}
                            <Link to={`/cuentas/${card.id}`} className="font-medium underline">
                                Editar la tarjeta
                            </Link>
                        </p>
                    )}
                    {card.statementClosingDay !== null && own.length === 0 && (
                        <p className="p-6 text-sm text-ink-soft">Todavía no hay períodos.</p>
                    )}
                    {own.length > 0 && (
                        <ul className="divide-y divide-line">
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
                                            className="flex items-start justify-between gap-4 p-4 transition hover:bg-subtle"
                                        >
                                            <div className="min-w-0">
                                                <p className="font-medium text-ink">
                                                    {dayToText(statement.startDate)} al{" "}
                                                    {dayToText(statement.endDate)}
                                                </p>
                                                <p className="text-sm text-ink-soft">
                                                    {STATEMENT_STATE_LABELS[figures.state]}
                                                    {statement.dueDate &&
                                                        ` · vence el ${dayToText(statement.dueDate)}`}
                                                </p>
                                            </div>
                                            <div className="shrink-0 text-right">
                                                <p className="font-medium text-ink tabular-nums">
                                                    {formatMoney(figures.billed, card.currency)}
                                                </p>
                                                {figures.state === "PARTIALLY_PAID" && (
                                                    <p className="text-xs text-muted">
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
