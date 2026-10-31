import { describe, expect, it } from "vitest";
import { useSync } from "./sync";
import { db } from "../lib/db";
import { createAccount } from "../repositories/accounts";
import { recordDiscarded } from "../repositories/outbox";
import { createUser } from "../repositories/users";

/**
 * RF12 with the real replica: the store counts what the outbox and the
 * discarded edits hold, which is what the dashboard and the sync screen say.
 */
describe("useSync", () => {
    it("takes the loop's status and counts the replica again", async () => {
        const user = await createUser({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });
        await createAccount(user.id, {
            name: "Cuenta RUT",
            institution: "BancoEstado",
            type: "SIGHT",
            currency: "CLP",
            initialBalance: 0,
            creditLimit: null,
            statementClosingDay: null,
            paymentDueDay: null,
            paymentAccountId: null,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
            capitalFactor: 0,
        });

        await useSync.getState().update("offline");

        expect(useSync.getState()).toMatchObject({
            status: "offline",
            pending: await db.outbox.count(),
            refused: 0,
            discarded: 0,
        });
    });

    it("forgets what was discarded once acknowledged, and says so", async () => {
        await recordDiscarded([{ table: "accounts", rowId: "a", row: null }], "stale");
        await useSync.getState().update("idle");
        expect(useSync.getState().discarded).toBe(1);

        await useSync.getState().acknowledge();

        expect(useSync.getState()).toMatchObject({ discarded: 0, discardedEdits: [] });
        expect(await db.discarded.count()).toBe(0);
    });
});
