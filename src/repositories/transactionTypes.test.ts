import { afterEach, describe, expect, it, vi } from "vitest";
import {
    createType,
    deleteType,
    ensureDefaultTypes,
    ensureImplicitTypes,
    listTypes,
    purgePreview,
    purgeType,
    countReclassified,
    restoreType,
    updateType,
    type TransactionTypeInput,
} from "./transactionTypes";
import { listBudgetRules, listMonthBudgets, setConstantBudget, setMonthBudget } from "./budgets";
import { db } from "../lib/db";
import { derivedId } from "../lib/id";
import type { TransactionType } from "../types";

/**
 * Writes a one-item purchase of a type straight into the replica, stamped at
 * 2026-09-28 noon. What types do with items is under test here, not how
 * transactions are validated.
 */
async function spend(id: string, typeId: string, deletedAt: string | null = null): Promise<void> {
    const fields = {
        createdAt: "2026-09-28T12:00:00.000Z",
        updatedAt: "2026-09-28T12:00:00.000Z",
        deletedAt,
        userId: "user-1",
    };
    await db.transactions.add({
        ...fields,
        id,
        accountId: null,
        accountRate: null,
        name: "Compra",
        timestamp: "2026-09-28T15:00:00.000Z",
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
        fromSavings: false,
    });
    await db.transactionItems.add({
        ...fields,
        id: `${id}-item`,
        transactionId: id,
        typeId,
        name: "Compra",
        currency: "CLP",
        quantity: 1,
        amount: -10000,
        exchangeRate: 1,
        baseAmount: -10000,
        position: 0,
    });
}

/**
 * RF3 against a real IndexedDB. The tree and the wildcards are where types
 * differ from a plain CRUD: a parent's figures are the sum of its children's,
 * so every rule here protects either that sum or the wildcards purging needs.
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

/**
 * An expense type as the form would send it.
 */
function expense(name: string, parentId: string | null = null): TransactionTypeInput {
    return { name, icon: "🍽️", color: "#f97316", kind: "EXPENSE", parentId };
}

/**
 * The user's type with that name, failing if there is none. Several defaults
 * share a name ("Otros"), so a root wins over a subcategory.
 */
async function byName(name: string, userId = "user-1"): Promise<TransactionType> {
    const named = (await listTypes(userId)).filter((t) => t.name === name);
    const type = named.find((t) => t.parentId === null) ?? named.at(0);
    if (!type) throw new Error(`No type named ${name}`);
    return type;
}

/**
 * The hidden "Otros" of a parent, failing if it has none.
 */
async function implicitOf(parentId: string): Promise<TransactionType> {
    const children = await db.transactionTypes.where("parentId").equals(parentId).toArray();
    const hidden = children.find((child) => child.isImplicit);
    if (!hidden) throw new Error(`No hidden "Otros" under ${parentId}`);
    return hidden;
}

describe("ensureDefaultTypes", () => {
    it("gives a user with no types the RF3 catalogue, wildcards included", async () => {
        freezeClock("2026-09-28T12:00:00.000Z");

        await ensureDefaultTypes("user-1");

        const types = await listTypes("user-1");
        expect(types).toHaveLength(33);
        expect(types.filter((type) => type.isSystem).map((type) => type.name)).toEqual(
            expect.arrayContaining(["Otros", "Otros ingresos", "Traspaso"]),
        );
        expect(types.every((type) => type.userId === "user-1" && !type.deletedAt)).toBe(true);
        expect(types[0].createdAt).toBe("2026-09-28T12:00:00.000Z");
    });

    it("hangs the default subcategories from their parent", async () => {
        await ensureDefaultTypes("user-1");

        const casa = await byName("Casa");
        const children = (await listTypes("user-1")).filter((type) => type.parentId === casa.id);
        expect(children.map((type) => type.name)).toEqual([
            "Arriendo/Dividendo",
            "Otros",
            "Servicios",
        ]);
        expect(children.every((type) => type.kind === "EXPENSE" && !type.isSystem)).toBe(true);
    });

    it("hides each default parent's Otros, keeping the id it had as a visible one (decision 165)", async () => {
        await ensureDefaultTypes("user-1");

        const casa = await byName("Casa");
        const hidden = await implicitOf(casa.id);
        expect(hidden).toMatchObject({ name: "Otros", icon: casa.icon, color: casa.color });
        expect(hidden.id).toBe(await derivedId("user-1", "type", "casa/otros"));
        const visible = (await listTypes("user-1")).filter(
            (type) => type.parentId === casa.id && !type.isImplicit,
        );
        expect(visible.map((type) => type.name)).toEqual(["Arriendo/Dividendo", "Servicios"]);
    });

    it("derives each default's id from the user, so two devices seeding offline write the same rows", async () => {
        await ensureDefaultTypes("user-1");

        const otros = await byName("Otros");
        expect(otros.id).toBe(await derivedId("user-1", "type", "otros"));
    });

    it("does nothing for a user who already has types, so a purged default does not come back", async () => {
        await ensureDefaultTypes("user-1");
        const supermercado = await byName("Supermercado");
        await deleteType(supermercado.id);
        await purgeType(supermercado.id);

        await ensureDefaultTypes("user-1");

        expect(await listTypes("user-1")).toHaveLength(32);
    });

    it("keeps each user's catalogue apart", async () => {
        await ensureDefaultTypes("user-1");
        await ensureDefaultTypes("user-2");

        expect(await listTypes("user-1")).toHaveLength(33);
        expect(await listTypes("user-2")).toHaveLength(33);
        expect((await byName("Otros", "user-1")).id).not.toBe((await byName("Otros", "user-2")).id);
    });
});

