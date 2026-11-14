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
 * Decisions 158 and 162: what a new movement may really be, among the things
 * already waiting to be registered from somewhere else, so the user does not
 * register it twice. Only what has a name like it and an amount within 1.000.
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
        isImplicit: false,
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
        lines: [],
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
    contacts: [{ id: "ana", name: "Ana" }],
};

/**
 * A CLP spending typed on 8 October 2026 on the checking account.
 */
function aDraft(overrides: Partial<MovementDraft> = {}): MovementDraft {
    return {
        direction: "OUT",
        amount: 450000,
        currency: "CLP",
        names: [],
        day: "2026-10-08",
        accountId: "rut",
        ...overrides,
    };
}

/**
 * The keys of what is offered for a draft.
 */
function keysFor(draft: MovementDraft, sources: Parameters<typeof pendingMatches>[1]): string[] {
    return pendingMatches(draft, sources).map((match) => match.key);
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

    it("offers a pending occurrence with its name, near the day and within 1.000, carrying what was typed to its payment", () => {
        expect(pendingMatches(aDraft({ names: ["Arriendo"], amount: 449500 }), sources)).toEqual([
            {
                key: "arriendo-oct",
                kind: "OCCURRENCE",
                direction: "OUT",
                name: "Arriendo",
                amount: 450000,
                currency: "CLP",
                day: "2026-10-05",
                to: "/movimientos/nueva?instancia=arriendo-oct&monto=449500&dia=2026-10-08&cuenta=rut",
            },
        ]);
    });

    it("leaves out one of the same amount under another name, so a look-alike amount is not enough", () => {
        expect(keysFor(aDraft({ names: ["Supermercado"] }), sources)).toEqual([]);
        expect(keysFor(aDraft({ names: [] }), sources)).toEqual([]);
    });

    it("leaves out one with its name but more than 1.000 away", () => {
        expect(keysFor(aDraft({ names: ["Arriendo"], amount: 448999 }), sources)).toEqual([]);
        expect(keysFor(aDraft({ names: ["Arriendo"], amount: 449000 }), sources)).toEqual([
            "arriendo-oct",
        ]);
    });

    it("leaves out an income occurrence for a spending, and the other way around", () => {
        const draft = aDraft({ direction: "IN", names: ["Arriendo", "Sueldo"] });

        expect(keysFor(draft, sources)).toEqual(["sueldo-oct"]);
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
        const draft = aDraft({ names: ["Arriendo"] });

        expect(pendingMatches(draft, far)).toEqual([]);
        expect(pendingMatches(draft, paid)).toEqual([]);
        expect(pendingMatches({ ...draft, currency: "USD" }, sources)).toEqual([]);
    });
});

describe("what counts as a name like the movement's", () => {
    const sources = {
        ...empty,
        recurring: [aRecurrence("Arriendo depto", "arriendo"), aRecurrence("Pago luz", "arriendo")],
        occurrences: [
            anOccurrence(
                "depto",
                { recurringTransactionId: "Arriendo depto" },
                "2026-10-05",
                450000,
            ),
            anOccurrence("luz", { recurringTransactionId: "Pago luz" }, "2026-10-05", 450000),
        ],
    };

    it("finds a shared word whatever the case, accents, or whether it is the movement's name or a line's", () => {
        expect(keysFor(aDraft({ names: ["ARRIENDO noviembre"] }), sources)).toEqual(["depto"]);
        expect(keysFor(aDraft({ names: ["Súper", "Arriéndo"] }), sources)).toEqual(["depto"]);
    });

    it("takes a word that starts the other, or a long one a letter off, but not two", () => {
        expect(keysFor(aDraft({ names: ["Arriendos"] }), sources)).toEqual(["depto"]);
        expect(keysFor(aDraft({ names: ["Arrendo"] }), sources)).toEqual(["depto"]);
        expect(keysFor(aDraft({ names: ["Arirendo"] }), sources)).toEqual([]);
    });

    it("ignores words that say nothing, so two different payments do not look alike", () => {
        expect(keysFor(aDraft({ names: ["Pago de agua"] }), sources)).toEqual([]);
        expect(keysFor(aDraft({ names: ["Cuota 3 de 6"] }), sources)).toEqual([]);
    });
});

