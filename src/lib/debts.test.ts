import { describe, expect, it } from "vitest";
import {
    NO_CONTACT,
    contactName,
    filterDebts,
    originMonths,
    readDebtFilters,
    remaining,
    surplus,
    writeDebtFilters,
    type DebtFilters,
} from "./debts";
import type { Contact, Debt, Transaction, TransactionItem, TransactionType } from "../types";

/**
 * The list of debts (RF9): what a link from the month's summary narrows it
 * to, and what is left or overpaid of each.
 */

const stamps = {
    createdAt: "2026-10-01T12:00:00.000Z",
    updatedAt: "2026-10-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * A CLP debt with Ana in Salud, owed by the user and open, unless told
 * otherwise.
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
        dueDate: null,
        paidAt: null,
        originId: null,
        originDebtId: null,
        ...overrides,
    };
}

/**
 * An expense type, a root unless given a parent.
 */
function aType(id: string, parentId: string | null = null): TransactionType {
    return {
        ...stamps,
        id,
        userId: "user-1",
        parentId,
        name: id,
        icon: "🧾",
        color: "#64748b",
        kind: "EXPENSE",
        isSystem: false,
    };
}

const none: DebtFilters = {
    direction: null,
    state: null,
    contactId: null,
    typeId: null,
    due: null,
    origin: null,
    name: "",
};

describe("readDebtFilters and writeDebtFilters", () => {
    it("open on the debts still owed, and go back and forth through the URL", () => {
        const filters: DebtFilters = {
            direction: "RECEIVABLE",
            state: "SETTLED",
            contactId: "ana",
            typeId: "salud",
            due: "2026-10",
            origin: "2026-09",
            name: "almuerzo",
        };

        expect(readDebtFilters(new URLSearchParams()).state).toBe("OPEN");
        expect(readDebtFilters(writeDebtFilters(filters))).toEqual(filters);
        expect(readDebtFilters(writeDebtFilters({ ...none, state: null })).state).toBeNull();
    });

    it("ignore a malformed month rather than failing", () => {
        const filters = readDebtFilters(new URLSearchParams("vence=2026-13&origen=octubre"));

        expect(filters.due).toBeNull();
        expect(filters.origin).toBeNull();
    });
});

describe("filterDebts", () => {
    const types = [aType("salud"), aType("mercaderia"), aType("super", "mercaderia")];

    it("narrows by who owes, state, person, category with its subcategories, and name", () => {
        const debts = [
            aDebt("Dentista"),
            aDebt("Préstamo", { direction: "RECEIVABLE" }),
            aDebt("Pagada", { status: "PAID" }),
            aDebt("Anulada", { status: "CANCELLED" }),
            aDebt("De Beto", { contactId: "beto" }),
            aDebt("Líder", { typeId: "super" }),
            aDebt("Purgada", { contactId: null, status: "PAID" }),
            aDebt("Borrada", { deletedAt: "2026-10-02T12:00:00.000Z" }),
        ];
        const names = (filters: Partial<DebtFilters>): string[] =>
            filterDebts(debts, { ...none, ...filters }, types, new Map()).map((debt) => debt.name);

        expect(names({ state: "OPEN" })).toEqual(["Dentista", "Préstamo", "De Beto", "Líder"]);
        expect(names({ state: "SETTLED" })).toEqual(["Pagada", "Anulada", "Purgada"]);
        expect(names({ direction: "RECEIVABLE" })).toEqual(["Préstamo"]);
        expect(names({ contactId: "beto" })).toEqual(["De Beto"]);
        expect(names({ contactId: NO_CONTACT })).toEqual(["Purgada"]);
        expect(names({ typeId: "mercaderia" })).toEqual(["Líder"]);
        expect(names({ name: "lider" })).toEqual(["Líder"]);
    });

    it("narrows by the month a debt is due, and the month it weighs on as adjudicated", () => {
        const debts = [
            aDebt("Octubre", { dueDate: "2026-10-20" }),
            aDebt("Noviembre", { dueDate: "2026-11-01" }),
            aDebt("Sin fecha"),
            aDebt("De la farmacia", { direction: "RECEIVABLE", originId: "farmacia-0" }),
        ];
        const origins = new Map([["De la farmacia", "2026-09"]]);

        expect(
            filterDebts(debts, { ...none, due: "2026-10" }, types, origins).map((d) => d.name),
        ).toEqual(["Octubre"]);
        expect(
            filterDebts(debts, { ...none, origin: "2026-09" }, types, origins).map((d) => d.name),
        ).toEqual(["De la farmacia"]);
    });

    it("lists by due date, those without one last", () => {
        const debts = [
            aDebt("Sin fecha"),
            aDebt("Tarde", { dueDate: "2026-12-01" }),
            aDebt("Pronto", { dueDate: "2026-10-05" }),
        ];

        expect(filterDebts(debts, none, types, new Map()).map((debt) => debt.name)).toEqual([
            "Pronto",
            "Tarde",
            "Sin fecha",
        ]);
    });
});

describe("originMonths", () => {
    it("places an adjudicated debt in the month of its item's transaction where the user lives", () => {
        // 23:00 of 30 September in Santiago, already October in UTC.
        const transaction: Transaction & { items: TransactionItem[] } = {
            ...stamps,
            id: "farmacia",
            userId: "user-1",
            accountId: "rut",
            accountRate: null,
            name: "Farmacia",
            timestamp: "2026-10-01T02:00:00.000Z",
            statementId: null,
            paidDebtId: null,
            scheduledOccurrenceId: null,
            transferId: null,
            items: [
                {
                    ...stamps,
                    id: "farmacia-0",
                    userId: "user-1",
                    transactionId: "farmacia",
                    typeId: "salud",
                    name: "Farmacia",
                    currency: "CLP",
                    quantity: 1,
                    amount: -30000,
                    exchangeRate: 1,
                    baseAmount: -30000,
                    position: 0,
                },
            ],
        };
        const debts = [aDebt("ana", { originId: "farmacia-0" }), aDebt("manual")];

        expect(originMonths(debts, [transaction], "America/Santiago")).toEqual(
            new Map([["ana", "2026-09"]]),
        );
    });
});

describe("remaining and surplus", () => {
    it("never go below zero, an overpaid debt owing nothing and showing what was extra", () => {
        expect(remaining(aDebt("d", { paidAmount: 5000 }))).toBe(15000);
        expect(remaining(aDebt("d", { paidAmount: 25000 }))).toBe(0);
        expect(surplus(aDebt("d", { paidAmount: 25000 }))).toBe(5000);
        expect(surplus(aDebt("d", { paidAmount: 5000 }))).toBe(0);
    });
});

describe("contactName", () => {
    it("keeps a deleted person's name, and says when the person was purged", () => {
        const contacts: Contact[] = [
            {
                ...stamps,
                id: "ana",
                userId: "user-1",
                linkedUserId: null,
                name: "Ana",
                status: "NONE",
                debtPermission: "NONE",
                deletedAt: "2026-10-02T12:00:00.000Z",
            },
        ];

        expect(contactName("ana", contacts)).toBe("Ana (eliminada)");
        expect(contactName(null, contacts)).toBe("Sin persona (purgada)");
    });
});