describe("createType", () => {
    it("stores a root type under its user, never as a wildcard", async () => {
        freezeClock("2026-09-28T12:00:00.000Z");

        const type = await createType("user-1", expense("Café"));

        expect(type).toMatchObject({
            userId: "user-1",
            name: "Café",
            kind: "EXPENSE",
            parentId: null,
            isSystem: false,
            isImplicit: false,
            deletedAt: null,
            createdAt: "2026-09-28T12:00:00.000Z",
        });
        expect(await db.transactionTypes.get(type.id)).toEqual(type);
    });

    it("nests a child under a root of the same kind", async () => {
        const comida = await createType("user-1", expense("Comida"));

        const delivery = await createType("user-1", expense("Delivery", comida.id));

        expect(delivery.parentId).toBe(comida.id);
    });

    it("refuses a child whose kind differs from its parent's, since the parent sums its children", async () => {
        const comida = await createType("user-1", expense("Comida"));

        await expect(
            createType("user-1", { ...expense("Propinas", comida.id), kind: "INCOME" }),
        ).rejects.toThrow(/naturaleza/);
    });

    it("keeps the tree one level deep", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));

        await expect(createType("user-1", expense("Sushi", delivery.id))).rejects.toThrow(
            /subcategoría/,
        );
    });

    it("refuses a wildcard as parent, since reassigned items would hang from a parent", async () => {
        await ensureDefaultTypes("user-1");
        const otros = await byName("Otros");

        await expect(createType("user-1", expense("Varios", otros.id))).rejects.toThrow(/sistema/);
    });

    it("refuses a deleted parent or another user's", async () => {
        const deleted = await createType("user-1", expense("Antigua"));
        await deleteType(deleted.id);
        const foreign = await createType("user-2", expense("Ajena"));

        await expect(createType("user-1", expense("Hija", deleted.id))).rejects.toThrow();
        await expect(createType("user-1", expense("Hija", foreign.id))).rejects.toThrow();
    });

    it("gives a leaf getting its first child a hidden Otros with its budget, so no month changes its total and the child starts empty", async () => {
        const comida = await createType("user-1", expense("Comida"));
        await setConstantBudget(comida.id, "2026-08", 300000);
        await setMonthBudget(comida.id, "2026-09", 250000);

        const delivery = await createType("user-1", expense("Delivery", comida.id));

        const hidden = await implicitOf(comida.id);
        expect(hidden).toMatchObject({
            id: await derivedId("user-1", "type", `implicit/${comida.id}`),
            name: "Otros",
            kind: "EXPENSE",
            icon: comida.icon,
            deletedAt: null,
        });
        expect(await listBudgetRules(comida.id)).toEqual([]);
        expect(await listMonthBudgets(comida.id)).toEqual([]);
        expect(await listBudgetRules(hidden.id)).toMatchObject([
            { validFrom: "2026-08", amount: 300000 },
        ]);
        expect(await listMonthBudgets(hidden.id)).toMatchObject([
            { year: 2026, month: 9, amount: 250000 },
        ]);
        expect(await listBudgetRules(delivery.id)).toEqual([]);
    });

    it("hands a leaf's items to its hidden Otros, or they would count in no leaf", async () => {
        const comida = await createType("user-1", expense("Comida"));
        await spend("lunch", comida.id);
        freezeClock("2026-09-29T12:00:00.000Z");

        await createType("user-1", expense("Delivery", comida.id));

        expect(await db.transactionItems.get("lunch-item")).toMatchObject({
            typeId: (await implicitOf(comida.id)).id,
            updatedAt: "2026-09-29T12:00:00.000Z",
        });
        // The transaction and its items resolve as one unit, so it is stamped too.
        expect((await db.transactions.get("lunch"))?.updatedAt).toBe("2026-09-29T12:00:00.000Z");
    });

    it("hands a leaf's items to its hidden Otros when an existing type is nested under it as well", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery"));
        await spend("lunch", comida.id);

        await updateType(delivery.id, expense("Delivery", comida.id));

        expect((await db.transactionItems.get("lunch-item"))?.typeId).toBe(
            (await implicitOf(comida.id)).id,
        );
    });

    it("moves nothing when the parent already has children, whose budgets are the parent's", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));
        await setConstantBudget(delivery.id, "2026-08", 100000);

        const restaurantes = await createType("user-1", expense("Restaurantes", comida.id));

        expect(await listBudgetRules(delivery.id)).toHaveLength(1);
        expect(await listBudgetRules(restaurantes.id)).toEqual([]);
    });
});

