import { currencyDecimals } from "./money";
import { addMonths, occurrenceShares, type ProjectedShare } from "./recurrence";
import { closingDate, dueAfter, statementFigures, statementOf } from "./statements";
import type {
    Account,
    CreditStatement,
    InstallmentPurchase,
    InstallmentRelease,
    RecurringSplit,
    ScheduledOccurrence,
    Transaction,
    TransactionItem,
    Transfer,
    YearMonth,
} from "../types";

/** How each way of freeing a card's credit is named in the interface. */
export const INSTALLMENT_RELEASE_LABELS: Record<InstallmentRelease, string> = {
    GRADUAL: "De a poco, con cada cuota pagada",
    AT_END: "Todo al pagar la última cuota",
    NONE: "Sin reservar más que las cuotas facturadas",
};

/**
 * The month the statement of a purchase's cuota `number`, from 1, closes in:
 * the first one's, and one more for each cuota after it (decision 98).
 */
export function cuotaMonth(firstMonth: YearMonth, number: number): YearMonth {
    return addMonths(`${firstMonth}-01`, number - 1).slice(0, 7);
}

/**
 * Which cuota of its purchase an occurrence is, from 1, read from the month
 * its `scheduledDate` holds.
 */
export function cuotaNumber(
    purchase: Pick<InstallmentPurchase, "firstMonth">,
    occurrence: Pick<ScheduledOccurrence, "scheduledDate">,
): number {
    const [fromYear, fromMonth] = purchase.firstMonth.split("-").map(Number);
    const [year, month] = occurrence.scheduledDate.split("-").map(Number);
    return (year - fromYear) * 12 + month - fromMonth + 1;
}

/**
 * The statement of the card that closes in a month, among its live ones, or
 * null while it is not materialized yet.
 */
export function statementClosingIn(
    cardId: string,
    month: YearMonth,
    statements: CreditStatement[],
): CreditStatement | null {
    return (
        statements.find(
            (statement) =>
                statement.accountId === cardId &&
                !statement.deletedAt &&
                statement.endDate.startsWith(month),
        ) ?? null
    );
}

/**
 * The day the statement that bills a cuota in a month closes (decision 98):
 * as the user left it, or the one the card's closing day proposes for a
 * statement not materialized yet.
 */
export function cuotaClosing(
    card: Pick<Account, "id" | "statementClosingDay">,
    month: YearMonth,
    statements: CreditStatement[],
): string {
    const statement = statementClosingIn(card.id, month, statements);
    if (statement) return statement.endDate;
    return closingDate(month, card.statementClosingDay ?? 31);
}

/**
 * When a cuota billed in a month falls due (decision 109): the day its
 * statement is paid, as the user left it, or the one the card's payment day
 * proposes for a statement not materialized yet. So it weighs on the budget
 * of the month it is paid in. On a card without a payment day, the closing.
 */
export function cuotaDate(
    card: Pick<Account, "id" | "statementClosingDay" | "paymentDueDay">,
    month: YearMonth,
    statements: CreditStatement[],
): string {
    const statement = statementClosingIn(card.id, month, statements);
    if (statement) return statement.dueDate ?? statement.endDate;
    const closing = closingDate(month, card.statementClosingDay ?? 31);
    return card.paymentDueDay === null ? closing : dueAfter(closing, card.paymentDueDay);
}

/**
 * What each cuota of a purchase is worth while the user has not typed it
 * (decision 99): its common value when known, or else the purchase split in
 * equal parts, rounded to the currency, with the last one taking what the
 * rounding left so they add up to the purchase.
 *
 * A common value less than one unit of the currency away from the equal part
 * is that split, as the bank bills a purchase without interest (decision
 * 130): typed for every cuota, they would not add up to the purchase, and the
 * difference would read as interest.
 */
