import { describe, expect, it } from "vitest";
import { monthFigures, type CategoryFigures } from "./budget";
import type {
    Account,
    BudgetRule,
    Debt,
    InstallmentPurchase,
    RecurringSplit,
    RecurringTransaction,
    ScheduledOccurrence,
    SharedOccurrence,
    SharedSeries,
    Transaction,
    TransactionItem,
    TransactionType,
} from "../types";

/**
 * RF6's figures. What matters is that each peso lands in exactly one place:
 * in its month where the user lives, in its leaf and its parent, once in the
 * month's totals, and never when it only moved between accounts. RF7 adds
 * what is still to come: pending occurrences, committed or expected.
 */

const stamps = {
    createdAt: "2026-01-01T12:00:00.000Z",
    updatedAt: "2026-01-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * An expense type unless told otherwise.
 */
function aType(id: string, overrides: Partial<TransactionType> = {}): TransactionType {
    return {
        ...stamps,
        id,
        name: id,
        userId: "user-1",
        parentId: null,
        icon: "🧾",
        color: "#64748b",
        kind: "EXPENSE",
        isSystem: false,
        isImplicit: false,
        ...overrides,
    };
}

/**
 * A constant budget in force from January.
 */
function aRule(typeId: string, amount: number): BudgetRule {
    return { ...stamps, id: `rule-${typeId}`, typeId, validFrom: "2026-01", amount };
}

/**
 * A CLP transaction with one item per line, signed from the account's side.
 */
function aTransaction(
    id: string,
    timestamp: string,
    lines: [string, number][],
    overrides: Partial<Transaction> = {},
): Transaction & { items: TransactionItem[] } {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "rut",
        accountRate: null,
        name: id,
        timestamp,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId: null,
        fromSavings: false,
        items: lines.map(([typeId, amount], position) => ({
            ...stamps,
            id: `${id}-${String(position)}`,
            userId: "user-1",
            transactionId: id,
            typeId,
            name: id,
            currency: "CLP",
            quantity: 1,
            amount,
            exchangeRate: 1,
            baseAmount: amount,
            position,
        })),
        ...overrides,
    };
}

/**
 * A monthly CLP recurrence in a category, active.
 */
function aRecurrence(id: string, typeId: string, amount: number): RecurringTransaction {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "rut",
        typeId,
        name: id,
        currency: "CLP",
        amount,
        recurrence: "MONTHLY",
        startDate: "2026-10-05",
        endDate: null,
        totalRepetitions: null,
        referenceRate: null,
        status: "ACTIVE",
        isInstallment: false,
    };
}

/**
 * An occurrence of a recurrence due on a day, pending unless told otherwise.
 */
function anOccurrence(
    recurringId: string,
    date: string,
    baseAmount: number,
    overrides: Partial<ScheduledOccurrence> = {},
): ScheduledOccurrence {
    return {
        ...stamps,
        id: `${recurringId}-${date}`,
        userId: "user-1",
        recurringTransactionId: recurringId,
        savingScheduleId: null,
        installmentPurchaseId: null,
        scheduledDate: date,
        date,
        amount: baseAmount,
        exchangeRate: 1,
        baseAmount,
        status: "PENDING",
        edited: false,
        ...overrides,
    };
}

const types = [
    aType("mercaderia", { name: "Mercadería" }),
    aType("super", { name: "Supermercado", parentId: "mercaderia" }),
    aType("feria", { name: "Feria", parentId: "mercaderia" }),
    aType("salud", { name: "Salud" }),
    aType("kiosco", { name: "Kiosco", deletedAt: "2026-09-15T15:00:00.000Z" }),
    aType("sueldo", { name: "Sueldo", kind: "INCOME" }),
    aType("traspaso", { name: "Traspaso", kind: "TRANSFER" }),
];
const rules = [aRule("super", 200000), aRule("feria", 50000), aRule("kiosco", 10000)];

