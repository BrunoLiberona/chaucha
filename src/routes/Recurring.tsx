import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Button } from "../components/form";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { RECURRENCE_LABELS, isScheduledOnce } from "../lib/recurrence";
import { timestampToDay } from "../lib/transactions";
import { typeLabel } from "../lib/transactionTypes";
import { useAccounts } from "../stores/accounts";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    RecurringTransaction,
    ScheduleStatus,
    ScheduledOccurrence,
    TransactionType,
} from "../types";
import { buttonClass } from "../lib/styles";
import { PageHeader, PlusIcon } from "../components/ui";
import { RecurringTabs } from "./Occurrences";

/**
 * RF7: every recurring transaction of the user, each with its next due date
 * and how it repeats, and the way to pause or resume it without opening it.
 * The section opens on the upcoming payments; this is its other tab, where
 * what all the coming ones share is changed. Movements scheduled for one day
 * (decision 156) are listed apart, below.
 */
export default function Recurring(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const status = useRecurring((s) => s.status);
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const load = useRecurring((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);

    // Rows name their account and category, so all three are read first.
    useEffect(() => {
        void load();
        void loadAccounts();
        void loadTypes();
    }, [load, loadAccounts, loadTypes]);

    if (!user) return null;

    const ready = [status, accountsStatus, typesStatus].every((s) => s === "ready");
    const today = timestampToDay(new Date().toISOString(), user.timezone);
    const repeating = recurring.filter((candidate) => !isScheduledOnce(candidate));
    const scheduled = recurring.filter(isScheduledOnce);

    /**
     * The row of one recurrence or scheduled movement, with its occurrences.
     */
    function row(candidate: RecurringTransaction): JSX.Element {
        return (
            <RecurringRow
                key={candidate.id}
                recurring={candidate}
                occurrences={occurrences.filter(
                    (occurrence) => occurrence.recurringTransactionId === candidate.id,
                )}
                accounts={accounts}
                types={types}
                today={today}
            />
        );
    }

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4 lg:max-w-3xl">
                <PageHeader
                    title="Pagos recurrentes"
                    actions={
                        <Link to="/recurrentes/nueva" className={buttonClass()}>
                            <PlusIcon />
                            Nuevo pago recurrente
                        </Link>
                    }
                />

                <RecurringTabs current="setup" />

                {!ready ? (
                    <p className="text-sm text-muted">Cargando…</p>
                ) : (
                    <>
                        {repeating.length === 0 ? (
                            <section className="rounded-2xl border border-line bg-surface p-6">
                                <p className="text-sm text-ink-soft">
                                    Todavía no registras pagos recurrentes, como el arriendo o el
                                    sueldo.
                                </p>
                            </section>
                        ) : (
                            <section className="rounded-2xl border border-line bg-surface">
                                <p className="border-b border-line px-4 py-3 text-sm text-ink-soft">
                                    Cada uno arma sus próximos pagos. Si lo cambias, cambian los que
                                    vienen; los ya pagados, los omitidos y los que editaste uno por
                                    uno quedan como están.
                                </p>
                                <ul className="divide-y divide-line">{repeating.map(row)}</ul>
                            </section>
                        )}
                        {scheduled.length > 0 && (
                            <section
                                aria-label="Programados"
                                className="rounded-2xl border border-line bg-surface"
                            >
                                <h2 className="border-b border-line px-4 py-3 font-medium text-ink">
                                    Programados
                                </h2>
                                <ul className="divide-y divide-line">{scheduled.map(row)}</ul>
                            </section>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * One recurrence: what it is, how it repeats, when it is due next and how
 * many are overdue, with its pause or resume at hand.
 */
function RecurringRow({
    recurring,
    occurrences,
    accounts,
    types,
    today,
}: {
    recurring: RecurringTransaction;
    occurrences: ScheduledOccurrence[];
    accounts: Account[];
    types: TransactionType[];
    today: string;
}): JSX.Element {
    const pause = useRecurring((s) => s.pause);
    const resume = useRecurring((s) => s.resume);
    const [failure, setFailure] = useState<string | null>(null);

    const type = types.find((candidate) => candidate.id === recurring.typeId);
    const account = accounts.find((candidate) => candidate.id === recurring.accountId);
    const once = isScheduledOnce(recurring);
    const pending = occurrences.filter((occurrence) => occurrence.status === "PENDING");
    const overdue = pending.filter((occurrence) => occurrence.date < today).length;
    const next = pending.find((occurrence) => occurrence.date >= today);

    // How it repeats, and until when.
    const ending =
        recurring.totalRepetitions !== null
            ? `${String(recurring.totalRepetitions)} ${recurring.totalRepetitions === 1 ? "vez" : "veces"}`
            : recurring.endDate !== null
              ? `hasta el ${dayToText(recurring.endDate)}`
              : "sin término";

    // In the masculine, as the user sees it: a recurring payment.
    const statusLabels: Record<ScheduleStatus, string> = {
        ACTIVE: "Activo",
        PAUSED: "Pausado",
        FINISHED: "Terminado",
    };

    /**
     * Pauses or resumes the recurrence, showing whatever the repository refuses.
     */
    async function toggle(): Promise<void> {
        setFailure(null);
        try {
            if (recurring.status === "PAUSED") await resume(recurring.id);
            else await pause(recurring.id);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo completar");
        }
    }

    return (
        <li className="space-y-2 p-4">
            <div className="flex items-start justify-between gap-4">
                <Link
                    to={`/recurrentes/${recurring.id}`}
                    className="min-w-0 transition hover:opacity-80"
                >
                    <p className="flex items-center gap-2 font-medium text-ink">
                        <span aria-hidden="true">{type?.icon}</span>
                        <span className="truncate">{recurring.name}</span>
                    </p>
                    <p className="text-sm text-ink-soft">
                        {once
                            ? `Para el ${dayToText(recurring.startDate)}`
                            : `${RECURRENCE_LABELS[recurring.recurrence]} · desde el ${dayToText(recurring.startDate)} · ${ending}`}
                    </p>
                    <p className="text-xs text-muted">
                        {type ? typeLabel(type, types) : ""}
                        {account
                            ? ` · ${account.name}${account.deletedAt ? " (eliminada)" : ""}`
                            : " · Sin cuenta"}
                    </p>
                </Link>
                <div className="shrink-0 text-right">
                    <p className="font-medium text-ink tabular-nums">
                        {formatMoney(recurring.amount, recurring.currency)}
                    </p>
                    <p className="text-xs text-muted">
                        {once
                            ? pending.length > 0
                                ? "Por registrar"
                                : "Registrado"
                            : recurring.status === "ACTIVE" && next
                              ? `próximo el ${dayToText(next.date)}`
                              : statusLabels[recurring.status]}
                    </p>
                    {overdue > 0 && (
                        <p className="text-xs font-medium text-pending">
                            {overdue === 1 ? "1 atrasado" : `${String(overdue)} atrasados`}
                        </p>
                    )}
                </div>
            </div>
            {!once && recurring.status !== "FINISHED" && (
                <Button type="button" variant="ghost" onClick={() => void toggle()}>
                    {recurring.status === "PAUSED" ? "Reanudar" : "Pausar"}
                </Button>
            )}
            {failure && <Alert>{failure}</Alert>}
        </li>
    );
}
