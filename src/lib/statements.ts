import { currencyDecimals } from "./money";
import { addDays } from "./recurrence";
import { timestampToDay, transactionTotal } from "./transactions";
import type {
    Account,
    CreditStatement,
    InstallmentPurchase,
    RecurringTransaction,
    ScheduledOccurrence,
    Transaction,
    TransactionItem,
    Transfer,
} from "../types";

/**
 * The day a card closes in a month, `YYYY-MM-DD`: its closing day, or the
 * last day of a month too short for it. The day itself is included in the
 * period it closes (RF2).
 */
export function closingDate(yearMonth: string, closingDay: number): string {
    const [year, month] = yearMonth.split("-").map(Number);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    return `${yearMonth}-${String(Math.min(closingDay, lastDay)).padStart(2, "0")}`;
}

/**
 * When a period closing on `endDate` is due: the first payment day after it,
 * in the same month if the payment day comes later, or else in the next one.
 */
export function dueAfter(endDate: string, paymentDay: number): string {
    const yearMonth = endDate.slice(0, 7);
    const sameMonth = closingDate(yearMonth, paymentDay);
    if (sameMonth > endDate) return sameMonth;

    const [year, month] = yearMonth.split("-").map(Number);
    const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
    return closingDate(next, paymentDay);
}

/**
 * The month after a `YYYY-MM` month.
 */
export function nextMonth(yearMonth: string): string {
    return addDays(`${yearMonth}-28`, 7).slice(0, 7);
}

/**
 * The statement a card transaction belongs to (RF2): the one it was moved to
 * by hand, if it still exists, or else the one whose period holds its date.
 * Null for a transaction outside every period, or not on a card. `statements`
 * are the live ones of the transaction's account.
 */
export function statementOf(
    transaction: Pick<Transaction, "accountId" | "statementId" | "timestamp">,
    statements: CreditStatement[],
    timezone: string,
): CreditStatement | null {
    const own = statements.filter((statement) => statement.accountId === transaction.accountId);
    const moved = own.find((statement) => statement.id === transaction.statementId);
    if (moved) return moved;

    const day = timestampToDay(transaction.timestamp, timezone);
    return own.find((statement) => statement.startDate <= day && day <= statement.endDate) ?? null;
}

/** Where a statement stands: still open, or closed and how much of it was paid. */
export type StatementState = "OPEN" | "UNPAID" | "PARTIALLY_PAID" | "PAID";

/**
 * What a statement adds up to, derived and never stored (RF2).
 *
 * - `movements`: the card's transactions that belong to it, newest first,
 *   without the legs of the transfers that pay a statement.
 * - `billed`: what they owe, in the card's currency, positive when there is
 *   something to pay. Purchases add to it, refunds and unlinked payments to
 *   the card take from it. What the card owed when it was registered is not
 *   billed anywhere (decision 132).
 * - `paid`: what reached the card through the transfers that pay it.
 * - `pending`: what its cuotas still to confirm are worth. They are no
 *   movement yet, but the bank bills them anyway (decision 167).
 * - `left`: what is left to pay of it, cuotas to confirm included, and
 *   nothing once it is paid.
 */
export interface StatementFigures {
    movements: (Transaction & { items: TransactionItem[] })[];
    billed: number;
    paid: number;
    pending: number;
    left: number;
    state: StatementState;
}

/**
 * The figures of a statement on a given day. `card` is the statement's own;
 * `transactions` are the live ones of the user with their items, transfer legs
 * included; `payments` the live transfers that pay any statement; `cuotas` the
 * ones it bills still to confirm, as `pendingCuotas` gives them; `statements`
 * the live ones of every card.
 *
 * It is paid once what is left is less than 10 of the currency's smallest
 * unit: a bank that rounds what it charges down to tens forgives the rest
 * (decision 133). A cuota still to confirm counts as left to pay, so paying
 * only what was registered does not settle it (decision 167).
 */
export function statementFigures(
    statement: CreditStatement,
    card: Pick<Account, "currency">,
    statements: CreditStatement[],
    transactions: (Transaction & { items: TransactionItem[] })[],
    payments: Pick<Transfer, "id" | "statementId">[],
    cuotas: Pick<ScheduledOccurrence, "amount">[],
    timezone: string,
    today: string,
): StatementFigures {
    const paying = new Set(payments.map((payment) => payment.id));
    const ownPayments = new Set(
        payments
            .filter((payment) => payment.statementId === statement.id)
            .map((payment) => payment.id),
    );

    // What the card's own movements of the period owe, payments to it apart.
    const onCard = transactions.filter(
        (transaction) => transaction.accountId === statement.accountId,
    );
    const movements = onCard.filter(
        (transaction) =>
            !(transaction.transferId !== null && paying.has(transaction.transferId)) &&
            statementOf(transaction, statements, timezone)?.id === statement.id,
    );

    const billed = -movements.reduce(
        (sum, transaction) =>
            sum + transactionTotal(transaction.items) * (transaction.accountRate ?? 1),
        0,
    );

    // What the transfers paying it brought to the card.
    const paid = onCard
        .filter(
            (transaction) =>
                transaction.transferId !== null && ownPayments.has(transaction.transferId),
        )
        .reduce((sum, transaction) => sum + transactionTotal(transaction.items), 0);

    // What the bank bills besides, in cuotas nobody confirmed yet.
    const pending = cuotas.reduce((sum, cuota) => sum + cuota.amount, 0);
    const owed = billed + pending;

    // Paid, but for what a bank rounding down to tens leaves.
    const forgiven = 10 / 10 ** currencyDecimals(card.currency);
    const state: StatementState =
        today <= statement.endDate
            ? "OPEN"
            : paid > owed - forgiven
              ? "PAID"
              : paid > 0
                ? "PARTIALLY_PAID"
                : "UNPAID";
    const left = state === "PAID" ? 0 : Math.max(owed - paid, 0);
    return { movements, billed, paid, pending, left, state };
}

