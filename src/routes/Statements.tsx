import type { JSX } from "react";
import { useEffect } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { STATEMENT_STATE_LABELS, pendingCuotas, statementFigures } from "../lib/statements";
import { timestampToDay } from "../lib/transactions";
import { useAccounts } from "../stores/accounts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { BackLink, PageHeader } from "../components/ui";

/**
 * RF2: the statements of one card, newest first, with what each billed, what
 * was paid of it and where it stands. A statement opened from here goes back
 * here; from anywhere else, to every card's statements.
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
    const recurringStatus = useRecurring((s) => s.status);
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const loadRecurring = useRecurring((s) => s.load);
    const installmentsStatus = useInstallments((s) => s.status);
    const purchases = useInstallments((s) => s.purchases);
    const cuotas = useInstallments((s) => s.cuotas);
    const loadInstallments = useInstallments((s) => s.load);

    useEffect(() => {
        void loadAccounts();
        void loadTransactions();
        void load();
        void loadRecurring();
        void loadInstallments();
    }, [loadAccounts, loadTransactions, load, loadRecurring, loadInstallments]);

    if (!user) return null;
    if (
        [accountsStatus, transactionsStatus, status, recurringStatus, installmentsStatus].some(
            (s) => s !== "ready",
        )
    ) {
        return <p className="p-8 text-sm text-muted">Cargando…</p>;
    }

    const card = accounts.find((account) => account.id === id);
    if (!card || card.deletedAt || card.type !== "CREDIT_CARD") {
        return <Navigate to="/cuentas" replace />;
    }
    const today = timestampToDay(new Date().toISOString(), user.timezone);

    // Newest first, and the paid ones folded away below what is left to pay.
    const own = statements
        .filter((statement) => statement.accountId === card.id)
        .reverse()
        .map((statement) => ({
            statement,
            figures: statementFigures(
                statement,
                card,
                statements,
                transactions,
                payments,
                pendingCuotas(statement, purchases, recurring, [...occurrences, ...cuotas]),
                user.timezone,
                today,
            ),
        }));
    const pending = own.filter(({ figures }) => figures.state !== "PAID");
    const paid = own.filter(({ figures }) => figures.state === "PAID");
    const money = (amount: number): string => formatMoney(amount, card.currency);

    /**
     * The statements given, one row each.
     */
    function list(rows: typeof own): JSX.Element {
        return (
            <ul className="divide-y divide-line">
                {rows.map(({ statement, figures }) => (
                    <li key={statement.id}>
                        <Link
                            to={`/facturaciones/${statement.id}`}
                            state={{ list: "card" }}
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
                                    {money(figures.billed)}
                                </p>
                                {(figures.state === "PARTIALLY_PAID" ||
                                    (figures.state === "UNPAID" && figures.pending > 0)) && (
                                    <p className="text-xs text-muted">
                                        faltan {money(figures.left)}
                                    </p>
                                )}
                            </div>
                        </Link>
                    </li>
                ))}
            </ul>
        );
    }

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4 lg:max-w-3xl">
                <PageHeader
                    title="Facturaciones"
                    subtitle={card.name}
                    back={<BackLink to={`/facturaciones?tarjeta=${card.id}`} />}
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
                    {pending.length > 0 && list(pending)}
                </section>

                {paid.length > 0 && (
                    <details className="rounded-2xl border border-line bg-surface">
                        <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink-soft">
                            Pagadas ({paid.length})
                        </summary>
                        <div className="border-t border-line">{list(paid)}</div>
                    </details>
                )}
            </div>
        </div>
    );
}