export function defaultCuotaValues(
    purchase: Pick<InstallmentPurchase, "amount" | "installments" | "cuotaAmount" | "currency">,
): number[] {
    const scale = 10 ** currencyDecimals(purchase.currency);
    if (
        purchase.cuotaAmount !== null &&
        Math.abs(purchase.cuotaAmount - purchase.amount / purchase.installments) * scale >= 1
    ) {
        return Array.from({ length: purchase.installments }, () => purchase.cuotaAmount ?? 0);
    }
    const part = Math.floor((purchase.amount / purchase.installments) * scale) / scale;
    return Array.from({ length: purchase.installments }, (_, index) =>
        index < purchase.installments - 1
            ? part
            : Math.round((purchase.amount - part * (purchase.installments - 1)) * scale) / scale,
    );
}

/**
 * Whether a cuota's value is only an estimate: the purchase has no common
 * value, and nobody typed this cuota's (decision 99).
 */
export function isEstimated(
    purchase: Pick<InstallmentPurchase, "cuotaAmount">,
    cuota: Pick<ScheduledOccurrence, "edited">,
): boolean {
    return purchase.cuotaAmount === null && !cuota.edited;
}

/**
 * A purchase's live cuotas, by number.
 */
export function cuotasOf(
    purchase: Pick<InstallmentPurchase, "id">,
    occurrences: ScheduledOccurrence[],
): ScheduledOccurrence[] {
    return occurrences
        .filter(
            (occurrence) =>
                occurrence.installmentPurchaseId === purchase.id && !occurrence.deletedAt,
        )
        .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate));
}

/**
 * What a person will be owed by the cuotas still to confirm of the purchases
 * split with them, cuota by cuota and by due date, as the recurrences'
 * occurrences (RF8, RF13). Each is named as the transaction confirming it
 * will be, and an estimate is marked as such. The debt is born on confirming.
 */
export function projectedCuotaShares(
    contactId: string,
    purchases: InstallmentPurchase[],
    cuotas: ScheduledOccurrence[],
    splits: RecurringSplit[],
): ProjectedShare[] {
    const purchaseById = new Map(
        purchases.filter((one) => !one.deletedAt).map((one) => [one.id, one]),
    );
    return cuotas
        .filter((cuota) => cuota.status === "PENDING" && !cuota.deletedAt)
        .flatMap((cuota) => {
            const purchase = purchaseById.get(cuota.installmentPurchaseId ?? "");
            if (!purchase) return [];
            const ofPurchase = splits.filter(
                (split) => split.installmentPurchaseId === purchase.id,
            );
            const share = occurrenceShares(cuota, ofPurchase).find(
                (candidate) => candidate.contactId === contactId,
            );
            return share
                ? [
                      {
                          occurrence: cuota,
                          name: `${purchase.name}, cuota ${String(cuotaNumber(purchase, cuota))} de ${String(purchase.installments)}`,
                          currency: purchase.currency,
                          estimated: isEstimated(purchase, cuota),
                          share,
                      },
                  ]
                : [];
        })
        .sort((a, b) => a.occurrence.date.localeCompare(b.occurrence.date));
}

/**
 * The rate per statement implied by paying `values`, one per statement from
 * the next one, for a purchase of `amount` (decision 103): the one that makes
 * what the cuotas are worth today add up to the purchase. Zero when they add
 * up to it exactly, as a purchase without interest does. Found by bisection,
 * since what the cuotas are worth only falls as the rate grows.
 */
export function impliedRate(amount: number, values: number[]): number {
    /** What the cuotas are worth today at a rate, minus the purchase. */
    function gap(rate: number): number {
        return values.reduce(
            (sum, value, index) => sum + value / (1 + rate) ** (index + 1),
            -amount,
        );
    }

    if (Math.abs(gap(0)) < 1e-9) return 0;
    let low = -0.99;
    let high = 10;
    for (let step = 0; step < 200; step++) {
        const middle = (low + high) / 2;
        if (gap(middle) > 0) low = middle;
        else high = middle;
    }
    return (low + high) / 2;
}

/**
 * Whether a purchase's cuotas carry interest: they add up to more than it,
 * so what they pay off is an estimate of the bank's (decision 136).
 */
