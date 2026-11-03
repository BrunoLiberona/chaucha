import type { YearMonth } from "../types";

/**
 * The days a list is narrowed to (decision 142): a month, or a range whose
 * ends can be left open, which replaces the month while either end is set.
 * No month and no range is every day. Days are `YYYY-MM-DD`.
 */
export interface Period {
    month: YearMonth | null;
    from: string | null;
    to: string | null;
}

/**
 * Whether a day falls in a period.
 */
export function inPeriod(day: string, period: Period): boolean {
    if (period.from !== null || period.to !== null) {
        return (
            (period.from === null || day >= period.from) && (period.to === null || day <= period.to)
        );
    }
    return period.month === null || day.startsWith(period.month);
}

/**
 * The first and last day of a month, which a range starts from when the user
 * leaves the month for one.
 */
export function monthBounds(month: YearMonth): { from: string; to: string } {
    const [year, number] = month.split("-").map(Number);
    const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
    return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}
