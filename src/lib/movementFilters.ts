import { currentYearMonth } from "./transactionTypes";
import { timestampToDay, transactionTotal } from "./transactions";
import type { Transaction, TransactionItem, TransactionType, YearMonth } from "../types";

/**
 * The account filter's value for transactions left without one by a purge,
 * which must not vanish from the lists (RF6).
 */
export const NO_ACCOUNT = "sin-cuenta";

/**
 * What the movements list shows (RF6). A range of days replaces the month
 * when either end is set; days are `YYYY-MM-DD` where the user lives. A card
 * statement replaces the month: its movements are those it holds (RF2), which
 * are not quite its days, since a movement can be moved to another one by
 * hand. A range of days then narrows them (decision 125).
 * Amounts compare against a movement's total without its sign, in its own
 * currency.
 */
export interface MovementFilters {
    month: YearMonth;
    from: string | null;
    to: string | null;
    statementId: string | null;
    name: string;
    typeId: string | null;
    accountId: string | null;
    min: number | null;
    max: number | null;
}

/**
 * The filters a URL carries, so a link can open the list already filtered.
 * Anything malformed is ignored rather than failing, and the month defaults
 * to the current one where the user lives.
 */
export function readFilters(params: URLSearchParams, timezone: string): MovementFilters {
    /**
     * A parameter if it has the given shape, or null.
     */
    function matching(key: string, shape: RegExp): string | null {
        const value = params.get(key);
        return value !== null && shape.test(value) ? value : null;
    }

    /**
     * A parameter as a finite number, or null.
     */
    function number(key: string): number | null {
        const value = params.get(key);
        if (value === null || value.trim() === "") return null;
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }

    const day = /^\d{4}-\d{2}-\d{2}$/;
    return {
        month: matching("mes", /^\d{4}-(0[1-9]|1[0-2])$/) ?? currentYearMonth(timezone),
        from: matching("desde", day),
        to: matching("hasta", day),
        statementId: matching("facturacion", /^.+$/),
        name: params.get("nombre") ?? "",
        typeId: matching("categoria", /^.+$/),
        accountId: matching("cuenta", /^.+$/),
        min: number("min"),
        max: number("max"),
    };
}

/**
 * The inverse of `readFilters`: only what is set goes into the URL.
 */
export function writeFilters(filters: MovementFilters): URLSearchParams {
    const params = new URLSearchParams({ mes: filters.month });
    if (filters.from) params.set("desde", filters.from);
    if (filters.to) params.set("hasta", filters.to);
    if (filters.statementId) params.set("facturacion", filters.statementId);
    if (filters.name.trim() !== "") params.set("nombre", filters.name);
    if (filters.typeId) params.set("categoria", filters.typeId);
    if (filters.accountId) params.set("cuenta", filters.accountId);
    if (filters.min !== null) params.set("min", String(filters.min));
    if (filters.max !== null) params.set("max", String(filters.max));
    return params;
}

/**
 * Whether anything beyond the month narrows the list.
 */
export function hasFilters(filters: MovementFilters): boolean {
    return (
        filters.from !== null ||
        filters.to !== null ||
        filters.statementId !== null ||
        filters.name.trim() !== "" ||
        filters.typeId !== null ||
        filters.accountId !== null ||
        filters.min !== null ||
        filters.max !== null
    );
}

/**
 * The movements that pass every filter, in the order given. A category
 * includes its subcategories, and a name matches the transaction's or any of
 * its items', ignoring case and accents. A transfer is one movement: when
 * either leg passes, both stay, so the list can still show it whole (RF5).
 * `inStatement` holds the ids of the movements of the statement filtered on.
 */
export function filterMovements<T extends Transaction & { items: TransactionItem[] }>(
    transactions: T[],
    filters: MovementFilters,
    types: TransactionType[],
    timezone: string,
    inStatement = new Set<string>(),
): T[] {
    const typeIds = filters.typeId
        ? new Set([
              filters.typeId,
              ...types.filter((type) => type.parentId === filters.typeId).map((type) => type.id),
          ])
        : null;
    const name = normalize(filters.name.trim());

    /**
     * Whether one transaction passes every filter on its own.
     */
    function passes(transaction: T): boolean {
        // The period: a statement, a range of days, or the month. A range
        // narrows a statement too (decision 125).
        const day = timestampToDay(transaction.timestamp, timezone);
        if (filters.statementId !== null && !inStatement.has(transaction.id)) return false;
        if (filters.from !== null || filters.to !== null) {
            if (filters.from !== null && day < filters.from) return false;
            if (filters.to !== null && day > filters.to) return false;
        } else if (filters.statementId === null && !day.startsWith(filters.month)) {
            return false;
        }

        // The account, a purged one included.
        if (filters.accountId !== null) {
            const wanted = filters.accountId === NO_ACCOUNT ? null : filters.accountId;
            if (transaction.accountId !== wanted) return false;
        }

        // The name and the category, on the transaction or any of its items.
        if (
            name !== "" &&
            !normalize(transaction.name).includes(name) &&
            !transaction.items.some((item) => normalize(item.name).includes(name))
        ) {
            return false;
        }
        if (typeIds && !transaction.items.some((item) => typeIds.has(item.typeId))) return false;

        // The amount, without its sign.
        const amount = Math.abs(transactionTotal(transaction.items));
        if (filters.min !== null && amount < filters.min) return false;
        if (filters.max !== null && amount > filters.max) return false;
        return true;
    }

    const kept = new Set(transactions.filter(passes));
    const transfers = new Set(
        [...kept].map((transaction) => transaction.transferId).filter((id) => id !== null),
    );
    return transactions.filter(
        (transaction) =>
            kept.has(transaction) ||
            (transaction.transferId !== null && transfers.has(transaction.transferId)),
    );
}

/**
 * Text as the name filter compares it: lowercase and without accents, so
 * "lider" finds "Líder". Shared with the occurrences' filters (RF7).
 */
export function normalize(text: string): string {
    return text
        .normalize("NFD")
        .replace(/\p{Diacritic}/gu, "")
        .toLowerCase();
}
