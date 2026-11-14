import { format } from "date-fns";
import { es } from "date-fns/locale";
import type { Budget, BudgetRule, TransactionType, TypeKind, YearMonth } from "../types";
import { dateFormat } from "./intl";
import { timestampToDay } from "./transactions";

/** How each kind is named in the interface (RF3's "naturaleza"). */
export const TYPE_KIND_LABELS: Record<TypeKind, string> = {
    EXPENSE: "Gasto",
    INCOME: "Ingreso",
    TRANSFER: "Traspaso",
};

/**
 * The colors a type can take, with the name a screen reader announces. A closed
 * palette rather than a free picker, so every category stays legible on the
 * same background.
 */
export const TYPE_COLORS = [
    { value: "#ef4444", label: "Rojo" },
    { value: "#f97316", label: "Naranjo" },
    { value: "#f59e0b", label: "Ámbar" },
    { value: "#84cc16", label: "Lima" },
    { value: "#22c55e", label: "Verde" },
    { value: "#14b8a6", label: "Turquesa" },
    { value: "#06b6d4", label: "Cian" },
    { value: "#3b82f6", label: "Azul" },
    { value: "#6366f1", label: "Índigo" },
    { value: "#8b5cf6", label: "Violeta" },
    { value: "#d946ef", label: "Fucsia" },
    { value: "#ec4899", label: "Rosado" },
    { value: "#78716c", label: "Piedra" },
    { value: "#64748b", label: "Gris" },
];

/** Emoji offered in the icon picker. Any emoji is valid; these are the shortcut. */
export const TYPE_ICONS = [
    "🛒",
    "🍽️",
    "☕",
    "🍻",
    "🎨",
    "🎮",
    "💡",
    "📱",
    "💳",
    "🐾",
    "💊",
    "🏥",
    "🚌",
    "🚗",
    "⛽",
    "👕",
    "🎓",
    "📚",
    "🎁",
    "🏧",
    "💼",
    "🏠",
    "🔧",
    "💻",
    "🔁",
    "✈️",
    "🧾",
    "📦",
    "💰",
    "📈",
    "👶",
    "💇",
    "🏋️",
    "🎬",
    "🎵",
    "⚽",
    "🧺",
    "🏪",
    "🥕",
    "🔑",
    "🏢",
    "🚇",
    "🚍",
    "🚕",
    "🐷",
    "🏷️",
];

/**
 * A default type as RF3 lists it. `key` is what its id is derived from, so it
 * must never change: every device has to derive the same id for the same type.
 * `parentKey` is the key of the root it hangs from, whose kind it shares.
 */
export interface DefaultType {
    key: string;
    name: string;
    icon: string;
    color: string;
    kind: TypeKind;
    isSystem: boolean;
    isImplicit: boolean;
    parentKey: string | null;
}

/**
 * What the hidden "Otros" is called where it is not hidden: a device with the
 * previous version shows it as an ordinary subcategory.
 */
export const IMPLICIT_NAME = "Otros";

/**
 * The types every user starts with (RF3), each root followed by its
 * subcategories. The last three are the wildcards (decision 13).
 *
 * Giro is a transfer by default, since it moves money from an account to cash;
 * whoever does not track cash can make it an expense. Ahorro is a transfer
 * too: the money stays the user's, in another account.
 */
