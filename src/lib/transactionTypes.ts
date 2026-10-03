import { format } from "date-fns";
import { es } from "date-fns/locale";
import type { Budget, BudgetRule, TransactionType, TypeKind, YearMonth } from "../types";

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
    parentKey: string | null;
}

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
        ["otros", "Otros", "📦"],
    ]),
    ...withChildren(root("casa", "Casa", "🏠", "#78716c", "EXPENSE"), [
        ["arriendo", "Arriendo", "🔑"],
        ["gastos-comunes", "Gastos Comunes", "🏢"],
        ["servicios", "Servicios", "💡"],
        ["otros", "Otros", "📦"],
    ]),
    ...withChildren(root("movilizacion", "Movilización", "🚌", "#3b82f6", "EXPENSE"), [
        ["metro", "Metro", "🚇"],
        ["micro", "Micro", "🚍"],
        ["uber", "Uber", "🚕"],
        ["otros", "Otros", "📦"],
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
    root("cuotas", "Compra a Cuotas", "🧾", "#ef4444", "EXPENSE"),
    root("sueldo", "Sueldo", "💼", "#22c55e", "INCOME"),
    root("intereses", "Intereses y reajustes", "📈", "#14b8a6", "INCOME"),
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
    return { key, name, icon, color, kind, isSystem: false, parentKey: null };
}

/**
 * A default root followed by its subcategories, which take its kind and color.
 * A child's key is prefixed with its parent's, so that the several "Otros"
 * subcategories stay apart from each other and from the wildcard.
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
    ];
}

/**
 * The month it is now where the user lives. Budgets are per calendar month in
 * `User.timezone` (MODEL.md § User), so the device's own zone is not enough: on
 * the last evening of a month it may already be the next one in UTC.
 */
export function currentYearMonth(timezone: string): YearMonth {
    const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
    }).formatToParts(new Date());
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
 * its parent's name, since several share theirs ("Casa › Otros" and
 * "Movilización › Otros").
 */
export function typeLabel(type: TransactionType, types: TransactionType[]): string {
    const parent = types.find((candidate) => candidate.id === type.parentId);
    return parent ? `${parent.name} › ${type.name}` : type.name;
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
