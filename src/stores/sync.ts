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
import { syncNow, type SyncStatus } from "../services/sync";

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

    /** Takes the loop's status and counts the replica again. */
    update: (status: SyncStatus) => Promise<void>;
    /** Reads the detail the sync screen shows. */
    loadDetails: (userId: string) => Promise<void>;
    /** Forgets the discarded edits, once the user has read about them. */
    acknowledge: () => Promise<void>;
    /** Runs a turn now, retrying what the cloud refused. */
    syncNow: () => void;
}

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
}));
