import { NO_ACCOUNT, normalize } from "./movementFilters";
import { inPeriod, type Period } from "./period";
import type {
    OccurrenceStatus,
    RecurringTransaction,
    ScheduledOccurrence,
    TransactionType,
    YearMonth,
} from "../types";

/**
 * What the list of occurrences shows (RF7). The period compares against the
 * due date (decision 142); a null status shows every status. Category, account
 * and name are the recurrence's. With no month and no range it is every
 * month, which the URL says as `mes=todos`: without a period the list opens on
 * the current month (decision 151).
 */
export interface OccurrenceFilters extends Period {
    status: OccurrenceStatus | null;
    typeId: string | null;
    accountId: string | null;
    recurringId: string | null;
    name: string;
}

/**
 * How each status is written in the URL; "todas" is every one.
 */
const STATUS_PARAMS: Record<OccurrenceStatus, string> = {
    PENDING: "pendiente",
    PAID: "pagada",
    SKIPPED: "omitida",
};

/**
 * The filters a URL carries, so a link can open the list already filtered.
 * Anything malformed is ignored rather than failing, the status defaults to
 * pending, which is what the list is for, and the period to `currentMonth`.
 */
export function readOccurrenceFilters(
    params: URLSearchParams,
    currentMonth: YearMonth,
): OccurrenceFilters {
    /**
     * A parameter if it has the given shape, or null.
     */
    function matching(key: string, shape: RegExp): string | null {
        const value = params.get(key);
        return value !== null && shape.test(value) ? value : null;
    }

    const day = /^\d{4}-\d{2}-\d{2}$/;
    const asked = params.get("estado");
    const status =
        asked === "todas"
            ? null
            : ((Object.keys(STATUS_PARAMS) as OccurrenceStatus[]).find(
                  (candidate) => STATUS_PARAMS[candidate] === asked,
              ) ?? "PENDING");
    const from = matching("desde", day);
    const to = matching("hasta", day);
    const month =
        params.get("mes") === "todos"
            ? null
            : (matching("mes", /^\d{4}-(0[1-9]|1[0-2])$/) ??
              (from === null && to === null ? currentMonth : null));
    return {
        month,
        from,
        to,
        status,
        typeId: matching("categoria", /^.+$/),
        accountId: matching("cuenta", /^.+$/),
        recurringId: matching("recurrencia", /^.+$/),
        name: params.get("nombre") ?? "",
    };
}

/**
 * The inverse of `readOccurrenceFilters`: only what differs from what it
 * defaults to goes into the URL.
 */
export function writeOccurrenceFilters(
    filters: OccurrenceFilters,
    currentMonth: YearMonth,
): URLSearchParams {
    const params = new URLSearchParams();
    if (filters.status !== "PENDING") {
        params.set("estado", filters.status === null ? "todas" : STATUS_PARAMS[filters.status]);
    }
    const ranged = filters.from !== null || filters.to !== null;
    if (!ranged && filters.month === null) params.set("mes", "todos");
    if (!ranged && filters.month !== null && filters.month !== currentMonth) {
        params.set("mes", filters.month);
    }

    if (filters.from) params.set("desde", filters.from);
    if (filters.to) params.set("hasta", filters.to);
    if (filters.typeId) params.set("categoria", filters.typeId);
    if (filters.accountId) params.set("cuenta", filters.accountId);
    if (filters.recurringId) params.set("recurrencia", filters.recurringId);
    if (filters.name.trim() !== "") params.set("nombre", filters.name);
    return params;
}

/**
 * Whether anything beyond the status narrows the list.
 */
export function hasOccurrenceFilters(filters: OccurrenceFilters): boolean {
    return (
        filters.month !== null ||
        filters.from !== null ||
        filters.to !== null ||
        filters.typeId !== null ||
        filters.accountId !== null ||
        filters.recurringId !== null ||
        filters.name.trim() !== ""
    );
}

/**
 * The occurrences of live recurrences that pass every filter, by due date. A
 * category includes its subcategories, an account a purged one through
 * `NO_ACCOUNT`, and a name matches ignoring case and accents.
 */
export function filterOccurrences(
    occurrences: ScheduledOccurrence[],
    recurring: RecurringTransaction[],
    filters: OccurrenceFilters,
    types: TransactionType[],
): ScheduledOccurrence[] {
    const recurringById = new Map(recurring.map((candidate) => [candidate.id, candidate]));
    const typeIds = filters.typeId
        ? new Set([
              filters.typeId,
              ...types.filter((type) => type.parentId === filters.typeId).map((type) => type.id),
          ])
        : null;
    const name = normalize(filters.name.trim());
    const accountId = filters.accountId === NO_ACCOUNT ? null : filters.accountId;

    return occurrences
        .filter((occurrence) => {
            const parent = recurringById.get(occurrence.recurringTransactionId ?? "");
            if (!parent || occurrence.deletedAt) return false;
            if (filters.status !== null && occurrence.status !== filters.status) return false;
            if (!inPeriod(occurrence.date, filters)) return false;
            if (typeIds && !typeIds.has(parent.typeId)) return false;
            if (filters.accountId !== null && parent.accountId !== accountId) return false;
            if (filters.recurringId !== null && parent.id !== filters.recurringId) return false;
            return name === "" || normalize(parent.name).includes(name);
        })
        .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}