describe("updateType", () => {
    it("replaces what the user decides and refreshes updatedAt", async () => {
        freezeClock("2026-09-28T12:00:00.000Z");
        const type = await createType("user-1", expense("Café"));

        freezeClock("2026-09-29T12:00:00.000Z");
        const updated = await updateType(type.id, {
            ...expense("Cafetería"),
            icon: "☕",
            color: "#78716c",
        });

        expect(updated).toMatchObject({
            name: "Cafetería",
            icon: "☕",
            color: "#78716c",
            createdAt: "2026-09-28T12:00:00.000Z",
            updatedAt: "2026-09-29T12:00:00.000Z",
        });
    });

    it("lets a wildcard change its name, icon and color", async () => {
        await ensureDefaultTypes("user-1");
        const otros = await byName("Otros");

        const updated = await updateType(otros.id, {
            name: "Varios",
            icon: "🧾",
            color: "#78716c",
            kind: "EXPENSE",
            parentId: null,
        });

        expect(updated).toMatchObject({ name: "Varios", isSystem: true });
    });

    it("refuses to change a wildcard's kind or nest it (decision 13)", async () => {
        await ensureDefaultTypes("user-1");
        const otros = await byName("Otros");
        const comida = await createType("user-1", expense("Comida"));

        await expect(updateType(otros.id, { ...expense("Otros"), kind: "INCOME" })).rejects.toThrow(
            /sistema/,
        );
        await expect(updateType(otros.id, expense("Otros", comida.id))).rejects.toThrow(/sistema/);
    });

    it("changes the kind of a parent together with its children, deleted ones included", async () => {
        const giro = await createType("user-1", { ...expense("Giro"), kind: "TRANSFER" });
        const cajero = await createType("user-1", {
            ...expense("Cajero", giro.id),
            kind: "TRANSFER",
        });
        const caja = await createType("user-1", { ...expense("Caja", giro.id), kind: "TRANSFER" });
        await deleteType(caja.id);

        await updateType(giro.id, expense("Giro"));

        expect((await db.transactionTypes.get(cajero.id))?.kind).toBe("EXPENSE");
        expect((await db.transactionTypes.get(caja.id))?.kind).toBe("EXPENSE");
    });

    it("refuses a child's own kind change, since it follows its parent", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));

        await expect(
            updateType(delivery.id, { ...expense("Delivery", comida.id), kind: "INCOME" }),
        ).rejects.toThrow(/naturaleza/);
    });

    it("refuses to stop being an expense while it has a budget, which only expenses can have", async () => {
        const comida = await createType("user-1", expense("Comida"));
        await setConstantBudget(comida.id, "2026-08", 300000);

        await expect(
            updateType(comida.id, { ...expense("Comida"), kind: "INCOME" }),
        ).rejects.toThrow(/presupuesto/);
    });

    it("also looks at the children's budgets before a parent stops being an expense", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));
        await setConstantBudget(delivery.id, "2026-08", 100000);

        await expect(
            updateType(comida.id, { ...expense("Comida"), kind: "INCOME" }),
        ).rejects.toThrow(/presupuesto/);
    });

    it("refuses to nest a type that has children of its own", async () => {
        const comida = await createType("user-1", expense("Comida"));
        await createType("user-1", expense("Delivery", comida.id));
        const casa = await createType("user-1", expense("Casa"));

        await expect(updateType(comida.id, expense("Comida", casa.id))).rejects.toThrow(
            /subcategorías/,
        );
    });

    it("refuses a type as its own parent", async () => {
        const comida = await createType("user-1", expense("Comida"));

        await expect(updateType(comida.id, expense("Comida", comida.id))).rejects.toThrow();
    });

    it("nests a type with a budget under a leaf with one, each keeping its own", async () => {
        const comida = await createType("user-1", expense("Comida"));
        await setConstantBudget(comida.id, "2026-08", 300000);
        const delivery = await createType("user-1", expense("Delivery"));
        await setConstantBudget(delivery.id, "2026-08", 50000);

        await updateType(delivery.id, expense("Delivery", comida.id));

        expect(await listBudgetRules(comida.id)).toEqual([]);
        expect(await listBudgetRules((await implicitOf(comida.id)).id)).toMatchObject([
            { amount: 300000 },
        ]);
        expect(await listBudgetRules(delivery.id)).toMatchObject([{ amount: 50000 }]);
    });

    it("folds the hidden Otros back into a parent left without subcategories as it nests under another", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));
        const hidden = await implicitOf(comida.id);
        await spend("lunch", hidden.id);
        await setConstantBudget(hidden.id, "2026-08", 300000);
        await deleteType(delivery.id);
        const salidas = await createType("user-1", expense("Salidas"));

        await updateType(comida.id, expense("Comida", salidas.id));

        expect((await db.transactionTypes.get(hidden.id))?.deletedAt).not.toBeNull();
        expect((await db.transactionItems.get("lunch-item"))?.typeId).toBe(comida.id);
        expect(await listBudgetRules(comida.id)).toMatchObject([{ amount: 300000 }]);
    });

    it("keeps the hidden Otros looking like its parent, and refuses to edit it apart", async () => {
        const comida = await createType("user-1", expense("Comida"));
        await createType("user-1", expense("Delivery", comida.id));
        const hidden = await implicitOf(comida.id);

        await updateType(comida.id, { ...expense("Comida"), icon: "🥗", color: "#22c55e" });

        expect(await db.transactionTypes.get(hidden.id)).toMatchObject({
            icon: "🥗",
            color: "#22c55e",
        });
        await expect(updateType(hidden.id, expense("Varios", comida.id))).rejects.toThrow(/resto/);
    });

    it("refuses to edit a deleted type until it is restored", async () => {
        const type = await createType("user-1", expense("Café"));
        await deleteType(type.id);

        await expect(updateType(type.id, expense("Cafetería"))).rejects.toThrow(/eliminad/);
    });
});

