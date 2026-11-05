import { describe, expect, it } from "vitest";
import { NO_ACCOUNT } from "./movementFilters";
import {
    filterOccurrences,
    hasOccurrenceFilters,
    readOccurrenceFilters,
    writeOccurrenceFilters,
    type OccurrenceFilters,
} from "./occurrenceFilters";
import type { RecurringTransaction, ScheduledOccurrence, TransactionType } from "../types";

/**
 * The filters of RF7's list of occurrences: pending by default, carried in
 * the URL, and narrowing by the recurrence's own properties.
 */

const stamps = {
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * A monthly CLP recurrence in a category and account.
 */
function aRecurrence(
    id: string,
    typeId: string,
    accountId: string | null,
    name: string,
): RecurringTransaction {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId,
        typeId,
        name,
        currency: "CLP",
        amount: 1000,
        recurrence: "MONTHLY",
        startDate: "2026-10-05",
        endDate: null,
        totalRepetitions: null,
        referenceRate: null,
        status: "ACTIVE",
        isInstallment: false,
    };
}

/**
 * An occurrence due on a day, pending unless told otherwise.
 */
function anOccurrence(
    recurringId: string,
    date: string,
    status: ScheduledOccurrence["status"] = "PENDING",
): ScheduledOccurrence {
    return {
        ...stamps,
        id: `${recurringId}-${date}`,
        userId: "user-1",
        recurringTransactionId: recurringId,
        savingScheduleId: null,
        installmentPurchaseId: null,
        scheduledDate: date,
        date,
        amount: 1000,
        exchangeRate: 1,
        baseAmount: 1000,
        status,
        edited: false,
    };
}

const types = [
    { id: "casa", parentId: null },
    { id: "arriendo", parentId: "casa" },
    { id: "salud", parentId: null },
] as TransactionType[];
const recurring = [
    aRecurrence("arriendo", "arriendo", "rut", "Arriendo depto"),
    aRecurrence("isapre", "salud", null, "Isapre Colmena"),
];
const occurrences = [
    anOccurrence("isapre", "2026-11-01"),
    anOccurrence("arriendo", "2026-10-05", "PAID"),
    anOccurrence("arriendo", "2026-11-05"),
    anOccurrence("arriendo", "2026-12-05", "SKIPPED"),
    // Of a deleted recurrence, no longer in the list.
    anOccurrence("borrada", "2026-11-10"),
];

/**
 * The ids of the occurrences that pass the filters read from a query string,
 * of every month unless it names a period.
 */
function shown(query: string): string[] {
    const params = new URLSearchParams(query);
    if (!["mes", "desde", "hasta"].some((key) => params.has(key))) params.set("mes", "todos");
    const filters = readOccurrenceFilters(params, "2026-10");
    return filterOccurrences(occurrences, recurring, filters, types).map((o) => o.id);
}

describe("readOccurrenceFilters", () => {
    it("shows what is pending this month when the URL says nothing", () => {
        expect(readOccurrenceFilters(new URLSearchParams(), "2026-10")).toEqual({
            month: "2026-10",
            from: null,
            to: null,
            status: "PENDING",
            typeId: null,
            accountId: null,
            recurringId: null,
            name: "",
        });
    });

    it("reads back the same filters it wrote, and ignores malformed days", () => {
        const filters: OccurrenceFilters = {
            month: null,
            from: "2026-10-01",
            to: "2026-10-31",
            status: null,
            typeId: "casa",
            accountId: NO_ACCOUNT,
            recurringId: "isapre",
            name: "colmena",
        };

        expect(
            readOccurrenceFilters(writeOccurrenceFilters(filters, "2026-10"), "2026-10"),
        ).toEqual(filters);
        expect(readOccurrenceFilters(new URLSearchParams("desde=ayer"), "2026-10").from).toBeNull();
        expect(readOccurrenceFilters(new URLSearchParams("mes=2026-13"), "2026-10").month).toBe(
            "2026-10",
        );
        expect(
            writeOccurrenceFilters({ ...filters, status: "PENDING" }, "2026-10").has("estado"),
        ).toBe(false);
    });

    it("keeps the current month out of the URL, so a remembered list follows the calendar", () => {
        const base = readOccurrenceFilters(new URLSearchParams(), "2026-10");

        expect(writeOccurrenceFilters(base, "2026-10").toString()).toBe("");
        expect(writeOccurrenceFilters({ ...base, month: "2026-11" }, "2026-10").get("mes")).toBe(
            "2026-11",
        );
    });

    it("says every month as mes=todos, since no month at all now means the current one", () => {
        const base = readOccurrenceFilters(new URLSearchParams(), "2026-10");
        const params = writeOccurrenceFilters({ ...base, month: null }, "2026-10");

        expect(params.get("mes")).toBe("todos");
        expect(readOccurrenceFilters(params, "2026-10").month).toBeNull();
    });

    it("counts only what narrows beyond the status as a filter", () => {
        const all = readOccurrenceFilters(new URLSearchParams("estado=todas&mes=todos"), "2026-10");
        const named = readOccurrenceFilters(new URLSearchParams("nombre=x&mes=todos"), "2026-10");

        expect(hasOccurrenceFilters(all)).toBe(false);
        expect(hasOccurrenceFilters(named)).toBe(true);
    });
});

describe("filterOccurrences", () => {
    it("lists the pending occurrences of live recurrences by due date", () => {
        expect(shown("")).toEqual(["isapre-2026-11-01", "arriendo-2026-11-05"]);
    });

    it("filters by status, or shows every status", () => {
        expect(shown("estado=pagada")).toEqual(["arriendo-2026-10-05"]);
        expect(shown("estado=omitida")).toEqual(["arriendo-2026-12-05"]);
        expect(shown("estado=todas")).toHaveLength(4);
    });

    it("filters by the month an occurrence is due", () => {
        expect(shown("estado=todas&mes=2026-11")).toEqual([
            "isapre-2026-11-01",
            "arriendo-2026-11-05",
        ]);
    });

    it("filters by a range of due dates, which replaces the month", () => {
        expect(shown("estado=todas&mes=2026-10&desde=2026-11-01&hasta=2026-11-30")).toEqual([
            "isapre-2026-11-01",
            "arriendo-2026-11-05",
        ]);
    });

    it("filters by a range of due dates", () => {
        expect(shown("estado=todas&desde=2026-11-01&hasta=2026-11-30")).toEqual([
            "isapre-2026-11-01",
            "arriendo-2026-11-05",
        ]);
    });

    it("filters by category with its subcategories, by account, purged included, and by name", () => {
        expect(shown("categoria=casa")).toEqual(["arriendo-2026-11-05"]);
        expect(shown(`cuenta=${NO_ACCOUNT}`)).toEqual(["isapre-2026-11-01"]);
        expect(shown("cuenta=rut")).toEqual(["arriendo-2026-11-05"]);
        expect(shown("nombre=COLMENA")).toEqual(["isapre-2026-11-01"]);
        expect(shown("recurrencia=arriendo&estado=todas")).toHaveLength(3);
    });
});
