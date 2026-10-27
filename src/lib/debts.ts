import { normalize } from "./movementFilters";
import { timestampToDay } from "./transactions";
import type {
    Contact,
    Debt,
    DebtDirection,
    DebtPermission,
    DebtStatus,
    Transaction,
    TransactionItem,
    TransactionType,
    YearMonth,
} from "../types";
import type { Tone } from "./styles";

export const DEBT_DIRECTION_LABELS: Record<DebtDirection, string> = {
    RECEIVABLE: "Te deben",
    PAYABLE: "Debes",
};

/**
 * Whether a debt is the mirror of one another user created and shares with
 * this one (RF12b): its terms are the creator's, and this side only answers
 * it, pays it and chooses its category (decision 115).
 */
export function isMirror(debt: Pick<Debt, "userId" | "createdByUserId">): boolean {
    return debt.userId !== debt.createdByUserId;
}

/**
 * Whether a debt waits for this user's answer (RF8): a mirror another user
 * created, or one adjudicated before connections were shared.
 */
export function awaitsUser(
    debt: Pick<Debt, "userId" | "createdByUserId" | "sharedId" | "approvalStatus">,
): boolean {
    return debt.approvalStatus === "PENDING" && (isMirror(debt) || debt.sharedId === null);
}

/**
 * Whether a debt weighs on the user's budget and what they are owed. One the
 * user created weighs while the other person has not answered it, since the
 * user already knows the share is not theirs (decision 124); one waiting for
 * the user's own answer does not until accepted, and a rejected one never.
 */
export function weighs(
    debt: Pick<Debt, "userId" | "createdByUserId" | "sharedId" | "approvalStatus">,
): boolean {
    return debt.approvalStatus !== "REJECTED" && !awaitsUser(debt);
}

/** What a linked person may do to the user (RF8), as the pickers offer it. */
export const DEBT_PERMISSION_LABELS: Record<DebtPermission, string> = {
    NONE: "Nada: sus deudas contigo no te llegan",
    MANUAL_REVIEW: "Sus deudas te llegan para que las revises",
    AUTOMATIC: "Sus deudas te llegan y cuentan sin revisarlas",
};

export const DEBT_STATUS_LABELS: Record<DebtStatus, string> = {
    OPEN: "Pendiente",
    PARTIALLY_PAID: "Pagada en parte",
    PAID: "Pagada",
    CANCELLED: "Anulada",
};

/** How each state is colored: still to settle, settled, or out of the count. */
export const DEBT_STATUS_TONES: Record<DebtStatus, Tone> = {
    OPEN: "pending",
    PARTIALLY_PAID: "pending",
    PAID: "positive",
    CANCELLED: "neutral",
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
 * What is still owed one way, in the base currency at each debt's rate. Only
 * open debts count: a cancelled one owes nothing even if it was not paid.
 */
export function outstanding(debts: Debt[], direction: DebtDirection): number {
    return debts
        .filter(
            (debt) =>
                !debt.deletedAt &&
                debt.direction === direction &&
                (debt.status === "OPEN" || debt.status === "PARTIALLY_PAID"),
        )
        .reduce((sum, debt) => sum + remaining(debt) * debt.exchangeRate, 0);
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
 * the budget. `from` and `to` bound the day of each debt (`debtDays`), as
 * `YYYY-MM-DD` where the user lives; either end can be left open.
 */
export interface DebtFilters {
    direction: DebtDirection | null;
    state: "OPEN" | "SETTLED" | null;
    contactId: string | null;
    typeId: string | null;
    due: YearMonth | null;
    origin: YearMonth | null;
    from: string | null;
    to: string | null;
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
    const day = /^\d{4}-\d{2}-\d{2}$/;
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
        from: matching("desde", day),
        to: matching("hasta", day),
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
    if (filters.from) params.set("desde", filters.from);
    if (filters.to) params.set("hasta", filters.to);
    if (filters.name.trim() !== "") params.set("nombre", filters.name);
    return params;
}

/**
 * The day of each debt where the user lives: for an adjudicated one, that of
 * the transaction its item belongs to, whose month is where it weighs on the
 * budget (MODEL.md § Reglas de cálculo); for any other, the day it was
 * registered.
 */
export function debtDays(
    debts: Debt[],
    transactions: (Transaction & { items: TransactionItem[] })[],
    timezone: string,
): Map<string, string> {
    const dayOfItem = new Map<string, string>();
    for (const transaction of transactions) {
        const day = timestampToDay(transaction.timestamp, timezone);
        for (const item of transaction.items) dayOfItem.set(item.id, day);
    }

    return new Map(
        debts.map((debt) => [
            debt.id,
            (debt.originId === null ? undefined : dayOfItem.get(debt.originId)) ??
                timestampToDay(debt.createdAt, timezone),
        ]),
    );
}

/**
 * The live debts that pass every filter: by due date, those without one
 * last. A category includes its subcategories, a person a purged one through
 * `NO_CONTACT`, and a name matches ignoring case and accents. Settled means
 * paid or cancelled. `days` holds the day of each debt, from `debtDays`.
 */
export function filterDebts(
    debts: Debt[],
    filters: DebtFilters,
    types: TransactionType[],
    days: Map<string, string>,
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
            const day = days.get(debt.id) ?? "";
            if (
                filters.origin !== null &&
                (debt.originId === null || !day.startsWith(filters.origin))
            ) {
                return false;
            }
            if (filters.from !== null && day < filters.from) return false;
            if (filters.to !== null && day > filters.to) return false;
            return name === "" || normalize(debt.name).includes(name);
        })
        .sort(
            (a, b) =>
                (a.dueDate ?? "9999").localeCompare(b.dueDate ?? "9999") ||
                a.createdAt.localeCompare(b.createdAt),
        );
}
