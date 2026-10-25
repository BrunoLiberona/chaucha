import type { JSX } from "react";
import { useEffect, useId, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { MonthPicker } from "../components/monthPicker";
import { monthFigures, type CategoryFigures } from "../lib/budget";
import { isMirror } from "../lib/debts";
import { useRememberSearch } from "../lib/listSearch";
import { formatMoney } from "../lib/money";
import { addDays, addMonths } from "../lib/recurrence";
import { savingsOfMonth } from "../lib/savings";
import { syncHeadline } from "../lib/syncStatus";
import { currentYearMonth, formatYearMonth } from "../lib/transactionTypes";
import { useAccounts } from "../stores/accounts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useNotifications } from "../stores/notifications";
import { useSync } from "../stores/sync";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { YearMonth } from "../types";

/**
 * RF6: the month at a glance. Its budget against what was spent and is
 * committed, the income it expects, and each expense category with its own
 * figures, the ones over budget marked. A category opens its movements of
 * that month, what it has committed opens its pending occurrences (RF7) and
 * debts (RF9), and what it adjudicated to other people the debts born from
 * it. What people still owe shows apart, from any month, since collecting it
 * moves no budget. The month's savings show apart too, against what the
 * income leaves, since they belong to no category (RF10, decisions 12 and 93).
 * Each figure says what it is on asking.
 */
export default function Dashboard(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const isSignedIn = useSession((s) => s.isSignedIn);
    const sync = useSync();
    const notices = useNotifications((s) => s.notifications.length);
    const loadNotifications = useNotifications((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const rules = useTransactionTypes((s) => s.rules);
    const monthBudgets = useTransactionTypes((s) => s.monthBudgets);
    const loadTypes = useTransactionTypes((s) => s.load);
    const recurringStatus = useRecurring((s) => s.status);
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const splits = useRecurring((s) => s.splits);
    const loadRecurring = useRecurring((s) => s.load);
    const installmentsStatus = useInstallments((s) => s.status);
    const purchases = useInstallments((s) => s.purchases);
    const cuotas = useInstallments((s) => s.cuotas);
    const installmentSplits = useInstallments((s) => s.splits);
    const loadInstallments = useInstallments((s) => s.load);
    const debtsStatus = useDebts((s) => s.status);
    const debts = useDebts((s) => s.debts);
    const sharedSeries = useDebts((s) => s.series);
    const sharedOccurrences = useDebts((s) => s.sharedOccurrences);
    // Debts another user adjudicated and the user has not answered (RF8).
    const awaiting = debts.filter(
        (debt) =>
            !debt.deletedAt &&
            debt.approvalStatus === "PENDING" &&
            (isMirror(debt) || debt.sharedId === null) &&
            (debt.status === "OPEN" || debt.status === "PARTIALLY_PAID"),
    ).length;
    // What another user splits with this one, not answered yet (decision 119).
    const unanswered = sharedSeries.filter(
        (series) => !series.deletedAt && series.approvalStatus === "PENDING",
    );
    const loadDebts = useDebts((s) => s.load);
    const savingsStatus = useSavings((s) => s.status);
    const savings = useSavings((s) => s.savings);
    const savingOccurrences = useSavings((s) => s.occurrences);
    const loadSavings = useSavings((s) => s.load);
    const [searchParams, setSearchParams] = useSearchParams();
    useRememberSearch("/dashboard", searchParams);

    useEffect(() => {
        void loadNotifications();
    }, [loadNotifications]);

    useEffect(() => {
        void loadAccounts();
        void loadTransactions();
        void loadTypes();
        void loadRecurring();
        void loadInstallments();
        void loadDebts();
        void loadSavings();
    }, [
        loadAccounts,
        loadTransactions,
        loadTypes,
        loadRecurring,
        loadInstallments,
        loadDebts,
        loadSavings,
    ]);

    if (!user) return null;

    const ready = [
        accountsStatus,
        transactionsStatus,
        typesStatus,
        recurringStatus,
        installmentsStatus,
        debtsStatus,
        savingsStatus,
    ].every((s) => s === "ready");
    const asked = searchParams.get("mes");
    const month: YearMonth =
        asked !== null && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked)
            ? asked
            : currentYearMonth(user.timezone);
    const figures = monthFigures(
        month,
        types,
        rules,
        monthBudgets,
        transactions,
        {
            recurring,
            purchases,
            occurrences: [...occurrences, ...cuotas],
            splits: [...splits, ...installmentSplits],
            shared: { series: sharedSeries, occurrences: sharedOccurrences },
        },
        debts,
        accounts,
        user.timezone,
        user.baseCurrency,
    );
    const saved = savingsOfMonth(figures, month, savings, savingOccurrences);
    // What people owe the user today, whatever month it was born in.
    const receivable = debts
        .filter(
            (debt) =>
                !debt.deletedAt &&
                debt.direction === "RECEIVABLE" &&
                (debt.status === "OPEN" || debt.status === "PARTIALLY_PAID") &&
                debt.approvalStatus !== "PENDING" &&
                debt.approvalStatus !== "REJECTED",
        )
        .reduce((sum, debt) => sum + Math.max(0, debt.baseAmount - debt.paidBaseAmount), 0);
    // The month's pending occurrences, by their due dates.
    const pendingOfMonth = `/recurrentes?desde=${month}-01&hasta=${addDays(addMonths(`${month}-01`, 1), -1)}`;
    const previousMonth = formatYearMonth(addMonths(`${month}-01`, -1).slice(0, 7));
    // A shortfall reads "-$27.000": the Chilean format would put the minus
    // after the currency sign.
    const money = (amount: number): string =>
        (amount < 0 ? "-" : "") + formatMoney(Math.abs(amount), user.baseCurrency);

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <h1 className="text-xl font-semibold text-slate-900">Hola, {user.name}</h1>
                        {/* An account backs the device even when it opened offline
                            and could not confirm the session (decision 62). One
                            whose session closed syncs nothing, and says so before
                            anything else (decision 122). */}
                        {user.uid && !isSignedIn ? (
                            <p className="text-sm font-medium text-amber-700">
                                Tu sesión se cerró: no se sincroniza.{" "}
                                <Link to="/entrar" className="underline underline-offset-2">
                                    Iniciar sesión
                                </Link>
                            </p>
                        ) : user.uid ? (
                            <Link
                                to="/sincronizacion"
                                className={`text-sm underline-offset-2 hover:underline ${syncHeadline(sync).warning ? "font-medium text-amber-700" : "text-slate-600"}`}
                            >
                                {syncHeadline(sync).text}
                            </Link>
                        ) : (
                            <p className="text-sm text-slate-600">
                                Modo local — solo en este dispositivo
                            </p>
                        )}
                        {notices > 0 && (
                            <Link
                                to="/avisos"
                                className="block text-sm font-medium text-amber-700 underline-offset-2 hover:underline"
                            >
                                {notices === 1
                                    ? "1 aviso de tus conexiones"
                                    : `${String(notices)} avisos de tus conexiones`}
                            </Link>
                        )}
                        {awaiting > 0 && (
                            <Link
                                to="/deudas"
                                className="block text-sm font-medium text-amber-700 underline-offset-2 hover:underline"
                            >
                                {awaiting === 1
                                    ? "1 deuda espera tu respuesta"
                                    : `${String(awaiting)} deudas esperan tu respuesta`}
                            </Link>
                        )}
                        {unanswered.length > 0 && (
                            <Link
                                to={
                                    unanswered[0].contactId
                                        ? `/personas/${unanswered[0].contactId}`
                                        : "/personas"
                                }
                                className="block text-sm font-medium text-amber-700 underline-offset-2 hover:underline"
                            >
                                {unanswered.length === 1
                                    ? "1 gasto compartido espera tu respuesta"
                                    : `${String(unanswered.length)} gastos compartidos esperan tu respuesta`}
                            </Link>
                        )}
                    </div>
                    <nav className="flex flex-wrap gap-1">
                        {(
                            [
                                ["/movimientos", "Movimientos"],
                                ["/recurrentes", "Recurrentes"],
                                ["/ahorros", "Ahorros"],
                                ["/cuotas", "Cuotas"],
                                ["/deudas", "Deudas"],
                                ["/personas", "Personas"],
                                ["/cuentas", "Cuentas"],
                                ["/categorias", "Categorías"],
                                ["/ajustes", "Ajustes"],
                            ] as const
                        ).map(([to, label]) => (
                            <Link
                                key={to}
                                to={to}
                                className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                            >
                                {label}
                            </Link>
                        ))}
                    </nav>
                </header>

                <MonthPicker
                    month={month}
                    onChange={(next) => {
                        setSearchParams({ mes: next }, { replace: true });
                    }}
                />

                {!ready ? (
                    <p className="text-sm text-slate-500">Cargando…</p>
                ) : (
                    <>
                        <section
                            aria-labelledby="month-summary"
                            className="space-y-4 rounded-2xl bg-white p-6 shadow-sm"
                        >
                            <h2 id="month-summary" className="font-semibold text-slate-900">
                                Presupuesto del mes
                            </h2>
                            <dl className="grid grid-cols-2 gap-4">
                                <Figure
                                    label="Presupuestado"
                                    value={money(figures.planned)}
                                    info="La suma de los presupuestos de tus categorías este mes."
                                />
                                <Figure
                                    label="Gastado"
                                    value={money(figures.spent)}
                                    hint={
                                        figures.adjudicated > 0
                                            ? `Además pagaste ${money(figures.adjudicated)} por otros`
                                            : undefined
                                    }
                                    info="Lo que gastaste para ti este mes. Lo que pagaste por otras personas no cuenta: queda en las deudas que te deben."
                                />
                                <Figure
                                    label="Comprometido"
                                    value={money(figures.committed)}
                                    hint="Deudas y recurrencias pendientes"
                                    info="Lo que debes y vence este mes, más las recurrencias de gasto que faltan. Pesa en el presupuesto desde ya."
                                />
                                <Figure
                                    label="Disponible"
                                    value={money(figures.available)}
                                    hint="Presupuestado − gastado − comprometido"
                                    info="Lo que te queda del presupuesto para gastar este mes."
                                    alert={figures.available < 0}
                                />
                            </dl>
                            <Progress
                                spent={figures.spent}
                                committed={figures.committed}
                                planned={figures.planned}
                            />
                            <dl className="grid grid-cols-2 gap-4 border-t border-slate-100 pt-4">
                                <Figure
                                    label="Ingreso esperado"
                                    value={money(figures.expectedIncome)}
                                    hint={
                                        figures.pendingIncome > 0
                                            ? `${money(figures.income)} recibido, ${money(figures.pendingIncome)} por recibir`
                                            : undefined
                                    }
                                    info="Lo que ya recibiste este mes más lo que esperan tus recurrencias de ingreso pendientes."
                                />
                                {figures.shortfall > 0 && (
                                    <Figure
                                        label="Sobregiro del mes anterior"
                                        value={money(figures.shortfall)}
                                        hint={`Cuentas corrientes y vista al cierre de ${previousMonth}`}
                                        info="Lo que tus cuentas corrientes y vista terminaron sobregiradas el mes anterior. Lo pagas con el ingreso de este mes, así que se descuenta de lo que queda, sin tocar ninguna categoría."
                                    />
                                )}
                                <Figure
                                    label="Queda del ingreso"
                                    value={money(figures.incomeLeft)}
                                    hint={
                                        figures.shortfall > 0
                                            ? "Ingreso esperado − gastado − comprometido − sobregiro"
                                            : "Ingreso esperado − gastado − comprometido"
                                    }
                                    info="Lo que te sobra del ingreso del mes, contando con que te devuelvan lo que pagaste por otros."
                                    alert={figures.incomeLeft < 0}
                                />
                                {receivable > 0 && (
                                    <Figure
                                        label="Por cobrar"
                                        value={money(receivable)}
                                        hint="De este mes y los anteriores"
                                        info="Lo que te deben hoy, de cualquier mes. Cobrarlo no cambia el presupuesto: entra al saldo de tus cuentas."
                                    />
                                )}
                            </dl>
                            <div className="flex flex-wrap gap-x-4 gap-y-1">
                                {(figures.committed > 0 || figures.pendingIncome > 0) && (
                                    <Link
                                        to={pendingOfMonth}
                                        className="inline-block text-sm font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900"
                                    >
                                        Ver lo pendiente del mes
                                    </Link>
                                )}
                                {receivable > 0 && (
                                    <Link
                                        to="/deudas?tipo=a-favor"
                                        className="inline-block text-sm font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900"
                                    >
                                        Ver lo que te deben
                                    </Link>
                                )}
                            </div>
                        </section>

                        {saved.total > 0 && (
                            <section
                                aria-labelledby="month-savings"
                                className="space-y-3 rounded-2xl bg-white p-6 shadow-sm"
                            >
                                <h2 id="month-savings" className="font-semibold text-slate-900">
                                    Ahorros del mes
                                </h2>
                                <dl className="grid grid-cols-2 gap-4">
                                    <Figure
                                        label="Ahorro del mes"
                                        value={money(saved.total)}
                                        hint={
                                            saved.pending > 0
                                                ? `${money(saved.executed)} ahorrado, ${money(saved.pending)} por ahorrar`
                                                : undefined
                                        }
                                        info="Lo que tus ahorros apartan este mes, ya ahorrado o por ahorrar. No pesa en ninguna categoría."
                                    />
                                    <Figure
                                        label="Del ingreso"
                                        value={
                                            figures.incomeLeft > 0
                                                ? `${String(Math.round((saved.total / figures.incomeLeft) * 100))} %`
                                                : "—"
                                        }
                                        hint="Lo que el ahorro toma de lo que queda del ingreso"
                                        info="El ahorro sale de lo que te sobra del ingreso, no del presupuesto de gastos. Sobre 100 % estás ahorrando más de lo que te sobra."
                                    />
                                </dl>
                                <Link
                                    to="/ahorros"
                                    className="inline-block text-sm font-medium text-slate-600 underline underline-offset-2 hover:text-slate-900"
                                >
                                    Ver tus ahorros
                                </Link>
                            </section>
                        )}

                        <section
                            aria-labelledby="by-category"
                            className="rounded-2xl bg-white shadow-sm"
                        >
                            <h2
                                id="by-category"
                                className="px-6 pt-6 pb-2 font-semibold text-slate-900"
                            >
                                Por categoría
                            </h2>
                            {figures.categories.length === 0 ? (
                                <p className="px-6 pb-6 text-sm text-slate-600">
                                    Este mes no tiene presupuesto ni gastos.{" "}
                                    <Link
                                        to="/categorias"
                                        className="font-medium underline underline-offset-2"
                                    >
                                        Define tus presupuestos
                                    </Link>
                                    .
                                </p>
                            ) : (
                                <ul className="divide-y divide-slate-100">
                                    {figures.categories.map((category) => (
                                        <CategoryRow
                                            key={category.type.id}
                                            category={category}
                                            month={month}
                                            pendingOfMonth={pendingOfMonth}
                                            money={money}
                                        />
                                    ))}
                                </ul>
                            )}
                        </section>
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * One figure of the month with its label, red when it went negative. What it
 * is opens beside the label on hovering, focusing or tapping it, since a
 * phone has no hover.
 */
function Figure({
    label,
    value,
    hint,
    info,
    alert = false,
}: {
    label: string;
    value: string;
    hint?: string;
    info: string;
    alert?: boolean;
}): JSX.Element {
    const [open, setOpen] = useState(false);
    const tooltipId = useId();

    return (
        <div>
            <dt className="relative flex items-center gap-1 text-sm text-slate-500">
                {label}
                <button
                    type="button"
                    aria-label={`Qué es ${label}`}
                    aria-expanded={open}
                    aria-describedby={open ? tooltipId : undefined}
                    className="rounded-full text-slate-400 hover:text-slate-600 focus-visible:text-slate-600"
                    onClick={() => {
                        setOpen(true);
                    }}
                    onMouseEnter={() => {
                        setOpen(true);
                    }}
                    onMouseLeave={() => {
                        setOpen(false);
                    }}
                    onBlur={() => {
                        setOpen(false);
                    }}
                    onKeyDown={(event) => {
                        if (event.key === "Escape") setOpen(false);
                    }}
                >
                    <svg
                        viewBox="0 0 20 20"
                        fill="currentColor"
                        className="size-4"
                        aria-hidden="true"
                    >
                        <path
                            fillRule="evenodd"
                            d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-7-4a1 1 0 1 1-2 0 1 1 0 0 1 2 0ZM9 9a.75.75 0 0 0 0 1.5h.25v2.25a.75.75 0 0 0 1.5 0V10a1 1 0 0 0-1-1H9Z"
                            clipRule="evenodd"
                        />
                    </svg>
                </button>
                {open && (
                    <span
                        id={tooltipId}
                        role="tooltip"
                        className="absolute top-full left-0 z-10 mt-1 w-64 rounded-lg bg-slate-900 px-3 py-2 text-xs text-white shadow-lg"
                    >
                        {info}
                    </span>
                )}
            </dt>
            <dd
                className={`text-lg font-semibold tabular-nums ${
                    alert ? "text-red-700" : "text-slate-900"
                }`}
            >
                {value}
            </dd>
            {hint && <dd className="text-xs text-slate-400">{hint}</dd>}
        </div>
    );
}

/**
 * How much of a budget is used, what was spent solid and what is committed
 * lighter after it. Once exceeded it fills up red, both parts in proportion to
 * each other; a missing budget with spending is exceeded too (decision 38).
 */
function Progress({
    spent,
    committed,
    planned,
}: {
    spent: number;
    committed: number;
    planned: number;
}): JSX.Element {
    const used = Math.max(spent, 0) + Math.max(committed, 0);
    const over = used > planned;
    const scale = Math.max(planned, used);
    const percent = (amount: number): string =>
        `${String(scale > 0 ? (Math.max(amount, 0) / scale) * 100 : 0)}%`;

    return (
        <div className="flex h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden="true">
            <div
                className={`h-full ${over ? "bg-red-500" : "bg-emerald-500"}`}
                style={{ width: percent(spent) }}
            />
            <div
                className={`h-full ${over ? "bg-red-300" : "bg-emerald-300"}`}
                style={{ width: percent(committed) }}
            />
        </div>
    );
}

/**
 * A category of the month, linking to its movements, to its pending
 * occurrences, payable debts and cuotas of purchases in installments when it
 * has something committed, and to the
 * debts born from it when it adjudicated part of its spending, with what is
 * still to collect of them apart. What it committed shows added after what
 * it spent, since both weigh on its budget, and so do its subcategories'
 * listed under it.
 */
function CategoryRow({
    category,
    month,
    pendingOfMonth,
    money,
}: {
    category: CategoryFigures;
    month: YearMonth;
    pendingOfMonth: string;
    money: (amount: number) => string;
}): JSX.Element {
    const {
        type,
        planned,
        spent,
        adjudicated,
        collectable,
        committed,
        committedDebts,
        committedCuotas,
        committedShared,
        over,
    } = category;
    const excess = spent + committed - (planned ?? 0);
    const committedOccurrences = committed - committedDebts - committedCuotas - committedShared;

    return (
        <li className="px-6 py-4">
            <Link
                to={`/movimientos?mes=${month}&categoria=${type.id}`}
                className="block space-y-2 rounded-lg transition hover:opacity-80"
            >
                <div className="flex items-center justify-between gap-3">
                    <p className="flex min-w-0 items-center gap-2 font-medium text-slate-900">
                        <span aria-hidden="true">{type.icon}</span>
                        <span className="truncate">
                            {type.name}
                            {type.deletedAt ? " (eliminada)" : ""}
                        </span>
                    </p>
                    <p className="shrink-0 text-sm text-slate-600 tabular-nums">
                        {money(spent)}
                        {committed > 0 && (
                            <span className="text-slate-400"> + {money(committed)}</span>
                        )}
                        {planned === null ? " · sin presupuesto" : ` de ${money(planned)}`}
                    </p>
                </div>
                <Progress spent={spent} committed={committed} planned={planned ?? 0} />
                {over && (
                    <p className="text-sm font-medium text-red-700">Excedida por {money(excess)}</p>
                )}
            </Link>
            {(committedOccurrences > 0 ||
                committedDebts > 0 ||
                committedCuotas > 0 ||
                committedShared > 0 ||
                adjudicated > 0) && (
                <div className="mt-1 flex flex-wrap gap-x-3 text-sm text-slate-600">
                    {committedOccurrences > 0 && (
                        <Link
                            to={`${pendingOfMonth}&categoria=${type.id}`}
                            className="underline underline-offset-2 hover:text-slate-900"
                        >
                            {money(committedOccurrences)} comprometido
                        </Link>
                    )}
                    {committedCuotas > 0 && (
                        <Link
                            to={`/cuotas?mes=${month}&categoria=${type.id}`}
                            className="underline underline-offset-2 hover:text-slate-900"
                        >
                            {money(committedCuotas)} en cuotas
                        </Link>
                    )}
                    {committedDebts > 0 && (
                        <Link
                            to={`/deudas?tipo=en-contra&vence=${month}&categoria=${type.id}`}
                            className="underline underline-offset-2 hover:text-slate-900"
                        >
                            {money(committedDebts)} en deudas por pagar
                        </Link>
                    )}
                    {committedShared > 0 && (
                        <Link
                            to="/personas"
                            className="underline underline-offset-2 hover:text-slate-900"
                        >
                            {money(committedShared)} que te comparten
                        </Link>
                    )}
                    {adjudicated > 0 && (
                        <Link
                            to={`/deudas?tipo=a-favor&estado=todas&origen=${month}&categoria=${type.id}`}
                            className="underline underline-offset-2 hover:text-slate-900"
                        >
                            {money(adjudicated)} adjudicado a otros
                        </Link>
                    )}
                    {collectable > 0 && (
                        <Link
                            to={`/deudas?tipo=a-favor&origen=${month}&categoria=${type.id}`}
                            className="underline underline-offset-2 hover:text-slate-900"
                        >
                            {money(collectable)} por cobrar
                        </Link>
                    )}
                </div>
            )}
            {category.children.length > 0 && (
                <ul
                    aria-label={`Subcategorías de ${type.name}`}
                    className="mt-3 space-y-1 border-l border-slate-200 pl-3 text-sm"
                >
                    {category.children.map((child) => (
                        <li key={child.type.id}>
                            <Link
                                to={`/movimientos?mes=${month}&categoria=${child.type.id}`}
                                className="flex justify-between gap-3 text-slate-600 hover:text-slate-900"
                            >
                                <span className="truncate">
                                    {child.type.name}
                                    {child.type.deletedAt ? " (eliminada)" : ""}
                                </span>
                                <span
                                    className={`shrink-0 tabular-nums ${
                                        child.over ? "font-medium text-red-700" : ""
                                    }`}
                                >
                                    {money(child.spent)}
                                    {child.committed > 0 && ` + ${money(child.committed)}`}
                                    {child.planned === null
                                        ? " · sin presupuesto"
                                        : ` de ${money(child.planned)}`}
                                </span>
                            </Link>
                        </li>
                    ))}
                </ul>
            )}
        </li>
    );
}
