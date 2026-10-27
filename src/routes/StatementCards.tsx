import type { JSX } from "react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { statementFigures } from "../lib/statements";
import { buttonClass } from "../lib/styles";
import { timestampToDay } from "../lib/transactions";
import { useAccounts } from "../stores/accounts";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { EmptyState, PageHeader } from "../components/ui";

/**
 * RF2: every credit card at a glance, with its open period and what falls due
 * next, so the statements need not be looked for under each account. What
 * falls due next is the oldest closed statement left to pay, or the open one
 * when every closed one is paid.
 */
export default function StatementCards(): JSX.Element | null {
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
    const ready = [accountsStatus, transactionsStatus, status].every((s) => s === "ready");
    const today = timestampToDay(new Date().toISOString(), user.timezone);
    const cards = accounts.filter(
        (account) => !account.deletedAt && account.type === "CREDIT_CARD",
    );

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4 lg:max-w-3xl">
                <PageHeader title="Facturaciones" />

                {!ready ? (
                    <p className="text-sm text-muted">Cargando…</p>
                ) : cards.length === 0 ? (
                    <EmptyState
                        title="Todavía no tienes tarjetas de crédito."
                        action={
                            <Link to="/cuentas/nueva" className={buttonClass()}>
                                Nueva cuenta
                            </Link>
                        }
                    >
                        Registra una tarjeta con su día de facturación para ver aquí sus períodos.
                    </EmptyState>
                ) : (
                    cards.map((card) => {
                        const money = (amount: number): string =>
                            formatMoney(amount, card.currency);

                        // Its statements oldest first, each with its figures today.
                        const own = statements
                            .filter((statement) => statement.accountId === card.id)
                            .map((statement) => ({
                                statement,
                                figures: statementFigures(
                                    statement,
                                    card,
                                    statements,
                                    transactions,
                                    payments,
                                    user.timezone,
                                    today,
                                ),
                            }));
                        const open = own.find(({ figures }) => figures.state === "OPEN");
                        const due =
                            own.find(({ figures }) =>
                                ["UNPAID", "PARTIALLY_PAID"].includes(figures.state),
                            ) ?? open;

                        return (
                            <section
                                key={card.id}
                                aria-labelledby={`card-${card.id}`}
                                className="rounded-2xl border border-line bg-surface"
                            >
                                <div className="flex items-center justify-between gap-4 px-4 pt-4">
                                    <h2 id={`card-${card.id}`} className="font-medium text-ink">
                                        {card.name}
                                    </h2>
                                    <Link
                                        to={`/cuentas/${card.id}/facturaciones`}
                                        className="text-sm font-medium text-ink-soft underline hover:text-ink"
                                    >
                                        Ver todas
                                    </Link>
                                </div>

                                {card.statementClosingDay === null ? (
                                    <p className="p-4 text-sm text-ink-soft">
                                        Indica el día de facturación de la tarjeta para ver sus
                                        períodos.{" "}
                                        <Link
                                            to={`/cuentas/${card.id}`}
                                            className="font-medium underline"
                                        >
                                            Editar la tarjeta
                                        </Link>
                                    </p>
                                ) : (
                                    <ul className="divide-y divide-line">
                                        {open && (
                                            <li>
                                                <Link
                                                    to={`/facturaciones/${open.statement.id}`}
                                                    className="flex items-start justify-between gap-4 p-4 transition hover:bg-subtle"
                                                >
                                                    <div className="min-w-0">
                                                        <p className="text-xs text-muted">
                                                            Período abierto
                                                        </p>
                                                        <p className="text-sm text-ink">
                                                            {dayToText(open.statement.startDate)} al{" "}
                                                            {dayToText(open.statement.endDate)}
                                                        </p>
                                                    </div>
                                                    <p className="shrink-0 font-medium text-ink tabular-nums">
                                                        {money(open.figures.billed)}
                                                    </p>
                                                </Link>
                                            </li>
                                        )}
                                        {due && (
                                            <li>
                                                <Link
                                                    to={`/facturaciones/${due.statement.id}`}
                                                    className="flex items-start justify-between gap-4 p-4 transition hover:bg-subtle"
                                                >
                                                    <div className="min-w-0">
                                                        <p className="text-xs text-muted">
                                                            Próximo vencimiento
                                                        </p>
                                                        <p
                                                            className={`text-sm ${
                                                                due.statement.dueDate !== null &&
                                                                due.statement.dueDate < today
                                                                    ? "text-danger"
                                                                    : "text-ink"
                                                            }`}
                                                        >
                                                            {due.statement.dueDate === null
                                                                ? `Cierra el ${dayToText(due.statement.endDate)}`
                                                                : `${due.statement.dueDate < today ? "Venció" : "Vence"} el ${dayToText(due.statement.dueDate)}`}
                                                        </p>
                                                    </div>
                                                    <p className="shrink-0 font-medium text-ink tabular-nums">
                                                        {due === open
                                                            ? money(due.figures.billed)
                                                            : `faltan ${money(due.figures.billed - due.figures.paid)}`}
                                                    </p>
                                                </Link>
                                            </li>
                                        )}
                                    </ul>
                                )}
                            </section>
                        );
                    })
                )}
            </div>
        </div>
    );
}
