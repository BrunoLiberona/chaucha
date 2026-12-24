import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Button, Card } from "../components/form";
import {
    ACCOUNT_TYPE_LABELS,
    availableCredit,
    listedBalance,
    reservedInstallments,
} from "../lib/accounts";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { pendingCuotas, statementFigures } from "../lib/statements";
import { timestampToDay } from "../lib/transactions";
import { useAccounts } from "../stores/accounts";
import { useHoldings, useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import type { Account } from "../types";
import { buttonClass } from "../lib/styles";
import { Bar, PageHeader, PlusIcon } from "../components/ui";

/**
 * RF2: the user's accounts with their balance, and the deleted ones apart,
 * where they can be restored or purged.
 */
export default function Accounts(): JSX.Element {
    const user = useSession((s) => s.user);
    const status = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const load = useAccounts((s) => s.load);
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);
    const statementsStatus = useStatements((s) => s.status);
    const loadStatements = useStatements((s) => s.load);
    const recurringStatus = useRecurring((s) => s.status);
    const loadRecurring = useRecurring((s) => s.load);
    const installmentsStatus = useInstallments((s) => s.status);
    const loadInstallments = useInstallments((s) => s.load);
    const holdings = useHoldings();

    // Balances need the transactions, a card's line its statements, and its
    // available credit the purchases in installments, so all are read before
    // showing any.
    useEffect(() => {
        void load();
        void loadTransactions();
        void loadStatements();
        void loadRecurring();
        void loadInstallments();
    }, [load, loadTransactions, loadStatements, loadRecurring, loadInstallments]);

    const active = accounts.filter((account) => !account.deletedAt);
    const deleted = accounts.filter((account) => account.deletedAt);
    const today = timestampToDay(new Date().toISOString(), user?.timezone ?? "UTC");

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4 lg:max-w-3xl">
                <PageHeader
                    title="Cuentas bancarias"
                    actions={
                        <Link to="/cuentas/nueva" className={buttonClass()}>
                            <PlusIcon />
                            Nueva cuenta
                        </Link>
                    }
                />

                {[
                    status,
                    transactionsStatus,
                    statementsStatus,
                    recurringStatus,
                    installmentsStatus,
                ].some((s) => s !== "ready") ? (
                    <p className="text-sm text-muted">Cargando…</p>
                ) : (
                    <>
                        <section className="rounded-2xl border border-line bg-surface">
                            {active.length === 0 ? (
                                <p className="p-6 text-sm text-ink-soft">
                                    Todavía no registras ninguna cuenta.
                                </p>
                            ) : (
                                <ul className="divide-y divide-line">
                                    {active.map((account) => (
                                        <AccountRow
                                            key={account.id}
                                            account={account}
                                            accounts={accounts}
                                            balance={listedBalance(
                                                account,
                                                transactions,
                                                holdings,
                                                today,
                                            )}
                                            reserved={reservedInstallments(
                                                account,
                                                holdings,
                                                undefined,
                                                today,
                                            )}
                                        />
                                    ))}
                                </ul>
                            )}
                        </section>

                        {deleted.length > 0 && <DeletedAccounts deleted={deleted} />}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * One active account: what it is, and its balance or available credit. A card
 * with purchases in installments also says its whole debt, what they still
 * hold of the credit included (decisions 92 and 100).
 */
function AccountRow({
    account,
    accounts,
    balance,
    reserved,
}: {
    account: Account;
    accounts: Account[];
    balance: number;
    reserved: number;
}): JSX.Element {
    const available = availableCredit(account, balance, reserved);
    const payer = accounts.find((other) => other.id === account.paymentAccountId);

    // The statement line only says what the user actually filled in.
    const days = [
        account.statementClosingDay && `factura el día ${String(account.statementClosingDay)}`,
        account.paymentDueDay && `paga el día ${String(account.paymentDueDay)}`,
        payer && `desde ${payer.name}${payer.deletedAt ? " (eliminada)" : ""}`,
    ].filter(Boolean);

    return (
        <li>
            <Link
                to={`/cuentas/${account.id}`}
                className="block space-y-3 p-4 transition hover:bg-subtle"
            >
                <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                        <p className="truncate font-medium text-ink">{account.name}</p>
                        <p className="text-sm text-ink-soft">
                            {account.institution} · {ACCOUNT_TYPE_LABELS[account.type]}
                        </p>
                        {days.length > 0 && (
                            <p className="mt-0.5 text-xs text-muted">
                                {days.join(" · ").replace(/^./, (c) => c.toUpperCase())}
                            </p>
                        )}
                    </div>
                    <div className="shrink-0 text-right">
                        {available !== null && account.creditLimit !== null ? (
                            <>
                                <p className="font-medium text-ink tabular-nums">
                                    {formatMoney(available, account.currency)}
                                </p>
                                <p className="text-xs text-muted">
                                    disponible de{" "}
                                    {formatMoney(account.creditLimit, account.currency)}
                                </p>
                                {reserved > 0 && (
                                    <p className="text-xs text-muted">
                                        deuda total{" "}
                                        {formatMoney(reserved - balance, account.currency)}
                                    </p>
                                )}
                            </>
                        ) : (
                            <>
                                <p className="font-medium text-ink tabular-nums">
                                    {formatMoney(balance, account.currency)}
                                </p>
                                <p className="text-xs text-muted">saldo</p>
                            </>
                        )}
                    </div>
                </div>
                {/* A card's line as parts of its limit: used, held by cuotas, free. */}
                {available !== null && account.creditLimit !== null && (
                    <div className="space-y-1.5">
                        <Bar
                            total={account.creditLimit}
                            segments={[
                                {
                                    value: -balance,
                                    tone: available < 0 ? "danger" : "positive",
                                },
                                {
                                    value: reserved,
                                    tone: available < 0 ? "danger-soft" : "pending",
                                },
                            ]}
                        />
                        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted tabular-nums">
                            <span className="flex items-center gap-1.5">
                                <span
                                    aria-hidden="true"
                                    className={`size-2 rounded-full ${available < 0 ? "bg-danger-bar" : "bg-positive-bar"}`}
                                />
                                Usado {formatMoney(Math.max(-balance, 0), account.currency)}
                            </span>
                            {reserved > 0 && (
                                <span className="flex items-center gap-1.5">
                                    <span
                                        aria-hidden="true"
                                        className={`size-2 rounded-full ${available < 0 ? "bg-danger-bar-soft" : "bg-pending-bar"}`}
                                    />
                                    En cuotas {formatMoney(reserved, account.currency)}
                                </span>
                            )}
                            <span className="flex items-center gap-1.5">
                                <span
                                    aria-hidden="true"
                                    className="size-2 rounded-full bg-sunken ring-1 ring-line-strong"
                                />
                                Disponible
                            </span>
                        </p>
                    </div>
                )}
            </Link>
            {account.type === "CREDIT_CARD" && <StatementLine card={account} />}
        </li>
    );
}

/**
 * What a card has to pay next (RF2): the oldest closed statement not fully
 * paid, or else the open one so far, leading to every card's statements on
 * this one.
 */
function StatementLine({ card }: { card: Account }): JSX.Element | null {
    const user = useSession((s) => s.user);
    const statements = useStatements((s) => s.statements);
    const payments = useStatements((s) => s.payments);
    const transactions = useTransactions((s) => s.transactions);
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const purchases = useInstallments((s) => s.purchases);
    const cuotas = useInstallments((s) => s.cuotas);
    if (!user) return null;

    const today = timestampToDay(new Date().toISOString(), user.timezone);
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
                pendingCuotas(statement, purchases, recurring, [...occurrences, ...cuotas]),
                user.timezone,
                today,
            ),
        }));
    const owed = own.find(
        ({ figures }) => figures.state === "UNPAID" || figures.state === "PARTIALLY_PAID",
    );
    const open = own.find(({ figures }) => figures.state === "OPEN");

    // Owed first, since it has a due date; the open one is still adding up.
    let text = "Facturaciones";
    if (owed) {
        const due = owed.statement.dueDate;
        text = `Por pagar ${formatMoney(owed.figures.left, card.currency)}${
            due ? `, vence el ${dayToText(due)}` : ""
        }`;
    } else if (open) {
        text = `Facturación abierta: ${formatMoney(open.figures.billed, card.currency)}`;
    }

    return (
        <Link
            to={`/facturaciones?tarjeta=${card.id}`}
            className="block border-t border-line px-4 py-2 text-sm text-ink-soft transition hover:bg-subtle hover:text-ink"
        >
            {text} ›
        </Link>
    );
}

