import { afterEach, describe, expect, it, vi } from "vitest";
import {
    currentYearMonth,
    DEFAULT_TYPES,
    formatYearMonth,
    joinYearMonth,
    leafBudget,
    plannedBudget,
    selectableTypes,
    typeLabel,
    splitYearMonth,
    TYPE_COLORS,
    TYPE_ICONS,
} from "./transactionTypes";
import type { Budget, BudgetRule, TransactionType } from "../types";

afterEach(() => {
    vi.useRealTimers();
});

describe("DEFAULT_TYPES", () => {
    it("holds the roots RF3 lists, so every user starts with the same catalogue", () => {
        const roots = DEFAULT_TYPES.filter((type) => type.parentKey === null);

        expect(roots.map((type) => type.name).sort()).toEqual(
            [
                "Mercadería",
                "Casa",
                "Movilización",
                "Hobbies",
                "Servicios",
                "Salidas",
                "Deudas",
                "Mascotas",
                "Salud",
                "Ropa/Accesorios",
                "Educación",
                "Regalos",
                "Tecnología",
                "Viajes/Paseos",
                "Sueldo",
                "Intereses y reajustes",
                "Ventas",
                "Giro",
                "Ahorro",
                "Otros",
                "Otros ingresos",
                "Traspaso",
            ].sort(),
        );
    });

    it("holds the subcategories RF3 lists under their parents", () => {
        /**
         * The names of the subcategories under a default root.
         */
        function childrenOf(key: string): string[] {
            return DEFAULT_TYPES.filter((type) => type.parentKey === key).map((type) => type.name);
        }

        expect(childrenOf("mercaderia")).toEqual(["Supermercado", "Negocio", "Feria", "Otros"]);
        expect(childrenOf("casa")).toEqual(["Arriendo/Dividendo", "Servicios", "Otros"]);
        expect(childrenOf("movilizacion")).toEqual(["Metro", "Micro", "Uber", "Otros"]);
        expect(DEFAULT_TYPES.filter((type) => type.parentKey !== null)).toHaveLength(11);
    });

    it("hides each parent's Otros, which stands for the parent itself (decision 165)", () => {
        const hidden = DEFAULT_TYPES.filter((type) => type.isImplicit);
        expect(hidden.map((type) => type.key)).toEqual([
            "mercaderia/otros",
            "casa/otros",
            "movilizacion/otros",
        ]);
        expect(hidden.every((type) => type.name === "Otros")).toBe(true);
    });

    it("keeps the default tree valid: one level deep, a child with its parent's kind, never under a wildcard", () => {
        const byKey = new Map(DEFAULT_TYPES.map((type) => [type.key, type]));

        for (const child of DEFAULT_TYPES.filter((type) => type.parentKey !== null)) {
            const parent = byKey.get(child.parentKey ?? "");
            expect(parent?.parentKey).toBeNull();
            expect(parent?.isSystem).toBe(false);
            expect(child.kind).toBe(parent?.kind);
            expect(child.isSystem).toBe(false);
        }
    });

    it("has exactly one wildcard per kind, which is where purging reassigns to (decision 13)", () => {
        const wildcards = DEFAULT_TYPES.filter((type) => type.isSystem);

        expect(wildcards.map((type) => [type.kind, type.name]).sort()).toEqual([
            ["EXPENSE", "Otros"],
            ["INCOME", "Otros ingresos"],
            ["TRANSFER", "Traspaso"],
        ]);
    });

    it("classifies income and transfers apart, since only expenses take part in budgets", () => {
        const byKind = (kind: string): string[] =>
            DEFAULT_TYPES.filter((type) => type.kind === kind)
                .map((type) => type.name)
                .sort();

        expect(byKind("INCOME")).toEqual([
            "Intereses y reajustes",
            "Otros ingresos",
            "Sueldo",
            "Ventas",
        ]);
        expect(byKind("TRANSFER")).toEqual(["Ahorro", "Giro", "Traspaso"]);
        expect(byKind("EXPENSE")).toHaveLength(26);
    });

    it("uses unique keys, since each type's id is derived from its key", () => {
        const keys = new Set(DEFAULT_TYPES.map((type) => type.key));

        expect(keys.size).toBe(DEFAULT_TYPES.length);
    });

    it("only uses colors and icons the editor offers, so editing a default shows its current choice", () => {
        for (const type of DEFAULT_TYPES) {
            expect(TYPE_COLORS.map((color) => color.value)).toContain(type.color);
            expect(TYPE_ICONS).toContain(type.icon);
        }
    });
});

