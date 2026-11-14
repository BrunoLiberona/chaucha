import { isMirror, paymentBlock } from "../lib/debts";
import { db } from "../lib/db";
import { newId, now } from "../lib/id";
import { timestampToDay } from "../lib/transactions";
import type { Debt, DebtStatus, Transaction, TransactionItem } from "../types";

/**
 * Everything about a debt the user decides (RF9). What was paid is not here:
 * it comes from the transactions that pay it (decision 17).
 */
export type DebtInput = Pick<
    Debt,
    | "direction"
    | "contactId"
    | "typeId"
    | "name"
    | "currency"
    | "amount"
    | "exchangeRate"
    | "date"
    | "dueDate"
    | "lines"
>;

/**
 * One person's part of an item, as the transaction editor decides it (RF4):
 * a positive amount in the item's currency. `id` is the debt it already is,
 * when editing. `dueDate` is the debt's, null for none; left out, a new debt
 * takes the one its flow gives and an existing one keeps its own.
 */
export interface ShareInput {
    id?: string;
    contactId: string;
    amount: number;
    dueDate?: string | null;
}

/**
 * Below this, two amounts are the same: decimals typed in a foreign currency
 * do not add up exactly in floating point.
 */
const EPSILON = 1e-9;

/**
 * Every debt of the user, deleted ones included: a payment of a deleted debt
 * still has to be told apart from a movement of the month (MODEL.md § Reglas
 * de cálculo). The screens filter on `deletedAt`.
 */
