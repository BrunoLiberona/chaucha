import { describe, expect, it } from "vitest";
import { addDays, addMonths, calendar, type Schedule } from "./recurrence";

/**
 * RF7's calendar. Every occurrence is counted from the start date, so a
 * series never drifts, and it ends by date or by repetitions, whichever the
 * user set.
 */

/**
 * A monthly recurrence from a date, endless unless told otherwise.
 */
function monthly(startDate: string, overrides: Partial<Schedule> = {}): Schedule {
    return {
        startDate,
        recurrence: "MONTHLY",
        endDate: null,
        totalRepetitions: null,
        ...overrides,
    };
}

describe("calendar", () => {
    it("repeats every day, week, month or year from the start date", () => {
        const until = "2026-03-31";

        expect(
            calendar({ ...monthly("2026-01-30"), recurrence: "DAILY" }, "2026-02-02").slots,
        ).toEqual(["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02"]);
        expect(
            calendar({ ...monthly("2026-01-01"), recurrence: "WEEKLY" }, "2026-01-29").slots,
        ).toEqual(["2026-01-01", "2026-01-08", "2026-01-15", "2026-01-22", "2026-01-29"]);
        expect(calendar(monthly("2026-01-05"), until).slots).toEqual([
            "2026-01-05",
            "2026-02-05",
            "2026-03-05",
        ]);
        expect(
            calendar({ ...monthly("2025-03-31"), recurrence: "YEARLY" }, "2028-03-31").slots,
        ).toEqual(["2025-03-31", "2026-03-31", "2027-03-31", "2028-03-31"]);
    });

    it("falls on the last day of shorter months without drifting from the 31st", () => {
        expect(calendar(monthly("2026-01-31"), "2026-05-31").slots).toEqual([
            "2026-01-31",
            "2026-02-28",
            "2026-03-31",
            "2026-04-30",
            "2026-05-31",
        ]);
    });

    it("keeps a yearly recurrence on 29 February on the 28th of common years", () => {
        const leap = { ...monthly("2028-02-29"), recurrence: "YEARLY" as const };

        expect(calendar(leap, "2032-12-31").slots).toEqual([
            "2028-02-29",
            "2029-02-28",
            "2030-02-28",
            "2031-02-28",
            "2032-02-29",
        ]);
    });

    it("stops after the number of repetitions, and says nothing comes after", () => {
        const result = calendar(monthly("2026-01-10", { totalRepetitions: 3 }), "2027-01-01");

        expect(result.slots).toEqual(["2026-01-10", "2026-02-10", "2026-03-10"]);
        expect(result.exhausted).toBe(true);
    });

    it("stops at the end date, which can be an occurrence's own date", () => {
        const result = calendar(monthly("2026-01-10", { endDate: "2026-03-10" }), "2027-01-01");

        expect(result.slots).toEqual(["2026-01-10", "2026-02-10", "2026-03-10"]);
        expect(result.exhausted).toBe(true);
    });

    it("stops at the horizon without calling the series ended", () => {
        const result = calendar(monthly("2026-01-10", { totalRepetitions: 12 }), "2026-02-15");

        expect(result.slots).toEqual(["2026-01-10", "2026-02-10"]);
        expect(result.exhausted).toBe(false);
    });

    it("has no dates before its start", () => {
        expect(calendar(monthly("2026-05-10"), "2026-04-30")).toEqual({
            slots: [],
            exhausted: false,
        });
    });
});

describe("day arithmetic", () => {
    it("moves across months and years", () => {
        expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
        expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
        expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
        expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    });
});