describe("currentYearMonth", () => {
    it("uses the user's time zone, not UTC, at the edge of a month", () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        // 23:30 on 30 September in Santiago is already October in UTC.
        vi.setSystemTime(new Date("2026-10-01T02:30:00.000Z"));

        expect(currentYearMonth("America/Santiago")).toBe("2026-09");
        expect(currentYearMonth("UTC")).toBe("2026-10");
    });
});

describe("splitYearMonth", () => {
    it("reads the year and month numbers a budget row stores", () => {
        expect(splitYearMonth("2026-09")).toEqual({ year: 2026, month: 9 });
    });
});

describe("joinYearMonth", () => {
    it("pads the month, so months keep sorting chronologically as text", () => {
        expect(joinYearMonth(2026, 9)).toBe("2026-09");
        expect(joinYearMonth(2026, 10) > joinYearMonth(2026, 9)).toBe(true);
    });
});

describe("formatYearMonth", () => {
    it("names the month in Spanish", () => {
        expect(formatYearMonth("2026-09")).toBe("septiembre de 2026");
    });
});

describe("plannedBudget", () => {
    const entity = { createdAt: "", updatedAt: "", deletedAt: null };
    const rules: BudgetRule[] = [
        { ...entity, id: "r1", typeId: "t", validFrom: "2026-01", amount: 300000 },
        { ...entity, id: "r2", typeId: "t", validFrom: "2026-08", amount: 350000 },
        { ...entity, id: "r3", typeId: "other", validFrom: "2026-01", amount: 1 },
    ];
    const months: Budget[] = [
        { ...entity, id: "b1", typeId: "t", year: 2026, month: 9, amount: 0 },
        { ...entity, id: "b2", typeId: "t", year: 2026, month: 10, amount: 5, deletedAt: "x" },
    ];

    it("keeps past months on the constant they had, so editing it never moves them (decision 11)", () => {
        expect(plannedBudget("t", "2026-07", rules, months)).toBe(300000);
        expect(plannedBudget("t", "2026-08", rules, months)).toBe(350000);
        expect(plannedBudget("t", "2027-03", rules, months)).toBe(350000);
    });

    it("lets a month's own budget win, even a zero, which differs from having none", () => {
        expect(plannedBudget("t", "2026-09", rules, months)).toBe(0);
    });

    it("ignores a cleared month and falls back to the constant", () => {
        expect(plannedBudget("t", "2026-10", rules, months)).toBe(350000);
    });

    it("gives none before the first constant", () => {
        expect(plannedBudget("t", "2025-12", rules, months)).toBeNull();
    });
});

