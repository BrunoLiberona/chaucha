import type { JSX } from "react";
import { useEffect, useId, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { MonthPicker } from "../components/monthPicker";
import { TypeIcon } from "../components/transactionType";
import { Bar, EmptyState, MoreLink, Segmented } from "../components/ui";
import { monthFigures, type CategoryFigures, type SpendingView } from "../lib/budget";
import { awaitsUser, isMirror, weighs } from "../lib/debts";
import { useRememberSearch } from "../lib/listSearch";
import { formatMoney } from "../lib/money";
import { addDays, addMonths } from "../lib/recurrence";
import { savingsByMonth } from "../lib/savings";
import { buttonClass } from "../lib/styles";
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
 * income leaves, since they belong to no category (RF10, decisions 12 and 93),
 * with what the income still leaves to save and, apart, what the accounts
 * marked as surplus closed last month with (decision 127).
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
            awaitsUser(debt) &&
            (debt.status === "OPEN" || debt.status === "PARTIALLY_PAID"),
    ).length;
    // Open debts the user created that the other person rejected: their share
    // weighs on the user again until they cancel or delete them (decision 124).
    const rejected = debts.filter(
        (debt) =>
            !debt.deletedAt &&
            debt.approvalStatus === "REJECTED" &&
            debt.sharedId !== null &&
            !isMirror(debt) &&
            (debt.status === "OPEN" || debt.status === "PARTIALLY_PAID"),
    );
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
    const [view, setView] = useState<SpendingView>(readSpendingView);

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
    const own = monthFigures(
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
    // Savings resolve on the user's own part whatever the view shows, some
    // of them on what the month before left.
    const saved = savingsByMonth([month], {
        types,
        rules,
        monthBudgets,
        transactions,
        scheduled: {
            recurring,
            purchases,
            occurrences: [...occurrences, ...cuotas],
            splits: [...splits, ...installmentSplits],
            shared: { series: sharedSeries, occurrences: sharedOccurrences },
        },
        debts,
        accounts,
        timezone: user.timezone,
        baseCurrency: user.baseCurrency,
        savings,
        occurrences: savingOccurrences,
    }).get(month) ?? { executed: 0, pending: 0, total: 0, ofMonth: 0, resolved: new Map() };
    const figures =
        view === "own"
            ? own
            : monthFigures(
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
                  view,
              );
    // What people owe the user by the month's end, whatever month it was born
    // in, apart from what falls due later.
    // Of it, what the other person has not accepted yet.
    let receivable = 0;
    let receivableLater = 0;
    let receivableUnaccepted = 0;
    for (const debt of debts) {
        if (debt.deletedAt || debt.direction !== "RECEIVABLE") continue;
        if (debt.status !== "OPEN" && debt.status !== "PARTIALLY_PAID") continue;
        if (!weighs(debt)) continue;
        const owed = Math.max(0, debt.baseAmount - debt.paidBaseAmount);
        if (debt.dueDate !== null && debt.dueDate.slice(0, 7) > month) {
            receivableLater += owed;
            continue;
        }
        receivable += owed;
        if (debt.approvalStatus === "PENDING") receivableUnaccepted += owed;
    }
    // The month's pending occurrences, by their due dates.
    const pendingOfMonth = `/recurrentes?desde=${month}-01&hasta=${addDays(addMonths(`${month}-01`, 1), -1)}`;
    const previousMonth = formatYearMonth(addMonths(`${month}-01`, -1).slice(0, 7));
    // A shortfall reads "-$27.000": the Chilean format would put the minus
    // after the currency sign.
    const money = (amount: number): string =>
        (amount < 0 ? "-" : "") + formatMoney(Math.abs(amount), user.baseCurrency);

    // The bands of what asks for the user, before anything else.
    const bands: { to: string; text: string }[] = [
        ...(notices > 0
            ? [
                  {
                      to: "/avisos",
                      text:
                          notices === 1
                              ? "1 aviso de tus conexiones"
                              : `${String(notices)} avisos de tus conexiones`,
                  },
              ]
            : []),
        ...(awaiting > 0
            ? [
                  {
                      to: "/deudas",
                      text:
                          awaiting === 1
                              ? "1 deuda espera tu respuesta"
                              : `${String(awaiting)} deudas esperan tu respuesta`,
                  },
              ]
            : []),
        ...(rejected.length > 0
            ? [
                  {
                      to: rejected.length === 1 ? `/deudas/${rejected[0].id}` : "/deudas",
                      text:
                          rejected.length === 1
                              ? "1 deuda que creaste fue rechazada"
                              : `${String(rejected.length)} deudas que creaste fueron rechazadas`,
                  },
              ]
            : []),
        ...(unanswered.length > 0
            ? [
                  {
                      to: unanswered[0].contactId
                          ? `/personas/${unanswered[0].contactId}`
                          : "/personas",
                      text:
                          unanswered.length === 1
                              ? "1 gasto compartido espera tu respuesta"
                              : `${String(unanswered.length)} gastos compartidos esperan tu respuesta`,
                  },
              ]
            : []),
    ];
    const over = figures.spent + figures.committed > figures.planned;

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-6 lg:max-w-5xl">
                <header className="space-y-3">
                    <div>
                        <h1 className="text-2xl font-semibold tracking-tight text-ink">
                            Hola, {user.name}
                        </h1>
                        {/* An account backs the device even when it opened offline
                            and could not confirm the session (decision 62). One
                            whose session closed syncs nothing, and says so before
                            anything else (decision 122). */}
                        {user.uid && !isSignedIn ? null : user.uid ? (
                            <Link
                                to="/sincronizacion"
                                className={`text-sm underline-offset-2 hover:underline ${syncHeadline(sync).warning ? "font-medium text-pending" : "text-muted"}`}
                            >
                                {syncHeadline(sync).text}
                            </Link>
                        ) : (
                            <p className="text-sm text-muted">
                                Modo local — solo en este dispositivo
                            </p>
                        )}
                    </div>
                    {user.uid && !isSignedIn && (
                        <p className="rounded-xl border border-pending-line bg-pending-soft px-4 py-3 text-sm font-medium text-pending">
                            Tu sesión se cerró: no se sincroniza.{" "}
                            <Link to="/entrar" className="underline underline-offset-2">
                                Iniciar sesión
                            </Link>
                        </p>
                    )}
                    {bands.map((band) => (
                        <Link
                            key={band.to + band.text}
                            to={band.to}
                            className="flex items-center justify-between gap-3 rounded-xl border border-pending-line bg-pending-soft px-4 py-3 text-sm font-medium text-pending transition hover:brightness-95"
                        >
                            {band.text}
                            <span aria-hidden="true">›</span>
                        </Link>
                    ))}
                </header>

                <MonthPicker
                    month={month}
                    onChange={(next) => {
                        setSearchParams({ mes: next }, { replace: true });
                    }}
                />

                {!ready ? (
                    <p className="text-sm text-muted">Cargando…</p>
                ) : (
                    <div className="space-y-6 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6 lg:space-y-0">
                        <div className="space-y-6">
                            <section
                                aria-labelledby="month-summary"
                                className="space-y-5 rounded-2xl bg-surface p-6 shadow-sm"
                            >
                                <h2 id="month-summary" className="text-sm font-medium text-muted">
                                    Presupuesto del mes
                                </h2>
                                <fieldset>
                                    <legend className="sr-only">Cómo contar lo gastado</legend>
                                    <Segmented
                                        options={[
                                            ["own", "Solo lo mío"],
                                            ["pocket", "Con lo que me deben"],
                                        ]}
                                        selected={view}
                                        input={{
                                            name: "spending-view",
                                            onChange: (event) => {
                                                const chosen = event.target.value as SpendingView;
                                                chooseSpendingView(chosen);
                                                setView(chosen);
                                            },
                                        }}
                                    />
                                    {/* The first thing the user sees, so each view
                                        says what it counts without asking. */}
                                    <p className="mt-2 text-xs text-muted">
                                        {view === "pocket"
                                            ? "Gastado suma lo que pagaste por otros y todavía no te devuelven: lo que de verdad salió de tu bolsillo. Baja cuando te pagan."
                                            : "Gastado cuenta solo tu parte. Lo que pagaste por otros queda aparte, en lo que te deben."}
                                    </p>
                                </fieldset>
                                <dl className="space-y-4">
                                    <Figure
                                        prominent
                                        label="Disponible"
                                        value={money(figures.available)}
                                        hint="Presupuestado − gastado − comprometido"
                                        info="Lo que te queda del presupuesto para gastar este mes."
                                        alert={figures.available < 0}
                                    />
                                    <Bar
                                        total={figures.planned}
                                        segments={[
                                            {
                                                value: figures.spent,
                                                tone: over ? "danger" : "positive",
                                            },
                                            {
                                                value: figures.committed,
                                                tone: over ? "danger-soft" : "pending",
                                            },
                                        ]}
                                    />
                                    <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                                        <Figure
                                            dot={over ? "bg-danger-bar" : "bg-positive-bar"}
                                            label="Gastado"
                                            value={money(figures.spent)}
                                            hint={
                                                view === "pocket"
                                                    ? figures.collectable > 0
                                                        ? `${money(figures.collectable)} pagaste por otros y no te devuelven`
                                                        : undefined
                                                    : figures.adjudicated > 0
                                                      ? `Además pagaste ${money(figures.adjudicated)} por otros`
                                                      : undefined
                                            }
                                            info={
                                                view === "pocket"
                                                    ? "Lo que salió de tu bolsillo este mes: lo tuyo más lo que pagaste por otras personas y todavía no te devuelven. Cuando te pagan, baja."
                                                    : "Lo que gastaste para ti este mes. Lo que pagaste por otras personas no cuenta: queda en las deudas que te deben."
                                            }
                                        />
                                        <Figure
                                            dot={over ? "bg-danger-bar-soft" : "bg-pending-bar"}
                                            label="Comprometido"
                                            value={money(figures.committed)}
                                            hint="Deudas y recurrencias pendientes"
                                            info="Lo que debes y vence este mes, más las recurrencias de gasto que faltan. Pesa en el presupuesto desde ya."
                                        />
                                        <Figure
                                            label="Presupuestado"
                                            value={money(figures.planned)}
                                            info="La suma de los presupuestos de tus categorías este mes."
                                        />
                                    </div>
                                </dl>
                                <dl className="grid grid-cols-2 gap-4 border-t border-line pt-5">
                                    <Figure
                                        label={
                                            figures.pendingIncome > 0
                                                ? "Ingreso esperado"
                                                : "Ingreso"
                                        }
                                        value={money(figures.expectedIncome)}
                                        hint={
                                            figures.pendingIncome > 0
                                                ? `${money(figures.income)} recibido, ${money(figures.pendingIncome)} por recibir`
                                                : undefined
                                        }
                                        info={
                                            figures.pendingIncome > 0
                                                ? "Lo que ya recibiste este mes más lo que esperan tus recurrencias de ingreso pendientes."
                                                : "Lo que recibiste este mes. Cuando una recurrencia de ingreso está pendiente, se suma y la cifra pasa a llamarse Ingreso esperado."
                                        }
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
                                        hint={`${figures.pendingIncome > 0 ? "Ingreso esperado" : "Ingreso"} − gastado − comprometido${figures.shortfall > 0 ? " − sobregiro" : ""}`}
                                        info={
                                            view === "pocket"
                                                ? "Lo que te sobra del ingreso del mes si no te devuelven lo que pagaste por otros."
                                                : "Lo que te sobra del ingreso del mes, contando con que te devuelvan lo que pagaste por otros."
                                        }
                                        alert={figures.incomeLeft < 0}
                                    />
                                    {figures.collected > 0 && (
                                        <Figure
                                            label="Cobrado este mes"
                                            value={money(figures.collected)}
                                            info="Lo que te pagaron este mes de deudas a favor, de cualquier mes. No cambia el presupuesto: ese gasto ya se descontó en el mes en que pagaste por la otra persona. Entra al saldo de tus cuentas."
                                        />
                                    )}
                                    {receivable > 0 && (
                                        <Figure
                                            label="Por cobrar"
                                            value={money(receivable)}
                                            hint={
                                                [
                                                    receivableUnaccepted > 0 &&
                                                        `${money(receivableUnaccepted)} sin aceptar`,
                                                    receivableLater > 0 &&
                                                        `${money(receivableLater)} más vence después`,
                                                ]
                                                    .filter(Boolean)
                                                    .join(" · ") || "De este mes y los anteriores"
                                            }
                                            info="Lo que te deben y vence hasta el fin de este mes, de cualquier mes en que naciera. Lo que vence después se cuenta en su mes. Cobrarlo no cambia el presupuesto: entra al saldo de tus cuentas."
                                        />
                                    )}
                                </dl>
                                {(figures.committed > 0 ||
                                    figures.pendingIncome > 0 ||
                                    receivable > 0) && (
                                    <div className="flex flex-wrap gap-2">
                                        {(figures.committed > 0 || figures.pendingIncome > 0) && (
                                            <MoreLink to={pendingOfMonth}>
                                                Ver lo pendiente del mes
                                            </MoreLink>
                                        )}
                                        {receivable > 0 && (
                                            <MoreLink to="/deudas?tipo=a-favor">
                                                Ver lo que te deben
                                            </MoreLink>
                                        )}
                                    </div>
                                )}
                            </section>

                            {(saved.total > 0 || own.surplus > 0) && (
                                <section
                                    aria-labelledby="month-savings"
                                    className="space-y-4 rounded-2xl border border-line p-6"
                                >
                                    <h2
                                        id="month-savings"
                                        className="text-sm font-medium text-muted"
                                    >
                                        Ahorros del mes
                                    </h2>
                                    <dl className="grid grid-cols-2 gap-4">
                                        {saved.total > 0 && (
                                            <>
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
                                                            ? `${String(Math.round((saved.ofMonth / figures.incomeLeft) * 100))} %`
                                                            : "—"
                                                    }
                                                    hint="Lo que el ahorro toma de lo que queda del ingreso"
                                                    info="El ahorro sale de lo que te sobra del ingreso, no del presupuesto de gastos. Sobre 100 % estás ahorrando más de lo que te sobra. Lo que sale del mes anterior no cuenta aquí."
                                                />
                                            </>
                                        )}
                                        <Figure
                                            label="Te queda para ahorrar"
                                            value={money(figures.incomeLeft - saved.ofMonth)}
                                            hint="Queda del ingreso − ahorro del mes"
                                            info="Lo que te sobra del ingreso después de lo que tus ahorros ya apartan de él este mes. Es lo que todavía podrías ahorrar. Los ahorros que salen de lo que dejó el mes anterior no lo bajan."
                                            alert={figures.incomeLeft - saved.ofMonth < 0}
                                        />
                                        {own.surplus > 0 && (
                                            <Figure
                                                label="Excedentes"
                                                value={money(own.surplus)}
                                                hint={`Tus cuentas marcadas al cierre de ${previousMonth}`}
                                                info="Lo que te quedó el mes anterior en las cuentas que marcaste para excedentes. No es parte del ingreso de este mes ni entra en ninguna fórmula: es lo que podrías mover a tus ahorros."
                                            />
                                        )}
                                    </dl>
                                    <Link
                                        to="/ahorros"
                                        className="inline-block text-sm font-medium text-ink-soft underline-offset-2 hover:text-ink hover:underline"
                                    >
                                        Ver tus ahorros
                                    </Link>
                                </section>
                            )}
                        </div>

                        <section aria-labelledby="by-category" className="space-y-3">
                            <h2 id="by-category" className="text-lg font-semibold text-ink">
                                Por categoría
                            </h2>
                            {figures.categories.length === 0 ? (
                                <EmptyState
                                    title="Este mes no tiene presupuesto ni gastos."
                                    action={
                                        <Link
                                            to="/categorias"
                                            className={buttonClass("secondary", "sm")}
                                        >
                                            Define tus presupuestos
                                        </Link>
                                    }
                                />
                            ) : (
                                <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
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
                    </div>
                )}
            </div>
        </div>
    );
}

