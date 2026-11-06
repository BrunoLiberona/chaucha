import { differenceInCalendarDays, parseISO } from "date-fns";
import { paymentBlock, remaining } from "./debts";
import type {
    Debt,
    DebtPaymentNotice,
    InstallmentPurchase,
    RecurringTransaction,
    ScheduledOccurrence,
    TransactionType,
} from "../types";

/**
 * Something already waiting to be registered elsewhere in the App that a new
 * movement looks like (decision 158): an occurrence of a recurrence or a
 * scheduled movement, a cuota, the payment of a debt, or a payment notice of
 * a connected person. `to` is where it is registered linked to it.
 */
export interface PendingMatch {
    key: string;
    kind: "OCCURRENCE" | "CUOTA" | "DEBT" | "NOTICE";
    direction: "OUT" | "IN";
    name: string;
    amount: number;
    currency: string;
    /** The day it is due or was paid, or null for a debt, which has none to compare. */
    day: string | null;
    to: string;
}

/** What the new movement says so far. */
export interface MovementDraft {
    direction: "OUT" | "IN";
    /** The whole movement, positive, or null while it does not read as an amount. */
    amount: number | null;
    currency: string;
    typeIds: string[];
    day: string | null;
}

/**
 * The pending things a new movement may really be, closest first, at most
 * three. An occurrence or a cuota matches by its day, give or take ten days,
 * and either its category or an amount within a tenth; a debt or a notice
 * only by amount, since that is all a payment of it says. All of them in the
 * movement's direction and currency.
 */
export function pendingMatches(
    draft: MovementDraft,
    sources: {
        recurring: RecurringTransaction[];
        occurrences: ScheduledOccurrence[];
        purchases: InstallmentPurchase[];
        cuotas: ScheduledOccurrence[];
        debts: Debt[];
        notices: DebtPaymentNotice[];
        types: TransactionType[];
    },
): PendingMatch[] {
    const closeAmount = (amount: number): boolean =>
        draft.amount !== null &&
        Math.abs(draft.amount - amount) <= 0.1 * Math.max(draft.amount, amount);
    const nearDay = (day: string): boolean =>
        draft.day !== null &&
        Math.abs(differenceInCalendarDays(parseISO(draft.day), parseISO(day))) <= 10;
    const matches: PendingMatch[] = [];

    // The occurrences of recurrences and scheduled movements, in the
    // direction of their category's kind.
    for (const occurrence of sources.occurrences) {
        const recurring = sources.recurring.find(
            (candidate) => candidate.id === occurrence.recurringTransactionId,
        );
        if (!recurring || recurring.deletedAt || occurrence.status !== "PENDING") continue;
        const kind = sources.types.find((type) => type.id === recurring.typeId)?.kind;
        const direction = kind === "INCOME" ? "IN" : "OUT";
        if (direction !== draft.direction || recurring.currency !== draft.currency) continue;
        if (!nearDay(occurrence.date)) continue;
        if (!closeAmount(occurrence.amount) && !draft.typeIds.includes(recurring.typeId)) continue;
        matches.push({
            key: occurrence.id,
            kind: "OCCURRENCE",
            direction,
            name: recurring.name,
            amount: occurrence.amount,
            currency: recurring.currency,
            day: occurrence.date,
            to: `/movimientos/nueva?instancia=${occurrence.id}`,
        });
    }

    // The cuotas, always spending.
    for (const cuota of sources.cuotas) {
        const purchase = sources.purchases.find(
            (candidate) => candidate.id === cuota.installmentPurchaseId,
        );
        if (!purchase || purchase.deletedAt || cuota.status !== "PENDING") continue;
        if (draft.direction !== "OUT" || purchase.currency !== draft.currency) continue;
        if (!nearDay(cuota.date)) continue;
        if (!closeAmount(cuota.amount) && !draft.typeIds.includes(purchase.typeId)) continue;
        matches.push({
            key: cuota.id,
            kind: "CUOTA",
            direction: "OUT",
            name: purchase.name,
            amount: cuota.amount,
            currency: purchase.currency,
            day: cuota.date,
            to: `/movimientos/nueva?instancia=${cuota.id}`,
        });
    }

    // The debts that can take a payment: what the user owes goes out, what
    // they are owed comes in.
    const payable = (debt: Debt): boolean =>
        !debt.deletedAt &&
        (debt.status === "OPEN" || debt.status === "PARTIALLY_PAID") &&
        debt.contactId !== null &&
        paymentBlock(debt) === null;
    for (const debt of sources.debts) {
        const direction = debt.direction === "PAYABLE" ? "OUT" : "IN";
        if (!payable(debt) || direction !== draft.direction) continue;
        if (debt.currency !== draft.currency || !closeAmount(remaining(debt))) continue;
        matches.push({
            key: debt.id,
            kind: "DEBT",
            direction,
            name: debt.name,
            amount: remaining(debt),
            currency: debt.currency,
            day: null,
            to: `/movimientos/nueva?deuda=${debt.id}`,
        });
    }

    // The payments a connected person told about and the user has not
    // recorded yet, which are recorded from the inbox.
    for (const notice of sources.notices) {
        const debt = sources.debts.find((candidate) => candidate.id === notice.debtId);
        if (!debt || debt.deletedAt || notice.deletedAt || notice.dismissedAt) continue;
        if (notice.transactionId !== null) continue;
        const direction = debt.direction === "PAYABLE" ? "OUT" : "IN";
        const day = notice.paidAt.slice(0, 10);
        if (direction !== draft.direction || debt.currency !== draft.currency) continue;
        if (!closeAmount(notice.amount) || !nearDay(day)) continue;
        matches.push({
            key: notice.id,
            kind: "NOTICE",
            direction,
            name: debt.name,
            amount: notice.amount,
            currency: debt.currency,
            day,
            to: "/avisos",
        });
    }

    // Closest amount first, then closest day.
    const amountGap = (match: PendingMatch): number =>
        draft.amount === null ? 0 : Math.abs(match.amount - draft.amount);
    const dayGap = (match: PendingMatch): number =>
        match.day === null || draft.day === null
            ? 0
            : Math.abs(differenceInCalendarDays(parseISO(draft.day), parseISO(match.day)));
    return matches.sort((a, b) => amountGap(a) - amountGap(b) || dayGap(a) - dayGap(b)).slice(0, 3);
}