// Noon in Santiago on 10 October.
const october = "2026-10-10T15:00:00.000Z";
const transactions = [
    aTransaction("lider", october, [["super", -120000]]),
    aTransaction("devolucion", october, [["super", 10000]]),
    aTransaction("feria", october, [["feria", -60000]]),
    aTransaction("farmacia", october, [["salud", -30000]], { accountId: null }),
    aTransaction("sueldo", october, [["sueldo", 900000]]),
    // 23:00 of 30 September in Santiago, already October in UTC.
    aTransaction("tarde", "2026-10-01T02:00:00.000Z", [["super", -5000]]),
    aTransaction("borrada", october, [["super", -99999]], { deletedAt: october }),
    // Two legs of a transfer, one of them in a category later made an expense.
    aTransaction("salida", october, [["traspaso", -40000]], { transferId: "t1" }),
    aTransaction("entrada", october, [["super", 40000]], { transferId: "t1" }),
];

/**
 * The month's figures with the shared fixtures.
 */
function figures(yearMonth: string): ReturnType<typeof monthFigures> {
    return monthFigures(
        yearMonth,
        types,
        rules,
        [],
        transactions,
        { recurring: [], occurrences: [], splits: [] },
        [],
        [],
        "America/Santiago",
        "CLP",
    );
}

/**
 * A category of the month by id, at any depth, failing if it is not shown.
 */
function category(categories: CategoryFigures[], id: string): CategoryFigures {
    for (const figures of categories) {
        if (figures.type.id === id) return figures;
        const child = figures.children.find((candidate) => candidate.type.id === id);
        if (child) return child;
    }
    throw new Error(`No category ${id}`);
}

describe("monthFigures", () => {
    it("gives each leaf its budget and spending, refunds lowering what was spent", () => {
        const { categories } = figures("2026-10");

        expect(category(categories, "super")).toMatchObject({
            planned: 200000,
            spent: 110000,
            committed: 0,
            available: 90000,
            over: false,
        });
        expect(category(categories, "feria")).toMatchObject({
            planned: 50000,
            spent: 60000,
            available: -10000,
            over: true,
        });
    });

    it("makes a parent the sum of its children", () => {
        const mercaderia = category(figures("2026-10").categories, "mercaderia");

        expect(mercaderia).toMatchObject({ planned: 250000, spent: 170000, over: false });
        expect(mercaderia.children.map((child) => child.type.id)).toEqual(["super", "feria"]);
    });

    it("adds each category once to the month's totals, never a parent on top of its children", () => {
        expect(figures("2026-10")).toMatchObject({
            planned: 250000,
            spent: 200000,
            committed: 0,
            available: 50000,
        });
    });

    it("holds of the income each category's budget, or what it spent when that is more", () => {
        // Supermercado within its 200.000, Feria 10.000 over its 50.000, and
        // Salud's 30.000 without a budget.
        expect(figures("2026-10").reserved).toBe(290000);
    });

    it("leaves income, transfers and transfer legs out of every budget", () => {
        const month = figures("2026-10");

        expect(month.income).toBe(900000);
        expect(month.expectedIncome).toBe(900000);
        expect(month.incomeLeft).toBe(700000);
        expect(month.categories.map((figures) => figures.type.id)).not.toContain("sueldo");
        expect(month.categories.map((figures) => figures.type.id)).not.toContain("traspaso");
        expect(category(month.categories, "super").spent).toBe(110000);
    });

    it("leaves what was paid with savings out of every budget and of what the income leaves, showing it apart", () => {
        // The cabin in Reñaca, paid with what was already saved.
        const cabin = aTransaction("cabana", october, [["super", -250000]], { fromSavings: true });
        const month = monthFigures(
            "2026-10",
            types,
            rules,
            [],
            [...transactions, cabin],
            { recurring: [], occurrences: [], splits: [] },
            [],
            [],
            "America/Santiago",
            "CLP",
        );

        expect(category(month.categories, "super").spent).toBe(110000);
        expect(month).toMatchObject({
            spent: 200000,
            available: 50000,
            incomeLeft: 700000,
            reserved: 290000,
            fromSavings: 250000,
        });
        expect(figures("2026-10").fromSavings).toBe(0);
    });

    it("puts a transaction in the month it falls on where the user lives, not in UTC", () => {
        expect(category(figures("2026-09").categories, "super").spent).toBe(5000);
        expect(category(figures("2026-10").categories, "super").spent).toBe(110000);
    });

    it("keeps counting a transaction whose account was purged", () => {
        expect(category(figures("2026-10").categories, "salud").spent).toBe(30000);
    });

    it("marks spending without a budget as over it", () => {
        expect(category(figures("2026-10").categories, "salud")).toMatchObject({
            planned: null,
            available: -30000,
            over: true,
        });
    });

    it("keeps a deleted category's budget up to the month it was deleted in, and not after", () => {
        expect(category(figures("2026-09").categories, "kiosco").planned).toBe(10000);
        expect(figures("2026-09").planned).toBe(260000);
        expect(figures("2026-10").categories.map((figures) => figures.type.id)).not.toContain(
            "kiosco",
        );
    });

    it("shows only categories with a budget or a movement that month", () => {
        const ids = figures("2026-09").categories.map((figures) => figures.type.id);

        expect(ids).not.toContain("salud");
        expect(ids).toContain("mercaderia");
    });

    it("lists the categories that spent most first", () => {
        const ids = figures("2026-10").categories.map((figures) => figures.type.id);

        expect(ids).toEqual(["mercaderia", "salud"]);
    });
});

