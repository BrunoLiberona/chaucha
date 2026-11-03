import { beforeEach, describe, expect, it } from "vitest";
import { dismissAllNotifications, dismissNotification, listNotifications } from "./notifications";
import { createUser } from "./users";
import { db, writeFromCloud } from "../lib/db";
import type { Notification, User } from "../types";

/**
 * RF12b against a real IndexedDB: the notices about connections arrive as
 * pulled rows, and reading one tombstones it so every device forgets it.
 */

let user: User;

beforeEach(async () => {
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
});

/**
 * A notice as the pull writes it.
 */
async function pulled(overrides: Partial<Notification>): Promise<Notification> {
    const notification: Notification = {
        id: "notice-1",
        userId: user.id,
        kind: "CONNECTION_ACCEPTED",
        contactId: "pauly",
        name: "Pauly",
        createdAt: "2026-10-20T12:00:00.000Z",
        updatedAt: "2026-10-20T12:00:00.000Z",
        deletedAt: null,
        ...overrides,
    };
    await writeFromCloud(() => db.notifications.put(notification));
    return notification;
}

describe("listNotifications", () => {
    it("lists the user's unread notices, newest first", async () => {
        const older = await pulled({ id: "older", createdAt: "2026-10-19T12:00:00.000Z" });
        const newer = await pulled({ id: "newer", kind: "CONNECTION_BROKEN" });
        await pulled({ id: "read", deletedAt: "2026-10-21T12:00:00.000Z" });
        await pulled({ id: "someone-else", userId: "other-user" });

        expect(await listNotifications(user.id)).toEqual([newer, older]);
    });
});

describe("dismissNotification", () => {
    it("tombstones the notice and leaves it for the cloud, so other devices forget it too", async () => {
        const notice = await pulled({});

        await dismissNotification(notice.id);

        expect((await db.notifications.get(notice.id))?.deletedAt).toEqual(expect.any(String));
        expect(await db.outbox.get(`notifications:${notice.id}`)).toBeDefined();
        expect(await listNotifications(user.id)).toEqual([]);
    });
});

describe("dismissAllNotifications", () => {
    it("tombstones every unread notice of the user at once, and nobody else's", async () => {
        await pulled({ id: "one" });
        await pulled({ id: "two", kind: "DEBT_SETTLED", debtId: "debt-1", subject: "Asado" });
        const other = await pulled({ id: "someone-else", userId: "other-user" });

        await dismissAllNotifications(user.id);

        expect(await listNotifications(user.id)).toEqual([]);
        expect(await db.outbox.get("notifications:two")).toBeDefined();
        expect(await db.notifications.get(other.id)).toEqual(other);
    });
});
