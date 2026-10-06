import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Button } from "../components/form";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { RECURRENCE_LABELS, SCHEDULE_STATUS_LABELS } from "../lib/recurrence";
import { timestampToDay } from "../lib/transactions";
import { typeLabel } from "../lib/transactionTypes";
import { useAccounts } from "../stores/accounts";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, RecurringTransaction, ScheduledOccurrence, TransactionType } from "../types";

/**
 * RF7: the user's recurring transactions, each with its next due date and
 * how it repeats, and the way to pause or resume it without opening it.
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

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">Recurrentes</h1>
                    <Link
                        to="/dashboard"
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                <div className="flex flex-wrap gap-2">
                    <Link
                        to="/recurrentes/nueva"
                        className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                    >
                        Nueva recurrencia
                    </Link>
                    <Link
                        to="/recurrentes/instancias"
                        className="inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50"
                    >
                        Ver instancias
                    </Link>
                </div>

                {!ready ? (
                    <p className="text-sm text-slate-500">Cargando…</p>
                ) : recurring.length === 0 ? (
                    <section className="rounded-2xl bg-white p-6 shadow-sm">
                        <p className="text-sm text-slate-600">
                            Todavía no registras transacciones recurrentes, como el arriendo o el
                            sueldo.
                        </p>
                    </section>
                ) : (
                    <section className="rounded-2xl bg-white shadow-sm">
                        <ul className="divide-y divide-slate-100">
                            {recurring.map((candidate) => (
                                <RecurringRow
                                    key={candidate.id}
                                    recurring={candidate}
                                    occurrences={occurrences.filter(
                                        (occurrence) =>
                                            occurrence.recurringTransactionId === candidate.id,
                                    )}
                                    accounts={accounts}
                                    types={types}
                                    today={today}
                                />
                            ))}
                        </ul>
                    </section>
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
                    <p className="flex items-center gap-2 font-medium text-slate-900">
                        <span aria-hidden="true">{type?.icon}</span>
                        <span className="truncate">{recurring.name}</span>
                    </p>
                    <p className="text-sm text-slate-600">
                        {RECURRENCE_LABELS[recurring.recurrence]} · desde el{" "}
                        {dayToText(recurring.startDate)} · {ending}
                    </p>
                    <p className="text-xs text-slate-500">
                        {type ? typeLabel(type, types) : ""}
                        {account
                            ? ` · ${account.name}${account.deletedAt ? " (eliminada)" : ""}`
                            : " · Sin cuenta"}
                    </p>
                </Link>
                <div className="shrink-0 text-right">
                    <p className="font-medium text-slate-900 tabular-nums">
                        {formatMoney(recurring.amount, recurring.currency)}
                    </p>
                    <p className="text-xs text-slate-500">
                        {recurring.status === "ACTIVE" && next
                            ? `próxima el ${dayToText(next.date)}`
                            : SCHEDULE_STATUS_LABELS[recurring.status]}
                    </p>
                    {overdue > 0 && (
                        <p className="text-xs font-medium text-amber-700">
                            {overdue === 1 ? "1 atrasada" : `${String(overdue)} atrasadas`}
                        </p>
                    )}
                </div>
            </div>
            {recurring.status !== "FINISHED" && (
                <Button type="button" variant="ghost" onClick={() => void toggle()}>
                    {recurring.status === "PAUSED" ? "Reanudar" : "Pausar"}
                </Button>
            )}
            {failure && <Alert>{failure}</Alert>}
        </li>
    );
}
