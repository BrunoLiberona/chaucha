import { create } from "zustand";
import * as repository from "../repositories/contacts";
import type { ContactInput, ContactPurgePreview } from "../repositories/contacts";
import type { Contact } from "../types";
import { useSession } from "./session";

/**
 * The people of the user's circle (RF8), and the actions that change them.
 *
 * They live only on this device until RF12 brings the sync queue: the table
 * and its RLS already exist in Supabase, but nothing uploads to it yet.
 */
interface ContactsState {
    /** `loading` while the list is being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Whose lists these are: a load for someone else empties them first. */
    userId: string | null;
    /** Deleted people included; the screens filter on `deletedAt`. */
    contacts: Contact[];

    load: () => Promise<void>;
    create: (input: ContactInput) => Promise<Contact>;
    update: (id: string, input: ContactInput) => Promise<void>;
    remove: (id: string) => Promise<void>;
    restore: (id: string) => Promise<void>;
    /** Live splits the person has, which deleting warns about. */
    countSplits: (id: string) => Promise<number>;
    purgePreview: (id: string) => Promise<ContactPurgePreview>;
    purge: (id: string) => Promise<void>;
}

export const useContacts = create<ContactsState>((set, get) => {
    /**
     * The owner of every person read or written: the device's user.
     */
    function currentUserId(): string {
        const user = useSession.getState().user;
        if (!user) throw new Error("No hay usuario activo");
        return user.id;
    }

    /**
     * Rereads the list after a write, which keeps it in alphabetical order
     * without having to place the row that changed.
     */
    async function refresh(): Promise<void> {
        set({ contacts: await repository.listContacts(currentUserId()), status: "ready" });
    }

    return {
        status: "idle",
        userId: null,
        contacts: [],

        async load() {
            // Emptied only for another user: after signing out and in, the
            // previous user's list must not flash on screen. For the same user
            // it reloads in place, since unmounting the screen would reset a
            // form being typed into.
            const userId = currentUserId();
            if (get().userId !== userId) {
                set({ status: "loading", userId, contacts: [] });
            }
            await refresh();
        },

        async create(input) {
            const contact = await repository.createContact(currentUserId(), input);
            await refresh();
            return contact;
        },

        async update(id, input) {
            await repository.updateContact(id, input);
            await refresh();
        },

        async remove(id) {
            await repository.deleteContact(id);
            await refresh();
        },

        async restore(id) {
            await repository.restoreContact(id);
            await refresh();
        },

        countSplits(id) {
            return repository.countSplitsOf(id);
        },

        purgePreview(id) {
            return repository.contactPurgePreview(id);
        },

        async purge(id) {
            await repository.purgeContact(id);
            await refresh();
        },
    };
});
