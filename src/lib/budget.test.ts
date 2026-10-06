import { describe, expect, it } from "vitest";
import { monthFigures, type CategoryFigures } from "./budget";
import type { BudgetRule, Transaction, TransactionItem, TransactionType } from "../types";

/**
 * RF6's figures. What matters is that each peso lands in exactly one place:
 * in its month where the user lives, in its leaf and its parent, once in the
 * month's totals, and never when it only moved between accounts.
 */

const stamps = {
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * An expense type unless told otherwise.
 */
function aType(id: string, overrides: Partial<TransactionType> = {}): TransactionType {
    return {
        ...stamps,
        id,
        name: id,
        userId: "user-1",
        parentId: null,
        icon: "🧾",
        color: "#64748b",
        kind: "EXPENSE",
        isSystem: false,
        ...overrides,
    };
}

/**
 * A constant budget in force from January.
 */
function aRule(typeId: string, amount: number): BudgetRule {
    return { ...stamps, id: `rule-${typeId}`, typeId, validFrom: "2026-01", amount };
}

/**
 * A CLP transaction with one item per line, signed from the account's side.
 */
function aTransaction(
    id: string,
    timestamp: string,
    lines: [string, number][],
    overrides: Partial<Transaction> = {},
): Transaction & { items: TransactionItem[] } {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "rut",
        name: id,
        timestamp,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
        items: lines.map(([typeId, amount], position) => ({
            ...stamps,
            id: `${id}-${String(position)}`,
            userId: "user-1",
            transactionId: id,
            typeId,
            name: id,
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

const types = [
    aType("mercaderia", { name: "Mercadería" }),
    aType("super", { name: "Supermercado", parentId: "mercaderia" }),
    aType("feria", { name: "Feria", parentId: "mercaderia" }),
    aType("salud", { name: "Salud" }),
    aType("kiosco", { name: "Kiosco", deletedAt: "2026-09-15T15:00:00.000Z" }),
    aType("sueldo", { name: "Sueldo", kind: "INCOME" }),
    aType("traspaso", { name: "Traspaso", kind: "TRANSFER" }),
];
const rules = [aRule("super", 200000), aRule("feria", 50000), aRule("kiosco", 10000)];

// Noon in Santiago on 10 October.
const october = "2026-10-10T15:00:00.000Z";
const transactions = [
    aTransaction("lider", october, [["super", -120000]]),
    aTransaction("devolucion", october, [["super", 10000]]),
    aTransaction("feria", october, [["feria", -60000]]),
    aTransaction("farmacia", october, [["salud", -30000]], { accountId: null }),
    aTransaction("sueldo", october, [["sueldo", 900000]]),
    // 23:00 of 30 September in Santiago, already October in UTC.
    aTransaction("tarde", "2026-10-01T02:00:00.000Z", [["super", -5000]]),
    aTransaction("borrada", october, [["super", -99999]], { deletedAt: october }),
    // Two legs of a transfer, one of them in a category later made an expense.
    aTransaction("salida", october, [["traspaso", -40000]], { transferId: "t1" }),
    aTransaction("entrada", october, [["super", 40000]], { transferId: "t1" }),
];

/**
 * The month's figures with the shared fixtures.
 */
function figures(yearMonth: string): ReturnType<typeof monthFigures> {
    return monthFigures(yearMonth, types, rules, [], transactions, "America/Santiago");
}

/**
 * A category of the month by id, at any depth, failing if it is not shown.
 */
function category(categories: CategoryFigures[], id: string): CategoryFigures {
    for (const figures of categories) {
        if (figures.type.id === id) return figures;
        const child = figures.children.find((candidate) => candidate.type.id === id);
        if (child) return child;
    }
    throw new Error(`No category ${id}`);
}

describe("monthFigures", () => {
    it("gives each leaf its budget and spending, refunds lowering what was spent", () => {
        const { categories } = figures("2026-10");

        expect(category(categories, "super")).toMatchObject({
            planned: 200000,
            spent: 110000,
            committed: 0,
            available: 90000,
            over: false,
        });
        expect(category(categories, "feria")).toMatchObject({
            planned: 50000,
            spent: 60000,
            available: -10000,
            over: true,
        });
    });

    it("makes a parent the sum of its children", () => {
        const mercaderia = category(figures("2026-10").categories, "mercaderia");

        expect(mercaderia).toMatchObject({ planned: 250000, spent: 170000, over: false });
        expect(mercaderia.children.map((child) => child.type.id)).toEqual(["super", "feria"]);
    });

    it("adds each category once to the month's totals, never a parent on top of its children", () => {
        expect(figures("2026-10")).toMatchObject({
            planned: 250000,
            spent: 200000,
            committed: 0,
            available: 50000,
        });
    });

    it("leaves income, transfers and transfer legs out of every budget", () => {
        const month = figures("2026-10");

        expect(month.income).toBe(900000);
        expect(month.incomeLeft).toBe(700000);
        expect(month.categories.map((figures) => figures.type.id)).not.toContain("sueldo");
        expect(month.categories.map((figures) => figures.type.id)).not.toContain("traspaso");
        expect(category(month.categories, "super").spent).toBe(110000);
    });

    it("puts a transaction in the month it falls on where the user lives, not in UTC", () => {
        expect(category(figures("2026-09").categories, "super").spent).toBe(5000);
        expect(category(figures("2026-10").categories, "super").spent).toBe(110000);
    });

    it("keeps counting a transaction whose account was purged", () => {
        expect(category(figures("2026-10").categories, "salud").spent).toBe(30000);
    });

    it("marks spending without a budget as over it", () => {
        expect(category(figures("2026-10").categories, "salud")).toMatchObject({
            planned: null,
            available: -30000,
            over: true,
        });
    });

    it("keeps a deleted category's budget up to the month it was deleted in, and not after", () => {
        expect(category(figures("2026-09").categories, "kiosco").planned).toBe(10000);
        expect(figures("2026-09").planned).toBe(260000);
        expect(figures("2026-10").categories.map((figures) => figures.type.id)).not.toContain(
            "kiosco",
        );
    });

    it("shows only categories with a budget or a movement that month", () => {
        const ids = figures("2026-09").categories.map((figures) => figures.type.id);

        expect(ids).not.toContain("salud");
        expect(ids).toContain("mercaderia");
    });

    it("lists the categories that spent most first", () => {
        const ids = figures("2026-10").categories.map((figures) => figures.type.id);

        expect(ids).toEqual(["mercaderia", "salud"]);
    });
});
