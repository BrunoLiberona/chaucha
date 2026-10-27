import { db } from "../lib/db";
import { currencyLock, isCreditType } from "../lib/accounts";
import { newId, now } from "../lib/id";
import { purgeInstallmentsOf } from "./installments";
import { pauseRecurringOfAccount } from "./recurring";
import { pauseSavingsOfAccount } from "./savings";
import { purgeStatementsOf } from "./statements";
import { detachAccount } from "./transactions";
import { detachAccountFromTransfers } from "./transfers";
import type { Account, Entity } from "../types";

/**
 * Everything about an account the user decides; the rest is bookkeeping.
 */
export type AccountInput = Omit<Account, keyof Entity | "userId">;

/**
 * Every account of the user, deleted ones included: the transaction history
 * keeps showing their names (RF2). Whoever needs only the active ones filters on
 * `deletedAt`. Oldest first, so the list does not reshuffle on every edit.
 */
export async function listAccounts(userId: string): Promise<Account[]> {
    const accounts = await db.accounts.where("userId").equals(userId).toArray();
    return accounts.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/**
 * Registers an account.
 */
export async function createAccount(userId: string, input: AccountInput): Promise<Account> {
    const id = newId();
    await checkPaymentAccount(userId, id, input.paymentAccountId, null);
    await checkSetAsideAccount(userId, id, input, null);

    const timestamp = now();
    const account: Account = {
        ...input,
        id,
        userId,
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
    };
    await db.accounts.add(account);
    return account;
}

/**
 * The paying account of a card is where its statements are paid from (RF5),
 * so it has to be another debit account of the same user.
 *
 * It must also be active, unless it is the one the card already had: deleting
 * the paying account keeps the reference, and editing anything else on the card
 * must not fail because of it.
 */
async function checkPaymentAccount(
    userId: string,
    cardId: string,
    paymentAccountId: string | null,
    previous: string | null,
): Promise<void> {
    if (paymentAccountId === null) return;
    if (paymentAccountId === cardId) throw new Error("Una tarjeta no puede pagarse a sí misma");

    const payer = await db.accounts.get(paymentAccountId);
    if (payer?.userId !== userId) throw new Error("La cuenta de pago no existe");
    if (isCreditType(payer.type)) {
        throw new Error("La cuenta de pago tiene que ser una cuenta de débito");
    }
    if (payer.deletedAt && paymentAccountId !== previous) {
        throw new Error("La cuenta de pago está eliminada");
    }
}

/**
 * The set-aside account of a card is where the user sets aside, week by week,
 * what the card spends (decision 126): another debit account of the same user,
 * in the card's currency, so each week's set-aside compares with its spending.
 * Like the paying account, a deleted one stays valid if the card already had it.
 */
async function checkSetAsideAccount(
    userId: string,
    cardId: string,
    input: Pick<AccountInput, "setAsideAccountId" | "currency">,
    previous: string | null,
): Promise<void> {
    const { setAsideAccountId } = input;
    if (setAsideAccountId === null) return;
    if (setAsideAccountId === cardId) {
        throw new Error("La cuenta de apartado tiene que ser otra cuenta");
    }

    const keeper = await db.accounts.get(setAsideAccountId);
    if (keeper?.userId !== userId) throw new Error("La cuenta de apartado no existe");
    if (isCreditType(keeper.type)) {
        throw new Error("La cuenta de apartado tiene que ser una cuenta de débito");
    }
    if (keeper.currency !== input.currency) {
        throw new Error("La cuenta de apartado tiene que estar en la moneda de la tarjeta");
    }
    if (keeper.deletedAt && setAsideAccountId !== previous) {
        throw new Error("La cuenta de apartado está eliminada");
    }
}

/**
 * Replaces what the user decides about an account and refreshes `updatedAt`,
 * which is what orders conflict resolution.
 */
export async function updateAccount(id: string, input: AccountInput): Promise<Account> {
    const current = await requireAccount(id);
    if (current.deletedAt) throw new Error("La cuenta está eliminada: restáurala para editarla");

    await checkPaymentAccount(current.userId, id, input.paymentAccountId, current.paymentAccountId);
    await checkSetAsideAccount(current.userId, id, input, current.setAsideAccountId);

    // A card that pays from this account, or sets money aside in it, would end
    // up doing it in a credit one.
    if (isCreditType(input.type) && !isCreditType(current.type)) {
        const cards = await db.accounts.where("paymentAccountId").equals(id).toArray();
        if (cards.length > 0) {
            const names = cards.map((card) => card.name).join(", ");
            throw new Error(
                `No puede pasar a ser de crédito: paga ${names}. Cambia primero su cuenta de pago.`,
            );
        }
        const keeping = await db.accounts.where("setAsideAccountId").equals(id).toArray();
        if (keeping.length > 0) {
            const names = keeping.map((card) => card.name).join(", ");
            throw new Error(
                `No puede pasar a ser de crédito: aparta para ${names}. Cambia primero su cuenta de apartado.`,
            );
        }
    }

    // The cards setting money aside in it compare in its currency.
    if (input.currency !== current.currency) {
        const keeping = (await db.accounts.where("setAsideAccountId").equals(id).toArray()).filter(
            (card) => card.currency !== input.currency,
        );
        if (keeping.length > 0) {
            const names = keeping.map((card) => card.name).join(", ");
            throw new Error(`Aparta para ${names}: su moneda ya no se puede cambiar`);
        }
    }

    // The purchases in installments on a card need it to stay a card with a
    // closing day, whose statements bill their cuotas (RF13).
    const purchases = (
        await db.installmentPurchases.where("accountId").equals(id).toArray()
    ).filter((purchase) => !purchase.deletedAt);
    if (
        purchases.length > 0 &&
        (input.type !== "CREDIT_CARD" || input.statementClosingDay === null)
    ) {
        throw new Error("Tiene compras en cuotas: sigue siendo una tarjeta con día de facturación");
    }

    // What is already recorded on it is in its currency.
    if (input.currency !== current.currency) {
        if (purchases.length > 0)
            throw new Error("Tiene compras en cuotas: su moneda ya no se puede cambiar");
        const lock = currencyLock(
            id,
            await db.transactions.where("accountId").equals(id).toArray(),
            await db.recurringTransactions.where("accountId").equals(id).toArray(),
            await db.savingSchedules.where("accountId").equals(id).toArray(),
        );
        if (lock) throw new Error(`${lock}: su moneda ya no se puede cambiar`);
    }

    const updated: Account = { ...current, ...input, updatedAt: now() };
    await db.accounts.put(updated);
    return updated;
}

/**
 * Looks an account up, failing when it does not exist.
 */
async function requireAccount(id: string): Promise<Account> {
    const account = await db.accounts.get(id);
    if (!account) throw new Error(`No existe la cuenta ${id}`);
    return account;
}

/**
 * Logical deletion (decision 6): the account leaves pickers, balances and
 * totals, but every reference to it stays, so its name remains visible in the
 * history.
 *
 * The recurrences and savings on it are paused, and need another account
 * before they resume (RF2, RF7, RF10). A card's statements stay, hidden with
 * it, so restoring it brings them back as they were; only purging removes
 * them.
 */
export async function deleteAccount(id: string): Promise<Account> {
    const tables = [
        db.accounts,
        db.recurringTransactions,
        db.savingSchedules,
        db.scheduledOccurrences,
        db.users,
    ];
    return db.transaction("rw", tables, async () => {
        const current = await requireAccount(id);
        if (current.deletedAt) return current;

        const timestamp = now();
        const deleted: Account = { ...current, deletedAt: timestamp, updatedAt: timestamp };
        await db.accounts.put(deleted);
        await pauseRecurringOfAccount(id, timestamp, false);
        await pauseSavingsOfAccount(id, timestamp, false);
        return deleted;
    });
}

/**
 * Undoes a logical deletion.
 */
export async function restoreAccount(id: string): Promise<Account> {
    const current = await requireAccount(id);
    const restored: Account = { ...current, deletedAt: null, updatedAt: now() };
    await db.accounts.put(restored);
    return restored;
}

/**
 * Physical deletion of an account already deleted logically. What pointed at
 * it is set to null rather than deleted (MODEL.md § Borrado lógico y purgado):
 * the cards paying from it or setting money aside in it, its transactions, which keep counting in their
 * month's budget, its transfers, which keep both legs (RF5), and its
 * recurrences and savings, which stay paused until they get another one (RF7,
 * RF10). A card's statements go for good, and its transactions and the
 * transfers that paid them are left without (RF2), and so do its purchases in
 * installments with all their cuotas (decision 106).
 *
 * Requiring the logical deletion first is what makes it a two-step decision,
 * since this one cannot be undone.
 */
export async function purgeAccount(id: string): Promise<void> {
    const current = await requireAccount(id);
    if (!current.deletedAt) throw new Error("Solo se puede purgar una cuenta ya eliminada");

    const tables = [
        db.accounts,
        db.transactions,
        db.transfers,
        db.recurringTransactions,
        db.savingSchedules,
        db.scheduledOccurrences,
        db.users,
        db.creditStatements,
        db.installmentPurchases,
        db.recurringSplits,
    ];
    await db.transaction("rw", tables, async () => {
        // Each card that loses its paying or set-aside account is an edit of
        // that card.
        const timestamp = now();
        const cards = await db.accounts.where("paymentAccountId").equals(id).toArray();
        await db.accounts.bulkPut(
            cards.map((card) => ({ ...card, paymentAccountId: null, updatedAt: timestamp })),
        );
        const keeping = await db.accounts.where("setAsideAccountId").equals(id).toArray();
        await db.accounts.bulkPut(
            keeping.map((card) => ({ ...card, setAsideAccountId: null, updatedAt: timestamp })),
        );

        await detachAccount(id, timestamp);
        await detachAccountFromTransfers(id, timestamp);
        await pauseRecurringOfAccount(id, timestamp, true);
        await pauseSavingsOfAccount(id, timestamp, true);
        await purgeStatementsOf(id);
        await purgeInstallmentsOf(id);
        await db.accounts.delete(id);
    });
}
