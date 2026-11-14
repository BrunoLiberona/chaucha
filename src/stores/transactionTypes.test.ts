import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTransactionTypes } from "./transactionTypes";
import { useSession } from "./session";
import { createType, type TransactionTypeInput } from "../repositories/transactionTypes";
import { createUser } from "../repositories/users";
import { db } from "../lib/db";
import type { User } from "../types";

/**
 * The transaction types store over the real repositories and replica: what the
 * screens see after each action has to match what is stored on the device.
 */

const initialTypes = useTransactionTypes.getState();
const initialSession = useSession.getState();

const cafe: TransactionTypeInput = {
    name: "Café",
    icon: "☕",
    color: "#78716c",
    kind: "EXPENSE",
    parentId: null,
};

let user: User;

beforeEach(async () => {
    useTransactionTypes.setState(initialTypes, true);
    useSession.setState(initialSession, true);

    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    useSession.setState({ status: "ready", user });
});

afterEach(() => {
    vi.useRealTimers();
});

describe("load", () => {
    it("gives a user who predates RF3 the default catalogue on first load", async () => {
        await useTransactionTypes.getState().load();

        const { status, types } = useTransactionTypes.getState();
        expect(status).toBe("ready");
        expect(types).toHaveLength(33);
        expect(types.every((type) => type.userId === user.id)).toBe(true);
    });

    it("does not seed on top of types the user already has", async () => {
        await createType(user.id, cafe);

        await useTransactionTypes.getState().load();

        expect(useTransactionTypes.getState().types.map((type) => type.name)).toEqual(["Café"]);
    });

    it("drops the previous user's list before reading, so it never flashes", async () => {
        useTransactionTypes.setState({ status: "ready", types: [await createType("other", cafe)] });

        const loading = useTransactionTypes.getState().load();
        expect(useTransactionTypes.getState()).toMatchObject({ status: "loading", types: [] });
        await loading;

        expect(useTransactionTypes.getState().types.every((t) => t.userId === user.id)).toBe(true);
    });

    it("keeps the list on screen when reloading for the same user, so an open form is not reset", async () => {
        await useTransactionTypes.getState().load();

        const reloading = useTransactionTypes.getState().load();
        expect(useTransactionTypes.getState().status).toBe("ready");
        expect(useTransactionTypes.getState().types).toHaveLength(33);
        await reloading;
    });
});

describe("writes", () => {
    it("creates the type under the device's user and shows it", async () => {
        await useTransactionTypes.getState().load();

        const type = await useTransactionTypes.getState().create(cafe);

        expect(type.userId).toBe(user.id);
        expect(useTransactionTypes.getState().types).toContainEqual(type);
    });

    it("shows the children a deleted parent promoted, not just the parent", async () => {
        const comida = await useTransactionTypes.getState().create({ ...cafe, name: "Comida" });
        const delivery = await useTransactionTypes
            .getState()
            .create({ ...cafe, name: "Delivery", parentId: comida.id });

        await useTransactionTypes.getState().remove(comida.id);

        const shown = useTransactionTypes.getState().types.find((t) => t.id === delivery.id);
        expect(shown?.parentId).toBeNull();
    });

    it("purges a deleted type from the list", async () => {
        await useTransactionTypes.getState().load();
        const type = await useTransactionTypes.getState().create(cafe);
        await useTransactionTypes.getState().remove(type.id);

        await useTransactionTypes.getState().purge(type.id);

        expect(useTransactionTypes.getState().types.map((t) => t.id)).not.toContain(type.id);
        expect(await db.transactionTypes.get(type.id)).toBeUndefined();
    });
});

describe("budgets", () => {
    it("sets the constant from the current month in the user's time zone, not UTC", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        // 23:30 on 30 September in Santiago is already October in UTC.
        vi.setSystemTime(new Date("2026-10-01T02:30:00.000Z"));
        const type = await useTransactionTypes.getState().create(cafe);

        await useTransactionTypes.getState().setConstantBudget(type.id, 50000);

        expect(useTransactionTypes.getState().rules).toMatchObject([
            { typeId: type.id, validFrom: "2026-09", amount: 50000 },
        ]);
    });

    it("sets the constant from a later month when asked, leaving this one as it was", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-11-03T12:00:00.000Z"));
        const type = await useTransactionTypes.getState().create(cafe);

        await useTransactionTypes.getState().setConstantBudget(type.id, 50000, "2026-12");

        expect(useTransactionTypes.getState().rules).toMatchObject([
            { typeId: type.id, validFrom: "2026-12", amount: 50000 },
        ]);
    });

    it("refuses a constant starting in a past month, which would move closed months (decision 11)", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-11-03T12:00:00.000Z"));
        const type = await useTransactionTypes.getState().create(cafe);

        await expect(
            useTransactionTypes.getState().setConstantBudget(type.id, 50000, "2026-10"),
        ).rejects.toThrow(/pasado/);
        expect(useTransactionTypes.getState().rules).toEqual([]);
    });

    it("shows a month's exception and its clearing", async () => {
        const type = await useTransactionTypes.getState().create(cafe);

        await useTransactionTypes.getState().setMonthBudget(type.id, "2026-07", 0);
        expect(useTransactionTypes.getState().monthBudgets).toMatchObject([
            { typeId: type.id, year: 2026, month: 7, amount: 0 },
        ]);

        await useTransactionTypes.getState().clearMonthBudget(type.id, "2026-07");
        expect(useTransactionTypes.getState().monthBudgets).toEqual([]);
    });

    it("shows a leaf's budget under its hidden Otros once it gets a subcategory (decision 165)", async () => {
        const comida = await useTransactionTypes.getState().create({ ...cafe, name: "Comida" });
        await useTransactionTypes.getState().setConstantBudget(comida.id, 300000);

        await useTransactionTypes
            .getState()
            .create({ ...cafe, name: "Delivery", parentId: comida.id });

        const hidden = useTransactionTypes
            .getState()
            .types.find((type) => type.parentId === comida.id && type.isImplicit);
        expect(useTransactionTypes.getState().rules).toMatchObject([
            { typeId: hidden?.id, amount: 300000 },
        ]);
    });

    it("removes the whole budget of a type", async () => {
        const type = await useTransactionTypes.getState().create(cafe);
        await useTransactionTypes.getState().setConstantBudget(type.id, 50000);
        await useTransactionTypes.getState().setMonthBudget(type.id, "2026-07", 0);

        await useTransactionTypes.getState().removeBudget(type.id);

        expect(useTransactionTypes.getState()).toMatchObject({ rules: [], monthBudgets: [] });
    });
});
