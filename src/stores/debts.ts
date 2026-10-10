import { create } from "zustand";
import * as repository from "../repositories/debts";
import type { DebtInput } from "../repositories/debts";
import { createTransaction } from "../repositories/transactions";
import type { TransactionInput, TransactionWithItems } from "../repositories/transactions";
import type { Debt } from "../types";
import { useSession } from "./session";

/**
 * The user's debts with the people of their circle (RF9), and the actions
 * that change them. Paying one registers a transaction that points to it.
 *
 * They live only on this device until RF12 brings the sync queue: the table
 * and its RLS already exist in Supabase, but nothing uploads to it yet.
 */
interface DebtsState {
    /** `loading` while the list is being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Whose lists these are: a load for someone else empties them first. */
    userId: string | null;
    /** Deleted ones included, since payments still point to them; screens filter on `deletedAt`. */
    debts: Debt[];

    load: () => Promise<void>;
    create: (input: DebtInput) => Promise<Debt>;
    update: (id: string, input: DebtInput) => Promise<void>;
    cancel: (id: string) => Promise<void>;
    remove: (id: string) => Promise<void>;
    createInverse: (id: string) => Promise<Debt>;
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
        set({ debts: await repository.listDebts(currentUserId()), status: "ready" });
    }

    return {
        status: "idle",
        userId: null,
        debts: [],

        async load() {
            // Emptied only for another user: after signing out and in, the
            // previous user's list must not flash on screen. For the same user
            // it reloads in place, since unmounting the screen would reset a
            // form being typed into.
            const userId = currentUserId();
            if (get().userId !== userId) {
                set({ status: "loading", userId, debts: [] });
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

        async pay(id, input) {
            const transaction = await createTransaction(currentUserId(), input, {
                paidDebtId: id,
            });
            await refresh();
            return transaction;
        },
    };
});
