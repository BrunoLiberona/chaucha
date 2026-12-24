import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link, Navigate, useLocation, useParams } from "react-router-dom";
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
import { setAsidePlan, type SetAsideWeek } from "../lib/setAsides";
import {
    STATEMENT_STATE_LABELS,
    cuotaIds,
    pendingCuotas,
    statementFigures,
} from "../lib/statements";
import { timestampToDay, transactionTotal } from "../lib/transactions";
import { useAccounts } from "../stores/accounts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useStatements } from "../stores/statements";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, CreditStatement } from "../types";
import { buttonClass } from "../lib/styles";
import { Badge, Bar, BackLink, PageHeader } from "../components/ui";

/**
 * RF2 and RF6: one statement of a card. What it billed and what was paid of
 * it, paying the rest, the cuotas due in it not registered yet, its dates, its
 * movements with the movements list's filters, and its weeks, each with what
 * the card spent and what was set aside for it in the card's set-aside
 * account (decision 126), with its cuotas set aside apart (decision 128).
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
    const [allMovements, setAllMovements] = useState(false);
    const location = useLocation();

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
    if (!statement || !card || card.deletedAt) return <Navigate to="/facturaciones" replace />;

    const today = timestampToDay(new Date().toISOString(), user.timezone);
    const cuotas = pendingCuotas(statement, purchases, recurring, [
        ...occurrences,
        ...installmentCuotas,
    ]);
    const figures = statementFigures(
        statement,
        card,
        statements,
        transactions,
        payments,
        cuotas,
        user.timezone,
        today,
    );
    const own = payments.filter((payment) => payment.statementId === statement.id);
    const money = (amount: number): string => formatMoney(amount, card.currency);

    // Without a screen to go back to, as after a reload, "Volver" goes to the
    // card's list when opened from it, or else to every card's
    // statements, on this one's card.
    const state: unknown = location.state;
    const fromList = typeof state === "object" && state !== null && "list" in state;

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

    // The movements shown before asking for the rest.
    const fewMovements = 5;
    const listed = allMovements ? shown : shown.slice(0, fewMovements);

    // The weeks already started, each weighed against what was set aside for
    // it (decision 126), and the cuotas apart (decision 128).
    const keeper = accounts.find((account) => account.id === card.setAsideAccountId);
    const ids = cuotaIds(recurring, [...occurrences, ...installmentCuotas]);
    const plan = setAsidePlan(
        statement,
        figures.movements,
        { ids, pending: cuotas },
        setAsides,
        transactions,
        user.timezone,
    );
    const weeks = plan.weeks.filter((week) => week.from <= today);
    const weeksSpent = weeks.reduce((sum, week) => sum + week.spent, 0);
    const weeksSetAside = weeks.reduce((sum, week) => sum + week.setAside, 0);
    const cuotaCount =
        cuotas.length +
        figures.movements.filter(
            (transaction) =>
                transaction.scheduledOccurrenceId !== null &&
                ids.has(transaction.scheduledOccurrenceId),
        ).length;

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader
                    title="Facturación"
                    subtitle={card.name}
                    back={
                        <BackLink
                            to={
                                fromList
                                    ? `/cuentas/${card.id}/facturaciones`
                                    : `/facturaciones?tarjeta=${card.id}`
                            }
                        />
                    }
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
                        {figures.pending > 0 && (
                            <div className="flex justify-between">
                                <dt className="text-ink-soft">Cuotas sin confirmar</dt>
                                <dd className="text-ink tabular-nums">{money(figures.pending)}</dd>
                            </div>
                        )}
                        <div className="flex justify-between">
                            <dt className="text-ink-soft">Pagado</dt>
                            <dd className="text-ink tabular-nums">{money(figures.paid)}</dd>
                        </div>
                        {figures.left > 0 && (
                            <div className="flex justify-between">
                                <dt className="text-ink-soft">Falta pagar</dt>
                                <dd className="text-ink tabular-nums">{money(figures.left)}</dd>
                            </div>
                        )}
                    </dl>
                    {figures.left > 0 && (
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
                    <FilterPanel
                        filters={filters}
                        types={types}
                        user={user}
                        range
                        onChange={change}
                    />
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
                            {listed.map((transaction) => (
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
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm">
                        {shown.length > fewMovements && (
                            <button
                                type="button"
                                aria-expanded={allMovements}
                                className="font-medium text-ink underline"
                                onClick={() => {
                                    setAllMovements(!allMovements);
                                }}
                            >
                                {allMovements
                                    ? "Ver menos"
                                    : `Ver los ${String(shown.length)} movimientos`}
                            </button>
                        )}
                        <Link
                            to={`/movimientos?${inList.toString()}`}
                            className="font-medium text-ink-soft underline hover:text-ink"
                        >
                            Ver en movimientos
                        </Link>
                    </div>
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
                        <>
                            {weeksSpent > 0 && (
                                <div className="mb-4 space-y-2 text-sm">
                                    <Bar
                                        total={weeksSpent}
                                        segments={[{ value: weeksSetAside, tone: "positive" }]}
                                    />
                                    <p className="flex flex-wrap gap-x-4 gap-y-1 text-ink-soft tabular-nums">
                                        <span className="flex items-center gap-1.5">
                                            <span
                                                aria-hidden="true"
                                                className="size-2 rounded-full bg-positive-bar"
                                            />
                                            Abonado {money(weeksSetAside)} de {money(weeksSpent)}
                                        </span>
                                        {weeksSpent > weeksSetAside && (
                                            <span className="flex items-center gap-1.5">
                                                <span
                                                    aria-hidden="true"
                                                    className="size-2 rounded-full bg-sunken ring-1 ring-line-strong"
                                                />
                                                Falta {money(weeksSpent - weeksSetAside)}
                                            </span>
                                        )}
                                    </p>
                                </div>
                            )}
                            <ul className="space-y-2">
                                {weeks.map((week) => (
                                    <SetAsideRow
                                        key={week.from}
                                        title={`${dayToText(week.from)} al ${dayToText(week.to)}`}
                                        days={week}
                                        current={week.to >= today}
                                        card={card}
                                        link={`/movimientos/traspasos/nuevo?apartado=${statement.id}&semana=${week.from}`}
                                    />
                                ))}
                            </ul>
                        </>
                    )}
                </Card>

                {keeper && (plan.cuotas.spent !== 0 || plan.cuotas.transfers.length > 0) && (
                    <Card
                        title="Abono de las cuotas"
                        description={`Lo que factura este período en cuotas, apartado en ${keeper.name} por separado de las semanas.`}
                    >
                        <ul>
                            <SetAsideRow
                                title={[
                                    `${String(cuotaCount)} ${cuotaCount === 1 ? "cuota" : "cuotas"}`,
                                    cuotas.length > 0 && `${String(cuotas.length)} por confirmar`,
                                ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                days={plan.cuotas}
                                current={false}
                                card={card}
                                link={`/movimientos/traspasos/nuevo?apartado=${statement.id}&semana=cuotas`}
                            />
                        </ul>
                    </Card>
                )}
            </div>
        </div>
    );
}

/**
 * Some days of a statement weighed against what was set aside for them, a
 * week or its cuotas (decisions 126 and 128): a mark and a badge with where
 * they stand, the bar of what was set aside of what they spent, and the
 * set-asides made with the one still to make.
 */
