import { db } from "../lib/db";
import { now } from "../lib/id";
import type { Notification } from "../types";

/**
 * RF12b. What happened on the other side of a connection (decision 113): the
 * server writes it and the pull brings it, so this device only reads it and
 * tombstones it once read.
 */

/**
 * The notices the user has not read yet, newest first.
 */
export async function listNotifications(userId: string): Promise<Notification[]> {
    const notifications = await db.notifications.where("userId").equals(userId).toArray();
    return notifications
        .filter((notification) => !notification.deletedAt)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/**
 * Marks a notice as read, which reaches every device of the user.
 */
export async function dismissNotification(id: string): Promise<void> {
    const current = await db.notifications.get(id);
    if (!current || current.deletedAt) return;

    const timestamp = now();
    await db.notifications.put({ ...current, deletedAt: timestamp, updatedAt: timestamp });
}

/**
 * Marks every notice of the user as read at once.
 */
export async function dismissAllNotifications(userId: string): Promise<void> {
    const timestamp = now();
    const unread = await listNotifications(userId);
    await db.notifications.bulkPut(
        unread.map((notification) => ({
            ...notification,
            deletedAt: timestamp,
            updatedAt: timestamp,
        })),
    );
}
