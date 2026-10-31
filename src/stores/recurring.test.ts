import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useRecurring } from "./recurring";
import { useSession } from "./session";
import { createAccount } from "../repositories/accounts";
import { createRecurring, type RecurringInput } from "../repositories/recurring";
import { ensureDefaultTypes, listTypes } from "../repositories/transactionTypes";
import { createUser } from "../repositories/users";
import { db } from "../lib/db";
import type { User } from "../types";

/**
 * The recurring store over the real repositories and replica: what the
 * screens see after each action has to match what is stored on the device,
 * and opening them keeps the calendar materialized up to the horizon.
 */

const initialRecurring = useRecurring.getState();
const initialSession = useSession.getState();

let user: User;
let rent: RecurringInput;

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-10T15:00:00.000Z"));
    useRecurring.setState(initialRecurring, true);
    useSession.setState(initialSession, true);

    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    useSession.setState({ status: "ready", user });

    const account = await createAccount(user.id, {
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
    await ensureDefaultTypes(user.id);
    const arriendo = (await listTypes(user.id)).find((type) => type.name === "Arriendo/Dividendo");
    if (!arriendo) throw new Error("No default types");

    rent = {
        accountId: account.id,
        typeId: arriendo.id,
        name: "Arriendo",
        amount: 450000,
        recurrence: "MONTHLY",
        startDate: "2026-10-05",
        endDate: null,
        totalRepetitions: 2,
        referenceRate: null,
        splits: [],
    };
});

afterEach(() => {
    vi.useRealTimers();
});

describe("load", () => {
    it("materializes the occurrences that came due since the device last looked", async () => {
        const recurring = await createRecurring(user.id, { ...rent, totalRepetitions: null });
        vi.setSystemTime(new Date("2026-12-10T15:00:00.000Z"));

        await useRecurring.getState().load();

        const dates = useRecurring.getState().occurrences.map((o) => o.date);
        expect(dates.at(-1)).toBe("2027-12-05");
        expect(useRecurring.getState().recurring.map((r) => r.id)).toEqual([recurring.id]);
        expect(useRecurring.getState().status).toBe("ready");
    });

    it("drops the previous user's lists before reading, so they never flash", async () => {
        await useRecurring.getState().create(rent);
        useSession.setState({ user: { ...user, id: "someone-else" } });

        const loading = useRecurring.getState().load();
        expect(useRecurring.getState().recurring).toEqual([]);
        expect(useRecurring.getState().occurrences).toEqual([]);
        await loading;
    });

    it("keeps the lists on screen when reloading for the same user, so an open form is not reset", async () => {
        const recurring = await useRecurring.getState().create(rent);
        await useRecurring.getState().load();

        const reloading = useRecurring.getState().load();
        expect(useRecurring.getState().status).toBe("ready");
        expect(useRecurring.getState().recurring.map((r) => r.id)).toEqual([recurring.id]);
        expect(useRecurring.getState().occurrences).not.toEqual([]);
        await reloading;
    });
});

describe("actions", () => {
    it("shows each change to an occurrence and its recurrence as stored", async () => {
        const recurring = await useRecurring.getState().create(rent);
        const [first, second] = useRecurring.getState().occurrences;

        await useRecurring.getState().skip(first.id);
        await useRecurring.getState().editOccurrence(second.id, {
            date: "2026-11-06",
            amount: 460000,
        });
        expect(useRecurring.getState().occurrences.map((o) => [o.status, o.amount])).toEqual([
            ["SKIPPED", 450000],
            ["PENDING", 460000],
        ]);

        await useRecurring.getState().pause(recurring.id);
        expect(useRecurring.getState().recurring[0].status).toBe("PAUSED");
        await useRecurring.getState().resume(recurring.id);
        expect(useRecurring.getState().recurring[0].status).toBe("ACTIVE");

        await useRecurring.getState().unskip(first.id);
        expect(useRecurring.getState().occurrences[0].status).toBe("PENDING");
    });

    it("lists the occurrence as paid once its transaction is written", async () => {
        await useRecurring.getState().create(rent);
        const [first] = useRecurring.getState().occurrences;

        const transaction = await useRecurring.getState().pay(first.id, {
            accountId: rent.accountId,
            name: "Arriendo",
            timestamp: "2026-10-05T15:00:00.000Z",
            items: [
                {
                    name: "Arriendo",
                    typeId: rent.typeId,
                    currency: "CLP",
                    quantity: 1,
                    amount: -450000,
                    exchangeRate: 1,
                },
            ],
        });

        expect(useRecurring.getState().occurrences[0].status).toBe("PAID");
        expect(await db.transactions.get(transaction.id)).toMatchObject({
            scheduledOccurrenceId: first.id,
        });
    });

    it("removes a deleted recurrence from the list", async () => {
        const recurring = await useRecurring.getState().create(rent);

        await useRecurring.getState().remove(recurring.id);

        expect(useRecurring.getState().recurring).toEqual([]);
        expect(useRecurring.getState().occurrences).toEqual([]);
    });

    it("keeps the lists as stored when an action is refused", async () => {
        await useRecurring.getState().create(rent);
        const before = useRecurring.getState().occurrences;

        await expect(
            useRecurring
                .getState()
                .update(before[0].recurringTransactionId ?? "", { ...rent, amount: 0 }),
        ).rejects.toThrow("mayor que cero");

        expect(useRecurring.getState().occurrences).toEqual(before);
    });
});
