import type { JSX } from "react";
import { useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { setAsideTotal } from "../lib/setAsides";
import { STATEMENT_STATE_LABELS, pendingCuotas, statementFigures } from "../lib/statements";
import { buttonClass } from "../lib/styles";
import { timestampToDay } from "../lib/transactions";
import { useAccounts } from "../stores/accounts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { Badge, Bar, EmptyState, PageHeader, PlusIcon } from "../components/ui";

/**
 * RF2: every credit card at a glance, with its last two statements not paid
 * yet, oldest first, so the statements need not be looked for under each
 * account. Each one shows what it billed, what was paid of it and what was
 * set aside for it (decision 126), as figures and as a bar. Arriving for
 * one card (`?tarjeta=`), from its account or one of its statements, opens on
 * it.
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
    const setAsides = useStatements((s) => s.setAsides);
    const load = useStatements((s) => s.load);
    const recurringStatus = useRecurring((s) => s.status);
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const loadRecurring = useRecurring((s) => s.load);
    const installmentsStatus = useInstallments((s) => s.status);
    const purchases = useInstallments((s) => s.purchases);
    const cuotas = useInstallments((s) => s.cuotas);
    const loadInstallments = useInstallments((s) => s.load);
    const location = useLocation();
    const focused = new URLSearchParams(location.search).get("tarjeta");
    const ready = [
        accountsStatus,
        transactionsStatus,
        status,
        recurringStatus,
        installmentsStatus,
    ].every((s) => s === "ready");

    useEffect(() => {
        void loadAccounts();
        void loadTransactions();
        void load();
        void loadRecurring();
        void loadInstallments();
    }, [loadAccounts, loadTransactions, load, loadRecurring, loadInstallments]);

    // The card asked for, once the list is there, with a little room above.
    // One already in full view stays put, so the page keeps its title.
    useEffect(() => {
        if (!ready || focused === null) return;
        const box = document
            .getElementById(`card-${focused}`)
            ?.closest("section")
            ?.getBoundingClientRect();
        if (box && (box.top < 0 || box.bottom > window.innerHeight)) {
            window.scrollTo(0, box.top + window.scrollY - 16);
        }
    }, [ready, focused, location.key]);

    if (!user) return null;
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
                                <PlusIcon />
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

                        // The last two not paid yet, oldest first, each with its
                        // figures today and what was set aside for it.
                        const pending = statements
                            .filter((statement) => statement.accountId === card.id)
                            .map((statement) => ({
                                statement,
                                figures: statementFigures(
                                    statement,
                                    card,
                                    statements,
                                    transactions,
                                    payments,
                                    pendingCuotas(statement, purchases, recurring, [
                                        ...occurrences,
                                        ...cuotas,
                                    ]),
                                    user.timezone,
                                    today,
                                ),
                                setAside: setAsideTotal(statement, setAsides, transactions),
                            }))
                            .filter(({ figures }) => figures.state !== "PAID")
                            .slice(-2);
                        const keeps = card.setAsideAccountId !== null;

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
                                ) : pending.length === 0 ? (
                                    <p className="p-4 text-sm text-ink-soft">
                                        No tienes facturaciones por pagar.
                                    </p>
                                ) : (
                                    <ul className="divide-y divide-line">
                                        {pending.map(({ statement, figures, setAside }) => {
                                            const overdue =
                                                figures.state !== "OPEN" &&
                                                statement.dueDate !== null &&
                                                statement.dueDate < today;
                                            const owed = figures.billed + figures.pending;

                                            // Paid, then set aside beyond it.
                                            const extra = Math.max(
                                                Math.min(setAside, owed) - figures.paid,
                                                0,
                                            );

                                            return (
                                                <li key={statement.id}>
                                                    <Link
                                                        to={`/facturaciones/${statement.id}`}
                                                        className="block space-y-3 p-4 transition hover:bg-subtle"
                                                    >
                                                        <div className="flex items-start justify-between gap-4">
                                                            <div className="min-w-0">
                                                                <p className="text-sm text-ink">
                                                                    {dayToText(statement.startDate)}{" "}
                                                                    al{" "}
                                                                    {dayToText(statement.endDate)}
                                                                </p>
                                                                <p
                                                                    className={`text-xs ${overdue ? "font-medium text-danger" : "text-muted"}`}
                                                                >
                                                                    {statement.dueDate === null
                                                                        ? `Cierra el ${dayToText(statement.endDate)}`
                                                                        : `${overdue ? "Venció" : "Vence"} el ${dayToText(statement.dueDate)}`}
                                                                </p>
                                                            </div>
                                                            <div className="shrink-0 text-right">
                                                                <Badge
                                                                    tone={
                                                                        overdue
                                                                            ? "danger"
                                                                            : figures.state ===
                                                                                "OPEN"
                                                                              ? "neutral"
                                                                              : "pending"
                                                                    }
                                                                >
                                                                    {
                                                                        STATEMENT_STATE_LABELS[
                                                                            figures.state
                                                                        ]
                                                                    }
                                                                </Badge>
                                                                <p className="mt-1 font-medium text-ink tabular-nums">
                                                                    {figures.state === "OPEN"
                                                                        ? money(figures.billed)
                                                                        : `faltan ${money(figures.left)}`}
                                                                </p>
                                                            </div>
                                                        </div>
                                                        <Bar
                                                            total={owed}
                                                            segments={[
                                                                {
                                                                    value: figures.paid,
                                                                    tone: "positive",
                                                                },
                                                                {
                                                                    value: extra,
                                                                    tone: "positive-soft",
                                                                },
                                                            ]}
                                                        />
                                                        <dl className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-soft tabular-nums">
                                                            <div className="flex items-center gap-1.5">
                                                                <dt>Gastado</dt>
                                                                <dd className="font-medium text-ink">
                                                                    {money(figures.billed)}
                                                                </dd>
                                                            </div>
                                                            {figures.pending > 0 && (
                                                                <div className="flex items-center gap-1.5">
                                                                    <dt>Cuotas sin confirmar</dt>
                                                                    <dd className="font-medium text-ink">
                                                                        {money(figures.pending)}
                                                                    </dd>
                                                                </div>
                                                            )}
                                                            <div className="flex items-center gap-1.5">
                                                                <span
                                                                    aria-hidden="true"
                                                                    className="size-2 rounded-full bg-positive-bar"
                                                                />
                                                                <dt>Pagado</dt>
                                                                <dd className="font-medium text-ink">
                                                                    {money(figures.paid)}
                                                                </dd>
                                                            </div>
                                                            {keeps && (
                                                                <div className="flex items-center gap-1.5">
                                                                    <span
                                                                        aria-hidden="true"
                                                                        className="size-2 rounded-full bg-positive-bar-soft"
                                                                    />
                                                                    <dt>Abonado</dt>
                                                                    <dd className="font-medium text-ink">
                                                                        {money(setAside)}
                                                                    </dd>
                                                                </div>
                                                            )}
                                                        </dl>
                                                    </Link>
                                                </li>
                                            );
                                        })}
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