export const DEFAULT_TYPES: DefaultType[] = [
    ...withChildren(root("mercaderia", "Mercadería", "🧺", "#22c55e", "EXPENSE"), [
        ["supermercado", "Supermercado", "🛒"],
        ["negocio", "Negocio", "🏪"],
        ["feria", "Feria", "🥕"],
    ]),
    ...withChildren(root("casa", "Casa", "🏠", "#78716c", "EXPENSE"), [
        ["arriendo", "Arriendo/Dividendo", "🔑"],
        ["servicios", "Servicios", "💡"],
    ]),
    ...withChildren(root("movilizacion", "Movilización", "🚌", "#3b82f6", "EXPENSE"), [
        ["metro", "Metro", "🚇"],
        ["micro", "Micro", "🚍"],
        ["uber", "Uber", "🚕"],
    ]),
    root("hobbies", "Hobbies", "🎨", "#d946ef", "EXPENSE"),
    root("servicios", "Servicios", "💡", "#f59e0b", "EXPENSE"),
    root("salidas", "Salidas", "🍻", "#f97316", "EXPENSE"),
    root("deudas", "Deudas", "💳", "#ef4444", "EXPENSE"),
    root("mascotas", "Mascotas", "🐾", "#84cc16", "EXPENSE"),
    root("salud", "Salud", "💊", "#14b8a6", "EXPENSE"),
    root("ropa", "Ropa/Accesorios", "👕", "#ec4899", "EXPENSE"),
    root("educacion", "Educación", "🎓", "#6366f1", "EXPENSE"),
    root("regalos", "Regalos", "🎁", "#8b5cf6", "EXPENSE"),
    root("tecnologia", "Tecnología", "💻", "#64748b", "EXPENSE"),
    root("viajes", "Viajes/Paseos", "✈️", "#06b6d4", "EXPENSE"),
    root("sueldo", "Sueldo", "💼", "#22c55e", "INCOME"),
    root("intereses", "Intereses y reajustes", "📈", "#14b8a6", "INCOME"),
    root("ventas", "Ventas", "🏷️", "#22c55e", "INCOME"),
    root("giro", "Giro", "🏧", "#64748b", "TRANSFER"),
    root("ahorro", "Ahorro", "🐷", "#ec4899", "TRANSFER"),
    { ...root("otros", "Otros", "📦", "#64748b", "EXPENSE"), isSystem: true },
    { ...root("otros-ingresos", "Otros ingresos", "💰", "#22c55e", "INCOME"), isSystem: true },
    { ...root("traspaso", "Traspaso", "🔁", "#64748b", "TRANSFER"), isSystem: true },
];

/**
 * An ordinary root type of the default list.
 */
function root(key: string, name: string, icon: string, color: string, kind: TypeKind): DefaultType {
    return { key, name, icon, color, kind, isSystem: false, isImplicit: false, parentKey: null };
}

/**
 * A default root followed by its subcategories, which take its kind and color,
 * and its hidden "Otros" (decision 165). A child's key is prefixed with its
 * parent's, so that the several "Otros" stay apart from each other and from
 * the wildcard. The hidden one keeps the key the visible "Otros" had before,
 * so it is the same row for those who had it.
 */
function withChildren(parent: DefaultType, children: [string, string, string][]): DefaultType[] {
    return [
        parent,
        ...children.map(([key, name, icon]) => ({
            ...parent,
            key: `${parent.key}/${key}`,
            name,
            icon,
            parentKey: parent.key,
        })),
        {
            ...parent,
            key: `${parent.key}/otros`,
            name: IMPLICIT_NAME,
            isImplicit: true,
            parentKey: parent.key,
        },
    ];
}

/**
 * Whether a type is the hidden "Otros" of a parent (decision 165). One that
 * lost its parent, as a late purge on the server can leave it, is an ordinary
 * root.
 */
export function isImplicit(type: TransactionType): boolean {
    return type.isImplicit && type.parentId !== null;
}

/**
 * The month it is now where the user lives. Budgets are per calendar month in
 * `User.timezone` (MODEL.md § User), so the device's own zone is not enough: on
 * the last evening of a month it may already be the next one in UTC.
 */
export function currentYearMonth(timezone: string): YearMonth {
    const parts = dateFormat(timezone, { year: "numeric", month: "2-digit" }).formatToParts(
        new Date(),
    );
    const year = parts.find((part) => part.type === "year")?.value ?? "";
    const month = parts.find((part) => part.type === "month")?.value ?? "";
    return `${year}-${month}`;
}

/**
 * Splits a `YYYY-MM` month into the year and month numbers `Budget` stores.
 */
export function splitYearMonth(yearMonth: YearMonth): { year: number; month: number } {
    const [year, month] = yearMonth.split("-").map(Number);
    return { year, month };
}

/**
 * The inverse of `splitYearMonth`. The month is padded, so months keep
 * sorting chronologically as text.
 */
