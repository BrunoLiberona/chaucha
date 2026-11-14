import { db } from "../lib/db";
import { derivedId, newId, now } from "../lib/id";
import {
    DEFAULT_TYPES,
    IMPLICIT_NAME,
    isImplicit,
    joinYearMonth,
    leafBudget,
} from "../lib/transactionTypes";
import type { TransactionType } from "../types";
import { hasOwnBudget, moveBudgets, purgeBudgets } from "./budgets";
import { countDebtsOfTypes, retypeDebts } from "./debts";
import { retypeSharedSeries } from "./sharedSeries";
import { countInstallmentsOfTypes, retypeInstallments } from "./installments";
import { countRecurringOfTypes, countSharedRecurringOfTypes, retypeRecurring } from "./recurring";
import { countTransactionsOfTypes, hasOwnItems, retypeItems } from "./transactions";

/**
 * Everything about a type the user decides; the rest is bookkeeping.
 */
export type TransactionTypeInput = Pick<
    TransactionType,
    "name" | "icon" | "color" | "kind" | "parentId"
>;

/**
 * What purging a type will do, for the confirmation RF3 asks for: how many
 * references move, and to which wildcard.
 */
export interface PurgePreview {
    wildcard: TransactionType;
    transactions: number;
    debts: number;
    recurring: number;
    installments: number;
}

/**
 * Every type of the user, deleted ones included: historical transactions keep
 * showing their names (RF3). Whoever needs only the active ones filters on
 * `deletedAt`. Alphabetical, as pickers show them.
 */
