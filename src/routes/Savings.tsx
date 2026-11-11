import type { JSX } from "react";
import { useEffect, useMemo } from "react";
import { Link } from "react-router-dom";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { RECURRENCE_LABELS, SCHEDULE_STATUS_LABELS } from "../lib/recurrence";
import {
    describeAmount,
    occurrenceAmount,
    savingsByMonth,
    type MonthSavings,
} from "../lib/savings";
import { timestampToDay } from "../lib/transactions";
import { currentYearMonth } from "../lib/transactionTypes";
import { useAccounts } from "../stores/accounts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useSavings } from "../stores/savings";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, SavingSchedule, ScheduledOccurrence, YearMonth } from "../types";
import { buttonClass } from "../lib/styles";
import { PageHeader, PlusIcon } from "../components/ui";

/**
 * RF10: the user's savings, what this month sets aside, and each saving with
 * how much it moves, between which accounts, and what comes next.
 */
export default function Savings(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const status = useSavings((s) => s.status);
    const savings = useSavings((s) => s.savings);
    const savingOccurrences = useSavings((s) => s.occurrences);
    const load = useSavings((s) => s.load);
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
    const loadDebts = useDebts((s) => s.load);

    // A computed saving comes to what its month leaves, so everything the
    // month's figures need is read too.
    useEffect(() => {
        void load();
        void loadAccounts();
        void loadTransactions();
        void loadTypes();
        void loadRecurring();
        void loadInstallments();
        void loadDebts();
    }, [
        load,
        loadAccounts,
        loadTransactions,
        loadTypes,
        loadRecurring,
        loadInstallments,
        loadDebts,
    ]);

    const ready = [
        status,
        accountsStatus,
        transactionsStatus,
        typesStatus,
        recurringStatus,
        installmentsStatus,
        debtsStatus,
    ].every((s) => s === "ready");
    const timezone = user?.timezone ?? "UTC";
    const baseCurrency = user?.baseCurrency ?? "CLP";
    const thisMonth = currentYearMonth(timezone);

    // The next pending occurrence of each saving, and what the months they
    // fall in resolve to. Working out a month's figures goes through every
    // movement, so it is done again only when what it reads changes.
    const { nextOf, months } = useMemo(() => {
        const nextOf = new Map<string, ScheduledOccurrence>();
        for (const occurrence of savingOccurrences) {
            if (occurrence.status !== "PENDING" || occurrence.savingScheduleId === null) continue;
            if (!nextOf.has(occurrence.savingScheduleId)) {
                nextOf.set(occurrence.savingScheduleId, occurrence);
            }
        }
        const months = ready
            ? savingsByMonth(
                  [
                      thisMonth,
                      ...[...nextOf.values()].map((occurrence) => occurrence.date.slice(0, 7)),
                  ],
                  {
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
                      timezone,
                      baseCurrency,
                      savings,
                      occurrences: savingOccurrences,
                  },
              )
            : new Map<YearMonth, MonthSavings>();
        return { nextOf, months };
    }, [
        ready,
        thisMonth,
        timezone,
        baseCurrency,
        types,
        rules,
        monthBudgets,
        transactions,
        recurring,
        purchases,
        occurrences,
        cuotas,
        splits,
        installmentSplits,
        sharedSeries,
        sharedOccurrences,
        debts,
        accounts,
        savings,
        savingOccurrences,
    ]);

    if (!user) return null;
    const today = timestampToDay(new Date().toISOString(), user.timezone);
    const month = months.get(thisMonth);
    const money = (amount: number): string => formatMoney(amount, user.baseCurrency);

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4 lg:max-w-3xl">
                <PageHeader
                    title="Ahorros"
                    actions={
                        <Link to="/ahorros/nuevo" className={buttonClass()}>
                            <PlusIcon />
                            Nuevo ahorro
                        </Link>
                    }
                />

                {!ready ? (
                    <p className="text-sm text-muted">Cargando…</p>
                ) : (
                    <>
                        {month && (
                            <section
                                aria-label="Ahorro de este mes"
                                className="grid grid-cols-3 gap-4 rounded-2xl border border-line bg-surface p-6"
                            >
                                {(
                                    [
                                        ["Este mes", month.total],
                                        ["Ahorrado", month.executed],
                                        ["Por ahorrar", month.pending],
                                    ] as const
                                ).map(([label, value]) => (
                                    <div key={label}>
                                        <p className="text-sm text-muted">{label}</p>
                                        <p className="text-lg font-semibold text-ink tabular-nums">
                                            {money(value)}
                                        </p>
                                    </div>
                                ))}
                            </section>
                        )}

                        <section className="rounded-2xl border border-line bg-surface">
                            {savings.length === 0 ? (
                                <p className="p-6 text-sm text-ink-soft">
                                    Todavía no programas ahorros. Un ahorro mueve plata a otra de
                                    tus cuentas bancarias cada mes, un monto fijo o lo que sobre.
                                </p>
                            ) : (
                                <ul aria-label="Ahorros" className="divide-y divide-line">
                                    {savings.map((saving) => {
                                        const next = nextOf.get(saving.id);
                                        const ofNext = next
                                            ? months.get(next.date.slice(0, 7))
                                            : undefined;
                                        return (
                                            <SavingRow
                                                key={saving.id}
                                                saving={saving}
                                                accounts={accounts}
                                                next={next}
                                                nextAmount={
                                                    next && ofNext
                                                        ? occurrenceAmount(next, saving, ofNext)
                                                        : null
                                                }
                                                overdue={
                                                    savingOccurrences.filter(
                                                        (occurrence) =>
                                                            occurrence.savingScheduleId ===
                                                                saving.id &&
                                                            occurrence.status === "PENDING" &&
                                                            occurrence.date < today,
                                                    ).length
                                                }
                                            />
                                        );
                                    })}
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
 * One saving: how much it moves and how often, between which accounts, and
 * what comes next.
 */
function SavingRow({
    saving,
    accounts,
    next,
    nextAmount,
    overdue,
}: {
    saving: SavingSchedule;
    accounts: Account[];
    next: ScheduledOccurrence | undefined;
    nextAmount: number | null;
    overdue: number;
}): JSX.Element {
    const name = (accountId: string | null): string =>
        accounts.find((account) => account.id === accountId)?.name ?? "Sin cuenta";

    return (
        <li>
            <Link
                to={`/ahorros/${saving.id}`}
                className="flex items-start justify-between gap-4 p-4 transition hover:bg-subtle"
            >
                <div className="min-w-0">
                    <p className="truncate font-medium text-ink">{saving.name}</p>
                    <p className="text-sm text-ink-soft">
                        {describeAmount(saving)} ·{" "}
                        {RECURRENCE_LABELS[saving.recurrence].toLowerCase()}
                    </p>
                    <p className="text-sm text-muted">
                        {name(saving.sourceAccountId)} → {name(saving.accountId)}
                    </p>
                </div>
                <div className="shrink-0 text-right text-sm">
                    {saving.status !== "ACTIVE" && (
                        <p className="font-medium text-ink-soft">
                            {SCHEDULE_STATUS_LABELS[saving.status]}
                        </p>
                    )}
                    {next && (
                        <p className="text-ink-soft">
                            Próximo {dayToText(next.date)}
                            {nextAmount !== null &&
                                ` · ${formatMoney(nextAmount, saving.currency)}`}
                        </p>
                    )}
                    {overdue > 0 && (
                        <p className="font-medium text-danger">
                            {overdue === 1 ? "1 atrasado" : `${String(overdue)} atrasados`}
                        </p>
                    )}
                </div>
            </Link>
        </li>
    );
}
