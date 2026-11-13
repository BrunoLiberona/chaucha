import { create } from "zustand";
import { newestRead } from "../lib/reads";
import * as repository from "../repositories/notifications";
import type { Notification } from "../types";
import { useSession } from "./session";

/**
 * The notices about the user's connections not read yet (RF12b, decision
 * 113), which arrive with each pull.
 */
interface NotificationsState {
    /** `loading` while the list is being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Whose list this is: a load for someone else empties it first. */
    userId: string | null;
    notifications: Notification[];

    load: () => Promise<void>;
    /** Marks one as read. */
    dismiss: (id: string) => Promise<void>;
    /** Marks every one as read. */
    dismissAll: () => Promise<void>;
}

export const useNotifications = create<NotificationsState>((set, get) => {
    const newest = newestRead();

    /**
     * Rereads the list for the device's user.
     */
    async function refresh(userId: string): Promise<void> {
        const notifications = await newest(() => repository.listNotifications(userId));
        if (notifications) set({ notifications, status: "ready" });
    }

    return {
        status: "idle",
        userId: null,
        notifications: [],

        async load() {
            const userId = useSession.getState().user?.id;
            if (!userId) return;
            if (get().userId !== userId) set({ status: "loading", userId, notifications: [] });
            await refresh(userId);
        },

        async dismiss(id) {
            await repository.dismissNotification(id);
            const userId = get().userId;
            if (userId) await refresh(userId);
        },

        async dismissAll() {
            const userId = get().userId;
            if (!userId) return;
            await repository.dismissAllNotifications(userId);
            await refresh(userId);
        },
    };
});
