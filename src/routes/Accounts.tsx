import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Button, Card } from "../components/form";
import {
    ACCOUNT_TYPE_LABELS,
    availableCredit,
    currentBalance,
    reservedInstallments,
} from "../lib/accounts";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { backTo } from "../lib/listSearch";
import { BACK } from "../lib/scroll";
import { statementFigures } from "../lib/statements";
import { timestampToDay } from "../lib/transactions";
import { useAccounts } from "../stores/accounts";
import { useHoldings, useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import type { Account } from "../types";

/**
 * RF2: the user's accounts with their balance, and the deleted ones apart,
 * where they can be restored or purged.
 */
export default function Accounts(): JSX.Element {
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

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">Cuentas</h1>
                    <Link
                        to={backTo("/dashboard")}
                        state={BACK}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                {[
                    status,
                    transactionsStatus,
                    statementsStatus,
                    recurringStatus,
                    installmentsStatus,
                ].some((s) => s !== "ready") ? (
                    <p className="text-sm text-slate-500">Cargando…</p>
                ) : (
                    <>
                        <section className="rounded-2xl bg-white shadow-sm">
                            {active.length === 0 ? (
                                <p className="p-6 text-sm text-slate-600">
                                    Todavía no registras ninguna cuenta.
                                </p>
                            ) : (
                                <ul className="divide-y divide-slate-100">
                                    {active.map((account) => (
                                        <AccountRow
                                            key={account.id}
                                            account={account}
                                            accounts={accounts}
                                            balance={currentBalance(account, transactions)}
                                            reserved={reservedInstallments(account, holdings)}
                                        />
                                    ))}
                                </ul>
                            )}
                            <div className="border-t border-slate-100 p-4">
                                <Link
                                    to="/cuentas/nueva"
                                    className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                                >
                                    Nueva cuenta
                                </Link>
                            </div>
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
                className="flex items-start justify-between gap-4 p-4 transition hover:bg-slate-50"
            >
                <div className="min-w-0">
                    <p className="truncate font-medium text-slate-900">{account.name}</p>
                    <p className="text-sm text-slate-600">
                        {account.institution} · {ACCOUNT_TYPE_LABELS[account.type]}
                    </p>
                    {days.length > 0 && (
                        <p className="mt-0.5 text-xs text-slate-500">
                            {days.join(" · ").replace(/^./, (c) => c.toUpperCase())}
                        </p>
                    )}
                </div>
                <div className="shrink-0 text-right">
                    {available !== null && account.creditLimit !== null ? (
                        <>
                            <p className="font-medium text-slate-900 tabular-nums">
                                {formatMoney(available, account.currency)}
                            </p>
                            <p className="text-xs text-slate-500">
                                disponible de {formatMoney(account.creditLimit, account.currency)}
                            </p>
                            {reserved > 0 && (
                                <p className="text-xs text-slate-500">
                                    deuda total {formatMoney(reserved - balance, account.currency)}
                                </p>
                            )}
                        </>
                    ) : (
                        <>
                            <p className="font-medium text-slate-900 tabular-nums">
                                {formatMoney(balance, account.currency)}
                            </p>
                            <p className="text-xs text-slate-500">saldo</p>
                        </>
                    )}
                </div>
            </Link>
            {account.type === "CREDIT_CARD" && <StatementLine card={account} />}
        </li>
    );
}

/**
 * What a card has to pay next (RF2): the oldest closed statement not fully
 * paid, or else the open one so far, leading to all of its statements.
 */
function StatementLine({ card }: { card: Account }): JSX.Element | null {
    const user = useSession((s) => s.user);
    const statements = useStatements((s) => s.statements);
    const payments = useStatements((s) => s.payments);
    const transactions = useTransactions((s) => s.transactions);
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
        text = `Por pagar ${formatMoney(owed.figures.billed - owed.figures.paid, card.currency)}${
            due ? `, vence el ${dayToText(due)}` : ""
        }`;
    } else if (open) {
        text = `Facturación abierta: ${formatMoney(open.figures.billed, card.currency)}`;
    }

    return (
        <Link
            to={`/cuentas/${card.id}/facturaciones`}
            className="block border-t border-slate-50 px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-50 hover:text-slate-900"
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
                                <p className="truncate text-slate-900">{account.name}</p>
                                <p className="text-sm text-slate-500">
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
                            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                                <p>
                                    Purgar <strong>{account.name}</strong> la borra definitivamente.
                                    Sus transacciones se conservan sin cuenta asociada, y las
                                    tarjetas que se pagaban desde ella quedan sin cuenta de pago.
                                    {account.type === "CREDIT_CARD" &&
                                        " Sus facturaciones se borran."}{" "}
                                    No se puede deshacer.
                                </p>
                                <div className="mt-3 flex gap-2">
                                    <Button onClick={() => void run(purge, account.id)}>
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