export function bearsInterest(
    purchase: Pick<InstallmentPurchase, "amount">,
    cuotas: Pick<ScheduledOccurrence, "amount">[],
): boolean {
    return (
        impliedRate(
            purchase.amount,
            cuotas.map((cuota) => cuota.amount),
        ) > 0
    );
}

/**
 * The part of the purchase each cuota pays off, without its interest
 * (decision 103), at the rate the cuotas imply. They add up to the purchase,
 * the last one taking what rounding left.
 */
export function amortization(amount: number, values: number[]): number[] {
    const rate = impliedRate(amount, values);
    let owed = amount;
    return values.map((value, index) => {
        const principal = index === values.length - 1 ? owed : value - owed * rate;
        owed -= principal;
        return principal;
    });
}

/**
 * What a purchase in installments holds of its card's credit (RF13), by how
 * the card frees it (decision 100):
 *
 * - `GRADUAL`: the purchase, minus what the cuotas billed so far paid off of
 *   it. Billing a cuota takes its whole value from the balance, so until the
 *   statement is paid the credit drops by its interest only.
 * - `AT_END`: all of it until the last cuota is paid, cuotas billed and not
 *   paid yet included, which the balance already takes.
 * - `NONE`: nothing beyond the cuotas billed, which are in the balance.
 *
 * The cuotas billed before the purchase was registered count as billed and
 * paid (decision 102). `settled` are the confirmed cuotas whose statement was
 * paid in full, which only `AT_END` reads. `isBilled` says which cuotas the
 * bank billed already: every one not pending, unless it says otherwise for a
 * confirmed one whose statement has not closed (decision 131).
 */
export function heldBy(
    purchase: Pick<InstallmentPurchase, "id" | "amount">,
    cuotas: ScheduledOccurrence[],
    release: InstallmentRelease,
    settled: ReadonlySet<string>,
    isBilled: (cuota: ScheduledOccurrence) => boolean = (cuota) => cuota.status !== "PENDING",
): number {
    if (release === "NONE") return 0;

    const billed = cuotas.filter(isBilled);
    if (release === "GRADUAL") {
        const paidOff = amortization(
            purchase.amount,
            cuotas.map((cuota) => cuota.amount),
        ).reduce((sum, principal, index) => sum + (isBilled(cuotas[index]) ? principal : 0), 0);
        return Math.max(0, purchase.amount - paidOff);
    }

    // At the end: billed cuotas are already in the balance until they are paid.
    const done = billed.filter((cuota) => cuota.status === "SKIPPED" || settled.has(cuota.id));
    if (done.length === cuotas.length) return 0;
    const unpaid = billed
        .filter((cuota) => !done.includes(cuota))
        .reduce((sum, cuota) => sum + cuota.amount, 0);
    return Math.max(0, purchase.amount - unpaid);
}

/**
 * The confirmed cuotas whose statement was paid in full by `today`, which is
 * when a card that frees the credit at the end counts them as paid (decision
 * 100). A cuota belongs to the statement of the transaction that confirmed
 * it. `transactions` are the live ones with their items, transfer legs
 * included, `payments` the live transfers that pay a statement, and
 * `pendingOf` gives the cuotas a statement bills still to confirm.
 */
export function settledCuotas(
    cards: Account[],
    occurrences: ScheduledOccurrence[],
    statements: CreditStatement[],
    transactions: (Transaction & { items: TransactionItem[] })[],
    payments: Pick<Transfer, "id" | "statementId">[],
    pendingOf: (statement: CreditStatement) => ScheduledOccurrence[],
    timezone: string,
    today: string,
): Set<string> {
    const settled = new Set<string>();
    const paid = new Map<string, boolean>();
    for (const transaction of transactions) {
        if (transaction.deletedAt || transaction.scheduledOccurrenceId === null) continue;
        const cuota = occurrences.find(
            (occurrence) =>
                occurrence.id === transaction.scheduledOccurrenceId &&
                occurrence.installmentPurchaseId !== null,
        );
        const card = cards.find((candidate) => candidate.id === transaction.accountId);
        if (!cuota || !card) continue;

        // Whether its statement is paid, worked out once per statement.
        const statement = statementOf(transaction, statements, timezone);
        if (!statement) continue;
        if (!paid.has(statement.id)) {
            const figures = statementFigures(
                statement,
                card,
                statements,
                transactions,
                payments,
                pendingOf(statement),
                timezone,
                today,
            );
            paid.set(statement.id, figures.state === "PAID");
        }
        if (paid.get(statement.id)) settled.add(cuota.id);
    }
    return settled;
}

