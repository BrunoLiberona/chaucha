import type {
    OccurrenceStatus,
    Recurrence,
    RecurringSplit,
    RecurringTransaction,
    ScheduledOccurrence,
    ScheduleStatus,
    SharedOccurrence,
    SharedSeries,
    TransactionType,
} from "../types";

export const RECURRENCE_LABELS: Record<Recurrence, string> = {
    DAILY: "Diaria",
    WEEKLY: "Semanal",
    MONTHLY: "Mensual",
    YEARLY: "Anual",
};

export const SCHEDULE_STATUS_LABELS: Record<ScheduleStatus, string> = {
    ACTIVE: "Activa",
    PAUSED: "Pausada",
    FINISHED: "Terminada",
};

export const OCCURRENCE_STATUS_LABELS: Record<OccurrenceStatus, string> = {
    PENDING: "Pendiente",
    PAID: "Pagada",
    SKIPPED: "Omitida",
};

/**
 * Whether a recurrence is a movement scheduled for one day (decision 156):
 * a single repetition, which the user sees as scheduled rather than as a
 * recurring payment.
 */
export function isScheduledOnce(
    recurring: Pick<RecurringTransaction, "totalRepetitions">,
): boolean {
    return recurring.totalRepetitions === 1;
}

/**
 * How far ahead occurrences are materialized (decision 9): 12 months, the
 * least that shows a yearly recurrence before it is due.
 */
export const HORIZON_MONTHS = 12;

/**
 * The part of a recurrence that decides its calendar.
 */
export type Schedule = Pick<
    RecurringTransaction,
    "startDate" | "recurrence" | "endDate" | "totalRepetitions"
>;

/**
 * The dates of a recurrence up to `until`, both `YYYY-MM-DD`, and whether the
 * calendar has nothing after them: it ended by date or by repetitions, rather
 * than at `until`.
 *
 * Every date is counted from `startDate`, never from the previous one, so a
 * monthly recurrence on the 31st falls on the last day of shorter months and
 * goes back to the 31st afterwards instead of drifting.
 */
export function calendar(
    schedule: Schedule,
    until: string,
): { slots: string[]; exhausted: boolean } {
    const slots: string[] = [];
    for (let index = 0; ; index++) {
        // Ended by repetitions or by date: nothing comes after.
        const date = slotDate(schedule, index);
        if (schedule.totalRepetitions !== null && index >= schedule.totalRepetitions) {
            return { slots, exhausted: true };
        }
        if (schedule.endDate !== null && date > schedule.endDate) {
            return { slots, exhausted: true };
        }

        // Past the horizon: there is more, just not yet.
        if (date > until) return { slots, exhausted: false };
        slots.push(date);
    }
}

/**
 * The date of the occurrence at `index` in a recurrence's calendar, the first
 * being `startDate` itself.
 */
export function slotDate(
    schedule: Pick<Schedule, "startDate" | "recurrence">,
    index: number,
): string {
    switch (schedule.recurrence) {
        case "DAILY":
            return addDays(schedule.startDate, index);
        case "WEEKLY":
            return addDays(schedule.startDate, 7 * index);
        case "MONTHLY":
            return addMonths(schedule.startDate, index);
        case "YEARLY":
            return addMonths(schedule.startDate, 12 * index);
    }
}

/**
 * A `YYYY-MM-DD` day moved by a number of days.
 */
