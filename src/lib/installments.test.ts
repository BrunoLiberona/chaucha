import { describe, expect, it } from "vitest";
import {
    amortization,
    cuotaClosing,
    cuotaDate,
    cuotaMonth,
    cuotaNumber,
    defaultCuotaValues,
    heldBy,
    impliedRate,
    isEstimated,
    projectedCuotaShares,
    purchaseFigures,
    purchasesMissingValues,
    settledCuotas,
} from "./installments";
import { dueAfter } from "./statements";
import type {
    Account,
    CreditStatement,
    InstallmentPurchase,
    OccurrenceStatus,
    RecurringSplit,
    ScheduledOccurrence,
    Transaction,
    TransactionItem,
} from "../types";

/**
 * RF13. A purchase in installments holds the card's credit by what it still
 * owes of the purchase, freed as the card frees it, and each cuota is billed
 * in one statement of the card. These rules decide the card's available
 * credit, so they are pinned here.
 */

const stamps = {
    createdAt: "2026-08-01T12:00:00.000Z",
    updatedAt: "2026-08-01T12:00:00.000Z",
    deletedAt: null,
};

// The Visa, closing on the 22nd.
const visa: Account = {
    ...stamps,
    id: "visa",
    userId: "user-1",
    name: "Visa",
    institution: "Banco de Chile",
    type: "CREDIT_CARD",
    currency: "CLP",
    initialBalance: 0,
    creditLimit: 2000000,
    statementClosingDay: 22,
    paymentDueDay: 5,
    paymentAccountId: null,
    installmentRelease: "GRADUAL",
    setAsideAccountId: null,
    countsInSurplus: false,
    capitalFactor: 0,
};

/**
 * A purchase on the Visa of 300.000 in 3 cuotas from October, overridable.
 */
function aPurchase(overrides: Partial<InstallmentPurchase> = {}): InstallmentPurchase {
    return {
        ...stamps,
        id: "tele",
        userId: "user-1",
        accountId: "visa",
        typeId: "tecnologia",
        name: "Televisor",
        currency: "CLP",
        amount: 300000,
        installments: 3,
        priorInstallments: 0,
        firstMonth: "2026-10",
        purchaseDate: "2026-09-10",
        cuotaAmount: null,
        ...overrides,
    };
}

/**
 * One cuota of the televisor, in the month its statement closes in.
 */
function aCuota(
    month: string,
    amount: number,
    status: OccurrenceStatus = "PENDING",
    overrides: Partial<ScheduledOccurrence> = {},
): ScheduledOccurrence {
    return {
        ...stamps,
        id: `cuota-${month}`,
        userId: "user-1",
        recurringTransactionId: null,
        savingScheduleId: null,
        installmentPurchaseId: "tele",
        scheduledDate: `${month}-01`,
        date: dueAfter(`${month}-22`, 5),
        amount,
        exchangeRate: 1,
        baseAmount: amount,
        status,
        edited: false,
        ...overrides,
    };
}