/**
 * Deleted accounts no longer count anywhere, but can still be restored, or
 * purged for good.
 */
function DeletedAccounts({ deleted }: { deleted: Account[] }): JSX.Element {
    const restore = useAccounts((s) => s.restore);
    const purge = useAccounts((s) => s.purge);
    const [confirming, setConfirming] = useState<string | null>(null);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Runs an action on a deleted account, showing whatever the repository refuses.
     */
    async function run(action: (id: string) => Promise<void>, id: string): Promise<void> {
        setFailure(null);
        try {
            await action(id);
            setConfirming(null);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo completar");
        }
    }

    return (
        <Card
            title="Eliminadas"
            description="No aparecen al elegir una cuenta ni en totales, pero su nombre se sigue viendo en el historial."
        >
            <ul className="space-y-3">
                {deleted.map((account) => (
                    <li key={account.id} className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                                <p className="truncate text-ink">{account.name}</p>
                                <p className="text-sm text-muted">
                                    {account.institution} · {ACCOUNT_TYPE_LABELS[account.type]}
                                </p>
                            </div>
                            <div className="flex shrink-0 gap-1">
                                <Button
                                    variant="ghost"
                                    onClick={() => void run(restore, account.id)}
                                >
                                    Restaurar
                                </Button>
                                <Button
                                    variant="ghost"
                                    onClick={() => {
                                        setConfirming(account.id);
                                    }}
                                >
                                    Purgar
                                </Button>
                            </div>
                        </div>

                        {confirming === account.id && (
                            <div className="rounded-lg border border-danger-line bg-danger-soft p-3 text-sm text-danger">
                                <p>
                                    Purgar <strong>{account.name}</strong> la borra definitivamente.
                                    Sus transacciones se conservan sin cuenta asociada, y las
                                    tarjetas que se pagaban desde ella quedan sin cuenta de pago.
                                    {account.type === "CREDIT_CARD" &&
                                        " Sus facturaciones se borran."}{" "}
                                    No se puede deshacer.
                                </p>
                                <div className="mt-3 flex gap-2">
                                    <Button
                                        variant="danger"
                                        onClick={() => void run(purge, account.id)}
                                    >
                                        Purgar definitivamente
                                    </Button>
                                    <Button
                                        variant="secondary"
                                        onClick={() => {
                                            setConfirming(null);
                                        }}
                                    >
                                        Cancelar
                                    </Button>
                                </div>
                            </div>
                        )}
                    </li>
                ))}
            </ul>
            {failure && (
                <div className="mt-3">
                    <Alert>{failure}</Alert>
                </div>
            )}
        </Card>
    );
}
