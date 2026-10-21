import { describe, expect, it } from "vitest";
import { availableCredit, reservedInstallments, shortfallBefore } from "./accounts";
import type {
    Account,
    RecurringTransaction,
    ScheduledOccurrence,
    Transaction,
    TransactionItem,
} from "../types";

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

describe("shortfallBefore", () => {
    /**
     * A CLP account of the given type, with no movements of its own yet.
     */
    function anAccount(
        id: string,
        type: Account["type"],
        overrides: Partial<Account> = {},
    ): Account {
        return {
            ...stamps,
            id,
            userId: "user-1",
            name: id,
            institution: "Banco",
            type,
            currency: "CLP",
            initialBalance: 0,
            creditLimit: null,
            statementClosingDay: null,
            paymentDueDay: null,
            paymentAccountId: null,
            ...overrides,
        };
    }

    /**
     * A one-line movement on an account, signed from its side.
     */
    function aMovement(
        id: string,
        accountId: string,
        timestamp: string,
        amount: number,
    ): Transaction & { items: TransactionItem[] } {
        return {
            ...stamps,
            id,
            userId: "user-1",
            accountId,
            accountRate: null,
            name: id,
            timestamp,
            statementId: null,
            paidDebtId: null,
            scheduledOccurrenceId: null,
            transferId: null,
            items: [
                {
                    ...stamps,
                    id: `${id}-0`,
                    userId: "user-1",
                    transactionId: id,
                    typeId: "super",
                    name: id,
                    currency: "CLP",
                    quantity: 1,
                    amount,
                    exchangeRate: 1,
                    baseAmount: amount,
                    position: 0,
                },
            ],
        };
    }

    it("carries what the checking and sight accounts closed the month before owing", () => {
        const accounts = [
            anAccount("falabella", "CHECKING", { initialBalance: 200000 }),
            anAccount("rut", "SIGHT", { initialBalance: 10000 }),
            anAccount("estado", "CHECKING", { initialBalance: 50000 }),
        ];
        const movements = [
            aMovement("super", "falabella", "2026-10-20T15:00:00.000Z", -300000),
            aMovement("bencina", "rut", "2026-10-25T15:00:00.000Z", -40000),
            // Back above zero in November, too late for it.
            aMovement("sueldo", "falabella", "2026-11-01T15:00:00.000Z", 900000),
        ];

        expect(shortfallBefore("2026-11", accounts, movements, "America/Santiago", "CLP")).toBe(
            100000 + 30000,
        );
    });

    it("leaves out credit, savings and foreign-currency accounts, and those deleted before", () => {
        const accounts = [
            anAccount("visa", "CREDIT_CARD", { initialBalance: -500000 }),
            anAccount("linea", "CREDIT_LINE", { initialBalance: -200000 }),
            anAccount("ahorro", "SAVINGS", { initialBalance: -1000 }),
            anAccount("dolares", "CHECKING", { currency: "USD", initialBalance: -100 }),
            anAccount("cerrada", "CHECKING", {
                initialBalance: -5000,
                deletedAt: "2026-09-10T12:00:00.000Z",
            }),
        ];

        expect(shortfallBefore("2026-11", accounts, [], "America/Santiago", "CLP")).toBe(0);
    });

    it("reads the month's close where the user lives", () => {
        const accounts = [anAccount("rut", "SIGHT")];
        // 31 October at 22:00 in Santiago is already November in UTC.
        const late = [aMovement("cena", "rut", "2026-11-01T01:00:00.000Z", -25000)];

        expect(shortfallBefore("2026-11", accounts, late, "America/Santiago", "CLP")).toBe(25000);
        expect(shortfallBefore("2026-11", accounts, late, "UTC", "CLP")).toBe(0);
    });

    it("forgets a debt collected later only from the month after it arrives", () => {
        // October closes 100.000 short, 50.000 of it lent; it comes back in
        // December, so November still carries it all and January carries less.
        const accounts = [anAccount("falabella", "CHECKING")];
        const movements = [
            aMovement("gastos", "falabella", "2026-10-15T15:00:00.000Z", -100000),
            aMovement("cobro", "falabella", "2026-12-10T15:00:00.000Z", 50000),
        ];
        const before = (month: string): number =>
            shortfallBefore(month, accounts, movements, "America/Santiago", "CLP");

        expect(before("2026-11")).toBe(100000);
        expect(before("2026-12")).toBe(100000);
        expect(before("2027-01")).toBe(50000);
    });
});