/**
 * A statement of the Visa.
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

describe("where each cuota is billed (decision 98)", () => {
    it("counts one statement per cuota from the first, across the year", () => {
        expect(cuotaMonth("2026-11", 1)).toBe("2026-11");
        expect(cuotaMonth("2026-11", 3)).toBe("2027-01");
        expect(cuotaNumber({ firstMonth: "2026-11" }, { scheduledDate: "2027-01-01" })).toBe(3);
    });

    it("is billed on the closing day the user left on its statement, or the card's for one to come", () => {
        // The bank closed October on the 21st, a weekend moved it.
        const moved = aStatement("oct", "2026-09-23", "2026-10-21");

        expect(cuotaClosing(visa, "2026-10", [moved])).toBe("2026-10-21");
        expect(cuotaClosing(visa, "2026-11", [moved])).toBe("2026-11-22");
        expect(cuotaClosing({ ...visa, statementClosingDay: 31 }, "2027-02", [])).toBe(
            "2027-02-28",
        );
    });
});

describe("when each cuota falls due (decision 109)", () => {
    it("falls due when its statement is paid, so it weighs on the month it is paid in", () => {
        // October is paid on 6 November, a holiday moved it.
        const october = { ...aStatement("oct", "2026-09-23", "2026-10-22"), dueDate: "2026-11-06" };

        expect(cuotaDate(visa, "2026-10", [october])).toBe("2026-11-06");
        expect(cuotaDate(visa, "2026-11", [october])).toBe("2026-12-05");
    });

    it("stays on the closing day on a card without a payment day", () => {
        const october = aStatement("oct", "2026-09-23", "2026-10-22");
        const card = { ...visa, paymentDueDay: null };

        expect(cuotaDate(card, "2026-10", [october])).toBe("2026-10-22");
        expect(cuotaDate(card, "2026-11", [october])).toBe("2026-11-22");
    });
});

describe("the value of a cuota not known yet (decision 99)", () => {
    it("is the purchase in equal parts, the last one taking what rounding left", () => {
        expect(defaultCuotaValues(aPurchase({ amount: 100000 }))).toEqual([33333, 33333, 33334]);
    });

    it("is the common value once the user gives one", () => {
        expect(defaultCuotaValues(aPurchase({ cuotaAmount: 110000 }))).toEqual([
            110000, 110000, 110000,
        ]);
    });

    it("leaves the rounding to the last one when the common value is the purchase split without interest, as the bank does", () => {
        // 1.007.987 in 12: eleven of 83.998 and a last one of 84.009, whether
        // the user typed the common value or the last one.
        const samsung = { amount: 1007987, installments: 12 };
        const bank = [...Array<number>(11).fill(83998), 84009];
        expect(defaultCuotaValues(aPurchase({ ...samsung, cuotaAmount: 83998 }))).toEqual(bank);
        expect(defaultCuotaValues(aPurchase({ ...samsung, cuotaAmount: 83999 }))).toEqual(bank);
        expect(impliedRate(1007987, bank)).toBe(0);
    });

    it("keeps the common value of a purchase with interest", () => {
        expect(defaultCuotaValues(aPurchase({ amount: 100000, cuotaAmount: 33500 }))).toEqual([
            33500, 33500, 33500,
        ]);
    });

    it("is an estimate only while neither the purchase nor the cuota has a value", () => {
        expect(isEstimated(aPurchase(), aCuota("2026-10", 100000))).toBe(true);
        expect(
            isEstimated(aPurchase(), aCuota("2026-10", 105000, "PENDING", { edited: true })),
        ).toBe(false);
        expect(isEstimated(aPurchase({ cuotaAmount: 105000 }), aCuota("2026-10", 105000))).toBe(
            false,
        );
    });
});

describe("what each cuota pays off of the purchase (decision 103)", () => {
    it("is the whole cuota when they add up to the purchase, as without interest", () => {
        expect(impliedRate(300000, [100000, 100000, 100000])).toBe(0);
        expect(amortization(300000, [100000, 100000, 100000])).toEqual([100000, 100000, 100000]);
    });

    it("finds the rate the bank charged from the cuotas alone", () => {
        // 1.000.000 in 12 cuotas at 1,5 % a month comes to 91.680 each.
        expect(impliedRate(1000000, Array<number>(12).fill(91680))).toBeCloseTo(0.015, 5);
    });

    it("leaves the interest out, paying off more of the purchase with each cuota", () => {
        const parts = amortization(100000, [35000, 35000, 35000]);
        const rate = impliedRate(100000, [35000, 35000, 35000]);

        expect(parts.reduce((sum, part) => sum + part, 0)).toBeCloseTo(100000, 6);
        expect(parts[0]).toBeCloseTo(35000 - 100000 * rate, 6);
        expect(parts[0]).toBeLessThan(parts[1]);
        expect(parts[1]).toBeLessThan(parts[2]);
        expect(parts[2]).toBeLessThan(35000);
    });

    it("works with cuotas of different values", () => {
        const parts = amortization(250000, [50000, 100000, 120000]);

        expect(parts.reduce((sum, part) => sum + part, 0)).toBeCloseTo(250000, 6);
        expect(parts.every((part, index) => part < [50000, 100000, 120000][index])).toBe(true);
    });
});

describe("what a purchase holds of the card's credit (decision 100)", () => {
    const cuotas = [
        aCuota("2026-10", 110000, "PAID"),
        aCuota("2026-11", 110000),
        aCuota("2026-12", 110000),
    ];

    it("frees bit by bit only what each billed cuota paid off, not its interest", () => {
        const [first] = amortization(300000, [110000, 110000, 110000]);

        expect(heldBy(aPurchase(), cuotas, "GRADUAL", new Set())).toBeCloseTo(300000 - first, 6);
        expect(300000 - first).toBeGreaterThan(300000 - 110000);
    });

    it("holds the whole purchase before any cuota is billed", () => {
        const pending = cuotas.map((cuota) => ({ ...cuota, status: "PENDING" as const }));

        expect(heldBy(aPurchase(), pending, "GRADUAL", new Set())).toBe(300000);
        expect(heldBy(aPurchase(), pending, "AT_END", new Set())).toBe(300000);
    });

    it("counts the cuotas billed before it was registered as paid off", () => {
        const prior = [
            aCuota("2026-10", 100000, "SKIPPED"),
            aCuota("2026-11", 100000),
            aCuota("2026-12", 100000),
        ];

        expect(heldBy(aPurchase(), prior, "GRADUAL", new Set())).toBe(200000);
    });

    it("at the end, keeps the credit taken while a billed cuota waits in the balance", () => {
        // The cuota billed is in the balance, so the purchase holds the rest
        // and the credit available does not move until the end.
        expect(heldBy(aPurchase(), cuotas, "AT_END", new Set())).toBe(300000 - 110000);
        expect(heldBy(aPurchase(), cuotas, "AT_END", new Set(["cuota-2026-10"]))).toBe(300000);

        const done = cuotas.map((cuota) => ({ ...cuota, status: "PAID" as const }));
        const paid = new Set(done.map((cuota) => cuota.id));
        expect(heldBy(aPurchase(), done, "AT_END", paid)).toBe(0);
    });

    it("holds nothing beyond the billed cuotas on a card that reserves nothing", () => {
        expect(heldBy(aPurchase(), cuotas, "NONE", new Set())).toBe(0);
    });

    it("says what was paid, what is left and whether that is an estimate", () => {
        expect(purchaseFigures(aPurchase(), cuotas, "NONE", new Set())).toEqual({
            billed: 1,
            paid: 110000,
            left: 220000,
            estimated: true,
            held: 0,
        });
    });
});

describe("the cuotas whose statement was paid in full", () => {
    const october = aStatement("oct", "2026-09-23", "2026-10-22");

    /**
     * A transaction on the Visa with a single item.
     */
    function aMovement(
        id: string,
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
            timestamp: "2026-10-22T15:00:00.000Z",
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
                    typeId: "tecnologia",
                    name: id,
                    quantity: 1,
                    amount,
                    currency: "CLP",
                    exchangeRate: 1,
                    baseAmount: amount,
                    position: 0,
                },
            ],
        };
    }

    it("are those confirmed in a statement the transfers to the card covered", () => {
        const cuota = aCuota("2026-10", 110000, "PAID");
        const confirmed = aMovement("cuota-1", -110000, { scheduledOccurrenceId: cuota.id });
        const payment = aMovement("pago", 110000, {
            timestamp: "2026-11-02T15:00:00.000Z",
            transferId: "transfer-1",
            fromSavings: false,
        });

        expect(
            settledCuotas(
                [visa],
                [cuota],
                [october],
                [confirmed],
                [],
                () => [],
                "America/Santiago",
                "2026-11-03",
            ),
        ).toEqual(new Set());
        expect(
            settledCuotas(
                [visa],
                [cuota],
                [october],
                [confirmed, payment],
                [{ id: "transfer-1", statementId: "oct" }],
                () => [],
                "America/Santiago",
                "2026-11-03",
            ),
        ).toEqual(new Set([cuota.id]));
    });
});