export function joinYearMonth(year: number, month: number): YearMonth {
    return `${String(year)}-${String(month).padStart(2, "0")}`;
}

/**
 * The month that many months after this one, or before it when negative.
 */
export function shiftYearMonth(yearMonth: YearMonth, months: number): YearMonth {
    const { year, month } = splitYearMonth(yearMonth);
    const index = year * 12 + month - 1 + months;
    return joinYearMonth(Math.floor(index / 12), (index % 12) + 1);
}

/**
 * A month as the interface names it, such as "septiembre de 2026".
 */
export function formatYearMonth(yearMonth: YearMonth): string {
    const { year, month } = splitYearMonth(yearMonth);
    return format(new Date(year, month - 1, 1), "MMMM 'de' yyyy", { locale: es });
}

/**
 * The budget of a leaf in a month (MODEL.md § Reglas de cálculo): the month's
 * own budget, or else the latest constant in force then. Null when it has
 * neither, which the formulas read as zero but the interface shows as "no
 * budget".
 */
export function plannedBudget(
    typeId: string,
    yearMonth: YearMonth,
    rules: BudgetRule[],
    monthBudgets: Budget[],
): number | null {
    // The month's own budget wins, zero included.
    const { year, month } = splitYearMonth(yearMonth);
    const own = monthBudgets.find(
        (budget) =>
            budget.typeId === typeId &&
            budget.year === year &&
            budget.month === month &&
            !budget.deletedAt,
    );
    if (own) return own.amount;

    // Otherwise the constant with the latest start that is not after the month.
    const inForce = rules
        .filter((rule) => rule.typeId === typeId && !rule.deletedAt && rule.validFrom <= yearMonth)
        .sort((a, b) => b.validFrom.localeCompare(a.validFrom));
    return inForce[0]?.amount ?? null;
}

/**
 * How a type is named outside the tree of /categorias: a subcategory carries
 * its parent's name, since two can share theirs, and the hidden "Otros" is
 * the parent itself (decision 165).
 */
export function typeLabel(type: TransactionType, types: TransactionType[]): string {
    const parent = types.find((candidate) => candidate.id === type.parentId);
    if (!parent) return type.name;
    return isImplicit(type) ? parent.name : `${parent.name} › ${type.name}`;
}

/**
 * The visible children of a type, the ones /categorias lists: its hidden
 * "Otros" is the parent itself.
 */
export function visibleChildren(parentId: string, types: TransactionType[]): TransactionType[] {
    return types.filter((type) => type.parentId === parentId && !isImplicit(type));
}

/**
 * The budget a leaf counts in a month (decision 165). An ordinary leaf has
 * its own, and none from the month after it was deleted. The hidden "Otros"
 * stores the parent's general budget, and keeps what its visible siblings
 * leave of it, never less than zero: raising a subcategory takes from it, and
 * past it the parent grows.
 */
export function leafBudget(
    type: TransactionType,
    yearMonth: YearMonth,
    types: TransactionType[],
    rules: BudgetRule[],
    monthBudgets: Budget[],
    timezone: string,
): number | null {
    if (type.deletedAt && timestampToDay(type.deletedAt, timezone).slice(0, 7) < yearMonth) {
        return null;
    }
    const own = plannedBudget(type.id, yearMonth, rules, monthBudgets);
    if (!isImplicit(type) || own === null || type.parentId === null) return own;

    let taken = 0;
    for (const sibling of visibleChildren(type.parentId, types)) {
        taken += leafBudget(sibling, yearMonth, types, rules, monthBudgets, timezone) ?? 0;
    }
    return Math.max(0, own - taken);
}

/**
 * The types a transaction item can take: active leaves, since the month's
 * totals add up leaves only and an item on a parent would count nowhere. In
 * the order a picker shows them, by their full label.
 */
export function selectableTypes(types: TransactionType[]): TransactionType[] {
    const parents = new Set(types.filter((type) => !type.deletedAt).map((type) => type.parentId));
    return types
        .filter((type) => !type.deletedAt && !parents.has(type.id))
        .sort((a, b) => typeLabel(a, types).localeCompare(typeLabel(b, types), "es"));
}
