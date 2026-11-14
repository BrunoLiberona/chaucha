import { describe, expect, it } from "vitest";
import type {
    RecurringSplit,
    RecurringTransaction,
    ScheduledOccurrence,
    SharedOccurrence,
    SharedSeries,
    SplitMode,
    TransactionType,
} from "../types";
import {
    addDays,
    addMonths,
    calendar,
    occurrenceShares,
    overlappingRecurrence,
    projectedShares,
    type Schedule,
} from "./recurrence";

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

describe("occurrenceShares", () => {
    const occurrence = { amount: 100, exchangeRate: 950 };

    /**
     * A live split for a person.
     */
    function split(
        contactId: string,
        mode: SplitMode,
        value: number,
    ): Pick<RecurringSplit, "contactId" | "mode" | "value" | "deletedAt"> {
        return { contactId, mode, value, deletedAt: null };
    }

    it("gives each person a fixed amount or a percentage, also in the base currency", () => {
        expect(
            occurrenceShares(occurrence, [split("ana", "FIXED", 30), split("beto", "PERCENT", 25)]),
        ).toEqual([
            { contactId: "ana", amount: 30, baseAmount: 28500 },
            { contactId: "beto", amount: 25, baseAmount: 23750 },
        ]);
    });

    it("scales every share down when together they ask for more than the occurrence", () => {
        const shares = occurrenceShares(occurrence, [
            split("ana", "FIXED", 120),
            split("beto", "PERCENT", 30),
        ]);

        expect(shares.map((share) => share.amount)).toEqual([80, 20]);
        expect(shares.reduce((sum, share) => sum + share.amount, 0)).toBe(100);
    });

    it("ignores deleted splits", () => {
        expect(
            occurrenceShares(occurrence, [
                { ...split("ana", "FIXED", 30), deletedAt: "2026-10-01" },
            ]),
        ).toEqual([]);
    });
});

describe("projectedShares", () => {
    const stamps = { createdAt: "2026-01-01", updatedAt: "2026-01-01", deletedAt: null };
    const isapre = {
        ...stamps,
        id: "isapre",
        userId: "user-1",
        accountId: "rut",
        typeId: "salud",
        name: "Isapre",
        currency: "CLP",
        amount: 80000,
        recurrence: "MONTHLY",
        startDate: "2026-10-28",
        endDate: null,
        totalRepetitions: null,
        referenceRate: null,
        status: "ACTIVE",
        isInstallment: false,
    } satisfies RecurringTransaction;

    /**
     * An occurrence of the Isapre on a day.
     */
    function on(date: string, status: ScheduledOccurrence["status"]): ScheduledOccurrence {
        return {
            ...stamps,
            id: date,
            userId: "user-1",
            recurringTransactionId: "isapre",
            savingScheduleId: null,
            installmentPurchaseId: null,
            scheduledDate: date,
            date,
            amount: 80000,
            exchangeRate: 1,
            baseAmount: 80000,
            status,
            edited: false,
        };
    }

    it("lists what each pending occurrence will owe a person, by due date", () => {
        const half: RecurringSplit = {
            ...stamps,
            id: "isapre-ana",
            userId: "user-1",
            recurringTransactionId: "isapre",
            installmentPurchaseId: null,
            contactId: "ana",
            mode: "PERCENT",
            value: 50,
        };
        const projected = projectedShares(
            "ana",
            [isapre],
            [on("2026-11-28", "PENDING"), on("2026-10-28", "PENDING"), on("2026-09-28", "PAID")],
            [half],
        );

        expect(projected.map(({ occurrence, share }) => [occurrence.date, share.amount])).toEqual([
            ["2026-10-28", 40000],
            ["2026-11-28", 40000],
        ]);
        expect(projectedShares("beto", [isapre], [on("2026-10-28", "PENDING")], [half])).toEqual(
            [],
        );
    });
});

describe("overlappingRecurrence", () => {
    const stamps = {
        createdAt: "2026-10-01T12:00:00.000Z",
        updatedAt: "2026-10-01T12:00:00.000Z",
        deletedAt: null,
    };
    const series: SharedSeries = {
        ...stamps,
        id: "spotify-of-pauly",
        userId: "user-1",
        contactId: "pauly",
        sourceId: "recurrence-of-pauly",
        name: "Spotify",
        currency: "CLP",
        typeId: "otros",
        exchangeRate: 1,
        approvalStatus: "PENDING",
        decisionAt: null,
        overlapDismissed: false,
    };
    const part: SharedOccurrence = {
        ...stamps,
        id: "part-1",
        userId: "user-1",
        seriesId: "spotify-of-pauly",
        sourceId: "occurrence-of-pauly",
        date: "2026-11-05",
        amount: 3000,
        status: "PENDING",
    };
    const musica: TransactionType = {
        ...stamps,
        id: "musica",
        userId: "user-1",
        parentId: null,
        name: "Música",
        icon: "🎵",
        color: "#64748b",
        kind: "EXPENSE",
        isSystem: false,
        isImplicit: false,
    };
    const mine: RecurringTransaction = {
        ...stamps,
        id: "mi-spotify",
        userId: "user-1",
        accountId: "rut",
        typeId: "musica",
        name: "Mi Spotify",
        currency: "CLP",
        amount: 3100,
        recurrence: "MONTHLY",
        startDate: "2026-01-20",
        endDate: null,
        totalRepetitions: null,
        referenceRate: null,
        status: "ACTIVE",
        isInstallment: false,
    };

    /**
     * An occurrence of the user's own Spotify.
     */
    function own(date: string, baseAmount: number): ScheduledOccurrence {
        return {
            ...stamps,
            id: `mi-spotify-${date}`,
            userId: "user-1",
            recurringTransactionId: "mi-spotify",
            savingScheduleId: null,
            installmentPurchaseId: null,
            scheduledDate: date,
            date,
            amount: baseAmount,
            exchangeRate: 1,
            baseAmount,
            status: "PENDING",
            edited: false,
        };
    }

    it("points at a recurrence of the user's own due the same month for about the same", () => {
        // Within 10 %: the user kept their share as a recurrence (decision 120).
        expect(
            overlappingRecurrence(series, [part], [mine], [own("2026-11-20", 3100)], [musica]),
        ).toBe(mine);
    });

    it("ignores one for a clearly different amount, or in another month", () => {
        expect(
            overlappingRecurrence(series, [part], [mine], [own("2026-11-20", 4000)], [musica]),
        ).toBeNull();
        expect(
            overlappingRecurrence(series, [part], [mine], [own("2026-12-20", 3000)], [musica]),
        ).toBeNull();
    });

    it("says nothing once the user set the warning aside, or for a paused recurrence", () => {
        expect(
            overlappingRecurrence(
                { ...series, overlapDismissed: true },
                [part],
                [mine],
                [own("2026-11-20", 3000)],
                [musica],
            ),
        ).toBeNull();
        expect(
            overlappingRecurrence(
                series,
                [part],
                [{ ...mine, status: "PAUSED" }],
                [own("2026-11-20", 3000)],
                [musica],
            ),
        ).toBeNull();
    });
});