function SetAsideRow({
    title,
    days,
    current,
    card,
    link,
}: {
    title: string;
    days: SetAsideWeek;
    current: boolean;
    card: Account;
    link: string;
}): JSX.Element {
    const user = useSession((s) => s.user);
    const money = (amount: number): string => formatMoney(amount, card.currency);
    const left = days.spent - days.setAside;
    const touched = days.transfers.length > 0;

    // Where the days stand, in one tone for the mark and the badge.
    const state =
        left > 0
            ? {
                  tone: "pending" as const,
                  mark: "bg-pending-bar",
                  text: touched ? `Faltan ${money(left)}` : `Falta abonar ${money(left)}`,
              }
            : left < 0
              ? {
                    tone: "positive" as const,
                    mark: "bg-positive-bar",
                    text: `Sobran ${money(-left)}`,
                }
              : days.spent === 0 && !touched
                ? { tone: "neutral" as const, mark: "bg-line-strong", text: "Sin gastos" }
                : { tone: "positive" as const, mark: "bg-positive-bar", text: "Al día" };

    return (
        <li
            className={`relative overflow-hidden rounded-xl border py-3 pr-3 pl-5 text-sm ${
                state.tone === "pending" ? "border-pending-line bg-pending-soft" : "border-line"
            }`}
        >
            <span aria-hidden="true" className={`absolute inset-y-0 left-0 w-1.5 ${state.mark}`} />
            <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium text-ink">{title}</p>
                <span className="flex flex-wrap items-center gap-1.5">
                    {current && <Badge>En curso</Badge>}
                    <Badge tone={state.tone}>
                        {state.tone === "positive" && <span aria-hidden="true">✓&nbsp;</span>}
                        {state.text}
                    </Badge>
                </span>
            </div>
            {days.spent > 0 && (
                <div className="mt-2">
                    <Bar
                        total={days.spent}
                        segments={[{ value: days.setAside, tone: "positive" }]}
                    />
                </div>
            )}
            <p className="mt-2 text-ink-soft tabular-nums">
                Gastado {money(days.spent)}
                {touched && ` · Abonado ${money(days.setAside)}`}
            </p>
            {(touched || left > 0) && (
                <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                    {days.transfers.map((transfer) => (
                        <Link
                            key={transfer.id}
                            to={`/movimientos/traspasos/${transfer.id}`}
                            className="text-ink-soft underline hover:text-ink"
                        >
                            Abono del{" "}
                            {user && dayToText(timestampToDay(transfer.timestamp, user.timezone))}
                        </Link>
                    ))}
                    {left > 0 && (
                        <Link to={link} className="font-medium text-ink underline">
                            {touched ? "Abonar la diferencia" : "Abonar"}
                        </Link>
                    )}
                </p>
            )}
        </li>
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