/**
 * How this device last chose to count the month's spending, the user's own
 * part unless told otherwise (decision 124).
 */
function readSpendingView(): SpendingView {
    try {
        return localStorage.getItem("spendingView") === "pocket" ? "pocket" : "own";
    } catch {
        return "own";
    }
}

/**
 * Keeps on this device how to count the month's spending, like the theme
 * (decision 123).
 */
function chooseSpendingView(view: SpendingView): void {
    try {
        if (view === "own") localStorage.removeItem("spendingView");
        else localStorage.setItem("spendingView", view);
    } catch {
        // Without storage the choice still holds until the page reloads.
    }
}

/**
 * One figure of the month with its label, red when it went negative. What it
 * is opens beside the label on hovering, focusing or tapping it, since a
 * phone has no hover. The prominent one is the answer the screen opens on,
 * and a dot ties a figure to its part of the bar.
 */
function Figure({
    label,
    value,
    hint,
    info,
    alert = false,
    prominent = false,
    dot,
}: {
    label: string;
    value: string;
    hint?: string;
    info: string;
    alert?: boolean;
    prominent?: boolean;
    dot?: string;
}): JSX.Element {
    const [open, setOpen] = useState(false);
    const tooltipId = useId();

    return (
        <div className="min-w-0">
            <dt className="relative flex items-center gap-1.5 text-sm text-muted">
                {dot && (
                    <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${dot}`} />
                )}
                {label}
                <button
                    type="button"
                    aria-label={`Qué es ${label}`}
                    aria-expanded={open}
                    aria-describedby={open ? tooltipId : undefined}
                    className="rounded-full text-muted opacity-60 hover:text-ink-soft hover:opacity-100 focus-visible:text-ink-soft focus-visible:opacity-100"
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
                        className="absolute top-full left-0 z-10 mt-1 w-64 rounded-lg bg-ink px-3 py-2 text-xs text-canvas shadow-lg"
                    >
                        {info}
                    </span>
                )}
            </dt>
            <dd
                className={`font-semibold tracking-tight tabular-nums ${
                    prominent ? "text-4xl" : "text-lg"
                } ${alert ? "text-danger" : "text-ink"}`}
            >
                {value}
            </dd>
            {hint && <dd className="text-xs text-muted">{hint}</dd>}
        </div>
    );
}

/**
 * A category of the month, linking to its movements, to its pending
 * occurrences, payable debts and cuotas of purchases in installments when it
 * has something committed, and to the debts born from it when it adjudicated
 * part of its spending, with what is still to collect of them apart. What it
 * committed shows added after what it spent, since both weigh on its budget,
 * and so do its subcategories' listed under it. Its bar fills up red once
 * exceeded; a missing budget with spending is exceeded too (decision 38).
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
    const detail = "text-ink-soft underline-offset-2 hover:text-ink hover:underline";

    return (
        <li className="px-4 py-4">
            <Link
                to={`/movimientos?mes=${month}&categoria=${type.id}`}
                className="-m-1 block space-y-2 rounded-lg p-1 transition hover:bg-subtle"
            >
                <div className="flex items-center justify-between gap-3">
                    <p className="flex min-w-0 items-center gap-2.5 font-medium text-ink">
                        <TypeIcon type={type} />
                        <span className="truncate">
                            {type.name}
                            {type.deletedAt ? " (eliminada)" : ""}
                        </span>
                    </p>
                    <p className="shrink-0 text-sm text-ink-soft tabular-nums">
                        {money(spent)}
                        {committed > 0 && (
                            <span className="text-pending"> + {money(committed)}</span>
                        )}
                        <span className="text-muted">
                            {planned === null ? " · sin presupuesto" : ` de ${money(planned)}`}
                        </span>
                    </p>
                </div>
                <Bar
                    total={planned ?? 0}
                    segments={[
                        { value: spent, tone: over ? "danger" : "positive" },
                        { value: committed, tone: over ? "danger-soft" : "pending" },
                    ]}
                />
                {over && (
                    <p className="text-sm font-medium text-danger">Excedida por {money(excess)}</p>
                )}
            </Link>
            {(committedOccurrences > 0 ||
                committedDebts > 0 ||
                committedCuotas > 0 ||
                committedShared > 0 ||
                adjudicated > 0) && (
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-sm">
                    {committedOccurrences > 0 && (
                        <Link to={`${pendingOfMonth}&categoria=${type.id}`} className={detail}>
                            {money(committedOccurrences)} comprometido
                        </Link>
                    )}
                    {committedCuotas > 0 && (
                        <Link to={`/cuotas?mes=${month}&categoria=${type.id}`} className={detail}>
                            {money(committedCuotas)} en cuotas
                        </Link>
                    )}
                    {committedDebts > 0 && (
                        <Link
                            to={`/deudas?tipo=en-contra&fecha=limite&mes=${month}&categoria=${type.id}`}
                            className={detail}
                        >
                            {money(committedDebts)} en deudas por pagar
                        </Link>
                    )}
                    {committedShared > 0 && (
                        <Link to="/personas" className={detail}>
                            {money(committedShared)} que te comparten
                        </Link>
                    )}
                    {adjudicated > 0 && (
                        <Link
                            to={`/deudas?tipo=a-favor&estado=todas&origen=${month}&categoria=${type.id}`}
                            className={detail}
                        >
                            {money(adjudicated)} adjudicado a otros
                        </Link>
                    )}
                    {collectable > 0 && (
                        <Link
                            to={`/deudas?tipo=a-favor&origen=${month}&categoria=${type.id}`}
                            className={detail}
                        >
                            {money(collectable)} por cobrar
                        </Link>
                    )}
                </div>
            )}
            {category.children.length > 0 && (
                <ul
                    aria-label={`Subcategorías de ${type.name}`}
                    className="mt-3 ml-4 space-y-1 border-l border-line pl-5 text-sm"
                >
                    {category.children.map((child) => (
                        <li key={child.type.id}>
                            <Link
                                to={`/movimientos?mes=${month}&categoria=${child.type.id}`}
                                className="flex justify-between gap-3 py-0.5 text-ink-soft hover:text-ink"
                            >
                                <span className="truncate">
                                    {child.type.name}
                                    {child.type.deletedAt ? " (eliminada)" : ""}
                                </span>
                                <span
                                    className={`shrink-0 tabular-nums ${
                                        child.over ? "font-medium text-danger" : ""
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
