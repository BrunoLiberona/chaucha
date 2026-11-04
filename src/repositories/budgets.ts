import Dexie from "dexie";
import { db } from "../lib/db";
import { derivedId, now } from "../lib/id";
import { joinYearMonth, splitYearMonth } from "../lib/transactionTypes";
import type { Budget, BudgetRule, YearMonth } from "../types";

/**
 * The constant budget of a type over time, oldest first: each rule applies from
 * its `validFrom` until the next one (decision 11). This is also the history
 * RF3 asks to show.
 */
export async function listBudgetRules(typeId: string): Promise<BudgetRule[]> {
    const rules = await db.budgetRules.where("typeId").equals(typeId).toArray();
    return rules
        .filter((rule) => !rule.deletedAt)
        .sort((a, b) => a.validFrom.localeCompare(b.validFrom));
}

/**
 * The months of a type with a budget of their own, oldest first.
 */
export async function listMonthBudgets(typeId: string): Promise<Budget[]> {
    const budgets = await db.budgets.where("typeId").equals(typeId).toArray();
    return budgets
        .filter((budget) => !budget.deletedAt)
        .sort((a, b) => a.year - b.year || a.month - b.month);
}

/**
 * Sets the constant budget from `month` on. Months before it keep the rule
 * they had (decision 11); editing twice in the same month updates that month's
 * rule instead of adding another. "From this month on" is meant literally
 * (decision 149): the changes scheduled after it are replaced, and the
 * month's own budget is dropped, since it would hide the new constant right
 * where it starts. Later months with a budget of their own keep it.
 *
 * The caller passes the current month in the user's time zone or a later one:
 * past months are only edited through `setMonthBudget`.
 */
export async function setConstantBudget(
    typeId: string,
    month: YearMonth,
    amount: number,
): Promise<BudgetRule> {
    await requireBudgetable(typeId, amount);

    // The ids come from the type and the month, which is what makes each row
    // unique: two devices setting it offline write the same row. They are
    // hashed before the transaction opens, so it does not close early.
    const id = await derivedId(typeId, "rule", month);
    const ownId = await derivedId(typeId, "month", month);

    return db.transaction("rw", db.budgetRules, db.budgets, async () => {
        const timestamp = now();

        // The changes scheduled after this month.
        const later = (await db.budgetRules.where("typeId").equals(typeId).toArray()).filter(
            (rule) => !rule.deletedAt && rule.validFrom > month,
        );
        await db.budgetRules.bulkPut(
            later.map((rule) => ({ ...rule, deletedAt: timestamp, updatedAt: timestamp })),
        );

        // The starting month's own budget.
        const own = await db.budgets.get(ownId);
        if (own && !own.deletedAt) {
            await db.budgets.put({ ...own, deletedAt: timestamp, updatedAt: timestamp });
        }

        // The rule itself.
        const current = await db.budgetRules.get(id);
        const rule: BudgetRule = {
            id,
            typeId,
            validFrom: month,
            amount,
            createdAt: current?.createdAt ?? timestamp,
            updatedAt: timestamp,
            deletedAt: null,
        };
        await db.budgetRules.put(rule);
        return rule;
    });
}

/**
 * Only an active expense leaf can have a budget of its own (decision 1): a
 * parent's is the sum of its children's, and income and transfers take no part
 * in budgets.
 */
async function requireBudgetable(typeId: string, amount: number): Promise<void> {
    if (amount < 0) throw new Error("El presupuesto no puede ser negativo");

    const type = await db.transactionTypes.get(typeId);
    if (!type) throw new Error(`No existe el tipo ${typeId}`);
    if (type.deletedAt) throw new Error("El tipo está eliminado: restáuralo para editarlo");
    if (type.kind !== "EXPENSE") throw new Error("Solo los tipos de gasto tienen presupuesto");

    const children = await db.transactionTypes.where("parentId").equals(typeId).toArray();
    if (children.some((child) => !child.deletedAt)) {
        throw new Error("Un tipo con subcategorías suma el presupuesto de ellas");
    }
}

/**
 * Sets the budget of one month, which beats the constant for that month. Zero
 * is a valid budget and differs from having none.
 */