export function addDays(day: string, days: number): string {
    const [year, month, date] = day.split("-").map(Number);
    return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

/**
 * A `YYYY-MM-DD` day moved by a number of months, on the same day of the
 * month or the last one when the month is shorter: 31/01 plus one month is
 * 28/02 (or 29/02), and 29/02 plus a year is 28/02.
 */
export function addMonths(day: string, months: number): string {
    const [year, month, date] = day.split("-").map(Number);
    const index = year * 12 + month - 1 + months;
    const targetYear = Math.floor(index / 12);
    const targetMonth = index % 12;
    const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
    return new Date(Date.UTC(targetYear, targetMonth, Math.min(date, lastDay)))
        .toISOString()
        .slice(0, 10);
}

/**
 * One person's part of an occurrence, in the recurrence's currency and in the
 * base one.
 */
export interface Share {
    contactId: string;
    amount: number;
    baseAmount: number;
}

/**
 * What each person of a recurrence's splits gets of one occurrence (RF7): a
 * fixed amount in the recurrence's currency, or a percentage of the
 * occurrence. When together they ask for more than the occurrence, each is
 * scaled down in proportion, so the user's own part is never negative and
 * the shares still add up to the occurrence (decision 49).
 */
export function occurrenceShares(
    occurrence: Pick<ScheduledOccurrence, "amount" | "exchangeRate">,
    splits: Pick<RecurringSplit, "contactId" | "mode" | "value" | "deletedAt">[],
): Share[] {
    const asked = splits
        .filter((split) => !split.deletedAt)
        .map((split) => ({
            contactId: split.contactId,
            amount: split.mode === "FIXED" ? split.value : (occurrence.amount * split.value) / 100,
        }));
    const total = asked.reduce((sum, share) => sum + share.amount, 0);
    const scale = total > occurrence.amount ? occurrence.amount / total : 1;
    return asked.map((share) => ({
        contactId: share.contactId,
        amount: share.amount * scale,
        baseAmount: share.amount * scale * occurrence.exchangeRate,
    }));
}

/**
 * What a person will be owed by one pending occurrence or cuota shared with
 * them, under the name its payment will carry. `estimated` says the amount is
 * a cuota's estimate (decision 99).
 */
export interface ProjectedShare {
    occurrence: ScheduledOccurrence;
    name: string;
    currency: string;
    estimated: boolean;
    share: Share;
}

/**
 * What a person will be owed by the pending occurrences of the recurrences
 * shared with them, occurrence by occurrence and by due date (RF7). Nothing
 * here exists as a debt yet: debts are born only when an occurrence is paid
 * (MODEL.md § RecurringSplit).
 */
export function projectedShares(
    contactId: string,
    recurring: RecurringTransaction[],
    occurrences: ScheduledOccurrence[],
    splits: RecurringSplit[],
): ProjectedShare[] {
    const recurringById = new Map(recurring.map((candidate) => [candidate.id, candidate]));
    return occurrences
        .filter((occurrence) => occurrence.status === "PENDING" && !occurrence.deletedAt)
        .flatMap((occurrence) => {
            const parent = recurringById.get(occurrence.recurringTransactionId ?? "");
            const ofParent = splits.filter(
                (split) => split.recurringTransactionId === occurrence.recurringTransactionId,
            );
            const share = occurrenceShares(occurrence, ofParent).find(
                (candidate) => candidate.contactId === contactId,
            );
            return parent && share
                ? [
                      {
                          occurrence,
                          name: parent.name,
                          currency: parent.currency,
                          estimated: false,
                          share,
                      },
                  ]
                : [];
        })
        .sort((a, b) => a.occurrence.date.localeCompare(b.occurrence.date));
}

/**
 * A recurrence of the user's own that looks like what another user now splits
 * with them (decision 120): an active expense one with an occurrence still to
 * pay in the same month as a part of the series, for an amount within 10 % of
 * that part in the base currency. Before connecting, the user may have kept
 * their share of someone else's subscription as a recurrence of their own,
 * which would now count twice. Only a warning: the user decides. Null when
 * nothing looks alike or the user set the warning aside.
 */
export function overlappingRecurrence(
    series: SharedSeries,
    parts: SharedOccurrence[],
    recurring: RecurringTransaction[],
    occurrences: ScheduledOccurrence[],
    types: TransactionType[],
): RecurringTransaction | null {
    if (series.overlapDismissed || series.deletedAt) return null;
    const expenses = new Set(types.filter((type) => type.kind === "EXPENSE").map((t) => t.id));
    const pending = parts.filter(
        (part) => part.seriesId === series.id && !part.deletedAt && part.status === "PENDING",
    );
    const candidates = recurring
        .filter((one) => !one.deletedAt && one.status === "ACTIVE" && expenses.has(one.typeId))
        .sort((a, b) => a.name.localeCompare(b.name, "es"));
    return (
        candidates.find((one) =>
            occurrences.some(
                (occurrence) =>
                    occurrence.recurringTransactionId === one.id &&
                    !occurrence.deletedAt &&
                    occurrence.status === "PENDING" &&
                    pending.some((part) => {
                        const share = part.amount * series.exchangeRate;
                        return (
                            part.date.slice(0, 7) === occurrence.date.slice(0, 7) &&
                            Math.abs(occurrence.baseAmount - share) <= share * 0.1
                        );
                    }),
            ),
        ) ?? null
    );
}
