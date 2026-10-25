import { create } from "zustand";
import * as repository from "../repositories/debts";
import type { DebtInput } from "../repositories/debts";
import { listPaymentNotices, recordPaymentNotice } from "../repositories/paymentNotices";
import { createTransaction } from "../repositories/transactions";
import type { TransactionInput, TransactionWithItems } from "../repositories/transactions";
import { shareDebt } from "../services/connections";
import type { Debt, DebtPaymentNotice } from "../types";
import { useSession } from "./session";

/**
 * The user's debts with the people of their circle (RF9), and the actions
 * that change them. Paying one registers a transaction that points to it.
 *
 * A debt with a linked person is shared (RF12b): the other side answers it,
 * and one from before the connection is shared on request, in the cloud.
 */
interface DebtsState {
    /** `loading` while the list is being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Whose lists these are: a load for someone else empties them first. */
    userId: string | null;
    /** Deleted ones included, since payments still point to them; screens filter on `deletedAt`. */
    debts: Debt[];
    /** What the other side of a shared debt paid, removed notices included. */
    notices: DebtPaymentNotice[];

    load: () => Promise<void>;
    create: (input: DebtInput) => Promise<Debt>;
    update: (id: string, input: DebtInput) => Promise<void>;
    cancel: (id: string) => Promise<void>;
    remove: (id: string) => Promise<void>;
    createInverse: (id: string) => Promise<Debt>;
    /** Accepts or rejects a debt the other side adjudicated, with the user's rate. */
    answer: (id: string, answer: "ACCEPTED" | "REJECTED", exchangeRate: number) => Promise<void>;
    /** Moves a debt to another category of the user's, also a mirror. */
    setType: (id: string, typeId: string) => Promise<void>;
    /** Shares a debt from before its person was linked; the mirror comes with the next pull. */
    share: (id: string) => Promise<void>;
    /** Records a payment the other side registered in one of the user's accounts. */
    recordNotice: (id: string, accountId: string) => Promise<void>;
    pay: (id: string, input: TransactionInput) => Promise<TransactionWithItems>;
}

export const useDebts = create<DebtsState>((set, get) => {
    /**
     * The owner of every debt read or written: the device's user.
     */
    function currentUserId(): string {
        const user = useSession.getState().user;
        if (!user) throw new Error("No hay usuario activo");
        return user.id;
    }

    /**
     * Rereads the list after a write: a payment changes what was paid and
     * the status, and an inverse debt adds a row.
     */
    async function refresh(): Promise<void> {
        const userId = currentUserId();
        set({
            debts: await repository.listDebts(userId),
            notices: await listPaymentNotices(userId),
            status: "ready",
        });
    }

    return {
        status: "idle",
        userId: null,
        debts: [],
        notices: [],

        async load() {
            // Emptied only for another user: after signing out and in, the
            // previous user's list must not flash on screen. For the same user
            // it reloads in place, since unmounting the screen would reset a
            // form being typed into.
            const userId = currentUserId();
            if (get().userId !== userId) {
                set({ status: "loading", userId, debts: [], notices: [] });
            }
            await refresh();
        },

        async create(input) {
            const debt = await repository.createDebt(currentUserId(), input);
            await refresh();
            return debt;
        },

        async update(id, input) {
            await repository.updateDebt(id, input);
            await refresh();
        },

        async cancel(id) {
            await repository.cancelDebt(id);
            await refresh();
        },

        async remove(id) {
            await repository.deleteDebt(id);
            await refresh();
        },

        async createInverse(id) {
            const inverse = await repository.createInverseDebt(id);
            await refresh();
            return inverse;
        },

        async answer(id, answer, exchangeRate) {
            await repository.answerDebt(id, answer, exchangeRate);
            await refresh();
        },

        async setType(id, typeId) {
            await repository.setDebtType(id, typeId);
            await refresh();
        },

        async share(id) {
            await shareDebt(id);
        },

        async recordNotice(id, accountId) {
            await recordPaymentNotice(id, accountId);
            await refresh();
        },

        async pay(id, input) {
            const transaction = await createTransaction(currentUserId(), input, {
                paidDebtId: id,
            });
            await refresh();
            return transaction;
        },
    };
});
