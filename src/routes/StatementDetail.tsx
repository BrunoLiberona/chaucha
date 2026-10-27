import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { Alert, Button, Card, DateInput, Field, Select } from "../components/form";
import { FilterPanel } from "../components/movementFilters";
import { dayToText, parseDay } from "../lib/dates";
import { cuotaNumber, isEstimated } from "../lib/installments";
import {
    filterMovements,
    hasFilters,
    readFilters,
    writeFilters,
    type MovementFilters,
} from "../lib/movementFilters";
import { formatMoney } from "../lib/money";
import { STATEMENT_STATE_LABELS, pendingCuotas, statementFigures } from "../lib/statements";
import { timestampToDay, transactionTotal } from "../lib/transactions";
import { useAccounts } from "../stores/accounts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { CreditStatement } from "../types";
import { buttonClass } from "../lib/styles";
import { BackLink, PageHeader } from "../components/ui";

/**
 * RF2 and RF6: one statement of a card. What it billed and what was paid of
 * it, paying the rest, the cuotas due in it not registered yet, its dates, its
 * movements with the movements list's filters, and how much reached another
 * account in the same period, to check that what was set aside for the card
 * matches what it spent.
 */
export default function StatementDetail(): JSX.Element | null {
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
    const installmentCuotas = useInstallments((s) => s.cuotas);
    const loadInstallments = useInstallments((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);
    const [compareId, setCompareId] = useState("");
    const [searchParams, setSearchParams] = useSearchParams();

    useEffect(() => {
        void loadAccounts();
        void loadTransactions();
        void load();
        void loadRecurring();
        void loadInstallments();
        void loadTypes();
    }, [loadAccounts, loadTransactions, load, loadRecurring, loadInstallments, loadTypes]);

    if (!user) return null;
    if (
        [
            accountsStatus,
            transactionsStatus,
            status,
            recurringStatus,
            installmentsStatus,
            typesStatus,
        ].some((s) => s !== "ready")
    ) {
        return <p className="p-8 text-sm text-muted">Cargando…</p>;
    }

    const statement = statements.find((candidate) => candidate.id === id);
    const card = accounts.find((account) => account.id === statement?.accountId);
    if (!statement || !card || card.deletedAt) return <Navigate to="/cuentas" replace />;

    const today = timestampToDay(new Date().toISOString(), user.timezone);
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
    const own = payments.filter((payment) => payment.statementId === statement.id);
    const cuotas = pendingCuotas(statement, purchases, recurring, [
        ...occurrences,
        ...installmentCuotas,
    ]);
    const money = (amount: number): string => formatMoney(amount, card.currency);

    // The movements as the filters leave them. They live in the URL, as in the
    // movements list, so coming back from one keeps them; the statement is
    // the one on screen, never a filter of its own (decision 125).
    const filters: MovementFilters = {
        ...readFilters(searchParams, user.timezone),
        statementId: null,
    };
    const shown = filterMovements(
        figures.movements,
        { ...filters, statementId: statement.id },
        types,
        user.timezone,
        new Set(figures.movements.map((transaction) => transaction.id)),
    );
    const inList = writeFilters({ ...filters, statementId: statement.id });
    inList.delete("mes");

    /**
     * Applies a change to the filters, replacing the URL rather than piling
     * up history on every keystroke.
     */
    function change(changes: Partial<MovementFilters>): void {
        const params = writeFilters({ ...filters, ...changes, statementId: null });
        params.delete("mes");
        setSearchParams(params, { replace: true });
    }

    // What reached the account compared against, over the same days.
    const compared = accounts.find((account) => account.id === compareId);
    const received = transactions
        .filter((transaction) => {
            const day = timestampToDay(transaction.timestamp, user.timezone);
            return (
                transaction.accountId === compareId &&
                day >= statement.startDate &&
                day <= statement.endDate
            );
        })
        .map((transaction) => transactionTotal(transaction.items) * (transaction.accountRate ?? 1))
        .filter((amount) => amount > 0)
        .reduce((sum, amount) => sum + amount, 0);

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader
                    title="Facturación"
                    subtitle={card.name}
                    back={<BackLink to={`/cuentas/${card.id}/facturaciones`} />}
                />

                <Card
                    title={`${dayToText(statement.startDate)} al ${dayToText(statement.endDate)}`}
                    description={[
                        STATEMENT_STATE_LABELS[figures.state],
                        statement.dueDate && `vence el ${dayToText(statement.dueDate)}`,
                    ]
                        .filter(Boolean)
                        .join(" · ")}
                >
                    <dl className="space-y-1 text-sm">
                        <div className="flex justify-between">
                            <dt className="text-ink-soft">Facturado</dt>
                            <dd className="font-medium text-ink tabular-nums">
                                {money(figures.billed)}
                            </dd>
                        </div>
                        {figures.opening !== 0 && (
                            <div className="flex justify-between">
                                <dt className="text-ink-soft">Incluye la deuda inicial</dt>
                                <dd className="text-ink tabular-nums">{money(figures.opening)}</dd>
                            </div>
                        )}
                        <div className="flex justify-between">
                            <dt className="text-ink-soft">Pagado</dt>
                            <dd className="text-ink tabular-nums">{money(figures.paid)}</dd>
                        </div>
                        {remaining > 0 && (
                            <div className="flex justify-between">
                                <dt className="text-ink-soft">Falta pagar</dt>
                                <dd className="text-ink tabular-nums">{money(remaining)}</dd>
                            </div>
                        )}
                    </dl>
                    {remaining > 0 && (
                        <Link
                            to={`/movimientos/traspasos/nuevo?facturacion=${statement.id}`}
                            className={`mt-4 ${buttonClass()}`}
                        >
                            Pagar
                        </Link>
                    )}
                    {own.length > 0 && (
                        <ul className="mt-4 space-y-1 text-sm">
                            {own.map((payment) => (
                                <li key={payment.id}>
                                    <Link
                                        to={`/movimientos/traspasos/${payment.id}`}
                                        className="text-ink-soft underline hover:text-ink"
                                    >
                                        Pago del{" "}
                                        {dayToText(
                                            timestampToDay(payment.timestamp, user.timezone),
                                        )}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>

                {cuotas.length > 0 && (
                    <Card
                        title="Cuotas por confirmar"
                        description="Vencen en este período y todavía no las registras. El banco las factura igual."
                    >
                        <ul className="divide-y divide-line">
                            {cuotas.map((occurrence) => {
                                const purchase = purchases.find(
                                    (candidate) =>
                                        candidate.id === occurrence.installmentPurchaseId,
                                );
                                const name =
                                    purchase?.name ??
                                    recurring.find(
                                        (candidate) =>
                                            candidate.id === occurrence.recurringTransactionId,
                                    )?.name;
                                return (
                                    <li
                                        key={occurrence.id}
                                        className="flex items-center justify-between gap-4 py-2 text-sm"
                                    >
                                        <span className="min-w-0 truncate text-ink">
                                            {name}
                                            <span className="ml-2 text-muted">
                                                {purchase
                                                    ? `cuota ${String(cuotaNumber(purchase, occurrence))} de ${String(purchase.installments)}`
                                                    : dayToText(occurrence.date)}
                                            </span>
                                        </span>
                                        <span className="flex shrink-0 items-center gap-3">
                                            <span className="text-ink tabular-nums">
                                                {money(occurrence.amount)}
                                                {purchase && isEstimated(purchase, occurrence) && (
                                                    <span className="ml-1 text-xs text-muted">
                                                        estimado
                                                    </span>
                                                )}
                                            </span>
                                            <Link
                                                to={`/movimientos/nueva?instancia=${occurrence.id}`}
                                                className="font-medium text-ink-soft underline hover:text-ink"
                                            >
                                                Confirmar
                                            </Link>
                                        </span>
                                    </li>
                                );
                            })}
                        </ul>
                    </Card>
                )}

                <StatementDates key={statement.id} statement={statement} />

                {figures.movements.length > 0 && (
                    <FilterPanel filters={filters} types={types} user={user} onChange={change} />
                )}

                <Card title="Movimientos">
                    {shown.length === 0 ? (
                        <p className="text-sm text-ink-soft">
                            {hasFilters(filters)
                                ? "Ningún movimiento coincide con los filtros."
                                : "No hay movimientos en el período."}
                        </p>
                    ) : (
                        <ul className="divide-y divide-line">
                            {shown.map((transaction) => (
                                <li key={transaction.id}>
                                    <Link
                                        to={
                                            transaction.transferId
                                                ? `/movimientos/traspasos/${transaction.transferId}`
                                                : `/movimientos/${transaction.id}`
                                        }
                                        className="flex justify-between gap-4 py-2 text-sm transition hover:bg-subtle"
                                    >
                                        <span className="min-w-0 truncate text-ink">
                                            {transaction.name}
                                            <span className="ml-2 text-muted">
                                                {dayToText(
                                                    timestampToDay(
                                                        transaction.timestamp,
                                                        user.timezone,
                                                    ),
                                                )}
                                            </span>
                                        </span>
                                        <span className="shrink-0 text-ink tabular-nums">
                                            {money(
                                                -transactionTotal(transaction.items) *
                                                    (transaction.accountRate ?? 1),
                                            )}
                                        </span>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                    <Link
                        to={`/movimientos?${inList.toString()}`}
                        className="mt-3 inline-block text-sm font-medium text-ink-soft underline hover:text-ink"
                    >
                        Ver en movimientos
                    </Link>
                </Card>

                <Card
                    title="Comparar con una cuenta"
                    description="Lo que entró a otra cuenta en el mismo período, por ejemplo lo que fuiste apartando para pagar la tarjeta."
                >
                    <Field label="Cuenta">
                        <Select
                            value={compareId}
                            onChange={(event) => {
                                setCompareId(event.target.value);
                            }}
                        >
                            <option value="">Elige una cuenta</option>
                            {accounts
                                .filter((account) => !account.deletedAt && account.id !== card.id)
                                .map((account) => (
                                    <option key={account.id} value={account.id}>
                                        {account.name}
                                    </option>
                                ))}
                        </Select>
                    </Field>
                    {compared && (
                        <dl className="mt-4 space-y-1 text-sm">
                            <div className="flex justify-between">
                                <dt className="text-ink-soft">Entró a {compared.name}</dt>
                                <dd className="text-ink tabular-nums">
                                    {formatMoney(received, compared.currency)}
                                </dd>
                            </div>
                            {compared.currency === card.currency && (
                                <div className="flex justify-between">
                                    <dt className="text-ink-soft">
                                        {received >= figures.billed
                                            ? "Sobra respecto de lo facturado"
                                            : "Falta respecto de lo facturado"}
                                    </dt>
                                    <dd className="text-ink tabular-nums">
                                        {money(Math.abs(received - figures.billed))}
                                    </dd>
                                </div>
                            )}
                        </dl>
                    )}
                </Card>
            </div>
        </div>
    );
}

/**
 * The dates of a statement, which the user may move when the bank shifts its
 * closing (RF2). Moving the start or the end moves the neighbouring period's.
 */
function StatementDates({ statement }: { statement: CreditStatement }): JSX.Element {
    const update = useStatements((s) => s.update);
    const [texts, setTexts] = useState({
        startDate: dayToText(statement.startDate),
        endDate: dayToText(statement.endDate),
        dueDate: statement.dueDate === null ? "" : dayToText(statement.dueDate),
    });
    const [failure, setFailure] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);

    /**
     * Saves the dates as typed, showing whatever is wrong with them.
     */
    async function save(): Promise<void> {
        setFailure(null);
        setSaved(false);

        // Every date has to be a day; the due date may be left empty.
        const start = parseDay(texts.startDate);
        const end = parseDay(texts.endDate);
        const due = texts.dueDate.trim() === "" ? null : parseDay(texts.dueDate);
        for (const parsed of [start, end, due]) {
            if (parsed && "error" in parsed) {
                setFailure(parsed.error);
                return;
            }
        }
        if (!("value" in start) || !("value" in end) || (due && !("value" in due))) return;

        try {
            await update(statement.id, {
                startDate: start.value,
                endDate: end.value,
                dueDate: due ? due.value : null,
            });
            setSaved(true);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
    }

    const fields = [
        ["startDate", "Inicio"],
        ["endDate", "Cierre"],
        ["dueDate", "Vencimiento"],
    ] as const;

    return (
        <Card
            title="Fechas"
            description="Si el banco movió el cierre, corrígelo aquí: el período vecino se ajusta solo."
        >
            <div className="grid gap-4 sm:grid-cols-3">
                {fields.map(([field, label]) => (
                    <Field key={field} label={label}>
                        <DateInput
                            value={texts[field]}
                            onChange={(event) => {
                                setTexts({ ...texts, [field]: event.target.value });
                            }}
                            onPick={(text) => {
                                setTexts({ ...texts, [field]: text });
                            }}
                        />
                    </Field>
                ))}
            </div>
            <div className="mt-4 space-y-3">
                {failure && <Alert>{failure}</Alert>}
                {saved && <Alert tone="success">Fechas guardadas.</Alert>}
                <Button type="button" variant="secondary" onClick={() => void save()}>
                    Guardar fechas
                </Button>
            </div>
        </Card>
    );
}
