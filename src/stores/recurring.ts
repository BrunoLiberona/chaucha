import { create } from "zustand";
import { newestRead } from "../lib/reads";
import * as repository from "../repositories/recurring";
import type { OccurrenceInput, RecurringInput } from "../repositories/recurring";
import type { TransactionInput, TransactionWithItems } from "../repositories/transactions";
import type { RecurringSplit, RecurringTransaction, ScheduledOccurrence } from "../types";
import { useSession } from "./session";

/**
 * The user's recurring transactions with their occurrences and splits (RF7,
 * RF8), and the actions that change them. Loading also materializes what is missing up to
 * the horizon (decision 9), so opening any screen that reads them keeps the
 * calendar current.
 *
 * They live only on this device until RF12 brings the sync queue: the tables
 * and their RLS already exist in Supabase, but nothing uploads to them yet.
 */
interface RecurringState {
    /** `loading` while the lists are being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Whose lists these are: a load for someone else empties them first. */
    userId: string | null;
    /** Live recurrences only, by name. */
    recurring: RecurringTransaction[];
    /** Live occurrences by date, the paid and skipped ones of deleted recurrences included. */
    occurrences: ScheduledOccurrence[];
    /** Live splits of every recurrence. */
    splits: RecurringSplit[];

    load: () => Promise<void>;
    create: (input: RecurringInput) => Promise<RecurringTransaction>;
    update: (id: string, input: RecurringInput) => Promise<void>;
    pause: (id: string) => Promise<void>;
    resume: (id: string) => Promise<void>;
    remove: (id: string) => Promise<void>;
    skip: (occurrenceId: string) => Promise<void>;
    unskip: (occurrenceId: string) => Promise<void>;
    editOccurrence: (occurrenceId: string, input: OccurrenceInput) => Promise<void>;
    pay: (occurrenceId: string, input: TransactionInput) => Promise<TransactionWithItems>;
}

export const useRecurring = create<RecurringState>((set, get) => {
    /**
     * The owner of every recurrence read or written: the device's user.
     */
    function currentUserId(): string {
        const user = useSession.getState().user;
        if (!user) throw new Error("No hay usuario activo");
        return user.id;
    }

    const newest = newestRead();

    /**
     * Rereads both lists after a write: changing one recurrence or occurrence
     * can create, drop or update several occurrences, and the status of the
     * recurrence with them.
     */
    async function refresh(): Promise<void> {
        const userId = currentUserId();
        const lists = await newest(() =>
            Promise.all([
                repository.listRecurring(userId),
                repository.listOccurrences(userId),
                repository.listSplits(userId),
            ]),
        );
        if (!lists) return;
        const [recurring, occurrences, splits] = lists;
        set({ recurring, occurrences, splits, status: "ready" });
    }

    return {
        status: "idle",
        userId: null,
        recurring: [],
        occurrences: [],
        splits: [],

        async load() {
            // Emptied only for another user: after signing out and in, the
            // previous user's list must not flash on screen. For the same user
            // it reloads in place, since unmounting the screen would reset a
            // form being typed into.
            const userId = currentUserId();
            if (get().userId !== userId) {
                set({ status: "loading", userId, recurring: [], occurrences: [], splits: [] });
            }
            await repository.ensureOccurrences(currentUserId());
            await refresh();
        },

        async create(input) {
            const recurring = await repository.createRecurring(currentUserId(), input);
            await refresh();
            return recurring;
        },

        async update(id, input) {
            await repository.updateRecurring(id, input);
            await refresh();
        },

        async pause(id) {
            await repository.pauseRecurring(id);
            await refresh();
        },

        async resume(id) {
            await repository.resumeRecurring(id);
            await refresh();
        },

        async remove(id) {
            await repository.deleteRecurring(id);
            await refresh();
        },

        async skip(occurrenceId) {
            await repository.skipOccurrence(occurrenceId);
            await refresh();
        },

        async unskip(occurrenceId) {
            await repository.unskipOccurrence(occurrenceId);
            await refresh();
        },

        async editOccurrence(occurrenceId, input) {
            await repository.editOccurrence(occurrenceId, input);
            await refresh();
        },

        async pay(occurrenceId, input) {
            const transaction = await repository.payOccurrence(occurrenceId, input);
            await refresh();
            return transaction;
        },
    };
});
