import { describe, expect, it, vi } from "vitest";
import {
    dayToTimestamp,
    hasBreakdown,
    latestRate,
    timestampToDay,
    transactionOrigin,
    transactionTotal,
} from "./transactions";

/**
 * The derived parts of a transaction: its origin, the day it falls on where
 * the user lives, and its amount.
 */

describe("transactionOrigin", () => {
    const none = { paidDebtId: null, scheduledOccurrenceId: null, transferId: null };

    it("reads a transaction with no references as manual", () => {
        expect(transactionOrigin(none)).toBe("MANUAL");
    });

    it("reads the origin from whichever reference is set", () => {
        expect(transactionOrigin({ ...none, paidDebtId: "debt-1" })).toBe("DEBT_PAYMENT");
        expect(transactionOrigin({ ...none, scheduledOccurrenceId: "occ-1" })).toBe("SCHEDULED");
        expect(transactionOrigin({ ...none, transferId: "transfer-1" })).toBe("TRANSFER");
    });

    it("refuses a transaction with two origins, since RF4 allows at most one", () => {
        expect(() =>
            transactionOrigin({ ...none, paidDebtId: "debt-1", transferId: "transfer-1" }),
        ).toThrow(/máximo un origen/);
    });
});

describe("dayToTimestamp", () => {
    it("stores noon of the day in the user's zone", () => {
        // Santiago is UTC-3 in summer time.
        expect(dayToTimestamp("2026-12-24", "America/Santiago")).toBe("2026-12-24T15:00:00.000Z");
    });

    it("stays on the same day in zones far from UTC, where midnight would not", () => {
        expect(
            timestampToDay(
                dayToTimestamp("2026-03-01", "Pacific/Kiritimati"),
                "Pacific/Kiritimati",
            ),
        ).toBe("2026-03-01");
        expect(
            timestampToDay(dayToTimestamp("2026-03-01", "Pacific/Pago_Pago"), "Pacific/Pago_Pago"),
        ).toBe("2026-03-01");
    });

    it("keeps the day on the day the clocks change", () => {
        // Chile moves to summer time on the first Saturday night of September.
        const timestamp = dayToTimestamp("2026-09-06", "America/Santiago");

        expect(timestampToDay(timestamp, "America/Santiago")).toBe("2026-09-06");
    });
});

describe("timestampToDay", () => {
    it("reads the day in the user's zone, not in UTC", () => {
        // 01:30 UTC on the 1st is still the evening of the 30th in Santiago,
        // which decides which month the transaction counts in.
        expect(timestampToDay("2026-10-01T01:30:00.000Z", "America/Santiago")).toBe("2026-09-30");
    });

    it("reuses the zone's formatter, since building one costs as much as fifty days read", () => {
        // The month's figures read the day of every transaction several times
        // per render, so a formatter per call made the savings screen crawl.
        timestampToDay("2026-10-01T01:30:00.000Z", "America/Santiago");
        const built = vi.spyOn(Intl, "DateTimeFormat");
        try {
            expect(timestampToDay("2026-10-02T15:00:00.000Z", "America/Santiago")).toBe(
                "2026-10-02",
            );
            expect(timestampToDay("2026-10-03T15:00:00.000Z", "America/Santiago")).toBe(
                "2026-10-03",
            );
            expect(built).not.toHaveBeenCalled();
        } finally {
            built.mockRestore();
        }
    });

    it("keeps each zone's days apart when more than one is used", () => {
        expect(timestampToDay("2026-10-01T01:30:00.000Z", "America/Santiago")).toBe("2026-09-30");
        expect(timestampToDay("2026-10-01T01:30:00.000Z", "Europe/Madrid")).toBe("2026-10-01");
    });
});

describe("transactionTotal", () => {
    it("adds the signed items, so a refund line lowers what was spent", () => {
        expect(transactionTotal([{ amount: -15000 }, { amount: -4990 }, { amount: 2000 }])).toBe(
            -17990,
        );
    });
});

describe("hasBreakdown", () => {
    it("hides the only item of a simple transaction, and shows any other", () => {
        const line = { name: "Líder", quantity: 1 };

        expect(hasBreakdown({ name: "Líder", items: [line] })).toBe(false);
        expect(hasBreakdown({ name: "Líder", items: [line, line] })).toBe(true);
        expect(hasBreakdown({ name: "Líder", items: [{ ...line, name: "Pan" }] })).toBe(true);
        expect(hasBreakdown({ name: "Líder", items: [{ ...line, quantity: 3 }] })).toBe(true);
    });
});

describe("latestRate", () => {
    /**
     * An item's rate, as entered at a moment.
     */
    function rate(
        currency: string,
        exchangeRate: number,
        updatedAt: string,
    ): { currency: string; exchangeRate: number; updatedAt: string; deletedAt: string | null } {
        return { currency, exchangeRate, updatedAt, deletedAt: null };
    }

    it("takes the rate entered last for the currency, whatever day the purchase was", () => {
        const items = [
            rate("USD", 950, "2026-10-01T12:00:00.000Z"),
            rate("USD", 980, "2026-10-08T12:00:00.000Z"),
            rate("EUR", 1050, "2026-10-09T12:00:00.000Z"),
        ];

        expect(latestRate(items, "USD")).toBe(980);
    });

    it("ignores deleted items, and has nothing to offer for a currency never used", () => {
        const items = [
            rate("USD", 950, "2026-10-01T12:00:00.000Z"),
            { ...rate("USD", 2000, "2026-10-09T12:00:00.000Z"), deletedAt: "2026-10-09T13:00:00Z" },
        ];

        expect(latestRate(items, "USD")).toBe(950);
        expect(latestRate(items, "EUR")).toBeNull();
    });
});