/**
 * The day the statement billing each confirmed cuota closes, by cuota: the
 * statement of the transaction that confirmed it. Until then the bank has not
 * billed it (decision 131). `transactions` are the live ones.
 */
export function cuotaClosings(
    occurrences: ScheduledOccurrence[],
    statements: CreditStatement[],
    transactions: Transaction[],
    timezone: string,
): Map<string, string> {
    const cuotas = new Set(
        occurrences
            .filter((occurrence) => occurrence.installmentPurchaseId !== null)
            .map((occurrence) => occurrence.id),
    );
    const closing = new Map<string, string>();
    for (const transaction of transactions) {
        const id = transaction.scheduledOccurrenceId;
        if (transaction.deletedAt || id === null || !cuotas.has(id)) continue;
        const statement = statementOf(transaction, statements, timezone);
        if (statement) closing.set(id, statement.endDate);
    }
    return closing;
}

/** Where a purchase in installments stands (RF13). */
export interface PurchaseFigures {
    /** Cuotas billed so far, confirmed here or before it was registered. */
    billed: number;
    /** What those cuotas were worth. */
    paid: number;
    /** What the cuotas still to bill are worth, estimates included. */
    left: number;
    /** Whether any cuota still to bill is only an estimate (decision 99). */
    estimated: boolean;
    /** What it still holds of the card's credit (decision 100). */
    held: number;
}

/**
 * What a purchase in installments has paid, what it has left and what it
 * still holds of its card's credit, from its live cuotas.
 */
export function purchaseFigures(
    purchase: InstallmentPurchase,
    cuotas: ScheduledOccurrence[],
    release: InstallmentRelease,
    settled: ReadonlySet<string>,
): PurchaseFigures {
    const done = cuotas.filter((cuota) => cuota.status !== "PENDING");
    const pending = cuotas.filter((cuota) => cuota.status === "PENDING");
    return {
        billed: done.length,
        paid: done.reduce((sum, cuota) => sum + cuota.amount, 0),
        left: pending.reduce((sum, cuota) => sum + cuota.amount, 0),
        estimated: pending.some((cuota) => isEstimated(purchase, cuota)),
        held: heldBy(purchase, cuotas, release, settled),
    };
}

/**
 * The purchases whose values are still missing and are needed before paying
 * a statement (RF13): those on a card that frees the credit bit by bit, whose
 * first cuota billed here falls in the statement, with some cuota still an
 * estimate. What each cuota pays off of the purchase comes from all of them
 * (decision 103), so they are asked for before the first one is paid.
 */
export function purchasesMissingValues(
    statement: CreditStatement,
    card: Pick<Account, "installmentRelease">,
    purchases: InstallmentPurchase[],
    occurrences: ScheduledOccurrence[],
): InstallmentPurchase[] {
    if ((card.installmentRelease ?? "GRADUAL") !== "GRADUAL") return [];
    return purchases.filter((purchase) => {
        if (purchase.deletedAt || purchase.accountId !== statement.accountId) return false;
        const cuotas = cuotasOf(purchase, occurrences);
        const first = cuotas.find((cuota) => cuota.status !== "SKIPPED");
        return (
            first !== undefined &&
            statement.endDate.startsWith(first.scheduledDate.slice(0, 7)) &&
            cuotas.some((cuota) => isEstimated(purchase, cuota))
        );
    });
}