describe("deleteType", () => {
    it("is logical: the type keeps its row for the history", async () => {
        freezeClock("2026-09-28T12:00:00.000Z");
        const type = await createType("user-1", expense("Café"));

        await deleteType(type.id);

        expect(await db.transactionTypes.get(type.id)).toMatchObject({
            deletedAt: "2026-09-28T12:00:00.000Z",
            updatedAt: "2026-09-28T12:00:00.000Z",
        });
    });

    it("promotes the children of a deleted parent to roots, keeping their budgets", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));
        await setConstantBudget(delivery.id, "2026-08", 100000);

        await deleteType(comida.id);

        expect((await db.transactionTypes.get(delivery.id))?.parentId).toBeNull();
        expect(await listBudgetRules(delivery.id)).toHaveLength(1);
    });

    it("keeps a deleted child under its parent, whose past budget is the sum of its children", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));

        await deleteType(delivery.id);

        expect((await db.transactionTypes.get(delivery.id))?.parentId).toBe(comida.id);
    });

    it("deletes a parent's hidden Otros with it, and refuses to delete it alone", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));
        const hidden = await implicitOf(comida.id);
        await expect(deleteType(hidden.id)).rejects.toThrow(/resto/);

        await deleteType(comida.id);

        expect(await db.transactionTypes.get(hidden.id)).toMatchObject({ parentId: comida.id });
        expect((await db.transactionTypes.get(hidden.id))?.deletedAt).not.toBeNull();
        expect((await db.transactionTypes.get(delivery.id))?.parentId).toBeNull();
    });

    it("refuses to delete a wildcard, which purging needs as a destination", async () => {
        await ensureDefaultTypes("user-1");

        await expect(deleteType((await byName("Otros")).id)).rejects.toThrow(/sistema/);
    });
});