describe("monthFigures with a parent's hidden Otros (decision 165)", () => {
    const family = [
        ...types,
        aType("mercaderia-resto", { name: "Otros", parentId: "mercaderia", isImplicit: true }),
    ];

    /**
     * October's figures with a general budget for Mercadería and a purchase
     * recorded on Mercadería itself.
     */
    function withHidden(general: number): ReturnType<typeof monthFigures> {
        return monthFigures(
            "2026-10",
            family,
            [...rules, aRule("mercaderia-resto", general)],
            [],
            [...transactions, aTransaction("almacen", october, [["mercaderia-resto", -15000]])],
            { recurring: [], occurrences: [], splits: [] },
            [],
            [],
            "America/Santiago",
            "CLP",
        );
    }

    it("counts what is recorded on the parent itself as the parent's, not as a subcategory", () => {
        const mercaderia = category(withHidden(300000).categories, "mercaderia");

        expect(mercaderia).toMatchObject({ planned: 300000, spent: 185000 });
        expect(mercaderia.children.map((child) => child.type.id)).toEqual(["super", "feria"]);
    });

    it("takes the subcategories' sum as the parent's budget when it is larger than the general one", () => {
        const month = withHidden(200000);

        expect(category(month.categories, "mercaderia")).toMatchObject({ planned: 250000 });
        expect(month).toMatchObject({ planned: 250000, spent: 215000 });
    });
});

describe("monthFigures with recurrences", () => {
    const recurring = [
        aRecurrence("feria-semanal", "feria", 15000),
        aRecurrence("isapre", "salud", 80000),
        aRecurrence("sueldo-mensual", "sueldo", 1500000),
        aRecurrence("borrada", "salud", 1000),
    ];
    const occurrences = [
        anOccurrence("feria-semanal", "2026-10-17", 15000),
        anOccurrence("feria-semanal", "2026-10-24", 15000, { status: "PAID" }),
        anOccurrence("feria-semanal", "2026-10-31", 15000, { status: "SKIPPED" }),
        anOccurrence("feria-semanal", "2026-11-07", 15000),
        anOccurrence("isapre", "2026-10-28", 80000),
        anOccurrence("isapre", "2026-10-29", 80000, { deletedAt: october }),
        anOccurrence("sueldo-mensual", "2026-10-30", 1500000),
        anOccurrence("sueldo-mensual", "2026-09-30", 1500000, { status: "PAID" }),
        // Of a recurrence no longer in the list: deleted.
        anOccurrence("otra", "2026-10-15", 5000),
    ];

    /**
     * The month's figures with the shared fixtures and these recurrences.
     */
    function withRecurrences(yearMonth: string): ReturnType<typeof monthFigures> {
        return monthFigures(
            yearMonth,
            types,
            rules,
            [],
            transactions,
            { recurring, occurrences, splits: [] },
            [],
            [],
            "America/Santiago",
            "CLP",
        );
    }

    it("commits only the pending occurrences due in the month to their category", () => {
        const { categories } = withRecurrences("2026-10");

        expect(category(categories, "feria")).toMatchObject({
            spent: 60000,
            committed: 15000,
            available: -25000,
        });
        expect(category(categories, "salud")).toMatchObject({
            spent: 30000,
            committed: 80000,
            available: -110000,
            over: true,
        });
        expect(category(categories, "mercaderia").committed).toBe(15000);
    });

    it("adds each commitment once to the month's totals, and to no other month", () => {
        expect(withRecurrences("2026-10")).toMatchObject({
            committed: 95000,
            available: 250000 - 200000 - 95000,
        });
        expect(withRecurrences("2026-11").committed).toBe(15000);
    });

    it("expects the pending income on top of what was received, and leaves it out of every budget", () => {
        const month = withRecurrences("2026-10");

        expect(month).toMatchObject({
            income: 900000,
            pendingIncome: 1500000,
            expectedIncome: 2400000,
            incomeLeft: 2400000 - 200000 - 95000,
        });
        expect(month.categories.map((figures) => figures.type.id)).not.toContain("sueldo");
    });

    it("shows a category that only has commitments that month", () => {
        const { categories } = withRecurrences("2026-11");

        expect(category(categories, "feria")).toMatchObject({
            spent: 0,
            committed: 15000,
            over: false,
        });
        expect(categories.map((figures) => figures.type.id)).not.toContain("salud");
    });
});