export async function listDebts(userId: string): Promise<Debt[]> {
    const debts = await db.debts.where("userId").equals(userId).toArray();
    return debts.sort(
        (a, b) =>
            (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
            a.createdAt.localeCompare(b.createdAt),
    );
}

/**
 * Registers a debt with a person of the circle (RF9). It starts with nothing
 * paid; its payments are transactions that point to it.
 */
export async function createDebt(userId: string, input: DebtInput): Promise<Debt> {
    return db.transaction(
        "rw",
        [db.debts, db.contacts, db.transactionTypes, db.users],
        async () => {
            await checkInput(userId, input, null);

            const timestamp = now();
            const debt: Debt = {
                ...input,
                id: newId(),
                userId,
                createdByUserId: userId,
                sharedId: null,
                name: input.name.trim(),
                paidAmount: 0,
                baseAmount: input.amount * input.exchangeRate,
                paidBaseAmount: 0,
                status: "OPEN",
                approvalStatus: "AUTO",
                paidAt: null,
                originId: null,
                originDebtId: null,
                createdAt: timestamp,
                updatedAt: timestamp,
                deletedAt: null,
            };
            await db.debts.add(debt);
            return debt;
        },
    );
}

/**
 * Checks a debt before writing it. `previous` is the stored version when
 * editing: a deleted person or category it already had stays valid, so
 * editing anything else does not fail because of it.
 */
async function checkInput(userId: string, input: DebtInput, previous: Debt | null): Promise<void> {
    if (input.name.trim() === "") throw new Error("Ponle un nombre a la deuda");
    if (input.name.trim().length > 80) throw new Error("Máximo 80 caracteres");
    if (!Number.isFinite(input.amount) || input.amount <= 0) {
        throw new Error("El monto tiene que ser mayor que cero");
    }
    if (!Number.isFinite(input.exchangeRate) || input.exchangeRate <= 0) {
        throw new Error("El tipo de cambio tiene que ser mayor que cero");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new Error("La fecha no es válida");

    // A detail adds up to the amount, line by line (decision 166).
    if (input.lines.length > 0) {
        if (previous?.originId != null) {
            throw new Error("Una deuda adjudicada tiene su detalle en su transacción");
        }
        for (const line of input.lines) {
            if (line.name.trim() === "") throw new Error("Ponle un nombre a cada línea");
            if (!Number.isFinite(line.amount) || line.amount <= 0) {
                throw new Error("Cada línea tiene que ser mayor que cero");
            }
        }
        const total = input.lines.reduce((sum, line) => sum + line.amount, 0);
        if (Math.abs(total - input.amount) > EPSILON) {
            throw new Error("El monto tiene que ser la suma de sus líneas");
        }
    }
    if (input.dueDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(input.dueDate)) {
        throw new Error("La fecha límite no es válida");
    }

    // The base currency converts at exactly 1.
    const user = await db.users.get(userId);
    if (!user) throw new Error("No existe el usuario");
    if (input.currency === user.baseCurrency && input.exchangeRate !== 1) {
        throw new Error(`En ${user.baseCurrency} el tipo de cambio es 1`);
    }

    // A person is required, except on a debt whose person was purged.
    if (input.contactId === null) {
        if (previous?.contactId !== null) throw new Error("Elige una persona");
    } else {
        await checkContact(userId, input.contactId, previous?.contactId ?? null);
    }

    await checkType(userId, input.typeId, previous?.typeId ?? null);
}

/**
 * A person of the same user's circle, which has to be active unless the debt
 * already had them.
 */
async function checkContact(userId: string, contactId: string, kept: string | null): Promise<void> {
    const contact = await db.contacts.get(contactId);
    if (contact?.userId !== userId) throw new Error("La persona no existe");
    if (contact.deletedAt && contactId !== kept) throw new Error(`${contact.name} está eliminada`);
}

/**
 * An active expense leaf of the same user: a debt weighs on a category's
 * budget, and only expense leaves have one. A category the debt already had
 * stays valid even if it was deleted since.
 */
async function checkType(userId: string, typeId: string, kept: string | null): Promise<void> {
    const type = await db.transactionTypes.get(typeId);
    if (type?.userId !== userId) throw new Error("La categoría no existe");
    if (typeId === kept) return;

    if (type.kind !== "EXPENSE") throw new Error("Una deuda va en una categoría de gasto");
    if (type.deletedAt) throw new Error(`${type.name} está eliminada`);
    const children = await db.transactionTypes.where("parentId").equals(typeId).toArray();
    if (children.some((child) => !child.deletedAt)) {
        throw new Error(`Elige una subcategoría de ${type.name}`);
    }
}

/**
 * Replaces what the user decides about a debt. Its payments are not touched,
 * and keep counting in the month they were registered (RF9): lowering the
 * amount below what was paid leaves the debt overpaid, which the interface
 * shows, offering the inverse debt.
 *
 * A debt adjudicated from an item stays owed to the user and in the item's
 * currency and rate, which is what cancels the item's part exactly; and the
 * parts of an item cannot add up to more than the item.
 */
export async function updateDebt(id: string, input: DebtInput): Promise<Debt> {
    const tables = [
        db.debts,
        db.contacts,
        db.transactionTypes,
        db.users,
        db.transactions,
        db.transactionItems,
        db.debtPaymentNotices,
    ];
    return db.transaction("rw", tables, async () => {
        const current = await requireDebt(id);
        if (isMirror(current)) throw new Error(MIRROR_LOCKED);
        await checkInput(current.userId, input, current);
        if (current.status === "CANCELLED") throw new Error("La deuda está anulada");

        if (current.originId !== null) {
            if (input.direction !== current.direction) {
                throw new Error("Una deuda adjudicada desde una transacción es siempre a favor");
            }
            if (
                input.currency !== current.currency ||
                input.exchangeRate !== current.exchangeRate
            ) {
                throw new Error("Una deuda adjudicada va en la moneda de su transacción");
            }
            const item = await db.transactionItems.get(current.originId);
            if (item) {
                const others = (await liveDebtsOfItem(item.id)).filter((debt) => debt.id !== id);
                const shared = others.reduce((sum, debt) => sum + debt.amount, input.amount);
                if (shared > Math.abs(item.amount) + EPSILON) {
                    throw new Error("Lo adjudicado no puede pasar del monto del ítem");
                }
            }
        }

        // The currency of a debt with payments is the currency they were in.
        if (input.currency !== current.currency && (await paymentsOf(id)).length > 0) {
            throw new Error("La deuda ya tiene pagos: no puede cambiar de moneda");
        }

        // An adjudicated one is dated by its transaction, which moves it.
        const updated: Debt = {
            ...current,
            ...input,
            date: current.originId === null ? input.date : current.date,
            name: input.name.trim(),
            baseAmount: input.amount * input.exchangeRate,
            updatedAt: now(),
        };
        await db.debts.put(withTerms(current, updated));
        return refreshPaid(id, updated.updatedAt);
    });
}

/**
 * Why a mirror is not edited here: its terms are its creator's (RF9).
 */
const MIRROR_LOCKED =
    "Solo quien la creó puede cambiarla. Tú puedes aceptarla o rechazarla, pagarla y elegir su categoría.";

/**
 * A shared debt as its creator writes it, with `termsAt` stamped when its
 * terms changed (decision 114), so every device of either side tells the
 * newer terms apart. The server stamps them too; this keeps the replica
 * agreeing with it before the next pull.
 */
function withTerms(current: Debt, next: Debt): Debt {
    if (current.sharedId === null) return next;
    const terms = (debt: Debt): unknown[] => [
        debt.name,
        debt.amount,
        debt.currency,
        debt.date,
        debt.dueDate,
        debt.direction,
        debt.deletedAt,
        debt.status === "CANCELLED",
    ];
    const changed = terms(current).some((value, index) => value !== terms(next)[index]);
    return changed ? { ...next, termsAt: next.updatedAt } : next;
}

/**
 * Moves a debt to another category of the user's, the one thing about a
 * mirror this side decides besides answering it (decision 115).
 */
export async function setDebtType(id: string, typeId: string): Promise<Debt> {
    return db.transaction("rw", [db.debts, db.transactionTypes], async () => {
        const current = await requireDebt(id);
        await checkType(current.userId, typeId, current.typeId);
        if (typeId === current.typeId) return current;

        const updated: Debt = { ...current, typeId, updatedAt: now() };
        await db.debts.put(updated);
        return updated;
    });
}

/**
 * Accepts or rejects a debt another user adjudicated to this one (RF8, RF9).
 * Until accepted it weighs on no budget; rejected, it never does. A debt in
 * another currency than the user's base one takes the user's rate here, which
 * its creator's, in their own base currency, could not give. Stamped by
 * `decisionAt`, which the cloud compares with the terms it answers: an answer
 * given before the creator changed them does not accept the new ones. A
 * category given with it moves the debt out of the wildcard in the same
 * write (decision 161).
 */
export async function answerDebt(
    id: string,
    answer: "ACCEPTED" | "REJECTED",
    exchangeRate: number,
    typeId?: string,
): Promise<Debt> {
    return db.transaction("rw", [db.debts, db.users, db.transactionTypes], async () => {
        const current = await requireDebt(id);
        if (!isMirror(current) && current.approvalStatus !== "PENDING") {
            throw new Error("Esta deuda no espera tu respuesta");
        }
        const user = await db.users.get(current.userId);
        if (!user) throw new Error("No existe el usuario");
        const rate = current.currency === user.baseCurrency ? 1 : exchangeRate;
        if (!Number.isFinite(rate) || rate <= 0) {
            throw new Error("El tipo de cambio tiene que ser mayor que cero");
        }
        if (typeId !== undefined) await checkType(current.userId, typeId, current.typeId);

        const timestamp = now();
        const answered: Debt = {
            ...current,
            typeId: typeId ?? current.typeId,
            approvalStatus: answer,
            decisionAt: timestamp,
            exchangeRate: rate,
            baseAmount: current.amount * rate,
            paidBaseAmount: current.paidAmount * rate,
            updatedAt: timestamp,
        };
        await db.debts.put(answered);
        return answered;
    });
}

/**
 * Looks a live debt up, failing when it does not exist or was deleted.
 */
async function requireDebt(id: string): Promise<Debt> {
    const debt = await db.debts.get(id);
    if (!debt || debt.deletedAt) throw new Error(`No existe la deuda ${id}`);
    return debt;
}

/**
 * The live debts adjudicated from an item.
 */
async function liveDebtsOfItem(itemId: string): Promise<Debt[]> {
    const debts = await db.debts.where("originId").equals(itemId).toArray();
    return debts.filter((debt) => !debt.deletedAt);
}

/**
 * The live transactions that pay a debt, each with its live items.
 */
async function paymentsOf(
    debtId: string,
): Promise<{ transaction: Transaction; items: TransactionItem[] }[]> {
    const transactions = await db.transactions.where("paidDebtId").equals(debtId).toArray();
    const payments = [];
    for (const transaction of transactions) {
        if (transaction.deletedAt) continue;
        const items = await db.transactionItems
            .where("transactionId")
            .equals(transaction.id)
            .toArray();
        payments.push({ transaction, items: items.filter((item) => !item.deletedAt) });
    }
    return payments;
}

/**
 * Derives what was paid of a debt from the transactions that pay it, and the
 * status that follows (decision 17): the sum is recomputed, never added to,
 * so two payments made offline on two devices both count. A payment leaves
 * the account on a debt the user owes and enters it on one owed to them.
 * On a shared debt, what the other side paid counts too, by its notices, and
 * a transaction that records a notice does not count again (decision 118).
 * `paidAt` is the day of the last payment once the debt is covered. A
 * cancelled debt stays cancelled. Runs inside the caller's transaction.
 */
export async function refreshPaid(debtId: string, timestamp: string): Promise<Debt> {
    const debt = await db.debts.get(debtId);
    if (!debt) throw new Error(`No existe la deuda ${debtId}`);

    const sign = debt.direction === "PAYABLE" ? -1 : 1;
    const notices = await db.debtPaymentNotices.where("debtId").equals(debtId).toArray();
    const recorded = new Set(notices.map((notice) => notice.transactionId));
    const payments = (await paymentsOf(debtId)).filter(
        ({ transaction }) => !recorded.has(transaction.id),
    );
    const told = notices.filter((notice) => !notice.deletedAt);
    const paidAmount = payments.reduce(
        (sum, { items }) => items.reduce((total, item) => total + sign * item.amount, sum),
        told.reduce((sum, notice) => sum + notice.amount, 0),
    );
    const last = [
        ...payments.map(({ transaction }) => transaction.timestamp),
        ...told.map((notice) => notice.paidAt),
    ]
        .sort()
        .at(-1);
    const status = statusOf(debt.status, debt.amount, paidAmount);
    const refreshed: Debt = {
        ...debt,
        paidAmount,
        paidBaseAmount: paidAmount * debt.exchangeRate,
        status,
        paidAt: status === "PAID" ? (last ?? null) : null,
    };

    // Only a real change is stamped, so recomputing never wins a conflict
    // on its own.
    if (
        refreshed.paidAmount !== debt.paidAmount ||
        refreshed.status !== debt.status ||
        refreshed.paidAt !== debt.paidAt
    ) {
        refreshed.updatedAt = timestamp;
        await db.debts.put(refreshed);
    }
    return refreshed;
}

/**
 * The status that what was paid gives a debt. Cancelling is the user's call,
 * and nothing paid undoes it.
 */
export function statusOf(current: DebtStatus, amount: number, paidAmount: number): DebtStatus {
    if (current === "CANCELLED") return "CANCELLED";
    if (paidAmount >= amount - EPSILON) return "PAID";
    if (paidAmount > EPSILON) return "PARTIALLY_PAID";
    return "OPEN";
}

/**
 * Cancels a debt that is still owed (RF9): it stops weighing on any budget,
 * and stays in the history as cancelled. A debt owed to the user gives its
 * whole item back to the category, except what was already collected, which
 * stays outside the budget with its payments (decision 50).
 */
export async function cancelDebt(id: string): Promise<Debt> {
    return db.transaction("rw", db.debts, async () => {
        const current = await requireDebt(id);
        if (isMirror(current)) throw new Error(MIRROR_LOCKED);
        if (current.status === "CANCELLED") return current;
        if (current.status === "PAID") throw new Error("La deuda ya está pagada");

        const cancelled = withTerms(current, {
            ...current,
            status: "CANCELLED",
            updatedAt: now(),
        });
        await db.debts.put(cancelled);
        return cancelled;
    });
}

/**
 * Deletes a debt (RF9). Its payments are kept: the money did move, and they
 * keep counting where they did. `deletedAt` is the tombstone that carries the
 * deletion to other devices (RF12); for the budget it weighs like a cancelled
 * one (decision 50).
 */
export async function deleteDebt(id: string): Promise<void> {
    await db.transaction("rw", db.debts, async () => {
        const current = await requireDebt(id);
        if (isMirror(current)) throw new Error(MIRROR_LOCKED);
        const timestamp = now();
        await db.debts.put(
            withTerms(current, { ...current, deletedAt: timestamp, updatedAt: timestamp }),
        );
    });
}

/**
 * Turns what was paid beyond a debt into a debt the other way around, linked
 * to it (decision 7). It is always the user's explicit choice: an edit never
 * creates a debt by itself, and an overpaid debt never adds budget.
 */
export async function createInverseDebt(id: string): Promise<Debt> {
    return db.transaction("rw", [db.debts, db.users], async () => {
        const current = await requireDebt(id);
        const surplus = current.paidAmount - current.amount;
        if (surplus <= EPSILON) throw new Error("La deuda no está pagada en exceso");
        if ((await inverseOf(id)) !== undefined) {
            throw new Error("Ya generaste la deuda inversa de esta deuda");
        }

        const timestamp = now();
        const user = await db.users.get(current.userId);
        // Whoever generates it creates it, also on a mirror (MODEL.md § Debt),
        // and the cloud shares it again like any new debt. It arises today.
        const inverse: Debt = {
            ...current,
            id: newId(),
            createdByUserId: current.userId,
            sharedId: null,
            termsAt: null,
            decisionAt: null,
            lines: [],
            direction: current.direction === "PAYABLE" ? "RECEIVABLE" : "PAYABLE",
            name: `${current.name} (excedente)`,
            amount: surplus,
            baseAmount: surplus * current.exchangeRate,
            paidAmount: 0,
            paidBaseAmount: 0,
            status: "OPEN",
            approvalStatus: "AUTO",
            date: timestampToDay(timestamp, user?.timezone ?? "UTC"),
            dueDate: null,
            paidAt: null,
            originId: null,
            originDebtId: id,
            createdAt: timestamp,
            updatedAt: timestamp,
            deletedAt: null,
        };
        await db.debts.add(inverse);
        return inverse;
    });
}

/**
 * The live debt generated from a debt's overpayment, if there is one.
 */
async function inverseOf(id: string): Promise<Debt | undefined> {
    const inverses = await db.debts.where("originDebtId").equals(id).toArray();
    return inverses.find((debt) => !debt.deletedAt);
}

/**
 * Checks the breakdown of a transaction that pays a debt (RF9): paid in the
 * debt's own currency until RF11, and moving money the way the debt goes. A
 * new payment also needs a live debt still owed, with a person. `previous` is
 * the debt the transaction already paid: editing that payment stays possible
 * once the debt is paid, cancelled or deleted, since the money did move. Runs
 * inside the caller's transaction.
 */
export async function checkPayment(
    debtId: string,
    items: Pick<TransactionItem, "currency" | "amount">[],
    previous: string | null,
): Promise<void> {
    const debt = debtId === previous ? await db.debts.get(debtId) : await requireDebt(debtId);
    if (!debt) throw new Error(`No existe la deuda ${debtId}`);
    if (debtId !== previous) {
        if (debt.status === "CANCELLED") throw new Error("La deuda está anulada");
        if (debt.status === "PAID") throw new Error("La deuda ya está pagada");
        if (debt.contactId === null) {
            throw new Error("La deuda no tiene persona: asígnale una antes de pagarla");
        }
        const blocked = paymentBlock(debt);
        if (blocked === "REJECTED") throw new Error("La deuda está rechazada");
        if (blocked === "UNANSWERED") throw new Error("Acepta la deuda antes de registrarle pagos");
    }
    if (items.some((item) => item.currency !== debt.currency)) {
        throw new Error(`El pago de esta deuda va en ${debt.currency}`);
    }
    const sign = debt.direction === "PAYABLE" ? -1 : 1;
    if (items.reduce((sum, item) => sum + sign * item.amount, 0) <= 0) {
        throw new Error(
            debt.direction === "PAYABLE"
                ? "El pago de una deuda en contra sale de la cuenta"
                : "El cobro de una deuda a favor entra a la cuenta",
        );
    }
}

/**
 * Replaces the parts of an item adjudicated to other people (RF4) with the
 * ones given, each a debt owed to the user born from the item. A person who
 * stays keeps the same debt, with its payments; one who leaves has theirs
 * deleted, payments kept. A new debt takes the item's category, currency and
 * rate, and the share's due date or else `dueDate`; an existing one follows
 * the item's category only if it still had the item's previous one, since the
 * user may have changed it, and takes the share's due date when it says one.
 * Every one is dated `day`, that of the item's transaction (decision 141).
 *
 * Only an expense that leaves the account is shared, and its parts cannot
 * add up to more than it. Runs inside the caller's transaction, which must
 * include the debts, the people and the categories.
 */
export async function writeItemShares(
    item: TransactionItem,
    previousTypeId: string | null,
    shares: ShareInput[],
    name: string,
    day: string,
    dueDate: string | null,
    timestamp: string,
): Promise<void> {
    const existing = await liveDebtsOfItem(item.id);

    // What can be shared, and how much.
    if (shares.length > 0) {
        const type = await db.transactionTypes.get(item.typeId);
        if (type?.kind !== "EXPENSE" || item.amount >= 0) {
            throw new Error("Solo se reparte un gasto que sale de la cuenta");
        }
    }
    if (new Set(shares.map((share) => share.contactId)).size < shares.length) {
        throw new Error("Cada persona va una sola vez por ítem");
    }
    const shared = shares.reduce((sum, share) => sum + share.amount, 0);
    if (shared > Math.abs(item.amount) + EPSILON) {
        throw new Error("Lo adjudicado no puede pasar del monto del ítem");
    }

    const writes: Debt[] = [];
    for (const share of shares) {
        if (!Number.isFinite(share.amount) || share.amount <= 0) {
            throw new Error("La parte de cada persona tiene que ser mayor que cero");
        }
        const current = existing.find((debt) => debt.id === share.id);
        if (share.id !== undefined && !current) {
            throw new Error("La deuda no pertenece a este ítem");
        }
        await checkContact(item.userId, share.contactId, current?.contactId ?? null);
        if (
            share.dueDate !== undefined &&
            share.dueDate !== null &&
            !/^\d{4}-\d{2}-\d{2}$/.test(share.dueDate)
        ) {
            throw new Error("La fecha límite no es válida");
        }

        if (current) {
            if (current.currency !== item.currency && current.paidAmount > 0) {
                throw new Error("Una deuda con pagos no puede cambiar de moneda");
            }
            writes.push({
                ...current,
                contactId: share.contactId,
                typeId: current.typeId === previousTypeId ? item.typeId : current.typeId,
                currency: item.currency,
                exchangeRate: item.exchangeRate,
                amount: share.amount,
                baseAmount: share.amount * item.exchangeRate,
                date: day,
                dueDate: share.dueDate === undefined ? current.dueDate : share.dueDate,
                updatedAt: timestamp,
            });
        } else {
            writes.push({
                id: newId(),
                userId: item.userId,
                createdByUserId: item.userId,
                contactId: share.contactId,
                sharedId: null,
                direction: "RECEIVABLE",
                typeId: item.typeId,
                name,
                currency: item.currency,
                amount: share.amount,
                paidAmount: 0,
                exchangeRate: item.exchangeRate,
                baseAmount: share.amount * item.exchangeRate,
                paidBaseAmount: 0,
                status: "OPEN",
                approvalStatus: "AUTO",
                date: day,
                dueDate: share.dueDate === undefined ? dueDate : share.dueDate,
                paidAt: null,
                originId: item.id,
                originDebtId: null,
                lines: [],
                createdAt: timestamp,
                updatedAt: timestamp,
                deletedAt: null,
            });
        }
    }

    // Who left, deleted with their payments kept.
    for (const debt of existing) {
        if (shares.some((share) => share.id === debt.id)) continue;
        writes.push({ ...debt, deletedAt: timestamp, updatedAt: timestamp });
    }

    await db.debts.bulkPut(writes);
    for (const debt of writes) {
        if (!debt.deletedAt) await refreshPaid(debt.id, timestamp);
    }
}

/**
 * Deletes the debts adjudicated from items that are going away with their
 * transaction, or dropped from its breakdown (RF4). Their payments are kept.
 * Runs inside the caller's transaction.
 */
export async function dropItemDebts(itemIds: string[], timestamp: string): Promise<void> {
    if (itemIds.length === 0) return;
    const debts = await db.debts.where("originId").anyOf(itemIds).toArray();
    await db.debts.bulkPut(
        debts
            .filter((debt) => !debt.deletedAt)
            .map((debt) => ({ ...debt, deletedAt: timestamp, updatedAt: timestamp })),
    );
}

/**
 * Dates the live debts adjudicated from these items on their transaction's
 * new day (decision 141), those whose parts the edit did not rewrite
 * included. Runs inside the caller's transaction.
 */
export async function redateItemDebts(
    itemIds: string[],
    day: string,
    timestamp: string,
): Promise<void> {
    if (itemIds.length === 0) return;
    const debts = await db.debts.where("originId").anyOf(itemIds).toArray();
    await db.debts.bulkPut(
        debts
            .filter((debt) => !debt.deletedAt && debt.date !== day)
            .map((debt) => withTerms(debt, { ...debt, date: day, updatedAt: timestamp })),
    );
}

/**
 * How many live debts were adjudicated from a transaction's items, which
 * deleting it takes along.
 */
export async function countDebtsOfTransaction(transactionId: string): Promise<number> {
    const items = await db.transactionItems.where("transactionId").equals(transactionId).toArray();
    const debts = await db.debts
        .where("originId")
        .anyOf(items.map((item) => item.id))
        .toArray();
    return debts.filter((debt) => !debt.deletedAt).length;
}

/**
 * How many live debts use any of these categories. It is what purging a
 * category reassigns, and what keeps it from stopping being an expense.
 */
export async function countDebtsOfTypes(typeIds: string[]): Promise<number> {
    const debts = await db.debts.where("typeId").anyOf(typeIds).toArray();
    return debts.filter((debt) => !debt.deletedAt).length;
}

/**
 * Moves every debt of a category to another one: to the wildcard when it is
 * purged, or to a leaf's first child when it gets one, like its items
 * (decisions 13 and 31). Deleted ones move too, so nothing is left pointing
 * at a purged category. Runs inside the caller's transaction.
 */
export async function retypeDebts(
    fromTypeId: string,
    toTypeId: string,
    timestamp: string,
): Promise<void> {
    const debts = await db.debts.where("typeId").equals(fromTypeId).toArray();
    await db.debts.bulkPut(
        debts.map((debt) => ({ ...debt, typeId: toTypeId, updatedAt: timestamp })),
    );
}

/**
 * Whether a debt is still owed: live, and neither paid nor cancelled.
 */
export function isOpen(debt: Pick<Debt, "status" | "deletedAt">): boolean {
    return !debt.deletedAt && (debt.status === "OPEN" || debt.status === "PARTIALLY_PAID");
}

/**
 * A person's debts, deleted ones aside: the open ones, which keep the person
 * from being purged, and the settled ones, which are left without them.
 */
export async function debtsOfContact(
    contactId: string,
): Promise<{ open: number; settled: number }> {
    const debts = await db.debts.where("contactId").equals(contactId).toArray();
    const live = debts.filter((debt) => !debt.deletedAt);
    const open = live.filter(isOpen).length;
    return { open, settled: live.length - open };
}

/**
 * Leaves a purged person's debts without them (MODEL.md § Contact). The
 * caller already checked none is open. Deleted ones too, so nothing is left
 * pointing at the purged person. Runs inside the caller's transaction.
 */
export async function detachContact(contactId: string, timestamp: string): Promise<void> {
    const debts = await db.debts.where("contactId").equals(contactId).toArray();
    await db.debts.bulkPut(
        debts.map((debt) => ({ ...debt, contactId: null, updatedAt: timestamp })),
    );
}
