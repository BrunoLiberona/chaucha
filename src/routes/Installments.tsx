import type { JSX } from "react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { cuotasOf, purchaseFigures } from "../lib/installments";
import { formatMoney } from "../lib/money";
import { BACK } from "../lib/scroll";
import { useAccounts } from "../stores/accounts";
import { useHoldings, useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";

/**
 * RF13: the user's purchases in installments, each with what it has paid,
 * what it has left and what it still holds of its card's credit, and how a
 * cuota gets paid: it is billed in the card's statement, and what is paid
 * from another account is the statement.
 */
export default function Installments(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const status = useInstallments((s) => s.status);
    const purchases = useInstallments((s) => s.purchases);
    const load = useInstallments((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const transactionsStatus = useTransactions((s) => s.status);
    const loadTransactions = useTransactions((s) => s.load);
    const statementsStatus = useStatements((s) => s.status);
    const loadStatements = useStatements((s) => s.load);
    const recurringStatus = useRecurring((s) => s.status);
    const loadRecurring = useRecurring((s) => s.load);
    const holdings = useHoldings();

    // What each purchase holds depends on its card and, when the card frees
    // the credit at the end, on whether its statements were paid.
    useEffect(() => {
        void load();
        void loadAccounts();
        void loadTransactions();
        void loadStatements();
        void loadRecurring();
    }, [load, loadAccounts, loadTransactions, loadStatements, loadRecurring]);

    if (!user) return null;

    const ready = [
        status,
        accountsStatus,
        transactionsStatus,
        statementsStatus,
        recurringStatus,
    ].every((s) => s === "ready");

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">Compras en cuotas</h1>
                    <div className="flex gap-1">
                        <Link
                            to="/cuotas/nueva"
                            className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                        >
                            Nueva compra
                        </Link>
                        <Link
                            to="/dashboard"
                            state={BACK}
                            className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                        >
                            Volver
                        </Link>
                    </div>
                </header>

                <section className="rounded-2xl bg-white p-4 text-sm text-slate-600 shadow-sm">
                    <p>
                        El monto de la compra toma el cupo de la tarjeta desde el primer día. Cada
                        cuota se cobra en una facturación de la tarjeta y cuenta en el presupuesto
                        de su categoría ese mes.
                    </p>
                    <p className="mt-2">
                        Lo que pagas desde tu cuenta es la facturación, no la cuota: al pagarla, la
                        cuota ya está dentro y no se registra dos veces.
                    </p>
                </section>

                {!ready ? (
                    <p className="text-sm text-slate-500">Cargando…</p>
                ) : purchases.length === 0 ? (
                    <section className="rounded-2xl bg-white p-6 text-sm text-slate-600 shadow-sm">
                        Todavía no registras ninguna compra en cuotas.
                    </section>
                ) : (
                    <ul className="divide-y divide-slate-100 rounded-2xl bg-white shadow-sm">
                        {purchases.map((purchase) => {
                            const card = accounts.find(
                                (account) => account.id === purchase.accountId,
                            );
                            const figures = purchaseFigures(
                                purchase,
                                cuotasOf(purchase, holdings.occurrences),
                                card?.installmentRelease ?? "GRADUAL",
                                holdings.settled,
                            );
                            const money = (amount: number): string =>
                                formatMoney(amount, purchase.currency);
                            return (
                                <li key={purchase.id}>
                                    <Link
                                        to={`/cuotas/${purchase.id}`}
                                        className="flex items-start justify-between gap-4 p-4 transition hover:bg-slate-50"
                                    >
                                        <div className="min-w-0">
                                            <p className="truncate font-medium text-slate-900">
                                                {purchase.name}
                                            </p>
                                            <p className="text-sm text-slate-600">
                                                {card?.name ?? "Sin tarjeta"} · {figures.billed} de{" "}
                                                {purchase.installments} cuotas cobradas
                                            </p>
                                            <p className="mt-0.5 text-xs text-slate-500">
                                                Pagado {money(figures.paid)} · falta{" "}
                                                {money(figures.left)}
                                                {figures.estimated && " (estimado)"}
                                            </p>
                                        </div>
                                        <div className="shrink-0 text-right">
                                            <p className="font-medium text-slate-900 tabular-nums">
                                                {money(figures.held)}
                                            </p>
                                            <p className="text-xs text-slate-500">
                                                del cupo, de {money(purchase.amount)}
                                            </p>
                                        </div>
                                    </Link>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>
        </div>
    );
}