describe("monthFigures with shared recurrences", () => {
    const isapre = aRecurrence("isapre", "salud", 80000);
    const sueldo = aRecurrence("sueldo-mensual", "sueldo", 1500000);

    /**
     * October's figures with these splits on the Isapre and the salary.
     */
    function withSplits(splits: RecurringSplit[]): ReturnType<typeof monthFigures> {
        return monthFigures(
            "2026-10",
            types,
            rules,
            [],
            transactions,
            {
                recurring: [isapre, sueldo],
                occurrences: [
                    anOccurrence("isapre", "2026-10-28", 80000),
                    anOccurrence("sueldo-mensual", "2026-10-30", 1500000),
                ],
                splits,
            },
            [],
            [],
            "America/Santiago",
            "CLP",
        );
    }

    /**
     * A live split of a recurrence for a person.
     */
    function aSplit(
        recurringId: string,
        contactId: string,
        mode: RecurringSplit["mode"],
        value: number,
    ): RecurringSplit {
        return {
            ...stamps,
            id: `${recurringId}-${contactId}`,
            userId: "user-1",
            recurringTransactionId: recurringId,
            installmentPurchaseId: null,
            contactId,
            mode,
            value,
        };
    }

    it("commits only the user's own part of a shared occurrence", () => {
        const month = withSplits([
            aSplit("isapre", "ana", "PERCENT", 50),
            aSplit("isapre", "beto", "FIXED", 10000),
        ]);

        expect(category(month.categories, "salud").committed).toBe(30000);
        expect(month.committed).toBe(30000);
    });

    it("never commits a negative part when the splits ask for more than the occurrence", () => {
        const month = withSplits([aSplit("isapre", "ana", "FIXED", 100000)]);

        expect(category(month.categories, "salud").committed).toBe(0);
    });

    it("leaves splits out of the income still expected", () => {
        expect(withSplits([aSplit("sueldo-mensual", "ana", "PERCENT", 50)]).pendingIncome).toBe(
            1500000,
        );
    });
});

describe("monthFigures with what another user splits with this one (decision 119)", () => {
    const spotify: SharedSeries = {
        ...stamps,
        id: "spotify",
        userId: "user-1",
        contactId: "pauly",
        sourceId: "recurrence-of-pauly",
        name: "Spotify",
        currency: "CLP",
        typeId: "salud",
        exchangeRate: 1,
        approvalStatus: "ACCEPTED",
        decisionAt: null,
        overlapDismissed: false,
    };

    /**
     * The user's part of one of Pauly's occurrences.
     */
    function aPart(
        id: string,
        date: string,
        status: SharedOccurrence["status"] = "PENDING",
    ): SharedOccurrence {
        return {
            ...stamps,
            id,
            userId: "user-1",
            seriesId: "spotify",
            sourceId: `${id}-of-pauly`,
            date,
            amount: 3000,
            status,
        };
    }

    /**
     * October's figures with the series and these parts.
     */
    function withShared(
        series: SharedSeries,
        parts: SharedOccurrence[],
    ): ReturnType<typeof monthFigures> {
        return monthFigures(
            "2026-10",
            types,
            rules,
            [],
            transactions,
            {
                recurring: [],
                occurrences: [],
                splits: [],
                shared: { series: [series], occurrences: parts },
            },
            [],
            [],
            "America/Santiago",
            "CLP",
        );
    }

    it("commits the part still to pay in the month it is due, in the category chosen", () => {
        // Before Pauly pays it, so the month already shows it (decision 119).
        const salud = category(
            withShared(spotify, [aPart("octubre", "2026-10-05"), aPart("noviembre", "2026-11-05")])
                .categories,
            "salud",
        );

        expect(salud.committed).toBe(3000);
        expect(salud.committedShared).toBe(3000);
    });

    it("stops committing a part once paid, when its debt arrives instead", () => {
        const salud = category(
            withShared(spotify, [aPart("octubre", "2026-10-05", "PAID")]).categories,
            "salud",
        );

        expect(salud.committedShared).toBe(0);
    });

    it("commits nothing until the user accepts it, nor once rejected", () => {
        for (const approvalStatus of ["PENDING", "REJECTED"] as const) {
            const salud = category(
                withShared({ ...spotify, approvalStatus }, [aPart("octubre", "2026-10-05")])
                    .categories,
                "salud",
            );
            expect(salud.committedShared).toBe(0);
        }
    });

    it("converts a part in another currency at the user's rate", () => {
        const salud = category(
            withShared({ ...spotify, currency: "USD", exchangeRate: 950 }, [
                aPart("octubre", "2026-10-05"),
            ]).categories,
            "salud",
        );

        expect(salud.committedShared).toBe(2850000);
    });
});

