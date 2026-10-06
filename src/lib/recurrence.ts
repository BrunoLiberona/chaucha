import type { OccurrenceStatus, Recurrence, RecurringTransaction, ScheduleStatus } from "../types";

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
