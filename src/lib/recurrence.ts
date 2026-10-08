import type {
    OccurrenceStatus,
    Recurrence,
    RecurringSplit,
    RecurringTransaction,
    ScheduledOccurrence,
    ScheduleStatus,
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
): { occurrence: ScheduledOccurrence; recurring: RecurringTransaction; share: Share }[] {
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
            return parent && share ? [{ occurrence, recurring: parent, share }] : [];
        })
        .sort((a, b) => a.occurrence.date.localeCompare(b.occurrence.date));
}