describe("monthFigures with purchases in installments (RF13)", () => {
    const tele: InstallmentPurchase = {
        ...stamps,
        id: "tele",
        userId: "user-1",
        accountId: "visa",
        typeId: "salud",
        name: "Televisor",
        currency: "CLP",
        amount: 300000,
        installments: 3,
        priorInstallments: 1,
        firstMonth: "2026-09",
        purchaseDate: "2026-08-20",
        cuotaAmount: null,
    };

    /**
     * A cuota of the televisor, billed in the statement closing in a month
     * and due on the day that statement is paid (decision 109).
     */
    function aCuota(
        billed: string,
        date: string,
        status: ScheduledOccurrence["status"],
    ): ScheduledOccurrence {
        return {
            ...anOccurrence("", date, 100000, { status }),
            id: `tele-${billed}`,
            recurringTransactionId: null,
            installmentPurchaseId: "tele",
            scheduledDate: `${billed}-01`,
        };
    }

    /**
     * A month's figures with the televisor's cuotas, shared with Ana.
     */
    function withCuotas(month: string): ReturnType<typeof monthFigures> {
        return monthFigures(
            month,
            types,
            rules,
            [],
            [],
            {
                recurring: [],
                purchases: [tele],
                occurrences: [
                    aCuota("2026-09", "2026-10-05", "SKIPPED"),
                    aCuota("2026-10", "2026-11-05", "PENDING"),
                    aCuota("2026-11", "2026-12-05", "PENDING"),
                ],
                splits: [
                    {
                        ...stamps,
                        id: "tele-ana",
                        userId: "user-1",
                        recurringTransactionId: null,
                        installmentPurchaseId: "tele",
                        contactId: "ana",
                        mode: "PERCENT",
                        value: 25,
                    },
                ],
            },
            [],
            [],
            "America/Santiago",
            "CLP",
        );
    }

    it("commits each pending cuota to its category in the month its statement is paid, the user's part only", () => {
        expect(category(withCuotas("2026-11").categories, "salud").committed).toBe(75000);
        expect(category(withCuotas("2026-11").categories, "salud").committedCuotas).toBe(75000);
        expect(category(withCuotas("2026-12").categories, "salud").committed).toBe(75000);
    });

    it("leaves out the cuotas billed before the purchase was registered", () => {
        expect(withCuotas("2026-10").committed).toBe(0);
    });
});

describe("monthFigures with accounts that closed the month before short", () => {
    it("comes off what the income leaves, and not off the budget", () => {
        const falabella: Account = {
            ...stamps,
            id: "falabella",
            userId: "user-1",
            name: "Falabella",
            institution: "Banco Falabella",
            type: "CHECKING",
            currency: "CLP",
            initialBalance: -50000,
            creditLimit: null,
            statementClosingDay: null,
            paymentDueDay: null,
            paymentAccountId: null,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
            capitalFactor: 0,
        };
        const scheduled = { recurring: [], occurrences: [], splits: [] };
        const clean = monthFigures(
            "2026-10",
            types,
            rules,
            [],
            transactions,
            scheduled,
            [],
            [],
            "America/Santiago",
            "CLP",
        );
        const short = monthFigures(
            "2026-10",
            types,
            rules,
            [],
            transactions,
            scheduled,
            [],
            [falabella],
            "America/Santiago",
            "CLP",
        );

        expect(short.shortfall).toBe(50000);
        expect(short.incomeLeft).toBe(clean.incomeLeft - 50000);
        expect(short.available).toBe(clean.available);
        expect(short.categories).toEqual(clean.categories);
    });
});

