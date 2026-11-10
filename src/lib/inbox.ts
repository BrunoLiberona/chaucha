import { awaitsUser, isMirror, weighs } from "./debts";
import type {
    Debt,
    DebtPaymentNotice,
    Notification,
    SharedSeries,
    TransactionType,
} from "../types";

/**
 * RF12b. What waits for the user from the people they are connected with
 * (decision 145), in one place: what they have to answer, the payments of the
 * other side still to record or that the other side deleted after the user
 * recorded them, their own debts the other side rejected, and the notices not
 * read yet. A state is counted from the rows; only facts are notices. Also
 * the debts the other side shared that still sit in the wildcard they arrive
 * in, until the user gives them a category of their own (decision 161).
 */
export interface Inbox {
    toAnswer: Debt[];
    toClassify: Debt[];
    seriesToAnswer: SharedSeries[];
    toRecord: DebtPaymentNotice[];
    orphaned: DebtPaymentNotice[];
    rejected: Debt[];
    news: Notification[];
}

/**
 * What waits for the user, from everything the stores hold.
 */
export function inboxFor(
    debts: Debt[],
    notices: DebtPaymentNotice[],
    series: SharedSeries[],
    notifications: Notification[],
    types: TransactionType[],
): Inbox {
    const wildcards = new Set(types.filter((type) => type.isSystem).map((type) => type.id));
    const live = new Set(debts.filter((debt) => !debt.deletedAt).map((debt) => debt.id));
    const open = (debt: Debt): boolean =>
        !debt.deletedAt && (debt.status === "OPEN" || debt.status === "PARTIALLY_PAID");

    return {
        toAnswer: debts.filter((debt) => open(debt) && awaitsUser(debt)),
        toClassify: debts.filter(
            (debt) => open(debt) && isMirror(debt) && weighs(debt) && wildcards.has(debt.typeId),
        ),
        seriesToAnswer: series.filter((one) => !one.deletedAt && one.approvalStatus === "PENDING"),
        toRecord: notices.filter(
            (notice) =>
                !notice.deletedAt &&
                !notice.dismissedAt &&
                notice.transactionId === null &&
                live.has(notice.debtId),
        ),
        orphaned: notices.filter(
            (notice) => notice.deletedAt && !notice.dismissedAt && notice.transactionId !== null,
        ),
        rejected: debts.filter(
            (debt) =>
                open(debt) &&
                debt.approvalStatus === "REJECTED" &&
                debt.sharedId !== null &&
                !isMirror(debt),
        ),
        news: notifications.filter((notification) => !notification.deletedAt),
    };
}

/**
 * How many things wait, all groups together.
 */
export function inboxCount(inbox: Inbox): number {
    return (
        inbox.toAnswer.length +
        inbox.toClassify.length +
        inbox.seriesToAnswer.length +
        inbox.toRecord.length +
        inbox.orphaned.length +
        inbox.rejected.length +
        inbox.news.length
    );
}

/**
 * What waits, in a few words for the Dashboard's band, or null when nothing
 * does.
 */
export function inboxSummary(inbox: Inbox): string | null {
    const answer = inbox.toAnswer.length + inbox.seriesToAnswer.length;
    const record = inbox.toRecord.length + inbox.orphaned.length;
    const parts = [
        answer > 0 ? `${String(answer)} por responder` : null,
        inbox.toClassify.length > 0 ? `${String(inbox.toClassify.length)} sin categoría` : null,
        record > 0
            ? `${String(record)} ${record === 1 ? "pago por anotar" : "pagos por anotar"}`
            : null,
        inbox.rejected.length > 0
            ? `${String(inbox.rejected.length)} ${inbox.rejected.length === 1 ? "rechazada" : "rechazadas"}`
            : null,
        inbox.news.length > 0
            ? `${String(inbox.news.length)} ${inbox.news.length === 1 ? "novedad" : "novedades"}`
            : null,
    ].filter((part) => part !== null);
    return parts.length > 0 ? parts.join(" · ") : null;
}