describe("type pickers", () => {
    /**
     * A type with every entity field filled in.
     */
    function aType(
        id: string,
        name: string,
        overrides: Partial<TransactionType> = {},
    ): TransactionType {
        return {
            id,
            name,
            createdAt: "2026-09-29T12:00:00.000Z",
            updatedAt: "2026-09-29T12:00:00.000Z",
            deletedAt: null,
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

    const casa = aType("casa", "Casa");
    const casaOtros = aType("casa-otros", "Otros", { parentId: "casa" });
    const otros = aType("otros", "Otros", { isSystem: true });
    const salud = aType("salud", "Salud");
    const viejo = aType("viejo", "Viejo", { deletedAt: "2026-09-29T13:00:00.000Z" });
    const mascotas = aType("mascotas", "Mascotas");
    const gato = aType("gato", "Gato", {
        parentId: "mascotas",
        deletedAt: "2026-09-29T13:00:00.000Z",
    });
    const types = [casa, casaOtros, otros, salud, viejo, mascotas, gato];

    it("names a subcategory with its parent, since several share a name", () => {
        expect(typeLabel(casaOtros, types)).toBe("Casa › Otros");
        expect(typeLabel(otros, types)).toBe("Otros");
    });

    it("names a parent's hidden Otros as the parent, which is what the user picks", () => {
        const comida = aType("comida", "Comida");
        const hidden = aType("comida-resto", "Otros", { parentId: "comida", isImplicit: true });
        const delivery = aType("delivery", "Delivery", { parentId: "comida" });
        const family = [comida, hidden, delivery];

        expect(typeLabel(hidden, family)).toBe("Comida");
        expect(selectableTypes(family).map((type) => typeLabel(type, family))).toEqual([
            "Comida",
            "Comida › Delivery",
        ]);
    });

    it("offers only active leaves, whose items the month's totals add up", () => {
        // Casa has a child; Mascotas is a leaf again, its only child deleted.
        expect(selectableTypes(types).map((type) => type.id)).toEqual([
            "casa-otros",
            "mascotas",
            "otros",
            "salud",
        ]);
    });
});

describe("leafBudget", () => {
    /**
     * A type with every entity field filled in.
     */
    function aType(id: string, overrides: Partial<TransactionType> = {}): TransactionType {
        return {
            id,
            name: id,
            createdAt: "2026-09-29T12:00:00.000Z",
            updatedAt: "2026-09-29T12:00:00.000Z",
            deletedAt: null,
            userId: "user-1",
            parentId: "casa",
            icon: "🏠",
            color: "#78716c",
            kind: "EXPENSE",
            isSystem: false,
            isImplicit: false,
            ...overrides,
        };
    }

    /**
     * A constant budget from August 2026.
     */
    function rule(typeId: string, amount: number): BudgetRule {
        return {
            id: `${typeId}-rule`,
            createdAt: "",
            updatedAt: "",
            deletedAt: null,
            typeId,
            validFrom: "2026-08",
            amount,
        };
    }

    const hidden = aType("resto", { isImplicit: true });
    const arriendo = aType("arriendo");
    const luz = aType("luz");
    const types = [aType("casa", { parentId: null }), hidden, arriendo, luz];

    it("leaves for the parent itself what its subcategories do not use of the general budget", () => {
        const rules = [rule("resto", 500000), rule("arriendo", 400000), rule("luz", 30000)];

        expect(leafBudget(hidden, "2026-09", types, rules, [], "America/Santiago")).toBe(70000);
        expect(leafBudget(arriendo, "2026-09", types, rules, [], "America/Santiago")).toBe(400000);
    });

    it("never goes below zero, so subcategories that add up to more make the parent grow", () => {
        const rules = [rule("resto", 300000), rule("arriendo", 400000)];

        expect(leafBudget(hidden, "2026-09", types, rules, [], "America/Santiago")).toBe(0);
    });

    it("has none without a general budget, so the parent is just the sum of its subcategories", () => {
        const rules = [rule("arriendo", 400000)];

        expect(leafBudget(hidden, "2026-09", types, rules, [], "America/Santiago")).toBeNull();
    });

    it("stops counting a subcategory after the month it was deleted in (decision 37)", () => {
        const gone = { ...luz, deletedAt: "2026-09-15T12:00:00.000Z" };
        const rules = [rule("resto", 500000), rule("arriendo", 400000), rule("luz", 30000)];
        const family = [hidden, arriendo, gone];

        expect(leafBudget(gone, "2026-10", family, rules, [], "America/Santiago")).toBeNull();
        expect(leafBudget(hidden, "2026-09", family, rules, [], "America/Santiago")).toBe(70000);
        expect(leafBudget(hidden, "2026-10", family, rules, [], "America/Santiago")).toBe(100000);
    });
});