/**
 * What each paid statement of the cards still had left, which the bank
 * forgave (decision 133): it leaves the card's debt (decision 134) when the
 * next statement closes, not when it is paid (decision 135). Only statements
 * with something left and a next statement are listed, with the day that one
 * closes. `transactions` are the live ones with their items, transfer legs
 * included, `payments` the live transfers that pay a statement, and
 * `cuotasOf` gives the cuotas a statement bills still to confirm.
 */
export function forgivenRests(
    cards: Pick<Account, "id" | "currency">[],
    statements: CreditStatement[],
    transactions: (Transaction & { items: TransactionItem[] })[],
    payments: Pick<Transfer, "id" | "statementId">[],
    cuotasOf: (statement: CreditStatement) => ScheduledOccurrence[],
    timezone: string,
    today: string,
): { accountId: string; endDate: string; amount: number }[] {
    const rests: { accountId: string; endDate: string; amount: number }[] = [];
    for (const card of cards) {
        const own = statements
            .filter((statement) => statement.accountId === card.id)
            .sort((a, b) => a.endDate.localeCompare(b.endDate));
        for (const [index, statement] of own.entries()) {
            const figures = statementFigures(
                statement,
                card,
                statements,
                transactions,
                payments,
                cuotasOf(statement),
                timezone,
                today,
            );
            const rest = figures.billed - figures.paid;
            const next = own.at(index + 1);
            if (figures.state === "PAID" && rest > 0 && next !== undefined) {
                rests.push({ accountId: card.id, endDate: next.endDate, amount: rest });
            }
        }
    }
    return rests;
}

/**
 * The cuotas of purchases in installments on the statement's card that it
 * bills and nobody confirmed yet (decision 92), by date: those of RF13, by
 * the month their statement closes in since they fall due when it is paid
 * (decision 109), and those of the recurrences marked as one before it, by
 * their date in its period. The bank bills them whether or not they were
 * registered here, so the statement shows them apart from what it billed.
 */
export function pendingCuotas(
    statement: CreditStatement,
    purchases: InstallmentPurchase[],
    recurring: RecurringTransaction[],
    occurrences: ScheduledOccurrence[],
): ScheduledOccurrence[] {
    const parents = new Set(
        [
            ...purchases.filter((purchase) => !purchase.deletedAt),
            ...recurring.filter((purchase) => purchase.isInstallment && !purchase.deletedAt),
        ]
            .filter((purchase) => purchase.accountId === statement.accountId)
            .map((purchase) => purchase.id),
    );
    return occurrences
        .filter(
            (occurrence) =>
                parents.has(
                    occurrence.installmentPurchaseId ?? occurrence.recurringTransactionId ?? "",
                ) &&
                !occurrence.deletedAt &&
                occurrence.status === "PENDING" &&
                (occurrence.installmentPurchaseId !== null
                    ? statement.endDate.startsWith(occurrence.scheduledDate.slice(0, 7))
                    : statement.startDate <= occurrence.date &&
                      occurrence.date <= statement.endDate),
        )
        .sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * The ids of the occurrences that are cuotas: those of RF13 and those of the
 * recurrences marked as one before it. A transaction confirming one of them
 * carries it in `scheduledOccurrenceId`.
 */
export function cuotaIds(
    recurring: RecurringTransaction[],
    occurrences: ScheduledOccurrence[],
): Set<string> {
    const marked = new Set(
        recurring.filter((series) => series.isInstallment).map((series) => series.id),
    );
    return new Set(
        occurrences
            .filter(
                (occurrence) =>
                    occurrence.installmentPurchaseId !== null ||
                    marked.has(occurrence.recurringTransactionId ?? ""),
            )
            .map((occurrence) => occurrence.id),
    );
}

/** How each state of a statement is named in the interface. */
export const STATEMENT_STATE_LABELS: Record<StatementState, string> = {
    OPEN: "Abierta",
    UNPAID: "Por pagar",
    PARTIALLY_PAID: "Pagada en parte",
    PAID: "Pagada",
};
