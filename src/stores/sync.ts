import { create } from "zustand";
import type { DiscardedEdit } from "../lib/outbox";
import {
    clearDiscarded,
    listDiscarded,
    listRefused,
    referencedNames,
    syncSummary,
    type RefusedRow,
    type SyncSummary,
} from "../repositories/outbox";
import { listPaidTwice, type PaidTwice } from "../repositories/recurring";
import { syncAndWait, syncNow, type SyncStatus } from "../services/sync";

/**
 * How the device is doing with the cloud (RF12): what the sync loop says,
 * what is pending, refused or discarded in the replica, and, for the sync
 * screen, the detail of each.
 */
interface SyncState extends SyncSummary {
    status: SyncStatus;
    discardedEdits: DiscardedEdit[];
    refusedRows: RefusedRow[];
    paidTwice: PaidTwice[];
    /** Names of the types, recurrences and savings those rows point at. */
    names: Map<string, string>;
    /**
     * The screens wait for what is new in the cloud: on opening the app and
     * a notification (decision 154). Nothing can be done meanwhile, so no
     * edit lands on a row that is about to change.
     */
    catchingUp: boolean;
    /**
     * The device takes an account's data on signing in, pulled whole before
     * there is anything to show: the screens wait for it with no way past.
     */
    adopting: boolean;

    /** Takes the loop's status and counts the replica again. */
    update: (status: SyncStatus) => Promise<void>;
    /** Reads the detail the sync screen shows. */
    loadDetails: (userId: string) => Promise<void>;
    /** Forgets the discarded edits, once the user has read about them. */
    acknowledge: () => Promise<void>;
    /** Runs a turn now, retrying what the cloud refused. */
    syncNow: () => void;
    /**
     * Holds the screens until a turn brings down what is new, at most 10
     * seconds, and not at all while the device knows it is offline: a bad
     * connection never keeps the user from the app.
     */
    catchUp: () => Promise<void>;
    /** Lets the user in without waiting for the turn to end. */
    stopWaiting: () => void;
    /** Holds the screens, as `adopting`, until `work` settles. */
    holdFor: <T>(work: Promise<T>) => Promise<T>;
}

let catching: Promise<void> | null = null;

export const useSync = create<SyncState>((set, get) => ({
    status: "idle",
    pending: 0,
    refused: 0,
    discarded: 0,
    lastSynced: null,
    discardedEdits: [],
    refusedRows: [],
    paidTwice: [],
    names: new Map(),
    catchingUp: false,
    adopting: false,

    async update(status) {
        set({ status });
        set(await syncSummary());
    },

    async loadDetails(userId) {
        set({
            discardedEdits: await listDiscarded(),
            refusedRows: await listRefused(),
            paidTwice: await listPaidTwice(userId),
            names: await referencedNames(),
        });
    },

    async acknowledge() {
        await clearDiscarded();
        set({ discardedEdits: [] });
        await get().update(get().status);
    },

    syncNow() {
        syncNow();
    },

    catchUp() {
        if (!navigator.onLine) return Promise.resolve();
        if (catching) return catching;
        set({ catchingUp: true });
        const wait: Promise<void> = Promise.race([
            syncAndWait(),
            new Promise<void>((resolve) => setTimeout(resolve, 10_000)),
        ]).finally(() => {
            // A wait the user left behind does not end the one after it.
            if (catching !== wait) return;
            catching = null;
            set({ catchingUp: false });
        });
        catching = wait;
        return wait;
    },

    stopWaiting() {
        catching = null;
        set({ catchingUp: false });
    },

    async holdFor(work) {
        set({ adopting: true });
        try {
            return await work;
        } finally {
            set({ adopting: false });
        }
    },
}));
