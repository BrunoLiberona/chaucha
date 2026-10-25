import { db } from "../lib/db";
import { derivedId, newId, now } from "../lib/id";
import { DEFAULT_TYPES } from "../lib/transactionTypes";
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
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
    };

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
            const handover = await checkParent(type, null);
            await db.transactionTypes.add(type);
            if (handover) await handOver(handover, type.id, timestamp);
        },
    );
    return type;
}

/**
 * Checks where a type is going to hang, and tells whether its new parent is a
 * leaf getting its first child, whose budget and items have to be handed over
 * to it (returning the parent's id).
 *
 * The tree is one level deep, a child has its parent's kind, and wildcards
 * stay out of it: a wildcard with children would stop being a leaf, and the
 * items reassigned to it would hang from a parent that aggregation skips.
 */
async function checkParent(
    type: TransactionType,
    previousParentId: string | null,
): Promise<string | null> {
    if (type.parentId === null) return null;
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
    const children = await activeChildren(type.id);
    if (children.length > 0) {
        throw new Error("Un tipo con subcategorías no puede ser subcategoría de otro");
    }

    // Staying under the same parent changes nothing about budgets or items.
    if (type.parentId === previousParentId) return null;

    // A leaf that gets its first child hands its own budget and items over to
    // it, so no month changes its total. If both have a budget, choosing is the
    // user's call.
    const siblings = await activeChildren(parent.id);
    if (siblings.length > 0) return null;
    if ((await hasOwnBudget(parent.id)) && (await hasOwnBudget(type.id))) {
        throw new Error(
            `${parent.name} y ${type.name} tienen presupuesto propio. Quita uno de los dos antes de anidarlos.`,
        );
    }
    return parent.id;
}

/**
 * Hands a leaf's budget, items, recurrences, purchases in installments,
 * debts and what others share with the user over to its first child
 * (decisions 27 and 31): the leaf becomes a
 * parent, whose figures are the sum of its children's, and anything left on
 * it would count in no leaf.
 * Runs inside the caller's transaction.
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
        if (current.isSystem && input.kind !== current.kind) {
            throw new Error("Un tipo de sistema no puede cambiar de naturaleza");
        }

        const timestamp = now();
        const updated: TransactionType = { ...current, ...input, updatedAt: timestamp };
        const handover = await checkParent(updated, current.parentId);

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

        await db.transactionTypes.put(updated);
        if (handover) await handOver(handover, id, timestamp);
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
 * The children of a deleted parent become roots, keeping their budgets (RF3).
 * A deleted child, instead, stays under its parent: the parent's past budget
 * is the sum of its children's, and detaching one would change it.
 */
export async function deleteType(id: string): Promise<TransactionType> {
    return db.transaction("rw", db.transactionTypes, async () => {
        const current = await requireType(id);
        if (current.isSystem) throw new Error("Un tipo de sistema no se puede eliminar");
        if (current.deletedAt) return current;

        const timestamp = now();
        await promoteChildren(id, timestamp);

        const deleted: TransactionType = { ...current, deletedAt: timestamp, updatedAt: timestamp };
        await db.transactionTypes.put(deleted);
        return deleted;
    });
}

/**
 * Turns every child of a type into a root, deleted children included, since
 * the parent is going away. Runs inside the caller's transaction.
 */
async function promoteChildren(parentId: string, timestamp: string): Promise<void> {
    const children = await db.transactionTypes.where("parentId").equals(parentId).toArray();
    await db.transactionTypes.bulkPut(
        children.map((child) => ({ ...child, parentId: null, updatedAt: timestamp })),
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

        const restored: TransactionType = {
            ...current,
            parentId,
            deletedAt: null,
            updatedAt: now(),
        };
        await db.transactionTypes.put(restored);
        return restored;
    });
}

/**
 * What purging a deleted type will reassign, and where to.
 */
export async function purgePreview(id: string): Promise<PurgePreview> {
    const type = await requireType(id);
    return {
        wildcard: await wildcardFor(type),
        transactions: await countTransactionsOfTypes([id]),
        debts: await countDebtsOfTypes([id]),
        recurring: await countRecurringOfTypes([id]),
        installments: await countInstallmentsOfTypes([id]),
    };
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
        // arrived since from another device.
        const timestamp = now();
        await promoteChildren(id, timestamp);
        const wildcard = await wildcardFor(current);
        await retypeItems(id, wildcard.id, timestamp);
        await retypeRecurring(id, wildcard.id, timestamp);
        await retypeInstallments(id, wildcard.id, timestamp);
        await retypeDebts(id, wildcard.id, timestamp);
        await retypeSharedSeries(id, wildcard.id, timestamp);
        await purgeBudgets(id);
        await db.transactionTypes.delete(id);
    });
}
