import { describe, expect, it } from "vitest";
import { availableCredit, reservedInstallments } from "./accounts";
import type { Account, RecurringTransaction, ScheduledOccurrence } from "../types";

/**
 * RF2. A card's available credit holds every cuota still to come of its
 * purchases in installments (decision 92), read from each purchase's whole
 * calendar and not only the 12 months already materialized.
 */

const stamps = {
    createdAt: "2026-08-01T12:00:00.000Z",
    updatedAt: "2026-08-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * A purchase of 12 monthly cuotas of $50.000 on the Visa, from 15 August.
 */
function aPurchase(overrides: Partial<RecurringTransaction> = {}): RecurringTransaction {
    return {
        ...stamps,
        id: "tele",
        userId: "user-1",
        accountId: "visa",
        typeId: "tecnologia",
        name: "Televisor",
        currency: "CLP",
        amount: 50000,
        recurrence: "MONTHLY",
        startDate: "2026-08-15",
        endDate: null,
        totalRepetitions: 12,
        referenceRate: null,
        status: "ACTIVE",
        isInstallment: true,
        ...overrides,
    };
}

/**
 * An occurrence of the purchase on its calendar date.
 */
function anOccurrence(
    scheduledDate: string,
    status: ScheduledOccurrence["status"],
    amount = 50000,
): ScheduledOccurrence {
    return {
        ...stamps,
        id: `tele-${scheduledDate}`,
        userId: "user-1",
        recurringTransactionId: "tele",
        savingScheduleId: null,
        scheduledDate,
        date: scheduledDate,
        amount,
        exchangeRate: 1,
        baseAmount: amount,
        status,
        edited: amount !== 50000,
    };
}

describe("reservedInstallments", () => {
    it("holds every cuota to come, at what each pending one says, and none of those settled", () => {
        // August paid, September skipped, October pending at another amount,
        // and the other nine not materialized yet.
        const occurrences = [
            anOccurrence("2026-08-15", "PAID"),
            anOccurrence("2026-09-15", "SKIPPED"),
            anOccurrence("2026-10-15", "PENDING", 55000),
        ];

        expect(reservedInstallments("visa", [aPurchase()], occurrences)).toBe(55000 + 9 * 50000);
    });

    it("reaches past the 12 months already materialized", () => {
        const long = aPurchase({ totalRepetitions: 36 });

        expect(reservedInstallments("visa", [long], [])).toBe(36 * 50000);
    });

    it("holds nothing for a deleted purchase, another card's or a plain recurrence", () => {
        const recurring = [
            aPurchase({ id: "borrada", deletedAt: "2026-09-01T12:00:00.000Z" }),
            aPurchase({ id: "otra", accountId: "master" }),
            aPurchase({ id: "netflix", isInstallment: false }),
        ];

        expect(reservedInstallments("visa", recurring, [])).toBe(0);
    });

    it("keeps holding a paused purchase, which the bank keeps charging", () => {
        expect(reservedInstallments("visa", [aPurchase({ status: "PAUSED" })], [])).toBe(
            12 * 50000,
        );
    });
});

describe("availableCredit", () => {
    const visa: Account = {
        ...stamps,
        id: "visa",
        userId: "user-1",
        name: "Visa",
        institution: "Banco de Chile",
        type: "CREDIT_CARD",
        currency: "CLP",
        initialBalance: 0,
        creditLimit: 1000000,
        statementClosingDay: 22,
        paymentDueDay: 5,
        paymentAccountId: null,
    };

    it("takes the debt and what installments hold off the limit", () => {
        expect(availableCredit(visa, -100000, 500000)).toBe(400000);
        expect(availableCredit(visa, -100000)).toBe(900000);
    });
});