export async function listTypes(userId: string): Promise<TransactionType[]> {
    const types = await db.transactionTypes.where("userId").equals(userId).toArray();
    return types.sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/**
 * Gives the user the default catalogue of RF3 if they have no types at all.
 *
 * Having none is a reliable sign they were never seeded: the wildcards cannot
 * be purged, so a seeded user always keeps at least three. That is what lets a
 * purged default stay purged. The ids are derived from the user, so two
 * devices seeding offline write the same rows instead of duplicating them.
 */
export async function ensureDefaultTypes(userId: string): Promise<void> {
    // Hashed before the transaction opens: awaiting anything but IndexedDB
    // inside it would let it commit early. Subcategories point at their
    // parent's derived id, so the tree is the same on every device too.
    const ids = new Map(
        await Promise.all(
            DEFAULT_TYPES.map(async (type) => {
                const id = await derivedId(userId, "type", type.key);
                return [type.key, id] as const;
            }),
        ),
    );
    const idOf = (key: string): string => {
        const id = ids.get(key);
        if (id === undefined) throw new Error(`No default type with key ${key}`);
        return id;
    };

    await db.transaction("rw", db.transactionTypes, async () => {
        const existing = await db.transactionTypes.where("userId").equals(userId).count();
        if (existing > 0) return;

        const timestamp = now();
        await db.transactionTypes.bulkAdd(
            DEFAULT_TYPES.map((type) => ({
                id: idOf(type.key),
                name: type.name,
                icon: type.icon,
                color: type.color,
                kind: type.kind,
                isSystem: type.isSystem,
                isImplicit: type.isImplicit,
                userId,
                parentId: type.parentKey === null ? null : idOf(type.parentKey),
                createdAt: timestamp,
                updatedAt: timestamp,
                deletedAt: null,
            })),
        );
    });
}

/**
 * Gives every parent its hidden "Otros" (decision 165). A parent that had a
 * visible "Otros" from before gets that one hidden, and its budget, which was
 * the "Otros"' own, becomes the parent's general one: what the visible
 * siblings had in the month each row starts is added to it. A month in which
 * the siblings changed after that may come out slightly different. Any other
 * parent gets a new, empty one.
 *
 * It runs on every load, but only finds work once per parent: the mark is
 * stored and synced, so no device converts the same budget twice. It also
 * catches the parents a device with the previous version created.
 */
export async function ensureImplicitTypes(userId: string, timezone: string): Promise<void> {
    // Found before the transaction, so the new ids can be hashed outside it.
    const types = await db.transactionTypes.where("userId").equals(userId).toArray();
    const lacking = types.filter((type) => lacksImplicit(type, types));
    if (lacking.length === 0) return;
    const ids = new Map(
        await Promise.all(
            lacking.map(async (parent) => {
                const id = await derivedId(userId, "type", `implicit/${parent.id}`);
                return [parent.id, id] as const;
            }),
        ),
    );

    const tables = [db.transactionTypes, db.budgetRules, db.budgets];
    await db.transaction("rw", tables, async () => {
        const timestamp = now();
        const current = await db.transactionTypes.where("userId").equals(userId).toArray();
        const typeIds = current.map((type) => type.id);
        const rules = await db.budgetRules.where("typeId").anyOf(typeIds).toArray();
        const months = await db.budgets.where("typeId").anyOf(typeIds).toArray();

        for (const parent of current.filter((type) => lacksImplicit(type, current))) {
            const children = current.filter((child) => child.parentId === parent.id);
            const legacy = children
                .filter((child) => !child.deletedAt && child.name.trim().toLowerCase() === "otros")
                .sort((a, b) => a.id.localeCompare(b.id))
                .at(0);

            // A parent with no "Otros" of its own gets an empty one.
            if (!legacy) {
                const id = ids.get(parent.id);
                if (id !== undefined) await createImplicit(parent, id, timestamp);
                continue;
            }

            // What the siblings had in a month, which the general budget adds.
            const siblings = children.filter((child) => child.id !== legacy.id);
            const taken = (yearMonth: string): number =>
                siblings.reduce(
                    (sum, sibling) =>
                        sum +
                        (leafBudget(sibling, yearMonth, current, rules, months, timezone) ?? 0),
                    0,
                );
            await db.budgetRules.bulkPut(
                rules
                    .filter((rule) => rule.typeId === legacy.id && !rule.deletedAt)
                    .map((rule) => ({
                        ...rule,
                        amount: rule.amount + taken(rule.validFrom),
                        updatedAt: timestamp,
                    })),
            );
            await db.budgets.bulkPut(
                months
                    .filter((budget) => budget.typeId === legacy.id && !budget.deletedAt)
                    .map((budget) => ({
                        ...budget,
                        amount: budget.amount + taken(joinYearMonth(budget.year, budget.month)),
                        updatedAt: timestamp,
                    })),
            );
            await db.transactionTypes.put({
                ...legacy,
                isImplicit: true,
                icon: parent.icon,
                color: parent.color,
                updatedAt: timestamp,
            });
        }
    });
}

/**
 * Whether a type is an active parent with visible children and no hidden
 * "Otros" yet.
 */
function lacksImplicit(type: TransactionType, types: TransactionType[]): boolean {
    if (type.deletedAt || type.parentId !== null || type.isSystem) return false;
    const children = types.filter((child) => child.parentId === type.id && !child.deletedAt);
    return children.length > 0 && !children.some((child) => child.isImplicit);
}

/**
 * Registers a type. A new type is never a wildcard: those come only with the
 * default catalogue.
 */
export async function createType(
    userId: string,
    input: TransactionTypeInput,
): Promise<TransactionType> {
    const timestamp = now();
    const type: TransactionType = {
        ...input,
        id: newId(),
        userId,
        isSystem: false,
        isImplicit: false,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
    };
    const implicitId = await implicitIdFor(userId, input.parentId);

    await db.transaction(
        "rw",
        [
            db.transactionTypes,
            db.budgetRules,
            db.budgets,
            db.transactions,
            db.transactionItems,
            db.recurringTransactions,
            db.installmentPurchases,
            db.sharedSeries,
            db.debts,
        ],
        async () => {
            const nesting = await checkParent(type, null);
            await db.transactionTypes.add(type);
            await settle(nesting, type, implicitId, timestamp);
        },
    );
    return type;
}

/**
 * The id a parent's hidden "Otros" gets when it is created for it, derived
 * from the parent so two devices create the same row (decision 25). The
 * defaults' keep the id of the visible "Otros" they had. Hashed before any
 * transaction opens, so it does not close early.
 */
async function implicitIdFor(userId: string, parentId: string | null): Promise<string | null> {
    return parentId === null ? null : derivedId(userId, "type", `implicit/${parentId}`);
}

/**
 * What hanging a type somewhere asks of the tree, as `checkParent` finds it.
 */
interface Nesting {
    /** A parent getting its first child, which needs its hidden "Otros". */
    parent: TransactionType | null;
    /** The type's own hidden "Otros", folded back into it as it nests. */
    folded: TransactionType | null;
}

/**
 * Carries out what `checkParent` found, once the type is stored: the folded
 * "Otros" gives back to the type what it held and goes, and a parent getting
 * its first child gets its hidden "Otros", which takes over what the parent
 * held itself (decisions 27, 31 and 165). Runs inside the caller's
 * transaction.
 */
async function settle(
    nesting: Nesting,
    type: TransactionType,
    implicitId: string | null,
    timestamp: string,
): Promise<void> {
    if (nesting.folded) {
        await handOver(nesting.folded.id, type.id, timestamp);
        await db.transactionTypes.put({
            ...nesting.folded,
            deletedAt: timestamp,
            updatedAt: timestamp,
        });
    }

    if (nesting.parent && implicitId !== null) {
        await createImplicit(nesting.parent, implicitId, timestamp);
        await handOver(nesting.parent.id, implicitId, timestamp);
    }
}

/**
 * Stores a parent's hidden "Otros" with the given id, reviving it if it was
 * there before. It takes the parent's look, since pickers show it as the
 * parent. Runs inside the caller's transaction.
 */
async function createImplicit(
    parent: TransactionType,
    id: string,
    timestamp: string,
): Promise<void> {
    const current = await db.transactionTypes.get(id);
    await db.transactionTypes.put({
        id,
        userId: parent.userId,
        parentId: parent.id,
        name: IMPLICIT_NAME,
        icon: parent.icon,
        color: parent.color,
        kind: parent.kind,
        isSystem: false,
        isImplicit: true,
        createdAt: current?.createdAt ?? timestamp,
        updatedAt: timestamp,
        deletedAt: null,
    });
}

/**
 * Checks where a type is going to hang, and tells what that asks of the tree:
 * whether its new parent is getting its first child, and whether the type
 * itself has a hidden "Otros" to fold back, having no other children.
 *
 * The tree is one level deep, a child has its parent's kind, and wildcards
 * stay out of it: a wildcard with children would stop being a leaf, and the
 * items reassigned to it would hang from a parent that aggregation skips.
 */
async function checkParent(
    type: TransactionType,
    previousParentId: string | null,
): Promise<Nesting> {
    const nesting: Nesting = { parent: null, folded: null };
    if (type.parentId === null) return nesting;
    if (type.isSystem) throw new Error("Un tipo de sistema no puede ser subcategoría");
    if (type.parentId === type.id) throw new Error("Un tipo no puede ser su propia subcategoría");

    // The parent: an active root of the same user that is not a wildcard.
    const parent = await db.transactionTypes.get(type.parentId);
    if (parent?.userId !== type.userId) throw new Error("El tipo padre no existe");
    if (parent.deletedAt) throw new Error("El tipo padre está eliminado");
    if (parent.isSystem) throw new Error("Un tipo de sistema no puede tener subcategorías");
    if (parent.parentId !== null) {
        throw new Error("Una subcategoría no puede tener subcategorías propias");
    }
    if (parent.kind !== type.kind) {
        throw new Error("Una subcategoría tiene la misma naturaleza que su tipo padre");
    }

    // The type itself must be a leaf, or the tree would go two levels deep.
    // A hidden "Otros" left alone is folded back into it instead.
    const children = await activeChildren(type.id);
    if (children.some((child) => !child.isImplicit)) {
        throw new Error("Un tipo con subcategorías no puede ser subcategoría de otro");
    }
    nesting.folded = children[0] ?? null;

    // Staying under the same parent changes nothing about budgets or items.
    if (type.parentId === previousParentId) return nesting;

    // A leaf that gets its first child hands what it has to its hidden
    // "Otros", so no month changes its total and the child starts empty.
    const siblings = await activeChildren(parent.id);
    if (siblings.length === 0) nesting.parent = parent;
    return nesting;
}

/**
 * Hands a leaf's budget, items, recurrences, purchases in installments,
 * debts and what others share with the user over to another leaf: a parent's
 * to its hidden "Otros" as it gets its first child (decisions 27, 31 and
 * 165), and back as it nests under another, since anything left on a parent
 * would count in no leaf. Runs inside the caller's transaction.
 */
async function handOver(parentId: string, childId: string, timestamp: string): Promise<void> {
    await moveBudgets(parentId, childId);
    await retypeItems(parentId, childId, timestamp);
    await retypeRecurring(parentId, childId, timestamp);
    await retypeInstallments(parentId, childId, timestamp);
    await retypeDebts(parentId, childId, timestamp);
    await retypeSharedSeries(parentId, childId, timestamp);
}

/**
 * The children of a type that have not been deleted. A type with none is a
 * leaf.
 */
async function activeChildren(typeId: string): Promise<TransactionType[]> {
    const children = await db.transactionTypes.where("parentId").equals(typeId).toArray();
    return children.filter((child) => !child.deletedAt);
}

/**
 * Replaces what the user decides about a type and refreshes `updatedAt`, which
 * is what orders conflict resolution.
 *
 * Changing the kind also changes it on the children, and reclassifies every
 * past transaction of the type: the interface warns about that before saving.
 * A type with recurrences cannot become a transfer, which does not repeat
 * (decision 43), and one with shared recurrences or with debts cannot stop
 * being an expense, the only kind that is shared or owed.
 */
export async function updateType(
    id: string,
    input: TransactionTypeInput,
): Promise<TransactionType> {
    const stored = await requireType(id);
    const implicitId = await implicitIdFor(stored.userId, input.parentId);
    const tables = [
        db.transactionTypes,
        db.budgetRules,
        db.budgets,
        db.transactions,
        db.transactionItems,
        db.recurringTransactions,
        db.recurringSplits,
        db.installmentPurchases,
        db.sharedSeries,
        db.debts,
    ];
    return db.transaction("rw", tables, async () => {
        const current = await requireType(id);
        if (current.deletedAt) throw new Error("El tipo está eliminado: restáuralo para editarlo");
        if (isImplicit(current)) throw new Error("El resto de una categoría se edita en ella");
        if (current.isSystem && input.kind !== current.kind) {
            throw new Error("Un tipo de sistema no puede cambiar de naturaleza");
        }

        const timestamp = now();
        const updated: TransactionType = { ...current, ...input, updatedAt: timestamp };
        const nesting = await checkParent(updated, current.parentId);

        if (input.kind !== current.kind) {
            // Every child follows, deleted ones too, so a restored child never
            // disagrees with its parent.
            const children = await db.transactionTypes.where("parentId").equals(id).toArray();

            // Only expenses have a budget; the user removes it first, knowingly.
            if (current.kind === "EXPENSE") {
                for (const type of [current, ...children]) {
                    if (await hasOwnBudget(type.id)) {
                        throw new Error(
                            `${type.name} tiene presupuesto. Quítalo antes de que deje de ser un gasto.`,
                        );
                    }
                }
            }

            // Only expenses and incomes repeat.
            const family = [id, ...children.map((child) => child.id)];
            if (input.kind === "TRANSFER" && (await countRecurringOfTypes(family)) > 0) {
                throw new Error(
                    `${current.name} tiene transacciones recurrentes. Una recurrencia no puede ser un traspaso.`,
                );
            }

            // Only expenses are shared with other people.
            if (current.kind === "EXPENSE" && (await countSharedRecurringOfTypes(family)) > 0) {
                throw new Error(
                    `${current.name} tiene recurrencias repartidas con otras personas. Quita el reparto antes de que deje de ser un gasto.`,
                );
            }

            // Only expenses are bought in installments (RF13).
            if (current.kind === "EXPENSE" && (await countInstallmentsOfTypes(family)) > 0) {
                throw new Error(
                    `${current.name} tiene compras en cuotas. Cámbiales la categoría antes de que deje de ser un gasto.`,
                );
            }

            // Only expenses are owed.
            if (current.kind === "EXPENSE" && (await countDebtsOfTypes(family)) > 0) {
                throw new Error(
                    `${current.name} tiene deudas. Cámbiales la categoría antes de que deje de ser un gasto.`,
                );
            }

            await db.transactionTypes.bulkPut(
                children.map((child) => ({ ...child, kind: input.kind, updatedAt: timestamp })),
            );
        }

        // The hidden "Otros" keeps looking like its parent, which it stands for.
        const hidden = (await activeChildren(id)).filter((child) => child.isImplicit);
        await db.transactionTypes.bulkPut(
            hidden
                .filter((child) => child.icon !== input.icon || child.color !== input.color)
                .map((child) => ({
                    ...child,
                    icon: input.icon,
                    color: input.color,
                    updatedAt: timestamp,
                })),
        );

        await db.transactionTypes.put(updated);
        await settle(nesting, updated, implicitId, timestamp);
        return updated;
    });
}

/**
 * How many transactions changing a type's kind reclassifies: those of the type
 * and of its children, deleted ones included, since the kind cascades to all
 * of them (decision 24).
 */
export async function countReclassified(id: string): Promise<number> {
    const children = await db.transactionTypes.where("parentId").equals(id).toArray();
    return countTransactionsOfTypes([id, ...children.map((child) => child.id)]);
}

/**
 * Looks a type up, failing when it does not exist.
 */
async function requireType(id: string): Promise<TransactionType> {
    const type = await db.transactionTypes.get(id);
    if (!type) throw new Error(`No existe el tipo ${id}`);
    return type;
}

/**
 * Logical deletion (decision 6): the type leaves the pickers, but historical
 * transactions keep their classification and past budgets do not change.
 *
 * The children of a deleted parent become roots, keeping their budgets (RF3),
 * and its hidden "Otros" is deleted with it, since it is the parent itself.
 * A deleted child, instead, stays under its parent: the parent's past budget
 * is the sum of its children's, and detaching one would change it.
 */
export async function deleteType(id: string): Promise<TransactionType> {
    return db.transaction("rw", db.transactionTypes, async () => {
        const current = await requireType(id);
        if (current.isSystem) throw new Error("Un tipo de sistema no se puede eliminar");
        if (isImplicit(current)) throw new Error("El resto de una categoría se va con ella");
        if (current.deletedAt) return current;

        const timestamp = now();
        await promoteChildren(id, timestamp);
        const hidden = (await activeChildren(id)).filter((child) => child.isImplicit);
        await db.transactionTypes.bulkPut(
            hidden.map((child) => ({ ...child, deletedAt: timestamp, updatedAt: timestamp })),
        );

        const deleted: TransactionType = { ...current, deletedAt: timestamp, updatedAt: timestamp };
        await db.transactionTypes.put(deleted);
        return deleted;
    });
}

/**
 * Turns every child of a type into a root, deleted children included, since
 * the parent is going away. Its hidden "Otros" stays with it. Runs inside
 * the caller's transaction.
 */
async function promoteChildren(parentId: string, timestamp: string): Promise<void> {
    const children = await db.transactionTypes.where("parentId").equals(parentId).toArray();
    await db.transactionTypes.bulkPut(
        children
            .filter((child) => !child.isImplicit)
            .map((child) => ({ ...child, parentId: null, updatedAt: timestamp })),
    );
}

/**
 * Undoes a logical deletion. A child goes back under its parent, unless the
 * parent got a budget or items of its own meanwhile: only a leaf can have
 * them, so the child comes back as a root.
 */
export async function restoreType(id: string): Promise<TransactionType> {
    const tables = [db.transactionTypes, db.budgetRules, db.budgets, db.transactionItems];
    return db.transaction("rw", tables, async () => {
        const current = await requireType(id);

        let parentId = current.parentId;
        if (parentId !== null) {
            const siblings = await activeChildren(parentId);
            const ownData = (await hasOwnBudget(parentId)) || (await hasOwnItems(parentId));
            if (siblings.length === 0 && ownData) parentId = null;
        }

        const timestamp = now();
        const restored: TransactionType = {
            ...current,
            parentId,
            deletedAt: null,
            updatedAt: timestamp,
        };
        await db.transactionTypes.put(restored);

        // A parent comes back with the hidden "Otros" it was deleted with.
        const hidden = (await hiddenOf(id)).filter(
            (child) => current.deletedAt !== null && child.deletedAt === current.deletedAt,
        );
        await db.transactionTypes.bulkPut(
            hidden.map((child) => ({ ...child, deletedAt: null, updatedAt: timestamp })),
        );
        return restored;
    });
}

/**
 * What purging a deleted type will reassign, and where to.
 */
export async function purgePreview(id: string): Promise<PurgePreview> {
    const type = await requireType(id);
    const family = [id, ...(await hiddenOf(id)).map((child) => child.id)];
    return {
        wildcard: await wildcardFor(type),
        transactions: await countTransactionsOfTypes(family),
        debts: await countDebtsOfTypes(family),
        recurring: await countRecurringOfTypes(family),
        installments: await countInstallmentsOfTypes(family),
    };
}

/**
 * The hidden "Otros" of a type, deleted or not, which goes wherever it goes.
 */
async function hiddenOf(id: string): Promise<TransactionType[]> {
    const children = await db.transactionTypes.where("parentId").equals(id).toArray();
    return children.filter((child) => child.isImplicit);
}

/**
 * The wildcard of the same kind, which receives the references of a purged
 * type (decision 13). Keeping the kind is what keeps the month's totals.
 */
async function wildcardFor(type: TransactionType): Promise<TransactionType> {
    const types = await db.transactionTypes.where("userId").equals(type.userId).toArray();
    const wildcard = types.find((t) => t.isSystem && t.kind === type.kind);
    if (!wildcard) throw new Error("Falta el tipo de sistema de esta naturaleza");
    return wildcard;
}

/**
 * Physical deletion of a type already deleted logically. Its budgets are
 * deleted with it, and its items go to the wildcard of its kind (decision 13).
 * So do its recurrences, its purchases in installments, its debts and what
 * others share with the user in it (RF12b).
 *
 * Requiring the logical deletion first is what makes it a two-step decision,
 * since this one cannot be undone.
 */
export async function purgeType(id: string): Promise<void> {
    const tables = [
        db.transactionTypes,
        db.budgetRules,
        db.budgets,
        db.transactions,
        db.transactionItems,
        db.recurringTransactions,
        db.installmentPurchases,
        db.sharedSeries,
        db.debts,
    ];
    await db.transaction("rw", tables, async () => {
        const current = await requireType(id);
        if (current.isSystem) throw new Error("Un tipo de sistema no se puede purgar");
        if (!current.deletedAt) throw new Error("Solo se puede purgar un tipo ya eliminado");

        // Deleting already promoted the children; this only covers rows that
        // arrived since from another device. The hidden "Otros" goes too.
        const timestamp = now();
        await promoteChildren(id, timestamp);
        const wildcard = await wildcardFor(current);
        const family = [...(await hiddenOf(id)).map((child) => child.id), id];
        for (const typeId of family) {
            await retypeItems(typeId, wildcard.id, timestamp);
            await retypeRecurring(typeId, wildcard.id, timestamp);
            await retypeInstallments(typeId, wildcard.id, timestamp);
            await retypeDebts(typeId, wildcard.id, timestamp);
            await retypeSharedSeries(typeId, wildcard.id, timestamp);
            await purgeBudgets(typeId);
            await db.transactionTypes.delete(typeId);
        }
    });
}
