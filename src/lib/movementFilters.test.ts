import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
    NO_ACCOUNT,
    filterMovements,
    hasFilters,
    readFilters,
    writeFilters,
    type MovementFilters,
} from "./movementFilters";
import type { Transaction, TransactionItem, TransactionType } from "../types";

/**
 * RF6's list filters. A filter must never make a movement vanish for a reason
 * the user cannot see: purged accounts stay reachable, a category brings its
 * subcategories, and a transfer is never shown by half.
 */

const stamps = {
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * A CLP transaction with one item per line.
 */
function aTransaction(
    id: string,
    name: string,
    timestamp: string,
    lines: [string, number, string?][],
    overrides: Partial<Transaction> = {},
): Transaction & { items: TransactionItem[] } {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "rut",
        accountRate: null,
        name,
        timestamp,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
        fromSavings: false,
        items: lines.map(([typeId, amount, itemName], position) => ({
            ...stamps,
            id: `${id}-${String(position)}`,
            userId: "user-1",
            transactionId: id,
            typeId,
            name: itemName ?? name,
            currency: "CLP",
            quantity: 1,
            amount,
            exchangeRate: 1,
            baseAmount: amount,
            position,
        })),
        ...overrides,
    };
}

/**
 * A type, a root unless given a parent.
 */
function aType(id: string, parentId: string | null = null): TransactionType {
    return {
        ...stamps,
        id,
        name: id,
        userId: "user-1",
        parentId,
        icon: "🧾",
        color: "#64748b",
        kind: "EXPENSE",
        isSystem: false,
        isImplicit: false,
    };
}

const types = [aType("mercaderia"), aType("super", "mercaderia"), aType("salud")];

// Noon in Santiago.
const transactions = [
    aTransaction("lider", "Líder", "2026-10-10T15:00:00.000Z", [
        ["super", -18000, "Abarrotes"],
        ["super", -2000, "Bolsa"],
    ]),
    aTransaction("farmacia", "Farmacia", "2026-10-05T15:00:00.000Z", [["salud", -12000]], {
        accountId: null,
    }),
    // 23:00 of 30 September in Santiago, already October in UTC.
    aTransaction("tarde", "Kiosco", "2026-10-01T02:00:00.000Z", [["salud", -1500]]),
    aTransaction("salida", "Al ahorro", "2026-10-03T15:00:00.000Z", [["traspaso", -50000]], {
        transferId: "t1",
        fromSavings: false,
    }),
    aTransaction("entrada", "Al ahorro", "2026-10-03T15:00:00.000Z", [["traspaso", 50000]], {
        accountId: "ahorro",
        transferId: "t1",
        fromSavings: false,
    }),
];

const october: MovementFilters = {
    month: "2026-10",
    from: null,
    to: null,
    statementId: null,
    name: "",
    typeId: null,
    accountId: null,
    min: null,
    max: null,
};

/**
 * The ids left by these filters, on top of the October month.
 */
function ids(filters: Partial<MovementFilters>, inStatement = new Set<string>()): string[] {
    return filterMovements(
        transactions,
        { ...october, ...filters },
        types,
        "America/Santiago",
        inStatement,
    ).map((transaction) => transaction.id);
}

describe("filterMovements", () => {
    it("shows the month's movements, by the day they fall on where the user lives", () => {
        expect(ids({})).toEqual(["lider", "farmacia", "salida", "entrada"]);
        expect(ids({ month: "2026-09" })).toEqual(["tarde"]);
    });

    it("replaces the month with a range of days, either end optional", () => {
        expect(ids({ from: "2026-09-30", to: "2026-10-05" })).toEqual([
            "farmacia",
            "tarde",
            "salida",
            "entrada",
        ]);
        expect(ids({ from: "2026-10-06" })).toEqual(["lider"]);
        expect(ids({ to: "2026-09-30" })).toEqual(["tarde"]);
    });

    it("replaces the month with a card statement's movements (RF2)", () => {
        // A statement holds what was moved to it by hand, not quite its days.
        const statement = new Set(["tarde", "lider"]);

        expect(ids({ statementId: "sep" }, statement)).toEqual(["lider", "tarde"]);
        expect(ids({ statementId: "sep", name: "lider" }, statement)).toEqual(["lider"]);
    });

    it("narrows a statement's movements to a range of days within it (decision 125)", () => {
        const statement = new Set(["tarde", "lider"]);

        expect(ids({ statementId: "sep", from: "2026-10-06" }, statement)).toEqual(["lider"]);
        expect(ids({ statementId: "sep", to: "2026-09-30" }, statement)).toEqual(["tarde"]);
    });

    it("finds a name in the transaction or its items, ignoring case and accents", () => {
        expect(ids({ name: "lider" })).toEqual(["lider"]);
        expect(ids({ name: "BOLSA" })).toEqual(["lider"]);
    });

    it("brings a category's subcategories along with it", () => {
        expect(ids({ typeId: "mercaderia" })).toEqual(["lider"]);
        expect(ids({ typeId: "salud" })).toEqual(["farmacia"]);
    });

    it("reaches the transactions a purged account left without one", () => {
        expect(ids({ accountId: NO_ACCOUNT })).toEqual(["farmacia"]);
        expect(ids({ accountId: "rut" })).toEqual(["lider", "salida", "entrada"]);
    });

    it("compares amounts without their sign", () => {
        expect(ids({ min: 15000 })).toEqual(["lider", "salida", "entrada"]);
        expect(ids({ min: 10000, max: 20000 })).toEqual(["lider", "farmacia"]);
    });

    it("keeps both legs of a transfer when only one of them passes", () => {
        expect(ids({ accountId: "ahorro" })).toEqual(["salida", "entrada"]);
    });
});

describe("the filters in the URL", () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
        // 22:00 of 31 October in Santiago, already November in UTC.
        vi.setSystemTime(new Date("2026-11-01T01:00:00.000Z"));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("start on the current month where the user lives, with nothing else set", () => {
        const filters = readFilters(new URLSearchParams(), "America/Santiago");

        expect(filters).toEqual(october);
        expect(hasFilters(filters)).toBe(false);
    });

    it("round-trip through the URL", () => {
        const filters: MovementFilters = {
            month: "2026-09",
            from: "2026-09-01",
            to: "2026-09-15",
            statementId: "statement-1",
            name: "líder",
            typeId: "super",
            accountId: NO_ACCOUNT,
            min: 1000,
            max: 25990.5,
        };

        expect(readFilters(writeFilters(filters), "America/Santiago")).toEqual(filters);
        expect(hasFilters(filters)).toBe(true);
    });

    it("ignore what is malformed instead of failing", () => {
        const params = new URLSearchParams("mes=2026-13&desde=ayer&min=mucho");

        expect(readFilters(params, "America/Santiago")).toEqual(october);
    });
});