describe("monthFigures with debts", () => {
    /**
     * A CLP debt with Ana in Salud, open and approved unless told otherwise.
     */
    function aDebt(id: string, overrides: Partial<Debt> = {}): Debt {
        const debt: Debt = {
            ...stamps,
            id,
            userId: "user-1",
            createdByUserId: "user-1",
            contactId: "ana",
            sharedId: null,
            direction: "PAYABLE",
            typeId: "salud",
            name: id,
            currency: "CLP",
            amount: 20000,
            paidAmount: 0,
            exchangeRate: 1,
            baseAmount: 20000,
            paidBaseAmount: 0,
            status: "OPEN",
            approvalStatus: "AUTO",
            date: "2026-10-01",
            dueDate: "2026-10-20",
            paidAt: null,
            originId: null,
            originDebtId: null,
            lines: [],
            ...overrides,
        };
        return {
            ...debt,
            baseAmount: debt.amount * debt.exchangeRate,
            paidBaseAmount: debt.paidAmount * debt.exchangeRate,
        };
    }

    /**
     * A month's figures with the shared fixtures plus these movements and debts.
     */
    function withDebts(
        debts: Debt[],
        extra: (Transaction & { items: TransactionItem[] })[] = [],
        yearMonth = "2026-10",
    ): ReturnType<typeof monthFigures> {
        return monthFigures(
            yearMonth,
            types,
            rules,
            [],
            [...transactions, ...extra],
            { recurring: [], occurrences: [], splits: [] },
            debts,
            [],
            "America/Santiago",
            "CLP",
        );
    }

    it("commits what is left of a payable debt in the month it is due, and no other", () => {
        const debts = [aDebt("dentista", { paidAmount: 5000, status: "PARTIALLY_PAID" })];

        const october = withDebts(debts);
        expect(category(october.categories, "salud")).toMatchObject({
            spent: 30000,
            committed: 15000,
            committedDebts: 15000,
        });
        expect(october.committed).toBe(15000);
        expect(withDebts(debts, [], "2026-11").committed).toBe(0);
    });

    it("commits nothing for a debt without a due date, paid, cancelled, deleted or pending approval", () => {
        const month = withDebts([
            aDebt("sin-fecha", { dueDate: null }),
            aDebt("pagada", { paidAmount: 20000, status: "PAID" }),
            aDebt("anulada", { status: "CANCELLED" }),
            aDebt("borrada", { deletedAt: october }),
            aDebt("por-aprobar", { approvalStatus: "PENDING" }),
            aDebt("a-favor", { direction: "RECEIVABLE" }),
        ]);

        expect(month.committed).toBe(0);
    });

    it("never lets an overpaid debt free up budget, even before its status catches up", () => {
        // As it may arrive from another device, still open with more paid than owed.
        const overpaid = aDebt("dentista", { paidAmount: 25000, status: "PARTIALLY_PAID" });
        const open = aDebt("abierta", { amount: 10000 });

        expect(withDebts([overpaid, open]).committed).toBe(10000);
    });

    it("takes what was adjudicated to others out of the spending of the item's month", () => {
        // Half of the pharmacy in October was Ana's.
        const month = withDebts([
            aDebt("farmacia-ana", {
                direction: "RECEIVABLE",
                originId: "farmacia-0",
                amount: 15000,
                dueDate: "2026-12-01",
            }),
        ]);

        expect(category(month.categories, "salud")).toMatchObject({
            spent: 15000,
            adjudicated: 15000,
        });
        expect(month.adjudicated).toBe(15000);
        expect(month.spent).toBe(110000 + 60000 + 30000 - 15000);
    });

    it("leaves collecting a receivable debt out of every budget, and a payable payment in", () => {
        const debts = [
            aDebt("farmacia-ana", {
                direction: "RECEIVABLE",
                originId: "farmacia-0",
                amount: 15000,
                paidAmount: 15000,
                status: "PAID",
            }),
            aDebt("dentista", { paidAmount: 20000, status: "PAID" }),
        ];
        const payments = [
            aTransaction("cobro", october, [["salud", 15000]], { paidDebtId: "farmacia-ana" }),
            aTransaction("pago", october, [["salud", -20000]], { paidDebtId: "dentista" }),
        ];

        const salud = category(withDebts(debts, payments).categories, "salud");
        expect(salud.spent).toBe(15000 + 20000);
        expect(salud.committed).toBe(0);
    });

    it("takes what was adjudicated from a movement paid with savings out of it once, and out of no category", () => {
        // The cabin was paid with savings, and Ana owes a fifth of it.
        const cabin = aTransaction("cabana", october, [["salud", -100000]], { fromSavings: true });
        const month = withDebts(
            [
                aDebt("cabana-ana", {
                    direction: "RECEIVABLE",
                    originId: "cabana-0",
                    amount: 20000,
                }),
            ],
            [cabin],
        );

        expect(category(month.categories, "salud")).toMatchObject({
            spent: 30000,
            adjudicated: 0,
            collectable: 0,
        });
        expect(month.adjudicated).toBe(0);
        expect(month.fromSavings).toBe(80000);
    });

    it("counts only the user's part of a payable payment shared with someone else", () => {
        // The dentist was for two; Juan owes the user half of what was paid.
        const debts = [
            aDebt("dentista", { paidAmount: 20000, status: "PAID" }),
            aDebt("dentista-juan", {
                direction: "RECEIVABLE",
                originId: "pago-0",
                amount: 10000,
            }),
        ];
        const payments = [
            aTransaction("pago", october, [["salud", -20000]], { paidDebtId: "dentista" }),
        ];

        expect(category(withDebts(debts, payments).categories, "salud")).toMatchObject({
            spent: 30000 + 20000 - 10000,
            adjudicated: 10000,
        });
    });

    it("keeps the figure the same once the adjudicated debt is collected", () => {
        const open = aDebt("farmacia-ana", {
            direction: "RECEIVABLE",
            originId: "farmacia-0",
            amount: 15000,
        });
        const collected = {
            ...open,
            paidAmount: 15000,
            paidBaseAmount: 15000,
            status: "PAID" as const,
        };
        const payment = aTransaction("cobro", october, [["salud", 15000]], {
            paidDebtId: "farmacia-ana",
        });

        expect(category(withDebts([open]).categories, "salud").spent).toBe(
            category(withDebts([collected], [payment]).categories, "salud").spent,
        );
    });

    it("tells apart what is still to collect of the adjudicated, down to nothing once settled", () => {
        const base = { direction: "RECEIVABLE" as const, originId: "farmacia-0", amount: 15000 };
        const salud = (debt: Debt): CategoryFigures =>
            category(withDebts([debt]).categories, "salud");

        expect(salud(aDebt("abierta", base))).toMatchObject({
            adjudicated: 15000,
            collectable: 15000,
        });
        expect(
            salud(aDebt("parcial", { ...base, paidAmount: 6000, status: "PARTIALLY_PAID" })),
        ).toMatchObject({ adjudicated: 15000, collectable: 9000 });
        expect(
            salud(aDebt("cobrada", { ...base, paidAmount: 15000, status: "PAID" })),
        ).toMatchObject({ adjudicated: 15000, collectable: 0 });
        expect(
            salud(aDebt("anulada", { ...base, paidAmount: 6000, status: "CANCELLED" })),
        ).toMatchObject({ adjudicated: 6000, collectable: 0 });
    });

    it("gives back to the category only what was not collected of a cancelled or deleted debt", () => {
        const base = {
            direction: "RECEIVABLE" as const,
            originId: "farmacia-0",
            amount: 15000,
            paidAmount: 5000,
        };

        for (const debt of [
            aDebt("anulada", { ...base, status: "CANCELLED" }),
            aDebt("borrada", { ...base, status: "PARTIALLY_PAID", deletedAt: october }),
        ]) {
            const salud = category(withDebts([debt]).categories, "salud");
            expect(salud).toMatchObject({ spent: 25000, adjudicated: 5000 });
        }
    });

    it("adjudicates nothing while the user has to answer the debt, nor once it was rejected", () => {
        const month = withDebts([
            aDebt("por-aprobar", {
                direction: "RECEIVABLE",
                originId: "farmacia-0",
                approvalStatus: "PENDING",
            }),
            aDebt("espejo", {
                direction: "RECEIVABLE",
                originId: "farmacia-0",
                createdByUserId: "user-2",
                sharedId: "espejo-de-ana",
                approvalStatus: "PENDING",
            }),
            aDebt("rechazada", {
                direction: "RECEIVABLE",
                originId: "farmacia-0",
                sharedId: "rechazada",
                approvalStatus: "REJECTED",
            }),
        ]);

        expect(month.adjudicated).toBe(0);
        expect(category(month.categories, "salud").spent).toBe(30000);
    });

    it("adjudicates a shared debt the user created while the other person has not answered it", () => {
        // Half of the pharmacy is Ana's, and she has not accepted it yet: the
        // user already knows it is not theirs.
        const month = withDebts([
            aDebt("farmacia-ana", {
                direction: "RECEIVABLE",
                originId: "farmacia-0",
                sharedId: "farmacia-ana",
                approvalStatus: "PENDING",
                amount: 15000,
            }),
        ]);

        expect(category(month.categories, "salud")).toMatchObject({
            spent: 15000,
            adjudicated: 15000,
            collectable: 15000,
        });
    });

    it("commits a shared payable debt the user created while the other person has not answered it", () => {
        const month = withDebts([
            aDebt("dentista", { sharedId: "dentista", approvalStatus: "PENDING" }),
            aDebt("espejo", {
                createdByUserId: "user-2",
                sharedId: "espejo-de-ana",
                approvalStatus: "PENDING",
            }),
        ]);

        expect(month.committed).toBe(20000);
    });

    it("adds up what came in for receivable debts in the month, whatever month they were born in", () => {
        // Ana pays in October what she owed from September, and something in November.
        const debts = [
            aDebt("septiembre-ana", {
                direction: "RECEIVABLE",
                originId: "septiembre-0",
                amount: 15000,
                paidAmount: 15000,
                status: "PAID",
            }),
        ];
        const payments = [
            aTransaction("cobro", october, [["salud", 10000]], { paidDebtId: "septiembre-ana" }),
            aTransaction("cobro-nov", "2026-11-05T15:00:00.000Z", [["salud", 5000]], {
                paidDebtId: "septiembre-ana",
            }),
            aTransaction("pago", october, [["salud", -20000]], { paidDebtId: "dentista" }),
        ];

        const month = withDebts([...debts, aDebt("dentista", { status: "PAID" })], payments);
        expect(month.collected).toBe(10000);
        expect(category(month.categories, "salud").spent).toBe(30000 + 20000);
    });

    it("counts in the pocket view what the user paid for others and was not given back yet", () => {
        const open = aDebt("farmacia-ana", {
            direction: "RECEIVABLE",
            originId: "farmacia-0",
            amount: 15000,
            paidAmount: 5000,
            status: "PARTIALLY_PAID",
        });
        const own = withDebts([open]);
        const pocket = monthFigures(
            "2026-10",
            types,
            rules,
            [],
            transactions,
            { recurring: [], occurrences: [], splits: [] },
            [open],
            [],
            "America/Santiago",
            "CLP",
            "pocket",
        );

        expect(category(pocket.categories, "salud")).toMatchObject({
            spent: 15000 + 10000,
            adjudicated: 15000,
            collectable: 10000,
        });
        expect(pocket.spent).toBe(own.spent + 10000);
        expect(pocket.collectable).toBe(10000);
        expect(pocket.available).toBe(own.available - 10000);
        expect(pocket.incomeLeft).toBe(own.incomeLeft - 10000);
    });

    it("adds a child's adjudicated and committed debts to its parent", () => {
        const month = withDebts([
            aDebt("lider-ana", {
                direction: "RECEIVABLE",
                typeId: "super",
                originId: "lider-0",
                amount: 20000,
            }),
            aDebt("feria-ana", { typeId: "feria", amount: 7000 }),
        ]);

        expect(category(month.categories, "mercaderia")).toMatchObject({
            spent: 110000 - 20000 + 60000,
            adjudicated: 20000,
            collectable: 20000,
            committedDebts: 7000,
        });
    });
});
