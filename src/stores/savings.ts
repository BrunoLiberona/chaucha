import { create } from "zustand";
import { newestRead } from "../lib/reads";
import * as repository from "../repositories/savings";
import type { SavingInput } from "../repositories/savings";
import type { OccurrenceInput } from "../repositories/recurring";
import type { TransferInput } from "../repositories/transfers";
import type { SavingSchedule, ScheduledOccurrence, Transfer } from "../types";
import { useSession } from "./session";

/**
 * The user's savings with their occurrences (RF10), and the actions that
 * change them. Loading also materializes what is missing up to the horizon
 * (decision 9), like the recurrences.
 *
 * They live only on this device until RF12 brings the sync queue: the tables
 * and their RLS already exist in Supabase, but nothing uploads to them yet.
 */
interface SavingsState {
    /** `loading` while the lists are being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Whose lists these are: a load for someone else empties them first. */
    userId: string | null;
    /** Live savings only, by name. */
    savings: SavingSchedule[];
    /** Live occurrences by date, executed ones of deleted savings included. */
    occurrences: ScheduledOccurrence[];

    load: () => Promise<void>;
    create: (input: SavingInput) => Promise<SavingSchedule>;
    update: (id: string, input: SavingInput) => Promise<void>;
    pause: (id: string) => Promise<void>;
    resume: (id: string) => Promise<void>;
    remove: (id: string) => Promise<void>;
    skip: (occurrenceId: string) => Promise<void>;
    unskip: (occurrenceId: string) => Promise<void>;
    editOccurrence: (occurrenceId: string, input: OccurrenceInput) => Promise<void>;
    execute: (occurrenceId: string, input: TransferInput) => Promise<Transfer>;
}

export const useSavings = create<SavingsState>((set, get) => {
    /**
     * The owner of every saving read or written: the device's user.
     */
    function currentUserId(): string {
        const user = useSession.getState().user;
        if (!user) throw new Error("No hay usuario activo");
        return user.id;
    }

    const newest = newestRead();

    /**
     * Rereads both lists after a write: changing a saving or one occurrence
     * can create, drop or update several occurrences, and the saving's status.
     */
    async function refresh(): Promise<void> {
        const userId = currentUserId();
        const lists = await newest(() =>
            Promise.all([repository.listSavings(userId), repository.listSavingOccurrences(userId)]),
        );
        if (!lists) return;
        const [savings, occurrences] = lists;
        set({ savings, occurrences, status: "ready" });
    }

    return {
        status: "idle",
        userId: null,
        savings: [],
        occurrences: [],

        async load() {
            // Emptied only for another user: after signing out and in, the
            // previous user's list must not flash on screen. For the same user
            // it reloads in place, since unmounting the screen would reset a
            // form being typed into.
            const userId = currentUserId();
            if (get().userId !== userId) {
                set({ status: "loading", userId, savings: [], occurrences: [] });
            }
            await repository.ensureSavingOccurrences(currentUserId());
            await refresh();
        },

        async create(input) {
            const saving = await repository.createSaving(currentUserId(), input);
            await refresh();
            return saving;
        },

        async update(id, input) {
            await repository.updateSaving(id, input);
            await refresh();
        },

        async pause(id) {
            await repository.pauseSaving(id);
            await refresh();
        },

        async resume(id) {
            await repository.resumeSaving(id);
            await refresh();
        },

        async remove(id) {
            await repository.deleteSaving(id);
            await refresh();
        },

        async skip(occurrenceId) {
            await repository.skipSavingOccurrence(occurrenceId);
            await refresh();
        },

        async unskip(occurrenceId) {
            await repository.unskipSavingOccurrence(occurrenceId);
            await refresh();
        },

        async editOccurrence(occurrenceId, input) {
            await repository.editSavingOccurrence(occurrenceId, input);
            await refresh();
        },

        async execute(occurrenceId, input) {
            const transfer = await repository.executeSaving(occurrenceId, input);
            await refresh();
            return transfer;
        },
    };
});
