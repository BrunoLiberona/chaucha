import { describe, expect, it } from "vitest";
import {
    closingDate,
    dueAfter,
    forgivenRests,
    nextMonth,
    pendingCuotas,
    statementFigures,
    type StatementFigures,
    statementOf,
} from "./statements";
import type {
    CreditStatement,
    InstallmentPurchase,
    RecurringTransaction,
    ScheduledOccurrence,
    Transaction,
    TransactionItem,
} from "../types";

/**
 * RF2. A card's periods and what each one owes are derived, never stored, so
 * the rules that place a movement in a period and add it up are pinned here.
 */

const stamps = {
    createdAt: "2026-10-01T12:00:00.000Z",
    updatedAt: "2026-10-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * A statement of the Visa, overridable per test.
 */
function aStatement(id: string, startDate: string, endDate: string): CreditStatement {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "visa",
        startDate,
        endDate,
        dueDate: null,
        edited: false,
    };
}

// The Visa, registered with nothing owed.
const visa = { currency: "CLP" as const };

const september = aStatement("sep", "2026-08-23", "2026-09-22");
const october = aStatement("oct", "2026-09-23", "2026-10-22");
const statements = [september, october];

/**
 * A transaction of a single item with the amount signed from the account.
 */
function aTransaction(
    id: string,
    timestamp: string,
    amount: number,
    overrides: Partial<Transaction> = {},
): Transaction & { items: TransactionItem[] } {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "visa",
        accountRate: null,
        name: id,
        timestamp,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
        fromSavings: false,
        ...overrides,
        items: [
            {
                ...stamps,
                id: `${id}-item`,
                userId: "user-1",
                transactionId: id,
                typeId: "type-1",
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

describe("closingDate", () => {
    it("closes on the card's day, or on the last day of a month too short for it", () => {
        expect(closingDate("2026-10", 22)).toBe("2026-10-22");
        expect(closingDate("2026-02", 30)).toBe("2026-02-28");
        expect(closingDate("2028-02", 31)).toBe("2028-02-29");
    });
});

describe("dueAfter", () => {
    it("is due the same month when the payment day comes after the closing", () => {
        expect(dueAfter("2026-10-05", 25)).toBe("2026-10-25");
    });

    it("and the next month otherwise, as a card closing on the 22nd and paid on the 5th", () => {
        expect(dueAfter("2026-10-22", 5)).toBe("2026-11-05");
        expect(dueAfter("2026-12-22", 22)).toBe("2027-01-22");
        expect(dueAfter("2026-01-31", 31)).toBe("2026-02-28");
    });
});

describe("nextMonth", () => {
    it("moves to the next month, across the year", () => {
        expect(nextMonth("2026-01")).toBe("2026-02");
        expect(nextMonth("2026-12")).toBe("2027-01");
    });
});

describe("statementOf", () => {
    it("places a purchase on the closing day in the period it closes, since the day is included", () => {
        const purchase = aTransaction("zapatos", "2026-10-22T15:00:00.000Z", -50000);

        expect(statementOf(purchase, statements, "America/Santiago")?.id).toBe("oct");
    });

    it("reads the day where the user lives, not in UTC", () => {
        // 01:00 UTC on the 23rd is still the 22nd in Santiago.
        const late = aTransaction("tarde", "2026-09-23T01:00:00.000Z", -1000);

        expect(statementOf(late, statements, "America/Santiago")?.id).toBe("sep");
    });

    it("follows a move by hand over the date, as when the bank posted it a day later", () => {
        const moved = aTransaction("movida", "2026-09-22T15:00:00.000Z", -1000, {
            statementId: "oct",
        });

        expect(statementOf(moved, statements, "America/Santiago")?.id).toBe("oct");
    });

    it("falls back to the date when the statement it was moved to is gone", () => {
        const moved = aTransaction("movida", "2026-09-22T15:00:00.000Z", -1000, {
            statementId: "purgada",
        });

        expect(statementOf(moved, statements, "America/Santiago")?.id).toBe("sep");
    });

    it("leaves out what is on another account or outside every period", () => {
        const debit = aTransaction("rut", "2026-10-01T15:00:00.000Z", -1000, { accountId: "rut" });
        const before = aTransaction("antes", "2026-07-01T15:00:00.000Z", -1000);

        expect(statementOf(debit, statements, "America/Santiago")).toBeNull();
        expect(statementOf(before, statements, "America/Santiago")).toBeNull();
    });
});

describe("statementFigures", () => {
    const payment = aTransaction("pago", "2026-10-03T15:00:00.000Z", 30000, {
        transferId: "pago-sep",
        fromSavings: false,
    });
    const transactions = [
        aTransaction("zapatos", "2026-10-01T15:00:00.000Z", -50000),
        aTransaction("devolucion", "2026-10-02T15:00:00.000Z", 5000),
        aTransaction("libro", "2026-10-04T15:00:00.000Z", -10, { accountRate: 950 }),
        aTransaction("agosto", "2026-09-01T15:00:00.000Z", -40000),
        payment,
        aTransaction("pago-rut", "2026-10-03T15:00:00.000Z", -30000, {
            accountId: "rut",
            transferId: "pago-sep",
            fromSavings: false,
        }),
    ];
    const payments = [{ id: "pago-sep", statementId: "sep" }];

    it("bills the period's purchases less its refunds, at what reached the card", () => {
        const figures = statementFigures(
            october,
            visa,
            statements,
            transactions,
            payments,
            [],
            "America/Santiago",
            "2026-10-20",
        );

        expect(figures.billed).toBe(50000 - 5000 + 9500);
        expect(figures.movements.map((transaction) => transaction.id).sort()).toEqual([
            "devolucion",
            "libro",
            "zapatos",
        ]);
    });

    it("leaves a payment out of the period it falls in, and counts it for the statement it pays", () => {
        const figures = statementFigures(
            september,
            visa,
            statements,
            transactions,
            payments,
            [],
            "America/Santiago",
            "2026-10-20",
        );

        expect(figures.billed).toBe(40000);
        expect(figures.paid).toBe(30000);
        expect(figures.state).toBe("PARTIALLY_PAID");
    });

    it("is open until it closes, whatever was paid", () => {
        expect(
            statementFigures(
                october,
                visa,
                statements,
                transactions,
                [],
                [],
                "America/Santiago",
                "2026-10-22",
            ).state,
        ).toBe("OPEN");
    });

    it("is to be paid once closed with nothing paid, and paid once the payments cover it", () => {
        const unpaid = statementFigures(
            september,
            visa,
            statements,
            transactions,
            [],
            [],
            "America/Santiago",
            "2026-10-20",
        );
        const covered = statementFigures(
            september,
            visa,
            statements,
            [
                ...transactions,
                aTransaction("resto", "2026-10-05T15:00:00.000Z", 10000, {
                    transferId: "resto-sep",
                    fromSavings: false,
                }),
            ],
            [...payments, { id: "resto-sep", statementId: "sep" }],
            [],
            "America/Santiago",
            "2026-10-20",
        );

        expect(unpaid.state).toBe("UNPAID");
        expect(covered.paid).toBe(40000);
        expect(covered.state).toBe("PAID");
    });

    it("never bills what the card owed when registered, which only weighs on its credit", () => {
        // Registered on 10 September owing 200.000 (decision 132).
        const owing = { ...visa, initialBalance: -200000, createdAt: "2026-09-10T12:00:00.000Z" };

        expect(
            statementFigures(
                september,
                owing,
                statements,
                transactions,
                payments,
                [],
                "America/Santiago",
                "2026-10-20",
            ),
        ).toMatchObject({ billed: 40000, paid: 30000, state: "PARTIALLY_PAID" });
    });

    it("is paid when less than 10 is left, which the bank rounds down to tens and forgives", () => {
        // 40.000 billed, 30.000 paid, and then the rest of it rounded down.
        const after = (rest: number): StatementFigures =>
            statementFigures(
                september,
                visa,
                statements,
                [
                    ...transactions,
                    aTransaction("resto", "2026-10-05T15:00:00.000Z", rest, {
                        transferId: "resto-sep",
                        fromSavings: false,
                    }),
                ],
                [...payments, { id: "resto-sep", statementId: "sep" }],
                [],
                "America/Santiago",
                "2026-10-20",
            );

        expect(after(9991).state).toBe("PAID");
        expect(after(9990).state).toBe("PARTIALLY_PAID");
    });

    it("still owes the cuotas nobody confirmed, which the bank bills anyway (decision 167)", () => {
        // September billed 40.000 besides a cuota of 25.000 still to confirm.
        const after = (rest: number): StatementFigures =>
            statementFigures(
                september,
                visa,
                statements,
                [
                    ...transactions,
                    aTransaction("resto", "2026-10-05T15:00:00.000Z", rest, {
                        transferId: "resto-sep",
                    }),
                ],
                [...payments, { id: "resto-sep", statementId: "sep" }],
                [{ amount: 25000 }],
                "America/Santiago",
                "2026-10-20",
            );

        expect(after(10000)).toMatchObject({
            billed: 40000,
            pending: 25000,
            left: 25000,
            state: "PARTIALLY_PAID",
        });
        expect(after(35000)).toMatchObject({ left: 0, state: "PAID" });
    });
});

describe("forgivenRests", () => {
    const card = { id: "visa", currency: "CLP" as const };
    const payments = [{ id: "pago-sep", statementId: "sep" }];

    it("is what a paid statement left unpaid, forgiven when the next statement closes (decision 135)", () => {
        const transactions = [
            aTransaction("zapatos", "2026-09-01T15:00:00.000Z", -40007),
            aTransaction("pago", "2026-10-03T15:00:00.000Z", 40000, { transferId: "pago-sep" }),
            aTransaction("libro", "2026-10-01T15:00:00.000Z", -15003),
        ];

        expect(
            forgivenRests(
                [card],
                statements,
                transactions,
                payments,
                () => [],
                "America/Santiago",
                "2026-10-20",
            ),
        ).toEqual([{ accountId: "visa", endDate: "2026-10-22", amount: 7 }]);
    });

    it("is nothing for a statement paid in full, paid in part or still open", () => {
        const full = [
            aTransaction("zapatos", "2026-09-01T15:00:00.000Z", -40000),
            aTransaction("pago", "2026-10-03T15:00:00.000Z", 40000, { transferId: "pago-sep" }),
        ];
        const part = [
            aTransaction("zapatos", "2026-09-01T15:00:00.000Z", -40000),
            aTransaction("pago", "2026-10-03T15:00:00.000Z", 30000, { transferId: "pago-sep" }),
        ];

        for (const transactions of [full, part]) {
            expect(
                forgivenRests(
                    [card],
                    statements,
                    transactions,
                    payments,
                    () => [],
                    "America/Santiago",
                    "2026-10-20",
                ),
            ).toEqual([]);
        }
    });
});

describe("pendingCuotas", () => {
    const purchase: RecurringTransaction = {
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
    };

    /**
     * An occurrence of a recurrence, due on a day.
     */
    function due(
        id: string,
        date: string,
        status: ScheduledOccurrence["status"],
        recurringTransactionId = "tele",
    ): ScheduledOccurrence {
        return {
            ...stamps,
            id,
            userId: "user-1",
            recurringTransactionId,
            savingScheduleId: null,
            installmentPurchaseId: null,
            scheduledDate: date,
            date,
            amount: 50000,
            exchangeRate: 1,
            baseAmount: 50000,
            status,
            edited: false,
        };
    }

    it("lists the cuotas due in the period nobody registered, of purchases on its card only", () => {
        const netflix = { ...purchase, id: "netflix", isInstallment: false };
        const occurrences = [
            due("septiembre", "2026-09-15", "PENDING"),
            due("pagada", "2026-09-16", "PAID"),
            due("octubre", "2026-10-15", "PENDING"),
            due("serie", "2026-09-10", "PENDING", "netflix"),
        ];

        expect(
            pendingCuotas(october, [], [purchase, netflix], occurrences).map((cuota) => cuota.id),
        ).toEqual(["octubre"]);
        expect(
            pendingCuotas(september, [], [purchase, netflix], occurrences).map((cuota) => cuota.id),
        ).toEqual(["septiembre"]);
    });

    it("lists the cuotas of purchases in installments of RF13 too, and not those billed before", () => {
        const notebook: InstallmentPurchase = {
            ...stamps,
            id: "notebook",
            userId: "user-1",
            accountId: "visa",
            typeId: "tecnologia",
            name: "Notebook",
            currency: "CLP",
            amount: 900000,
            installments: 3,
            priorInstallments: 1,
            firstMonth: "2026-09",
            purchaseDate: "2026-08-20",
            cuotaAmount: null,
        };
        const cuota = (
            id: string,
            date: string,
            status: ScheduledOccurrence["status"],
        ): ScheduledOccurrence => ({
            ...due(id, date, status),
            recurringTransactionId: null,
            installmentPurchaseId: "notebook",
        });
        // Each falls due when its statement is paid, in the next month (decision 109).
        const occurrences = [
            { ...cuota("cobrada", "2026-10-05", "SKIPPED"), scheduledDate: "2026-09-01" },
            { ...cuota("segunda", "2026-11-05", "PENDING"), scheduledDate: "2026-10-01" },
        ];

        expect(pendingCuotas(september, [notebook], [], occurrences)).toEqual([]);
        expect(pendingCuotas(october, [notebook], [], occurrences).map((c) => c.id)).toEqual([
            "segunda",
        ]);
    });
});
