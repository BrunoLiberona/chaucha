import { create } from "zustand";
import { newestRead } from "../lib/reads";
import * as repository from "../repositories/contacts";
import type { ContactInput, ContactPurgePreview } from "../repositories/contacts";
import * as connections from "../services/connections";
import type { Contact, DebtPermission } from "../types";
import { useSession } from "./session";

/**
 * The people of the user's circle (RF8), the actions that change them, and
 * their connections to accounts of the App (RF12b), which go to the cloud
 * right away and come back down with the next pull.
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
    /** What the person may do to the user once linked. */
    setPermission: (id: string, permission: DebtPermission) => Promise<void>;
    /** A new invitation link for the person, with what they may do to the user. */
    invite: (id: string, permission: DebtPermission) => Promise<string>;
    cancelInvite: (id: string) => Promise<void>;
    unlink: (id: string) => Promise<void>;
    /**
     * Accepts an invitation as an existing person of the circle, or as a new
     * one with the name given. Returns that person.
     */
    accept: (token: string, answer: InviteAnswer) => Promise<Contact>;
    reject: (token: string) => Promise<void>;
}

/** Who accepts an invitation on the user's side, and what they may do. */
export interface InviteAnswer {
    contactId: string | null;
    name: string;
    permission: DebtPermission;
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

    const newest = newestRead();

    /**
     * Rereads the list after a write, which keeps it in alphabetical order
     * without having to place the row that changed.
     */
    async function refresh(): Promise<void> {
        const contacts = await newest(() => repository.listContacts(currentUserId()));
        if (contacts) set({ contacts, status: "ready" });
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

        async setPermission(id, permission) {
            await repository.setDebtPermission(id, permission);
            await refresh();
        },

        async invite(id, permission) {
            const contact = await repository.setDebtPermission(id, permission);
            const link = await connections.createInvite(contact);
            await refresh();
            return link;
        },

        async cancelInvite(id) {
            await connections.cancelInvite(id);
        },

        async unlink(id) {
            await connections.unlinkContact(id);
        },

        async accept(token, { contactId, name, permission }) {
            const person =
                contactId ?? (await repository.createContact(currentUserId(), { name })).id;
            const contact = await repository.setDebtPermission(person, permission);
            await refresh();
            await connections.acceptInvite(token, contact);
            return contact;
        },

        async reject(token) {
            await connections.rejectInvite(token);
        },
    };
});
