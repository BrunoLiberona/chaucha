import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Recurring from "./Recurring";
import { useAccounts } from "../stores/accounts";
import { useRecurring } from "../stores/recurring";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { RecurringTransaction, ScheduledOccurrence, User } from "../types";

/**
 * RF7's list of recurring payments, with the movements scheduled for one day
 * kept apart (decision 156).
 */

const initialRecurring = useRecurring.getState();
const initialAccounts = useAccounts.getState();
const initialTypes = useTransactionTypes.getState();
const initialSession = useSession.getState();

const stamps = {
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
    deletedAt: null,
};

const user: User = {
    ...stamps,
    id: "user-1",
    name: "Bruno",
    baseCurrency: "CLP",
    timezone: "America/Santiago",
    uid: null,
    email: null,
};

/**
 * A monthly CLP recurrence without an end unless told otherwise.
 */
function aRecurrence(
    id: string,
    name: string,
    overrides: Partial<RecurringTransaction> = {},
): RecurringTransaction {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: null,
        typeId: "type",
        name,
        currency: "CLP",
        amount: 100000,
        recurrence: "MONTHLY",
        startDate: "2026-10-05",
        endDate: null,
        totalRepetitions: null,
        referenceRate: null,
        status: "ACTIVE",
        isInstallment: false,
        ...overrides,
    };
}

/**
 * The single occurrence of a scheduled movement, in the given state.
 */
function anOccurrence(
    recurringTransactionId: string,
    status: ScheduledOccurrence["status"],
): ScheduledOccurrence {
    return {
        ...stamps,
        id: `${recurringTransactionId}-0`,
        userId: "user-1",
        recurringTransactionId,
        savingScheduleId: null,
        installmentPurchaseId: null,
        scheduledDate: "2027-03-15",
        date: "2027-03-15",
        amount: 300000,
        exchangeRate: 1,
        baseAmount: 300000,
        status,
        edited: false,
    };
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-10T15:00:00.000Z"));
    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user });
    useAccounts.setState(initialAccounts, true);
    useAccounts.setState({
        status: "ready",
        accounts: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useTransactionTypes.setState(initialTypes, true);
    useTransactionTypes.setState({
        status: "ready",
        types: [],
        load: vi.fn().mockResolvedValue(undefined),
    });
    useRecurring.setState(initialRecurring, true);
});

afterEach(() => {
    vi.useRealTimers();
});

describe("movements scheduled for one day", () => {
    it("are listed apart from the recurring payments, with their day and whether they were registered", () => {
        useRecurring.setState({
            status: "ready",
            recurring: [
                aRecurrence("rent", "Arriendo"),
                aRecurrence("fee", "Matrícula", { startDate: "2027-03-15", totalRepetitions: 1 }),
                aRecurrence("bonus", "Bono", { startDate: "2026-09-30", totalRepetitions: 1 }),
            ],
            occurrences: [anOccurrence("fee", "PENDING"), anOccurrence("bonus", "PAID")],
            splits: [],
            load: vi.fn().mockResolvedValue(undefined),
        });
        render(
            <MemoryRouter>
                <Recurring />
            </MemoryRouter>,
        );

        const scheduled = screen.getByRole("region", { name: "Programados" });
        expect(within(scheduled).getByText("Matrícula")).toBeInTheDocument();
        expect(within(scheduled).getByText("Para el 15/03/2027")).toBeInTheDocument();
        expect(within(scheduled).getByText("Por registrar")).toBeInTheDocument();
        expect(within(scheduled).getByText("Registrado")).toBeInTheDocument();
        expect(within(scheduled).queryByText("Arriendo")).not.toBeInTheDocument();
        expect(within(scheduled).queryByRole("button", { name: "Pausar" })).not.toBeInTheDocument();
        expect(screen.getAllByRole("button", { name: "Pausar" })).toHaveLength(1);
    });
});
