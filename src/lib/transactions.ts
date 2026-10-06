import type { Transaction, TransactionItem, TransactionOrigin } from "../types";

/**
 * Where a transaction came from (RF4), read from the reference that is set.
 * Derived rather than stored, so it cannot disagree with the references; and
 * more than one set is a broken row, not something to pick from.
 */
export function transactionOrigin(
    transaction: Pick<Transaction, "paidDebtId" | "scheduledOccurrenceId" | "transferId">,
): TransactionOrigin {
    const origins: TransactionOrigin[] = [];
    if (transaction.paidDebtId !== null) origins.push("DEBT_PAYMENT");
    if (transaction.scheduledOccurrenceId !== null) origins.push("SCHEDULED");
    if (transaction.transferId !== null) origins.push("TRANSFER");

    if (origins.length > 1) throw new Error("Una transacción tiene como máximo un origen");
    return origins[0] ?? "MANUAL";
}

/**
 * The instant stored for a transaction registered on a given day: noon of that
 * day where the user lives. Noon keeps it on the same calendar day in every
 * time zone and away from daylight-saving jumps, which happen at night.
 */
export function dayToTimestamp(day: string, timezone: string): string {
    const [year, month, date] = day.split("-").map(Number);
    const guess = Date.UTC(year, month - 1, date, 12);

    // The zone's offset at that moment, measured by how far its wall clock is
    // from UTC's; subtracting it lands on noon of the zone's wall clock.
    const wall = new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone,
        hourCycle: "h23",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
    }).formatToParts(new Date(guess));
    const part = (type: Intl.DateTimeFormatPartTypes): number =>
        Number(wall.find((p) => p.type === type)?.value);
    const wallTime = Date.UTC(
        part("year"),
        part("month") - 1,
        part("day"),
        part("hour"),
        part("minute"),
    );

    return new Date(guess - (wallTime - guess)).toISOString();
}

/**
 * The inverse of `dayToTimestamp`: the `YYYY-MM-DD` day an instant falls on
 * where the user lives.
 */
export function timestampToDay(timestamp: string, timezone: string): string {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: timezone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
    }).format(new Date(timestamp));
}

/**
 * The amount of a transaction in its own currency: the sum of its items,
 * signed like them (decision 30).
 */
export function transactionTotal(items: Pick<TransactionItem, "amount">[]): number {
    return items.reduce((total, item) => total + item.amount, 0);
}

/**
 * Whether a transaction has a breakdown worth showing: more than one line, or
 * a single line that differs from the transaction. A simple transaction's only
 * item is named after it with a quantity of 1, and stays out of sight (RF4).
 */
export function hasBreakdown(
    transaction: Pick<Transaction, "name"> & {
        items: Pick<TransactionItem, "name" | "quantity">[];
    },
): boolean {
    const [first] = transaction.items;
    return transaction.items.length > 1 || first.name !== transaction.name || first.quantity !== 1;
}

/**
 * The last rate the user entered for a currency, in any live item, or null if
 * there is none yet: the rate a projection in that currency uses (decision
 * 16), and the one RF11 will suggest.
 */
export function latestRate(
    items: Pick<TransactionItem, "currency" | "exchangeRate" | "updatedAt" | "deletedAt">[],
    currency: string,
): number | null {
    const latest = items
        .filter((item) => item.currency === currency && !item.deletedAt)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .at(0);
    return latest?.exchangeRate ?? null;
}
