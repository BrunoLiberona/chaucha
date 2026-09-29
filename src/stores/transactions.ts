import { create } from "zustand";
import * as repository from "../repositories/transactions";
import type { TransactionInput, TransactionWithItems } from "../repositories/transactions";
import { useSession } from "./session";

/**
 * The user's transactions with their breakdown (RF4), and the actions that
 * change them.
 *
 * They live only on this device until RF12 brings the sync queue: the tables
 * and their RLS already exist in Supabase, but nothing uploads to them yet.
 */
interface TransactionsState {
    /** `loading` while the list is being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Live transactions only, newest first. */
    transactions: TransactionWithItems[];

    load: () => Promise<void>;
    create: (input: TransactionInput) => Promise<TransactionWithItems>;
    update: (id: string, input: TransactionInput) => Promise<void>;
    remove: (id: string) => Promise<void>;
}

export const useTransactions = create<TransactionsState>((set) => {
    /**
     * The owner of every transaction read or written: the device's user.
     */
    function currentUserId(): string {
        const user = useSession.getState().user;
        if (!user) throw new Error("No hay usuario activo");
        return user.id;
    }

    /**
     * Rereads the list after a write, which keeps the order by date without
     * having to place the row that changed.
     */
    async function refresh(): Promise<void> {
        set({
            transactions: await repository.listTransactions(currentUserId()),
            status: "ready",
        });
    }

    return {
        status: "idle",
        transactions: [],

        async load() {
            // Emptied first: after signing out and in, the previous user's list
            // must not flash on screen while the new one loads.
            set({ status: "loading", transactions: [] });
            await refresh();
        },

        async create(input) {
            const transaction = await repository.createTransaction(currentUserId(), input);
            await refresh();
            return transaction;
        },

        async update(id, input) {
            await repository.updateTransaction(id, input);
            await refresh();
        },

        async remove(id) {
            await repository.deleteTransaction(id);
            await refresh();
        },
    };
});
