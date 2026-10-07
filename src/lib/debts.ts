import { normalize } from "./movementFilters";
import { timestampToDay } from "./transactions";
import type {
    Contact,
    Debt,
    DebtDirection,
    DebtStatus,
    Transaction,
    TransactionItem,
    TransactionType,
    YearMonth,
} from "../types";

export const DEBT_DIRECTION_LABELS: Record<DebtDirection, string> = {
    RECEIVABLE: "Te deben",
    PAYABLE: "Debes",
};

export const DEBT_STATUS_LABELS: Record<DebtStatus, string> = {
    OPEN: "Pendiente",
    PARTIALLY_PAID: "Pagada en parte",
    PAID: "Pagada",
    CANCELLED: "Anulada",
};

/**
 * What is still owed of a debt, never below zero: an overpaid debt owes
 * nothing, and its surplus is shown apart.
 */
export function remaining(debt: Pick<Debt, "amount" | "paidAmount">): number {
    return Math.max(0, debt.amount - debt.paidAmount);
}

/**
 * What was paid beyond a debt, which the user may turn into the inverse debt
 * (decision 7).
 */
export function surplus(debt: Pick<Debt, "amount" | "paidAmount">): number {
    return Math.max(0, debt.paidAmount - debt.amount);
}

/**
 * A debt's person as the screens show it: deleted people keep their name, and
 * a purged one leaves the debt without anyone (MODEL.md § Contact).
 */
export function contactName(contactId: string | null, contacts: Contact[]): string {
    const contact = contacts.find((candidate) => candidate.id === contactId);
    if (!contact) return "Sin persona (purgada)";
    return contact.deletedAt ? `${contact.name} (eliminada)` : contact.name;
}

/**
 * The person filter's value for debts left without one by a purge.
 */
export const NO_CONTACT = "sin-persona";

/**
 * What the list of debts shows (RF9). A null direction shows both, and a null
 * state every state. `due` is the month of the due date, and `origin` the
 * month of the item a debt was adjudicated from, which is where it weighs on
 * the budget.
 */
export interface DebtFilters {
    direction: DebtDirection | null;
    state: "OPEN" | "SETTLED" | null;
    contactId: string | null;
    typeId: string | null;
    due: YearMonth | null;
    origin: YearMonth | null;
    name: string;
}

/**
 * The filters a URL carries, so a link can open the list already filtered.
 * Anything malformed is ignored rather than failing, and the state defaults
 * to the debts still owed, which is what the list is for.
 */
export function readDebtFilters(params: URLSearchParams): DebtFilters {
    /**
     * A parameter if it has the given shape, or null.
     */
    function matching(key: string, shape: RegExp): string | null {
        const value = params.get(key);
        return value !== null && shape.test(value) ? value : null;
    }

    const month = /^\d{4}-(0[1-9]|1[0-2])$/;
    const direction = params.get("tipo");
    const state = params.get("estado");
    return {
        direction:
            direction === "a-favor" ? "RECEIVABLE" : direction === "en-contra" ? "PAYABLE" : null,
        state: state === "todas" ? null : state === "saldadas" ? "SETTLED" : "OPEN",
        contactId: matching("persona", /^.+$/),
        typeId: matching("categoria", /^.+$/),
        due: matching("vence", month),
        origin: matching("origen", month),
        name: params.get("nombre") ?? "",
    };
}

/**
 * The inverse of `readDebtFilters`: only what is set goes into the URL.
 */
export function writeDebtFilters(filters: DebtFilters): URLSearchParams {
    const params = new URLSearchParams();
    if (filters.direction) {
        params.set("tipo", filters.direction === "RECEIVABLE" ? "a-favor" : "en-contra");
    }
    if (filters.state !== "OPEN") {
        params.set("estado", filters.state === null ? "todas" : "saldadas");
    }
    if (filters.contactId) params.set("persona", filters.contactId);
    if (filters.typeId) params.set("categoria", filters.typeId);
    if (filters.due) params.set("vence", filters.due);
    if (filters.origin) params.set("origen", filters.origin);
    if (filters.name.trim() !== "") params.set("nombre", filters.name);
    return params;
}

/**
 * The month each adjudicated debt weighs on: that of the transaction its item
 * belongs to, read in the user's timezone (MODEL.md § Reglas de cálculo).
 */
export function originMonths(
    debts: Debt[],
    transactions: (Transaction & { items: TransactionItem[] })[],
    timezone: string,
): Map<string, YearMonth> {
    const monthOfItem = new Map<string, YearMonth>();
    for (const transaction of transactions) {
        const month = timestampToDay(transaction.timestamp, timezone).slice(0, 7);
        for (const item of transaction.items) monthOfItem.set(item.id, month);
    }

    const months = new Map<string, YearMonth>();
    for (const debt of debts) {
        const month = debt.originId === null ? undefined : monthOfItem.get(debt.originId);
        if (month !== undefined) months.set(debt.id, month);
    }
    return months;
}

/**
 * The live debts that pass every filter: by due date, those without one
 * last. A category includes its subcategories, a person a purged one through
 * `NO_CONTACT`, and a name matches ignoring case and accents. Settled means
 * paid or cancelled.
 */
export function filterDebts(
    debts: Debt[],
    filters: DebtFilters,
    types: TransactionType[],
    origins: Map<string, YearMonth>,
): Debt[] {
    const typeIds = filters.typeId
        ? new Set([
              filters.typeId,
              ...types.filter((type) => type.parentId === filters.typeId).map((type) => type.id),
          ])
        : null;
    const contactId = filters.contactId === NO_CONTACT ? null : filters.contactId;
    const name = normalize(filters.name.trim());

    return debts
        .filter((debt) => {
            if (debt.deletedAt) return false;
            if (filters.direction !== null && debt.direction !== filters.direction) return false;
            const open = debt.status === "OPEN" || debt.status === "PARTIALLY_PAID";
            if (filters.state === "OPEN" && !open) return false;
            if (filters.state === "SETTLED" && open) return false;
            if (filters.contactId !== null && debt.contactId !== contactId) return false;
            if (typeIds && !typeIds.has(debt.typeId)) return false;
            if (filters.due !== null && !(debt.dueDate ?? "").startsWith(filters.due)) {
                return false;
            }
            if (filters.origin !== null && origins.get(debt.id) !== filters.origin) return false;
            return name === "" || normalize(debt.name).includes(name);
        })
        .sort(
            (a, b) =>
                (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
                a.createdAt.localeCompare(b.createdAt),
        );
}