export async function setMonthBudget(
    typeId: string,
    yearMonth: YearMonth,
    amount: number,
): Promise<Budget> {
    await requireBudgetable(typeId, amount);

    // Derived id, so a month cleared and set again revives the same row.
    const id = await derivedId(typeId, "month", yearMonth);
    const current = await db.budgets.get(id);
    const timestamp = now();
    const budget: Budget = {
        id,
        typeId,
        ...splitYearMonth(yearMonth),
        amount,
        createdAt: current?.createdAt ?? timestamp,
        updatedAt: timestamp,
        deletedAt: null,
    };
    await db.budgets.put(budget);
    return budget;
}

/**
 * Brings a month back to the constant. The row stays as a tombstone, so the
 * clearing reaches other devices (RF12).
 */
export async function clearMonthBudget(typeId: string, yearMonth: YearMonth): Promise<void> {
    const id = await derivedId(typeId, "month", yearMonth);
    const current = await db.budgets.get(id);
    if (!current || current.deletedAt) return;

    const timestamp = now();
    await db.budgets.put({ ...current, deletedAt: timestamp, updatedAt: timestamp });
}

/**
 * Leaves the type with no budget in any month, past ones included. It is what
 * a type needs before it stops being an expense.
 */
export async function removeBudget(typeId: string): Promise<void> {
    await db.transaction("rw", db.budgetRules, db.budgets, async () => {
        await tombstoneBudgets(typeId, now());
    });
}

/**
 * Marks every rule and month budget of a type as deleted, and returns what
 * they were. Runs inside the caller's transaction.
 */
async function tombstoneBudgets(
    typeId: string,
    timestamp: string,
): Promise<{ rules: BudgetRule[]; budgets: Budget[] }> {
    const rules = (await db.budgetRules.where("typeId").equals(typeId).toArray()).filter(
        (rule) => !rule.deletedAt,
    );
    const budgets = (await db.budgets.where("typeId").equals(typeId).toArray()).filter(
        (budget) => !budget.deletedAt,
    );

    await db.budgetRules.bulkPut(
        rules.map((rule) => ({ ...rule, deletedAt: timestamp, updatedAt: timestamp })),
    );
    await db.budgets.bulkPut(
        budgets.map((budget) => ({ ...budget, deletedAt: timestamp, updatedAt: timestamp })),
    );
    return { rules, budgets };
}

/**
 * Whether a type has a budget of its own, as a constant or for some month.
 */
export async function hasOwnBudget(typeId: string): Promise<boolean> {
    const rules = await db.budgetRules.where("typeId").equals(typeId).toArray();
    const budgets = await db.budgets.where("typeId").equals(typeId).toArray();
    return [...rules, ...budgets].some((row) => !row.deletedAt);
}

/**
 * Hands a leaf's budget over to the child it is getting, so that no month
 * changes its total: the leaf becomes a parent, whose budget is the sum of its
 * children's. Runs inside the caller's transaction.
 *
 * The rows are recreated under the child rather than repointed, since their id
 * is derived from the type; the old ones stay as tombstones for other devices.
 */
export async function moveBudgets(fromTypeId: string, toTypeId: string): Promise<void> {
    const timestamp = now();
    const { rules, budgets } = await tombstoneBudgets(fromTypeId, timestamp);

    // Hashing is not an IndexedDB request, so Dexie is told to keep the
    // transaction open while it runs.
    const movedRules = await Promise.all(
        rules.map(async (rule) => ({
            ...rule,
            id: await Dexie.waitFor(derivedId(toTypeId, "rule", rule.validFrom)),
            typeId: toTypeId,
            updatedAt: timestamp,
        })),
    );
    const movedBudgets = await Promise.all(
        budgets.map(async (budget) => ({
            ...budget,
            id: await Dexie.waitFor(
                derivedId(toTypeId, "month", joinYearMonth(budget.year, budget.month)),
            ),
            typeId: toTypeId,
            updatedAt: timestamp,
        })),
    );

    await db.budgetRules.bulkPut(movedRules);
    await db.budgets.bulkPut(movedBudgets);
}

/**
 * Physically removes every budget of a type being purged: without the type
 * they mean nothing (MODEL.md § Borrado lógico y purgado). Runs inside the
 * caller's transaction.
 */
export async function purgeBudgets(typeId: string): Promise<void> {
    await db.budgetRules.where("typeId").equals(typeId).delete();
    await db.budgets.where("typeId").equals(typeId).delete();
}