describe("the cuotas a new movement may be", () => {
    it("offers a pending cuota with its name, near the day and within 1.000", () => {
        const sources = {
            ...empty,
            purchases: [aPurchase("Notebook")],
            cuotas: [
                anOccurrence("nb-1", { installmentPurchaseId: "Notebook" }, "2026-10-10", 100000),
            ],
        };

        expect(pendingMatches(aDraft({ names: ["Notebook"], amount: 100000 }), sources)).toEqual([
            expect.objectContaining({
                key: "nb-1",
                kind: "CUOTA",
                to: "/movimientos/nueva?instancia=nb-1&monto=100000&dia=2026-10-08&cuenta=rut",
            }),
        ]);
        expect(keysFor(aDraft({ names: ["Zapatillas"], amount: 100000 }), sources)).toEqual([]);
    });
});

describe("the debts a new movement may pay", () => {
    it("offers a debt the user owes for what is left of it, and one owed to them for an income", () => {
        const sources = {
            ...empty,
            debts: [
                aDebt("Almuerzo", { amount: 30000, paidAmount: 10000 }),
                aDebt("Préstamo", { direction: "RECEIVABLE", amount: 20000 }),
            ],
        };
        const income = aDraft({ direction: "IN", names: ["Préstamo"], amount: 20000 });

        expect(pendingMatches(aDraft({ names: ["Almuerzo"], amount: 20000 }), sources)).toEqual([
            expect.objectContaining({
                key: "Almuerzo",
                kind: "DEBT",
                amount: 20000,
                day: null,
                to: "/movimientos/nueva?deuda=Almuerzo&monto=20000&dia=2026-10-08&cuenta=rut",
            }),
        ]);
        expect(keysFor(income, sources)).toEqual(["Préstamo"]);
    });

    it("takes the name of the debt's person too, which is how a payment to them is often named", () => {
        const sources = { ...empty, debts: [aDebt("Almuerzo")] };
        const toAna = aDraft({ names: ["Transferencia a Ana"], amount: 20000 });
        const toPedro = aDraft({ names: ["Transferencia a Pedro"], amount: 20000 });

        expect(keysFor(toAna, sources)).toEqual(["Almuerzo"]);
        expect(keysFor(toPedro, sources)).toEqual([]);
    });

    it("measures the 1.000 in the base currency, so a dollar debt is not 1.000 dollars wide", () => {
        const sources = {
            ...empty,
            debts: [aDebt("Hotel", { currency: "USD", amount: 21, exchangeRate: 950 })],
        };
        const draft = aDraft({ names: ["Hotel"], currency: "USD" });

        expect(keysFor({ ...draft, amount: 20 }, sources)).toEqual(["Hotel"]);
        expect(keysFor({ ...draft, amount: 19 }, sources)).toEqual([]);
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
        const draft = aDraft({ names: ["Pagada", "Sin responder", "Purgada"], amount: 20000 });

        expect(pendingMatches(draft, sources)).toEqual([]);
    });
});

describe("the payment notices a new movement may be", () => {
    it("offers a payment a connected person told about, to record from the inbox", () => {
        const sources = {
            ...empty,
            debts: [aDebt("Préstamo", { direction: "RECEIVABLE", amount: 50000 })],
            notices: [aNotice("aviso", "Préstamo", 25000, "2026-10-07T18:00:00.000Z")],
        };
        const draft = aDraft({ direction: "IN", names: ["Ana me pagó"], amount: 25000 });

        expect(pendingMatches(draft, sources)).toEqual([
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
        const draft = aDraft({ direction: "IN", names: ["Préstamo"], amount: 25000 });

        expect(pendingMatches(draft, sources)).toEqual([]);
    });
});

describe("the order of what is offered", () => {
    it("puts the closest amount first, and offers three at most", () => {
        const sources = {
            ...empty,
            debts: [
                aDebt("a", { name: "Almuerzo", amount: 21000 }),
                aDebt("b", { name: "Almuerzo", amount: 20000 }),
                aDebt("c", { name: "Almuerzo", amount: 19000 }),
                aDebt("d", { name: "Almuerzo", amount: 20500 }),
            ],
        };

        expect(keysFor(aDraft({ names: ["Almuerzo"], amount: 20000 }), sources)).toEqual([
            "b",
            "d",
            "a",
        ]);
    });
});
