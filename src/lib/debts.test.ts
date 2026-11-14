import { describe, expect, it } from "vitest";
import {
    NO_CONTACT,
    contactName,
    debtDay,
    filterDebts,
    outstanding,
    readDebtFilters,
    remaining,
    surplus,
    writeDebtFilters,
    type DebtFilters,
} from "./debts";
import type { Contact, Debt, TransactionType } from "../types";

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
        isImplicit: false,
    };
}

const none: DebtFilters = {
    direction: null,
    state: null,
    contactId: null,
    typeId: null,
    dateField: "DATE",
    month: null,
    from: null,
    to: null,
    origin: null,
    name: "",
};

const tz = "America/Santiago";

describe("readDebtFilters and writeDebtFilters", () => {
    it("open on the debts still owed, and go back and forth through the URL", () => {
        const filters: DebtFilters = {
            direction: "RECEIVABLE",
            state: "SETTLED",
            contactId: "ana",
            typeId: "salud",
            dateField: "DUE",
            month: "2026-10",
            from: "2026-09-01",
            to: "2026-09-30",
            origin: "2026-09",
            name: "almuerzo",
        };

        expect(readDebtFilters(new URLSearchParams()).state).toBe("OPEN");
        expect(readDebtFilters(new URLSearchParams()).dateField).toBe("DATE");
        expect(readDebtFilters(writeDebtFilters(filters))).toEqual(filters);
        expect(readDebtFilters(writeDebtFilters({ ...none, state: null })).state).toBeNull();
    });

    it("still read the due month the summary used to link with, so a remembered link keeps working", () => {
        const filters = readDebtFilters(new URLSearchParams("vence=2026-10"));

        expect(filters.dateField).toBe("DUE");
        expect(filters.month).toBe("2026-10");
    });

    it("ignore a malformed month or day rather than failing", () => {
        const filters = readDebtFilters(
            new URLSearchParams(
                "mes=2026-13&vence=octubre&origen=octubre&desde=01/09/2026&hasta=2026-9-30",
            ),
        );

        expect(filters.month).toBeNull();
        expect(filters.dateField).toBe("DATE");
        expect(filters.origin).toBeNull();
        expect(filters.from).toBeNull();
        expect(filters.to).toBeNull();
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
            filterDebts(debts, { ...none, ...filters }, types, tz).map((debt) => debt.name);

        expect(names({ state: "OPEN" })).toEqual(["Dentista", "Préstamo", "De Beto", "Líder"]);
        expect(names({ state: "SETTLED" })).toEqual(["Pagada", "Anulada", "Purgada"]);
        expect(names({ direction: "RECEIVABLE" })).toEqual(["Préstamo"]);
        expect(names({ contactId: "beto" })).toEqual(["De Beto"]);
        expect(names({ contactId: NO_CONTACT })).toEqual(["Purgada"]);
        expect(names({ typeId: "mercaderia" })).toEqual(["Líder"]);
        expect(names({ name: "lider" })).toEqual(["Líder"]);
    });

    it("narrows a month by the day each debt arose, also on a mirror whose transaction is the other side's", () => {
        const debts = [
            aDebt("Septiembre", { date: "2026-09-12", dueDate: "2026-10-20" }),
            // Registered by the other side in October for a September dinner:
            // the mirror has no item here, only the date its creator gave it.
            aDebt("Espejo", {
                date: "2026-09-28",
                createdByUserId: "user-2",
                sharedId: "their-debt",
                createdAt: "2026-10-03T12:00:00.000Z",
            }),
            aDebt("Octubre", { date: "2026-10-01" }),
        ];

        expect(
            filterDebts(debts, { ...none, month: "2026-09" }, types, tz).map((d) => d.name),
        ).toEqual(["Septiembre", "Espejo"]);
    });

    it("narrows by the due date when asked, leaving out the debts without one", () => {
        const debts = [
            aDebt("Octubre", { date: "2026-09-28", dueDate: "2026-10-20" }),
            aDebt("Noviembre", { date: "2026-10-02", dueDate: "2026-11-01" }),
            aDebt("Sin fecha", { date: "2026-10-05" }),
        ];
        const names = (filters: Partial<DebtFilters>): string[] =>
            filterDebts(debts, { ...none, dateField: "DUE", ...filters }, types, tz).map(
                (debt) => debt.name,
            );

        expect(names({ month: "2026-10" })).toEqual(["Octubre"]);
        expect(names({ from: "2026-10-15" })).toEqual(["Octubre", "Noviembre"]);
        expect(names({})).toEqual(["Octubre", "Noviembre", "Sin fecha"]);
    });

    it("narrows by the month an adjudicated debt weighs on, the others left out", () => {
        const debts = [
            aDebt("Manual", { date: "2026-09-10" }),
            aDebt("De la farmacia", {
                direction: "RECEIVABLE",
                originId: "farmacia-0",
                date: "2026-09-12",
            }),
        ];

        expect(
            filterDebts(debts, { ...none, origin: "2026-09" }, types, tz).map((d) => d.name),
        ).toEqual(["De la farmacia"]);
    });

    it("narrows by a range of days, either end included and optional, which replaces the month", () => {
        const debts = [
            aDebt("Antes", { date: "2026-08-31" }),
            aDebt("Primero", { date: "2026-09-01" }),
            aDebt("Último", { date: "2026-09-30", dueDate: "2027-01-01" }),
            aDebt("Después", { date: "2026-10-01" }),
        ];
        const names = (filters: Partial<DebtFilters>): string[] =>
            filterDebts(debts, { ...none, ...filters }, types, tz).map((debt) => debt.name);

        expect(names({ from: "2026-09-01", to: "2026-09-30" })).toEqual(["Último", "Primero"]);
        expect(names({ from: "2026-09-30", month: "2026-08" })).toEqual(["Último", "Después"]);
        expect(names({ to: "2026-09-01" })).toEqual(["Antes", "Primero"]);
    });

    it("lists by due date, those without one last", () => {
        const debts = [
            aDebt("Sin fecha"),
            aDebt("Tarde", { dueDate: "2026-12-01" }),
            aDebt("Pronto", { dueDate: "2026-10-05" }),
        ];

        expect(filterDebts(debts, none, types, tz).map((debt) => debt.name)).toEqual([
            "Pronto",
            "Tarde",
            "Sin fecha",
        ]);
    });
});

describe("debtDay", () => {
    it("falls back on the day a debt was registered, where the user lives, when a row pulled before the cloud had dates lacks one", () => {
        // 22:00 of 4 October in Santiago, already the 5th in UTC.
        const old: Partial<Debt> = { ...aDebt("Vieja"), createdAt: "2026-10-05T01:00:00.000Z" };
        delete old.date;

        expect(debtDay(old as Debt, tz)).toBe("2026-10-04");
        expect(debtDay(aDebt("Nueva", { date: "2026-09-30" }), tz)).toBe("2026-09-30");
    });
});

describe("outstanding", () => {
    it("adds what is left of the open debts one way in the base currency, a cancelled one owing nothing", () => {
        const debts = [
            aDebt("Pendiente"),
            aDebt("En parte", { status: "PARTIALLY_PAID", paidAmount: 5000 }),
            aDebt("En dólares", { currency: "USD", amount: 10, exchangeRate: 950 }),
            aDebt("Anulada", { status: "CANCELLED" }),
            aDebt("A favor", { direction: "RECEIVABLE" }),
        ];

        expect(outstanding(debts, "PAYABLE")).toBe(20000 + 15000 + 9500);
        expect(outstanding(debts, "RECEIVABLE")).toBe(20000);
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
