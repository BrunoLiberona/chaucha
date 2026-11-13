import { create } from "zustand";
import { newestRead } from "../lib/reads";
import * as repository from "../repositories/accounts";
import type { AccountInput } from "../repositories/accounts";
import type { Account } from "../types";
import { useSession } from "./session";

/**
 * The user's bank accounts (RF2) and the actions that change them.
 *
 * They live only on this device until RF12 brings the sync queue: the table and
 * its RLS already exist in Supabase, but nothing uploads to it yet.
 */
interface AccountsState {
    /** `loading` while the list is being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Whose lists these are: a load for someone else empties them first. */
    userId: string | null;
    /** Deleted accounts included; the screens filter on `deletedAt`. */
    accounts: Account[];

    load: () => Promise<void>;
    create: (input: AccountInput) => Promise<Account>;
    update: (id: string, input: AccountInput) => Promise<void>;
    remove: (id: string) => Promise<void>;
    restore: (id: string) => Promise<void>;
    purge: (id: string) => Promise<void>;
}

export const useAccounts = create<AccountsState>((set, get) => {
    /**
     * The owner of every account read or written: the device's user.
     */
    function currentUserId(): string {
        const user = useSession.getState().user;
        if (!user) throw new Error("No hay usuario activo");
        return user.id;
    }

    const newest = newestRead();

    /**
     * Rereads the list after a write. Purging also edits other accounts, so
     * patching the one that changed would miss those.
     */
    async function refresh(): Promise<void> {
        const accounts = await newest(() => repository.listAccounts(currentUserId()));
        if (accounts) set({ accounts, status: "ready" });
    }

    return {
        status: "idle",
        userId: null,
        accounts: [],

        async load() {
            // Emptied only for another user: after signing out and in, the
            // previous user's list must not flash on screen. For the same user
            // it reloads in place, since unmounting the screen would reset a
            // form being typed into.
            const userId = currentUserId();
            if (get().userId !== userId) {
                set({ status: "loading", userId, accounts: [] });
            }
            await refresh();
        },

        async create(input) {
            const account = await repository.createAccount(currentUserId(), input);
            await refresh();
            return account;
        },

        async update(id, input) {
            await repository.updateAccount(id, input);
            await refresh();
        },

        async remove(id) {
            await repository.deleteAccount(id);
            await refresh();
        },

        async restore(id) {
            await repository.restoreAccount(id);
            await refresh();
        },

        async purge(id) {
            await repository.purgeAccount(id);
            await refresh();
        },
    };
});