describe("restoreType", () => {
    it("undoes the logical deletion, back under its parent", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));
        await deleteType(delivery.id);

        const restored = await restoreType(delivery.id);

        expect(restored).toMatchObject({ deletedAt: null, parentId: comida.id });
    });

    it("brings a parent back with its hidden Otros", async () => {
        const comida = await createType("user-1", expense("Comida"));
        await createType("user-1", expense("Delivery", comida.id));
        const hidden = await implicitOf(comida.id);
        await deleteType(comida.id);

        await restoreType(comida.id);

        expect((await db.transactionTypes.get(hidden.id))?.deletedAt).toBeNull();
    });

    it("restores as a root when the parent got a budget of its own meanwhile", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));
        await deleteType(delivery.id);
        // As a device with the previous version leaves it, with no hidden Otros.
        await db.transactionTypes.delete((await implicitOf(comida.id)).id);
        await setConstantBudget(comida.id, "2026-09", 300000);

        const restored = await restoreType(delivery.id);

        expect(restored.parentId).toBeNull();
        expect(await listBudgetRules(comida.id)).toHaveLength(1);
    });

    it("restores as a root when the parent got items of its own meanwhile", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));
        await deleteType(delivery.id);
        await db.transactionTypes.delete((await implicitOf(comida.id)).id);
        await spend("lunch", comida.id);

        const restored = await restoreType(delivery.id);

        expect(restored.parentId).toBeNull();
        expect((await db.transactionItems.get("lunch-item"))?.typeId).toBe(comida.id);
    });
});

describe("ensureImplicitTypes", () => {
    /**
     * Casa with a visible Otros and Arriendo, as the defaults were before
     * decision 165, each with a constant budget from August.
     */
    async function legacyCasa(): Promise<{ casa: string; otros: string; arriendo: string }> {
        const casa = await createType("user-1", expense("Casa"));
        const arriendo = await createType("user-1", expense("Arriendo", casa.id));
        const otros = await createType("user-1", expense("Otros", casa.id));
        await db.transactionTypes.delete((await implicitOf(casa.id)).id);
        await setConstantBudget(arriendo.id, "2026-08", 400000);
        await setConstantBudget(otros.id, "2026-08", 50000);
        await setMonthBudget(otros.id, "2026-10", 80000);
        return { casa: casa.id, otros: otros.id, arriendo: arriendo.id };
    }

    it("hides the visible Otros from before, adding the siblings' budget to its own so it becomes the general one", async () => {
        const { casa, otros, arriendo } = await legacyCasa();

        await ensureImplicitTypes("user-1", "America/Santiago");

        expect(await db.transactionTypes.get(otros)).toMatchObject({ isImplicit: true });
        expect(await listBudgetRules(otros)).toMatchObject([
            { validFrom: "2026-08", amount: 450000 },
        ]);
        expect(await listMonthBudgets(otros)).toMatchObject([
            { year: 2026, month: 10, amount: 480000 },
        ]);
        expect(await listBudgetRules(arriendo)).toMatchObject([{ amount: 400000 }]);
        expect(await implicitOf(casa)).toMatchObject({ id: otros });
    });

    it("converts only once, so a second load never adds the siblings again", async () => {
        const { otros } = await legacyCasa();

        await ensureImplicitTypes("user-1", "America/Santiago");
        await ensureImplicitTypes("user-1", "America/Santiago");

        expect(await listBudgetRules(otros)).toMatchObject([{ amount: 450000 }]);
    });

    it("gives an empty hidden Otros to a parent that had none, as a device with the previous version leaves it", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));
        await db.transactionTypes.delete((await implicitOf(comida.id)).id);

        await ensureImplicitTypes("user-1", "America/Santiago");

        const hidden = await implicitOf(comida.id);
        expect(hidden.id).toBe(await derivedId("user-1", "type", `implicit/${comida.id}`));
        expect(await listBudgetRules(hidden.id)).toEqual([]);
        expect((await db.transactionTypes.get(delivery.id))?.isImplicit).toBe(false);
    });
});

