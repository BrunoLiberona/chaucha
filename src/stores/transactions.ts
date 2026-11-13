import { create } from "zustand";
import { newestRead } from "../lib/reads";
import * as repository from "../repositories/transactions";
import type { TransactionInput, TransactionWithItems } from "../repositories/transactions";
import * as transfers from "../repositories/transfers";
import type { TransferInput } from "../repositories/transfers";
import type { Transfer } from "../types";
import { useSession } from "./session";

/**
 * The user's transactions with their breakdown (RF4), and the actions that
 * change them. Transfers live here too (RF5): they are read as their two legs,
 * which are transactions, and writing one changes the list.
 *
 * They live only on this device until RF12 brings the sync queue: the tables
 * and their RLS already exist in Supabase, but nothing uploads to them yet.
 */
interface TransactionsState {
    /** `loading` while the list is being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Whose lists these are: a load for someone else empties them first. */
    userId: string | null;
    /** Live transactions only, newest first, transfer legs included. */
    transactions: TransactionWithItems[];

    load: () => Promise<void>;
    create: (input: TransactionInput) => Promise<TransactionWithItems>;
    update: (id: string, input: TransactionInput) => Promise<void>;
    remove: (id: string) => Promise<void>;
    createTransfer: (input: TransferInput) => Promise<Transfer>;
    updateTransfer: (id: string, input: TransferInput) => Promise<void>;
    removeTransfer: (id: string) => Promise<void>;
}

export const useTransactions = create<TransactionsState>((set, get) => {
    /**
     * The owner of every transaction read or written: the device's user.
     */
    function currentUserId(): string {
        const user = useSession.getState().user;
        if (!user) throw new Error("No hay usuario activo");
        return user.id;
    }

    const newest = newestRead();

    /**
     * Rereads the list after a write, which keeps the order by date without
     * having to place the row that changed.
     */
    async function refresh(): Promise<void> {
        const transactions = await newest(() => repository.listTransactions(currentUserId()));
        if (transactions) set({ transactions, status: "ready" });
    }

    return {
        status: "idle",
        userId: null,
        transactions: [],

        async load() {
            // Emptied only for another user: after signing out and in, the
            // previous user's list must not flash on screen. For the same user
            // it reloads in place, since unmounting the screen would reset a
            // form being typed into.
            const userId = currentUserId();
            if (get().userId !== userId) {
                set({ status: "loading", userId, transactions: [] });
            }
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

        async createTransfer(input) {
            const transfer = await transfers.createTransfer(currentUserId(), input);
            await refresh();
            return transfer;
        },

        async updateTransfer(id, input) {
            await transfers.updateTransfer(id, input);
            await refresh();
        },

        async removeTransfer(id) {
            await transfers.deleteTransfer(id);
            await refresh();
        },
    };
});
