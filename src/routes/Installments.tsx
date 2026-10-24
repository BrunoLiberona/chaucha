import type { JSX } from "react";
import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Alert } from "../components/form";
import { cuotaNumber, cuotasOf, isEstimated, purchaseFigures } from "../lib/installments";
import { formatMoney } from "../lib/money";
import { backTo } from "../lib/listSearch";
import { BACK } from "../lib/scroll";
import { formatYearMonth } from "../lib/transactionTypes";
import { useAccounts } from "../stores/accounts";
import { useHoldings, useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { ScheduledOccurrence } from "../types";

/**
 * RF13: the user's purchases in installments, each with what it has paid,
 * what it has left and what it still holds of its card's credit, and how a
 * cuota gets paid: it is billed in the card's statement, and what is paid
 * from another account is the statement.
 *
 * With `?mes=` and `?categoria=`, as the dashboard links to what a category
 * has committed in a month, only the purchases with a cuota still to confirm
 * billed that month in the category or its subcategories, with that cuota.
 */
export default function Installments(): JSX.Element | null {
    const [searchParams] = useSearchParams();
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
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);
    const holdings = useHoldings();

    // What each purchase holds depends on its card and, when the card frees
    // the credit at the end, on whether its statements were paid.
    useEffect(() => {
        void load();
        void loadAccounts();
        void loadTransactions();
        void loadStatements();
        void loadRecurring();
        void loadTypes();
    }, [load, loadAccounts, loadTransactions, loadStatements, loadRecurring, loadTypes]);

    if (!user) return null;

    const ready = [
        status,
        accountsStatus,
        transactionsStatus,
        statementsStatus,
        recurringStatus,
        typesStatus,
    ].every((s) => s === "ready");

    // The month and category the dashboard asked for, if any.
    const asked = searchParams.get("mes");
    const month = asked !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : null;
    const typeId = searchParams.get("categoria");
    const category = types.find((type) => type.id === typeId);
    const family = new Set([
        typeId ?? "",
        ...types.filter((type) => type.parentId === typeId).map((type) => type.id),
    ]);
    const dueOf = (purchaseId: string): ScheduledOccurrence | undefined =>
        holdings.occurrences.find(
            (cuota) =>
                cuota.installmentPurchaseId === purchaseId &&
                cuota.status === "PENDING" &&
                month !== null &&
                cuota.date.startsWith(month),
        );
    const shown =
        month === null
            ? purchases
            : purchases.filter(
                  (purchase) =>
                      (typeId === null || family.has(purchase.typeId)) &&
                      dueOf(purchase.id) !== undefined,
              );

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
                            to={backTo("/dashboard")}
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

                {ready && month !== null && (
                    <Alert tone="info">
                        Las cuotas por cobrar de {formatYearMonth(month)}
                        {category ? ` en ${category.name}` : ""}, que comprometen su presupuesto.{" "}
                        <Link to="/cuotas" className="font-medium underline underline-offset-2">
                            Ver todas las compras
                        </Link>
                    </Alert>
                )}

                {!ready ? (
                    <p className="text-sm text-slate-500">Cargando…</p>
                ) : shown.length === 0 && month !== null ? (
                    <section className="rounded-2xl bg-white p-6 text-sm text-slate-600 shadow-sm">
                        No hay cuotas por cobrar ese mes.
                    </section>
                ) : purchases.length === 0 ? (
                    <section className="rounded-2xl bg-white p-6 text-sm text-slate-600 shadow-sm">
                        Todavía no registras ninguna compra en cuotas.
                    </section>
                ) : (
                    <ul className="divide-y divide-slate-100 rounded-2xl bg-white shadow-sm">
                        {shown.map((purchase) => {
                            const due = dueOf(purchase.id);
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
                                            {due && (
                                                <p className="mt-0.5 text-xs text-slate-500">
                                                    En {formatYearMonth(month ?? "")}, cuota{" "}
                                                    {cuotaNumber(purchase, due)}:{" "}
                                                    {money(due.amount)}
                                                    {isEstimated(purchase, due) && " (estimado)"}
                                                </p>
                                            )}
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
