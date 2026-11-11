import { differenceInCalendarDays, parseISO } from "date-fns";
import { paymentBlock, remaining } from "./debts";
import type {
    Contact,
    Debt,
    DebtPaymentNotice,
    InstallmentPurchase,
    RecurringTransaction,
    ScheduledOccurrence,
    TransactionType,
} from "../types";

/**
 * Something already waiting to be registered elsewhere in the App that a new
 * movement looks like (decisions 158 and 162): an occurrence of a recurrence
 * or a scheduled movement, a cuota, the payment of a debt, or a payment notice
 * of a connected person. `to` is where it is registered linked to it, carrying
 * what the movement already says.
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
    /** The movement's name and its lines' names, as typed. */
    names: string[];
    day: string | null;
    accountId: string;
}

/**
 * The pending things a new movement may really be, closest first, at most
 * three (decision 162). Each one needs both a name like the movement's and an
 * amount at most 1.000 away from it in the base currency, so that only what is
 * really the same shows: a debt's name or its person's will do. An occurrence,
 * a cuota or a notice also needs its day within ten days of the movement's.
 * All of them in the movement's direction and currency.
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
        contacts: Pick<Contact, "id" | "name">[];
    },
): PendingMatch[] {
    const maxGap = 1000;
    const closeAmount = (amount: number, rate: number): boolean =>
        draft.amount !== null && Math.abs(draft.amount - amount) * rate <= maxGap;
    const likeName = (...names: (string | undefined)[]): boolean =>
        draft.names.some((typed) =>
            names.some((name) => name !== undefined && sameName(typed, name)),
        );
    const personOf = (debt: Debt): string | undefined =>
        sources.contacts.find((contact) => contact.id === debt.contactId)?.name;

    // Linked from the pending thing, the payment keeps the movement's amount,
    // day and account instead of making the user type them again.
    const carried = new URLSearchParams();
    if (draft.amount !== null) carried.set("monto", String(draft.amount));
    if (draft.day !== null) carried.set("dia", draft.day);
    if (draft.accountId !== "") carried.set("cuenta", draft.accountId);
    const linked = (path: string): string =>
        carried.size > 0 ? `${path}&${carried.toString()}` : path;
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
        if (!likeName(recurring.name) || !closeAmount(occurrence.amount, occurrence.exchangeRate)) {
            continue;
        }
        matches.push({
            key: occurrence.id,
            kind: "OCCURRENCE",
            direction,
            name: recurring.name,
            amount: occurrence.amount,
            currency: recurring.currency,
            day: occurrence.date,
            to: linked(`/movimientos/nueva?instancia=${occurrence.id}`),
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
        if (!likeName(purchase.name) || !closeAmount(cuota.amount, cuota.exchangeRate)) continue;
        matches.push({
            key: cuota.id,
            kind: "CUOTA",
            direction: "OUT",
            name: purchase.name,
            amount: cuota.amount,
            currency: purchase.currency,
            day: cuota.date,
            to: linked(`/movimientos/nueva?instancia=${cuota.id}`),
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
        if (debt.currency !== draft.currency || !likeName(debt.name, personOf(debt))) continue;
        if (!closeAmount(remaining(debt), debt.exchangeRate)) continue;
        matches.push({
            key: debt.id,
            kind: "DEBT",
            direction,
            name: debt.name,
            amount: remaining(debt),
            currency: debt.currency,
            day: null,
            to: linked(`/movimientos/nueva?deuda=${debt.id}`),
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
        if (!likeName(debt.name, personOf(debt)) || !nearDay(day)) continue;
        if (!closeAmount(notice.amount, debt.exchangeRate)) continue;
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

/**
 * Whether two names speak of the same thing: they share a word that says
 * something, ignoring case, accents and words like "de" or "pago". A word
 * may be the start of the other ("arriendo", "arriendos") or, when long, be
 * one letter off ("netflix", "netflx").
 */
function sameName(a: string, b: string): boolean {
    const filler = new Set(["del", "las", "los", "para", "por", "con", "pago", "cuota", "mes"]);
    const words = (name: string): string[] =>
        name
            .normalize("NFD")
            .replace(/\p{Diacritic}/gu, "")
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .filter((word) => word.length >= 3 && !filler.has(word) && !/^\d+$/.test(word));
    const theirs = words(b);
    return words(a).some((mine) =>
        theirs.some(
            (word) =>
                mine === word ||
                (Math.min(mine.length, word.length) >= 4 &&
                    (mine.startsWith(word) || word.startsWith(mine))) ||
                (Math.min(mine.length, word.length) >= 5 && oneLetterOff(mine, word)),
        ),
    );
}

/**
 * Whether two words differ in a single letter changed, added or missing.
 */
function oneLetterOff(a: string, b: string): boolean {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < Math.min(a.length, b.length) && a[i] === b[i]) i++;
    return (
        a.slice(i + 1) === b.slice(i + 1) ||
        a.slice(i + 1) === b.slice(i) ||
        a.slice(i) === b.slice(i + 1)
    );
}