describe("countReclassified", () => {
    it("counts the transactions of the type and of its children, deleted ones included", async () => {
        const comida = await createType("user-1", expense("Comida"));
        const delivery = await createType("user-1", expense("Delivery", comida.id));
        const almuerzo = await createType("user-1", expense("Almuerzo", comida.id));
        await spend("pizza", delivery.id);
        await spend("menu", almuerzo.id);
        await deleteType(almuerzo.id);
        await spend("gone", delivery.id, "2026-09-28T13:00:00.000Z");

        expect(await countReclassified(comida.id)).toBe(2);
    });
});

describe("purgePreview", () => {
    it("names the wildcard of the same kind the references will go to", async () => {
        await ensureDefaultTypes("user-1");
        const sueldo = await byName("Sueldo");
        await deleteType(sueldo.id);

        const preview = await purgePreview(sueldo.id);

        expect(preview.wildcard.name).toBe("Otros ingresos");
        expect(preview).toMatchObject({ transactions: 0, debts: 0, recurring: 0 });
    });

    it("counts the live transactions that will be reassigned", async () => {
        await ensureDefaultTypes("user-1");
        const sueldo = await byName("Sueldo");
        await spend("september", sueldo.id);
        await spend("october", sueldo.id);
        await spend("gone", sueldo.id, "2026-09-28T13:00:00.000Z");
        await deleteType(sueldo.id);

        expect((await purgePreview(sueldo.id)).transactions).toBe(2);
    });
});

describe("purgeType", () => {
    it("removes the row and its budgets, which mean nothing without it", async () => {
        await ensureDefaultTypes("user-1");
        const comida = await createType("user-1", expense("Comida"));
        await setConstantBudget(comida.id, "2026-08", 300000);
        await setMonthBudget(comida.id, "2026-09", 250000);
        await deleteType(comida.id);

        await purgeType(comida.id);

        expect(await db.transactionTypes.get(comida.id)).toBeUndefined();
        expect(await db.budgetRules.where("typeId").equals(comida.id).count()).toBe(0);
        expect(await db.budgets.where("typeId").equals(comida.id).count()).toBe(0);
    });

    it("reassigns its items to the wildcard of the same kind, keeping the month's totals", async () => {
        await ensureDefaultTypes("user-1");
        const sueldo = await byName("Sueldo");
        await spend("september", sueldo.id);
        await spend("gone", sueldo.id, "2026-09-28T13:00:00.000Z");
        await deleteType(sueldo.id);
        freezeClock("2026-09-29T12:00:00.000Z");

        await purgeType(sueldo.id);

        // Income goes to the income wildcard: Otros, an expense, would move
        // the figures of closed months. Tombstones move too, so nothing is
        // left pointing at a type that no longer exists.
        const wildcard = await byName("Otros ingresos");
        expect(await db.transactionItems.where("typeId").equals(sueldo.id).count()).toBe(0);
        expect((await db.transactionItems.get("september-item"))?.typeId).toBe(wildcard.id);
        expect((await db.transactionItems.get("gone-item"))?.typeId).toBe(wildcard.id);
        expect((await db.transactions.get("september"))?.updatedAt).toBe(
            "2026-09-29T12:00:00.000Z",
        );
    });

    it("purges a parent's hidden Otros with it, its items going to the wildcard", async () => {
        await ensureDefaultTypes("user-1");
        const comida = await createType("user-1", expense("Comida"));
        await createType("user-1", expense("Delivery", comida.id));
        const hidden = await implicitOf(comida.id);
        await spend("lunch", hidden.id);
        await deleteType(comida.id);

        expect((await purgePreview(comida.id)).transactions).toBe(1);
        await purgeType(comida.id);

        expect(await db.transactionTypes.get(hidden.id)).toBeUndefined();
        expect((await db.transactionItems.get("lunch-item"))?.typeId).toBe(
            (await byName("Otros")).id,
        );
    });

    it("only purges a type already deleted, making it a two-step decision", async () => {
        const type = await createType("user-1", expense("Café"));

        await expect(purgeType(type.id)).rejects.toThrow(/eliminad/);
        expect(await db.transactionTypes.get(type.id)).toBeDefined();
    });
});
