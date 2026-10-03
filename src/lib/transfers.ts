import type { TransactionItem } from "../types";

/**
 * The two legs of a transfer told apart (RF5): the one leaving its account is
 * negative and the one entering is positive (decision 30). The sign is what
 * identifies them, since a purged account leaves a leg without one. Null when
 * the legs do not form a pair, which only a broken row could cause.
 */
export function transferLegs<T extends { items: Pick<TransactionItem, "amount">[] }>(
    legs: T[],
): { from: T; to: T } | null {
    const from = legs.filter((leg) => leg.items.every((item) => item.amount < 0));
    const to = legs.filter((leg) => leg.items.every((item) => item.amount > 0));
    if (legs.length !== 2 || from.length !== 1 || to.length !== 1) return null;
    return { from: from[0], to: to[0] };
}
