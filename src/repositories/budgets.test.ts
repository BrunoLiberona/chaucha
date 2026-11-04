import { afterEach, describe, expect, it, vi } from "vitest";
import {
    clearMonthBudget,
    listBudgetRules,
    listMonthBudgets,
    removeBudget,
    setConstantBudget,
    setMonthBudget,
} from "./budgets";
import { createType, deleteType, type TransactionTypeInput } from "./transactionTypes";
import { db } from "../lib/db";

/**
 * RF3 budgets against a real IndexedDB. The rule that matters most is decision
 * 11: editing the constant must never move the budget of a month already past.
 */

/**
 * Only `Date` is faked, so Dexie keeps its own scheduling.
 */
function freezeClock(iso: string): void {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(iso));
}

afterEach(() => {
    vi.useRealTimers();
});

const comida: TransactionTypeInput = {
    name: "Comida",
    icon: "🍽️",
    color: "#f97316",
    kind: "EXPENSE",
    parentId: null,
};

describe("setConstantBudget", () => {
    it("inserts a rule from the given month instead of editing the earlier one (decision 11)", async () => {
        const type = await createType("user-1", comida);
        await setConstantBudget(type.id, "2026-01", 300000);

        await setConstantBudget(type.id, "2026-08", 350000);

        expect(await listBudgetRules(type.id)).toMatchObject([
            { validFrom: "2026-01", amount: 300000 },
            { validFrom: "2026-08", amount: 350000 },
        ]);
    });

    it("replaces the changes scheduled after it, since it applies from that month on (decision 149)", async () => {
        const type = await createType("user-1", comida);
        await setConstantBudget(type.id, "2026-09", 300000);
        await setConstantBudget(type.id, "2027-01", 400000);

        await setConstantBudget(type.id, "2026-11", 350000);

        expect(await listBudgetRules(type.id)).toMatchObject([
            { validFrom: "2026-09", amount: 300000 },
            { validFrom: "2026-11", amount: 350000 },
        ]);
    });

    it("drops the starting month's own budget, which would hide it right where it starts, but keeps later ones", async () => {
        const type = await createType("user-1", comida);
        await setMonthBudget(type.id, "2026-11", 0);
        await setMonthBudget(type.id, "2026-12", 500000);

        await setConstantBudget(type.id, "2026-11", 350000);

        expect(await listMonthBudgets(type.id)).toMatchObject([
            { year: 2026, month: 12, amount: 500000 },
        ]);
    });

    it("updates the month's rule when edited twice in the same month, rather than piling rows up", async () => {
        const type = await createType("user-1", comida);
        freezeClock("2026-09-01T12:00:00.000Z");
        await setConstantBudget(type.id, "2026-09", 300000);

        freezeClock("2026-09-15T12:00:00.000Z");
        await setConstantBudget(type.id, "2026-09", 320000);

        const rules = await listBudgetRules(type.id);
        expect(rules).toHaveLength(1);
        expect(rules[0]).toMatchObject({
            amount: 320000,
            createdAt: "2026-09-01T12:00:00.000Z",
            updatedAt: "2026-09-15T12:00:00.000Z",
        });
    });

    it("refuses a type that is not an expense, since only expenses take part in budgets", async () => {
        const sueldo = await createType("user-1", { ...comida, name: "Sueldo", kind: "INCOME" });

        await expect(setConstantBudget(sueldo.id, "2026-09", 1000)).rejects.toThrow(/gasto/);
    });

    it("refuses a parent, whose budget is always the sum of its children's (decision 1)", async () => {
        const type = await createType("user-1", comida);
        await createType("user-1", { ...comida, name: "Delivery", parentId: type.id });

        await expect(setConstantBudget(type.id, "2026-09", 1000)).rejects.toThrow(/subcategorías/);
    });

    it("refuses a deleted type and a negative amount", async () => {
        const type = await createType("user-1", comida);
        await expect(setConstantBudget(type.id, "2026-09", -1)).rejects.toThrow(/negativo/);

        await deleteType(type.id);
        await expect(setConstantBudget(type.id, "2026-09", 1000)).rejects.toThrow(/eliminad/);
    });
});

describe("setMonthBudget", () => {
    it("stores the exception of one month, zero included, which differs from having none", async () => {
        const type = await createType("user-1", comida);

        await setMonthBudget(type.id, "2026-07", 0);
        await setMonthBudget(type.id, "2026-09", 250000);

        expect(await listMonthBudgets(type.id)).toMatchObject([
            { year: 2026, month: 7, amount: 0 },
            { year: 2026, month: 9, amount: 250000 },
        ]);
    });

    it("overwrites the same month rather than adding a second exception", async () => {
        const type = await createType("user-1", comida);
        await setMonthBudget(type.id, "2026-09", 250000);

        await setMonthBudget(type.id, "2026-09", 200000);

        expect(await listMonthBudgets(type.id)).toMatchObject([{ month: 9, amount: 200000 }]);
    });
});

describe("clearMonthBudget", () => {
    it("brings the month back to the constant, leaving a tombstone for other devices", async () => {
        const type = await createType("user-1", comida);
        await setMonthBudget(type.id, "2026-09", 250000);

        await clearMonthBudget(type.id, "2026-09");

        expect(await listMonthBudgets(type.id)).toEqual([]);
        const [row] = await db.budgets.where("typeId").equals(type.id).toArray();
        expect(row.deletedAt).toEqual(expect.any(String));
    });

    it("revives the same row if the month gets an exception again", async () => {
        const type = await createType("user-1", comida);
        await setMonthBudget(type.id, "2026-09", 250000);
        await clearMonthBudget(type.id, "2026-09");

        await setMonthBudget(type.id, "2026-09", 100000);

        expect(await db.budgets.where("typeId").equals(type.id).count()).toBe(1);
        expect(await listMonthBudgets(type.id)).toMatchObject([{ amount: 100000 }]);
    });
});

describe("removeBudget", () => {
    it("leaves the type with no budget in any month", async () => {
        const type = await createType("user-1", comida);
        await setConstantBudget(type.id, "2026-01", 300000);
        await setMonthBudget(type.id, "2026-09", 250000);

        await removeBudget(type.id);

        expect(await listBudgetRules(type.id)).toEqual([]);
        expect(await listMonthBudgets(type.id)).toEqual([]);
    });
});
