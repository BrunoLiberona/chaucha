import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { Alert, Button, Card, DateInput, Field } from "../components/form";
import { FilterPanel } from "../components/movementFilters";
import { dayToText, parseDay } from "../lib/dates";
import { cuotaNumber, isEstimated } from "../lib/installments";
import { useFilterSearch } from "../lib/listSearch";
import {
    filterMovements,
    hasFilters,
    readFilters,
    writeFilters,
    type MovementFilters,
} from "../lib/movementFilters";
import { formatMoney } from "../lib/money";
import { setAsideWeeks } from "../lib/setAsides";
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
 * movements with the movements list's filters, and its weeks, each with what
 * the card spent and what was set aside for it in the card's set-aside
 * account (decision 126).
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
    const setAsides = useStatements((s) => s.setAsides);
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
    const [searchParams, replaceSearch] = useFilterSearch();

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
    const { timezone } = user;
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
     * Applies a change to the filters, on top of the latest ones written.
     */
    function change(changes: Partial<MovementFilters>): void {
        replaceSearch((current) => {
            const params = writeFilters({
                ...readFilters(current, timezone),
                ...changes,
                statementId: null,
            });
            params.delete("mes");
            return params;
        });
    }

    // The weeks already started, each weighed against what was set aside for
    // it (decision 126).
    const keeper = accounts.find((account) => account.id === card.setAsideAccountId);
    const weeks = setAsideWeeks(
        statement,
        figures.movements,
        setAsides,
        transactions,
        user.timezone,
    ).filter((week) => week.from <= today);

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
                    title="Abonos por semana"
                    description={
                        keeper
                            ? `Lo que la tarjeta gastó cada semana, de lunes a domingo, frente a lo que apartaste en ${keeper.name}.`
                            : undefined
                    }
                >
                    {!keeper ? (
                        <p className="text-sm text-ink-soft">
                            Indica la cuenta de apartado de la tarjeta para ir apartando cada semana
                            lo que gastas.{" "}
                            <Link to={`/cuentas/${card.id}`} className="font-medium underline">
                                Editar la tarjeta
                            </Link>
                        </p>
                    ) : (
                        <ul className="divide-y divide-line">
                            {weeks.map((week) => {
                                const left = week.spent - week.setAside;
                                const setAsideLink = `/movimientos/traspasos/nuevo?apartado=${statement.id}&semana=${week.from}`;
                                return (
                                    <li key={week.from} className="space-y-1 py-3 text-sm">
                                        <p className="font-medium text-ink">
                                            {dayToText(week.from)} al {dayToText(week.to)}
                                        </p>
                                        <p className="text-ink-soft tabular-nums">
                                            Gastado {money(week.spent)}
                                            {week.transfers.length > 0 &&
                                                ` · Abonado ${money(week.setAside)}`}
                                        </p>
                                        <p
                                            className={
                                                left !== 0 && week.transfers.length > 0
                                                    ? "font-medium text-pending"
                                                    : "text-ink"
                                            }
                                        >
                                            {left > 0
                                                ? week.transfers.length > 0
                                                    ? `Faltan ${money(left)} desde el último abono`
                                                    : `Falta abonar ${money(left)}`
                                                : left < 0
                                                  ? `Sobran ${money(-left)}`
                                                  : week.spent === 0 && week.transfers.length === 0
                                                    ? "Sin gastos"
                                                    : "Al día"}
                                        </p>
                                        <p className="flex flex-wrap gap-x-4 gap-y-1">
                                            {week.transfers.map((transfer) => (
                                                <Link
                                                    key={transfer.id}
                                                    to={`/movimientos/traspasos/${transfer.id}`}
                                                    className="text-ink-soft underline hover:text-ink"
                                                >
                                                    Abono del{" "}
                                                    {dayToText(
                                                        timestampToDay(
                                                            transfer.timestamp,
                                                            user.timezone,
                                                        ),
                                                    )}
                                                </Link>
                                            ))}
                                            {left > 0 && (
                                                <Link
                                                    to={setAsideLink}
                                                    className="font-medium text-ink underline"
                                                >
                                                    {week.transfers.length > 0
                                                        ? "Abonar la diferencia"
                                                        : "Abonar"}
                                                </Link>
                                            )}
                                        </p>
                                    </li>
                                );
                            })}
                        </ul>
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
