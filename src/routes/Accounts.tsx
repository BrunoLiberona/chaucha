import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Button, Card } from "../components/form";
import { ACCOUNT_TYPE_LABELS, availableCredit, currentBalance } from "../lib/accounts";
import { formatMoney } from "../lib/money";
import { BACK } from "../lib/scroll";
import { useAccounts } from "../stores/accounts";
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

    // Balances need the transactions, so both are read before showing any.
    useEffect(() => {
        void load();
        void loadTransactions();
    }, [load, loadTransactions]);

    const active = accounts.filter((account) => !account.deletedAt);
    const deleted = accounts.filter((account) => account.deletedAt);

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">Cuentas</h1>
                    <Link
                        to="/dashboard"
                        state={BACK}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                {status !== "ready" || transactionsStatus !== "ready" ? (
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
 * One active account: what it is, and its balance or available credit.
 */
function AccountRow({
    account,
    accounts,
    balance,
}: {
    account: Account;
    accounts: Account[];
    balance: number;
}): JSX.Element {
    const available = availableCredit(account, balance);
    const payer = accounts.find((other) => other.id === account.paymentAccountId);

    // The statement line only says what the user actually filled in.
    const statement = [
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
                    {statement.length > 0 && (
                        <p className="mt-0.5 text-xs text-slate-500">
                            {statement.join(" · ").replace(/^./, (c) => c.toUpperCase())}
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
        </li>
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
            description="No aparecen en selectores ni totales, pero su nombre se sigue viendo en el historial."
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
                                    tarjetas que se pagaban desde ella quedan sin cuenta de pago. No
                                    se puede deshacer.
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