describe("the values asked before paying a statement (RF13)", () => {
    const october = aStatement("oct", "2026-09-23", "2026-10-22");
    const november = aStatement("nov", "2026-10-23", "2026-11-22");
    const cuotas = [
        aCuota("2026-10", 100000),
        aCuota("2026-11", 100000),
        aCuota("2026-12", 100000),
    ];

    it("are those of a purchase whose first cuota billed here is in it, while any is an estimate", () => {
        expect(purchasesMissingValues(october, visa, [aPurchase()], cuotas)).toHaveLength(1);
        expect(purchasesMissingValues(november, visa, [aPurchase()], cuotas)).toHaveLength(0);
        expect(
            purchasesMissingValues(october, visa, [aPurchase({ cuotaAmount: 105000 })], cuotas),
        ).toHaveLength(0);
    });

    it("start after the cuotas billed before the purchase was registered", () => {
        const prior = [{ ...cuotas[0], status: "SKIPPED" as const }, ...cuotas.slice(1)];

        expect(purchasesMissingValues(october, visa, [aPurchase()], prior)).toHaveLength(0);
        expect(purchasesMissingValues(november, visa, [aPurchase()], prior)).toHaveLength(1);
    });

    it("are not asked on a card that does not free the credit bit by bit", () => {
        expect(
            purchasesMissingValues(
                october,
                { installmentRelease: "AT_END" },
                [aPurchase()],
                cuotas,
            ),
        ).toHaveLength(0);
    });
});

describe("what a person will be owed by the cuotas of a purchase split with them", () => {
    const half: RecurringSplit = {
        ...stamps,
        id: "tele-ana",
        userId: "user-1",
        recurringTransactionId: null,
        installmentPurchaseId: "tele",
        contactId: "ana",
        mode: "PERCENT",
        value: 50,
    };
    const cuotas = [
        aCuota("2026-12", 100000),
        aCuota("2026-10", 110000, "PAID", { edited: true }),
        aCuota("2026-11", 110000, "PENDING", { edited: true }),
    ];

    it("lists each cuota still to confirm by due date, named as its confirmation will be", () => {
        expect(
            projectedCuotaShares("ana", [aPurchase()], cuotas, [half]).map(
                ({ occurrence, name, estimated, share }) => [
                    occurrence.date,
                    name,
                    estimated,
                    share.amount,
                ],
            ),
        ).toEqual([
            [dueAfter("2026-11-22", 5), "Televisor, cuota 2 de 3", false, 55000],
            [dueAfter("2026-12-22", 5), "Televisor, cuota 3 de 3", true, 50000],
        ]);
    });

    it("leaves out other people and purchases no longer in force", () => {
        expect(projectedCuotaShares("beto", [aPurchase()], cuotas, [half])).toEqual([]);
        expect(projectedCuotaShares("ana", [], cuotas, [half])).toEqual([]);
        expect(
            projectedCuotaShares("ana", [aPurchase()], cuotas, [
                { ...half, deletedAt: "2026-10-01T12:00:00.000Z" },
            ]),
        ).toEqual([]);
    });
});
