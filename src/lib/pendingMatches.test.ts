import { describe, expect, it } from "vitest";
import { pendingMatches, type MovementDraft } from "./pendingMatches";
import type {
    Debt,
    DebtPaymentNotice,
    InstallmentPurchase,
    RecurringTransaction,
    ScheduledOccurrence,
    TransactionType,
} from "../types";

/**
 * Decision 158: what a new movement may really be, among the things already
 * waiting to be registered from somewhere else, so the user does not register
 * it twice.
 */

const stamps = {
    createdAt: "2026-10-01T12:00:00.000Z",
    updatedAt: "2026-10-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * A category of the given kind.
 */
function aType(id: string, kind: TransactionType["kind"]): TransactionType {
    return {
        ...stamps,
        id,
        name: id,
        userId: "user-1",
        parentId: null,
        icon: "🧾",
        color: "#64748b",
        kind,
        isSystem: false,
    };
}

/**
 * A monthly CLP recurrence in the given category.
 */
function aRecurrence(id: string, typeId: string): RecurringTransaction {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "rut",
        typeId,
        name: id,
        currency: "CLP",
        amount: 450000,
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
 * A pending occurrence of a recurrence or a purchase, due on `date`.
 */
function anOccurrence(
    id: string,
    parent: { recurringTransactionId?: string; installmentPurchaseId?: string },
    date: string,
    amount: number,
    overrides: Partial<ScheduledOccurrence> = {},
): ScheduledOccurrence {
    return {
        ...stamps,
        id,
        userId: "user-1",
        recurringTransactionId: parent.recurringTransactionId ?? null,
        savingScheduleId: null,
        installmentPurchaseId: parent.installmentPurchaseId ?? null,
        scheduledDate: date,
        date,
        amount,
        exchangeRate: 1,
        baseAmount: amount,
        status: "PENDING",
        edited: false,
        ...overrides,
    };
}

/**
 * A purchase in six CLP cuotas.
 */
function aPurchase(id: string): InstallmentPurchase {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId: "visa",
        typeId: "tech",
        name: id,
        currency: "CLP",
        amount: 600000,
        installments: 6,
        priorInstallments: 0,
        firstMonth: "2026-10",
        purchaseDate: "2026-09-20",
        cuotaAmount: 100000,
    };
}

/**
 * An open CLP debt with Ana that the user owes.
 */
function aDebt(id: string, overrides: Partial<Debt> = {}): Debt {
    return {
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
        dueDate: null,
        paidAt: null,
        originId: null,
        originDebtId: null,
        ...overrides,
    };
}

/**
 * A payment Ana told about on a debt, not recorded yet.
 */
function aNotice(id: string, debtId: string, amount: number, paidAt: string): DebtPaymentNotice {
    return {
        ...stamps,
        id,
        userId: "user-1",
        debtId,
        sourceId: `source-${id}`,
        amount,
        paidAt,
        transactionId: null,
        dismissedAt: null,
    };
}

const types = [aType("arriendo", "EXPENSE"), aType("sueldo", "INCOME"), aType("super", "EXPENSE")];
const empty = {
    recurring: [],
    occurrences: [],
    purchases: [],
    cuotas: [],
    debts: [],
    notices: [],
    types,
};

/**
 * A CLP spending typed on 8 October 2026.
 */
function aDraft(overrides: Partial<MovementDraft> = {}): MovementDraft {
    return {
        direction: "OUT",
        amount: 450000,
        currency: "CLP",
        typeIds: [],
        day: "2026-10-08",
        ...overrides,
    };
}

describe("the occurrences a new movement may be", () => {
    const sources = {
        ...empty,
        recurring: [aRecurrence("Arriendo", "arriendo"), aRecurrence("Sueldo", "sueldo")],
        occurrences: [
            anOccurrence(
                "arriendo-oct",
                { recurringTransactionId: "Arriendo" },
                "2026-10-05",
                450000,
            ),
            anOccurrence("sueldo-oct", { recurringTransactionId: "Sueldo" }, "2026-10-05", 450000),
        ],
    };

    it("offers a pending occurrence due near the day for about the same amount, linked to its payment", () => {
        expect(pendingMatches(aDraft({ amount: 440000 }), sources)).toEqual([
            {
                key: "arriendo-oct",
                kind: "OCCURRENCE",
                direction: "OUT",
                name: "Arriendo",
                amount: 450000,
                currency: "CLP",
                day: "2026-10-05",
                to: "/movimientos/nueva?instancia=arriendo-oct",
            },
        ]);
    });

    it("offers it for its category even when the amount changed this time", () => {
        const draft = aDraft({ amount: 300000, typeIds: ["arriendo"] });

        expect(pendingMatches(draft, sources).map((match) => match.key)).toEqual(["arriendo-oct"]);
    });

    it("leaves out an income occurrence for a spending, and the other way around", () => {
        expect(pendingMatches(aDraft({ direction: "IN" }), sources).map((m) => m.key)).toEqual([
            "sueldo-oct",
        ]);
    });

    it("leaves out what is due far from the day, already paid, or in another currency", () => {
        const far = {
            ...sources,
            occurrences: [{ ...sources.occurrences[0], date: "2026-11-05" }],
        };
        const paid = {
            ...sources,
            occurrences: [{ ...sources.occurrences[0], status: "PAID" as const }],
        };

        expect(pendingMatches(aDraft(), far)).toEqual([]);
        expect(pendingMatches(aDraft(), paid)).toEqual([]);
        expect(pendingMatches(aDraft({ currency: "USD" }), sources)).toEqual([]);
    });

    it("says nothing about a movement unlike anything pending", () => {
        expect(pendingMatches(aDraft({ amount: 12990, typeIds: ["super"] }), sources)).toEqual([]);
    });
});

describe("the cuotas a new movement may be", () => {
    it("offers a pending cuota due near the day for about its amount", () => {
        const sources = {
            ...empty,
            purchases: [aPurchase("Notebook")],
            cuotas: [
                anOccurrence("nb-1", { installmentPurchaseId: "Notebook" }, "2026-10-10", 100000),
            ],
        };

        expect(pendingMatches(aDraft({ amount: 100000 }), sources)).toEqual([
            expect.objectContaining({
                key: "nb-1",
                kind: "CUOTA",
                to: "/movimientos/nueva?instancia=nb-1",
            }),
        ]);
    });
});

describe("the debts a new movement may pay", () => {
    it("offers a debt the user owes for about what is left of it, and one owed to them for an income", () => {
        const sources = {
            ...empty,
            debts: [
                aDebt("Almuerzo", { amount: 30000, paidAmount: 10000 }),
                aDebt("Préstamo", { direction: "RECEIVABLE", amount: 20000 }),
            ],
        };

        expect(pendingMatches(aDraft({ amount: 20000 }), sources)).toEqual([
            expect.objectContaining({
                key: "Almuerzo",
                kind: "DEBT",
                amount: 20000,
                day: null,
                to: "/movimientos/nueva?deuda=Almuerzo",
            }),
        ]);
        expect(
            pendingMatches(aDraft({ direction: "IN", amount: 20000 }), sources).map((m) => m.key),
        ).toEqual(["Préstamo"]);
    });

    it("leaves out a debt that cannot take a payment: settled, unanswered, or without a person", () => {
        const sources = {
            ...empty,
            debts: [
                aDebt("Pagada", { status: "PAID", paidAmount: 20000 }),
                aDebt("Sin responder", {
                    createdByUserId: "user-ana",
                    sharedId: "ana-1",
                    approvalStatus: "PENDING",
                }),
                aDebt("Purgada", { contactId: null }),
            ],
        };

        expect(pendingMatches(aDraft({ amount: 20000 }), sources)).toEqual([]);
    });
});

describe("the payment notices a new movement may be", () => {
    it("offers a payment a connected person told about, to record from the inbox", () => {
        const sources = {
            ...empty,
            debts: [aDebt("Préstamo", { direction: "RECEIVABLE", amount: 50000 })],
            notices: [aNotice("aviso", "Préstamo", 25000, "2026-10-07T18:00:00.000Z")],
        };

        expect(pendingMatches(aDraft({ direction: "IN", amount: 25000 }), sources)).toEqual([
            expect.objectContaining({ key: "aviso", kind: "NOTICE", to: "/avisos" }),
        ]);
    });

    it("leaves out a notice already recorded or set aside", () => {
        const notice = aNotice("aviso", "Préstamo", 25000, "2026-10-07T18:00:00.000Z");
        const sources = {
            ...empty,
            debts: [aDebt("Préstamo", { direction: "RECEIVABLE", amount: 50000 })],
            notices: [
                { ...notice, transactionId: "tx" },
                { ...notice, id: "otro", dismissedAt: "2026-10-08T12:00:00.000Z" },
            ],
        };

        expect(pendingMatches(aDraft({ direction: "IN", amount: 25000 }), sources)).toEqual([]);
    });
});

describe("the order of what is offered", () => {
    it("puts the closest amount first, and offers three at most", () => {
        const sources = {
            ...empty,
            debts: [
                aDebt("a", { amount: 21000 }),
                aDebt("b", { amount: 20000 }),
                aDebt("c", { amount: 19000 }),
                aDebt("d", { amount: 20500 }),
            ],
        };

        expect(pendingMatches(aDraft({ amount: 20000 }), sources).map((m) => m.key)).toEqual([
            "b",
            "d",
            "a",
        ]);
    });
});
