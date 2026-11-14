/**
 * Data model types. The source of truth is MODEL.md.
 *
 * Entities are added as their RF is implemented; today `User` (RF1), `Account`
 * (RF2) with the statements of its cards, `TransactionType` with its budgets
 * (RF3), `Transaction` with its items (RF4), `Transfer` (RF5), the recurring
 * transactions with their occurrences (RF7), the people of the user's circle
 * with the splits of those recurrences (RF8), the debts with them (RF9) and
 * the savings (RF10) exist. The enumerations are complete because they are the shared vocabulary
 * of the whole model.
 */

// Conventions (MODEL.md § Convenciones)

/**
 * Fields carried by every entity.
 *
 * `deletedAt` is a logical delete: a physical one cannot be propagated to a
 * device that was offline when it happened (RF12).
 */
export interface Entity {
    id: string;
    createdAt: string;
    updatedAt: string;
    deletedAt?: string | null;
}

// Enumerations (MODEL.md § Enumeraciones)

export type TypeKind = "EXPENSE" | "INCOME" | "TRANSFER";

export type ConnectionStatus = "NONE" | "PENDING" | "ACCEPTED" | "REJECTED";

export type DebtPermission = "NONE" | "MANUAL_REVIEW" | "AUTOMATIC";

/**
 * What happened on the other side of a connection (RF12b, decision 113), or
 * of a debt shared over one (decision 145).
 */
export type NotificationKind =
    | "CONNECTION_ACCEPTED"
    | "CONNECTION_REJECTED"
    | "CONNECTION_BROKEN"
    | "DEBT_RECEIVED"
    | "DEBT_ACCEPTED"
    | "DEBT_REJECTED"
    | "DEBT_CHANGED"
    | "DEBT_CANCELLED"
    | "DEBT_SETTLED"
    | "DEBT_DELETED";

/** RECEIVABLE = owed to the user, PAYABLE = owed by the user. */
export type DebtDirection = "RECEIVABLE" | "PAYABLE";

export type DebtStatus = "OPEN" | "PARTIALLY_PAID" | "PAID" | "CANCELLED";

export type ApprovalStatus = "AUTO" | "PENDING" | "ACCEPTED" | "REJECTED";

export type ScheduleStatus = "ACTIVE" | "PAUSED" | "FINISHED";

export type OccurrenceStatus = "PENDING" | "PAID" | "SKIPPED";

export type SavingAmountMode =
    "FIXED" | "UNBUDGETED_INCOME" | "REMAINING_BUDGET" | "REMAINING_INCOME" | "SURPLUS";

export type SplitMode = "FIXED" | "PERCENT";

export type AccountType = "CHECKING" | "SIGHT" | "SAVINGS" | "CREDIT_CARD" | "CREDIT_LINE";

export type Recurrence = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";

/**
 * How a card frees the credit a purchase in installments holds (RF13): bit by
 * bit as each cuota is billed, all of it once the last one is paid, or never
 * holding more than the cuotas already billed.
 */
export type InstallmentRelease = "GRADUAL" | "AT_END" | "NONE";

/** ISO 4217. Open catalogue: the code is stored, not a closed enum. */
export type Currency = string;

/** A calendar month as `YYYY-MM`, which also sorts chronologically as text. */
export type YearMonth = string;

// Entities

/**
 * RF1. `uid` and `email` are optional (decision 18): the user exists as a local
 * row from first use, well before there is a cloud account to point at.
 *
 * On sign-up this row keeps its `id` and only gets `uid` and `email` filled in.
 * That is what allows migrating local data without reassigning the `userId` of
 * everything already created.
 */
export interface User extends Entity {
    uid?: string | null;
    name: string;
    email?: string | null;
    baseCurrency: Currency;
    timezone: string;
}

/**
 * RF2. Which fields apply depends on `type`:
 *
 * - `initialBalance` applies to every type (decision 21). On a debit account it
 *   is the money in it; on a credit account it is minus what was already used,
 *   so a card registered mid-life starts with its real available credit. The
 *   user never types it: it is worked out from what the bank shows on a day
 *   (decision 95), and on a card it is billed in its first statement.
 * - `creditLimit` applies to both credit types.
 * - The statement fields apply only to credit cards (decision 22): a credit line
 *   has no statement to pay, it simply replenishes as it is paid down.
 * - `installmentRelease` applies only to credit cards, and says how the card
 *   frees what its purchases in installments hold (RF13).
 * - `setAsideAccountId` applies only to credit cards: the debit account where
 *   the user sets aside, week by week, what the card spends, to pay its
 *   statement from there (decision 126).
 * - `countsInSurplus` applies only to debit accounts: the user marks by hand
 *   those whose balance at the close of the month before counts as surplus
 *   (decision 127). Never null, false unless marked.
 * - `capitalFactor` applies only to credit cards: how much more than their
 *   amortization the bank holds of the purchases in installments with
 *   interest, as a fraction of it (decision 136). Worked out with the
 *   initial balance when the gap is too small to be a debt; it fades with
 *   their capital, so it is gone when they end. Never null, 0 otherwise.
 *
 * The current balance is derived from `initialBalance` plus the account's
 * transactions; it is never stored.
 */
export interface Account extends Entity {
    userId: string;
    name: string;
    institution: string;
    type: AccountType;
    currency: Currency;
    initialBalance: number;
    creditLimit: number | null;
    statementClosingDay: number | null;
    paymentDueDay: number | null;
    paymentAccountId: string | null;
    installmentRelease: InstallmentRelease | null;
    setAsideAccountId: string | null;
    countsInSurplus: boolean;
    capitalFactor: number;
}

/**
 * RF2. One billing period of a credit card, from `startDate` to `endDate`,
 * both included and as `YYYY-MM-DD`, paid by `dueDate`, null while the card
 * has no payment day. The card's closing day only proposes the dates, and the
 * user may move them, since banks shift the closing for weekends and holidays.
 * Periods stay contiguous: moving one's end moves the next one's start.
 *
 * Statements are materialized from the closing day, with an id derived from
 * the card and the month they close in, so two devices create the same row
 * (decision 25). `edited` marks one whose dates the user changed by hand,
 * which a later change of the closing day leaves alone.
 *
 * There is no stored status: whether it is open, billed or paid follows from
 * today, its movements and the transfers that pay it (`statementFigures`).
 * `userId` repeats the card's.
 */
export interface CreditStatement extends Entity {
    userId: string;
    accountId: string;
    startDate: string;
    endDate: string;
    dueDate: string | null;
    edited: boolean;
}

/**
 * RF3. The tree is one level deep: a type is either a root or the child of a
 * root, and a child always has its parent's `kind`, since a parent's figures
 * are the sum of its children's.
 *
 * `isSystem` marks the three wildcards, one per `kind` (decision 13): Otros,
 * Otros ingresos and Traspaso. Purging a type reassigns its references to the
 * wildcard of its kind, so a wildcard can never be deleted, nested, or become a
 * parent.
 *
 * `isImplicit` marks the hidden "Otros" of a parent (decision 165): the leaf
 * that takes what is recorded on the parent itself, shown with the parent's
 * name. Its budget is the parent's general one, and what it keeps for itself
 * is what the visible children leave (`leafBudget`).
 *
 * `icon` is an emoji, stored as is.
 */
export interface TransactionType extends Entity {
    userId: string;
    parentId: string | null;
    name: string;
    icon: string;
    color: string;
    kind: TypeKind;
    isSystem: boolean;
    isImplicit: boolean;
}

/**
 * RF3. The constant budget of a type, in force from `validFrom` until the next
 * rule (decision 11). Editing the constant inserts a rule for the current month
 * instead of changing an earlier one, so past months keep the budget they had.
 *
 * Always in `User.baseCurrency`.
 */
export interface BudgetRule extends Entity {
    typeId: string;
    validFrom: YearMonth;
    amount: number;
}

/**
 * RF3. The budget of one specific month, which beats the rule in force. No row
 * means "use the constant"; a row with 0 means "nothing this month".
 *
 * Always in `User.baseCurrency`.
 */
export interface Budget extends Entity {
    typeId: string;
    year: number;
    month: number;
    amount: number;
}

/**
 * RF4. What was paid, received or moved, when, and from which account. The
 * amount, currency and type are not here: they come from the items, and there
 * is always at least one (decision 2).
 *
 * `accountId` is null only after the account was purged. `timestamp` is an
 * instant; the day and month it falls in are read in `User.timezone`.
 *
 * The last three references are the origin, and at most one is set (see
 * `transactionOrigin`). `statementId` is not an origin: a card purchase that
 * came from a recurrence has both. It is set only when the user moved the
 * transaction to a statement by hand; null means the statement whose period
 * holds its date (RF2).
 *
 * `accountRate` is how many units of the account's currency 1 unit of the
 * items' currency is worth, when they differ (RF11); null when they are the
 * same. The balance converts with it (decision 55).
 *
 * `fromSavings` says the user paid it with money already saved, not with the
 * month's (decision 163): it leaves the month's budget, its adjudicated parts
 * included, and still moves the account's balance like any other.
 */
export interface Transaction extends Entity {
    userId: string;
    accountId: string | null;
    accountRate: number | null;
    name: string;
    timestamp: string;
    statementId: string | null;
    paidDebtId: string | null;
    scheduledOccurrenceId: string | null;
    transferId: string | null;
    fromSavings: boolean;
}

/**
 * RF4. One line of a transaction's breakdown.
 *
 * `amount` is signed from the account's point of view (decision 30): negative
 * leaves it, positive comes in. The type's kind only says where the money is
 * counted, so changing it never moves a balance, and a refund on an expense
 * type simply lowers the spending. `amount` is the whole line; `quantity` is
 * informative.
 *
 * `baseAmount` is `amount * exchangeRate` in `User.baseCurrency`, frozen when
 * written so a closed month keeps its figures (MODEL.md § TransactionItem).
 * `userId` repeats the transaction's, so the database can tie the item to a
 * type of the same user (decision 32).
 */
export interface TransactionItem extends Entity {
    userId: string;
    transactionId: string;
    typeId: string;
    name: string;
    currency: Currency;
    quantity: number;
    amount: number;
    exchangeRate: number;
    baseAmount: number;
    /** Where the line goes in the breakdown, from 0, as the user wrote it (decision 33). */
    position: number;
}

/**
 * RF5. Money moved between two of the user's accounts, as two transactions
 * pointing here through `transferId` (decision 3): one leaving the origin and
 * one entering the destination, each with a single item of the same type.
 *
 * The accounts are null only once purged; the transfer survives with that leg
 * orphaned. `exchangeRate` is how many units of the destination's currency one
 * unit of the origin's bought, and is set only when the two differ.
 *
 * `scheduledOccurrenceId` is the occurrence of a saving it executed (RF10).
 * The legs keep the transfer as their only origin, so the transfer is what
 * knows which occurrence it was (decision 51). `statementId`, likewise, is
 * the card statement it pays (RF2), a statement of the destination.
 *
 * A set-aside (decision 126) says which card it sets money aside for and the
 * days whose spending it covers, `YYYY-MM-DD` and both included: the three
 * fields are set together or not at all. The card's statements weigh each
 * week against what reached the destination for it.
 */
export interface Transfer extends Entity {
    userId: string;
    fromAccountId: string | null;
    toAccountId: string | null;
    timestamp: string;
    exchangeRate: number | null;
    scheduledOccurrenceId: string | null;
    statementId: string | null;
    setAsideCardId: string | null;
    setAsideFrom: string | null;
    setAsideTo: string | null;
}

/**
 * RF7. A transaction that repeats on a calendar: from `startDate`, every day,
 * week, month or year, until `endDate` or `totalRepetitions` if either is set
 * (never both). The next due date and how many repetitions are left are read
 * from the calendar and its occurrences, never stored.
 *
 * `amount` is positive, in the account's `currency`: the type's kind signs it
 * when an occurrence is paid, since only expenses and incomes repeat here.
 * `referenceRate` projects a foreign currency until the user has entered a
 * rate for it in some transaction (decision 44).
 *
 * `accountId` is null only after the account was purged, which also pauses
 * the recurrence until it gets another one.
 *
 * `isInstallment` marks a purchase in installments on a credit card: each
 * occurrence is a cuota, and the card's available credit holds every cuota
 * still to come from day one, as the bank does (decision 92). Only an expense
 * that ends does.
 */
export interface RecurringTransaction extends Entity {
    userId: string;
    accountId: string | null;
    typeId: string;
    name: string;
    currency: Currency;
    amount: number;
    recurrence: Recurrence;
    startDate: string;
    endDate: string | null;
    totalRepetitions: number | null;
    referenceRate: number | null;
    status: ScheduleStatus;
    isInstallment: boolean;
}

/**
 * RF13. A purchase on a credit card paid in `installments` cuotas, each billed
 * in one of the card's statements: the first in the statement that closes in
 * `firstMonth`, and each next one in the statement after (decision 98).
 * `amount` is what it takes from the card's credit, positive and in the
 * card's `currency`; the cuotas are what the bank bills, interest included.
 *
 * `cuotaAmount` is the value of every cuota when they are all alike, or null
 * when it is not known yet or they differ; a cuota whose value the user typed
 * is `edited` (decision 99). `priorInstallments` are the first cuotas, billed
 * before the purchase was registered here: they paid off part of it, but no
 * statement or budget of the App holds them (decision 102).
 *
 * The cuotas are occurrences (`ScheduledOccurrence.installmentPurchaseId`),
 * all of them materialized at once (decision 97). Like a recurrence, it is
 * not restored once deleted.
 */
export interface InstallmentPurchase extends Entity {
    userId: string;
    accountId: string;
    typeId: string;
    name: string;
    currency: Currency;
    amount: number;
    installments: number;
    priorInstallments: number;
    firstMonth: YearMonth;
    purchaseDate: string;
    cuotaAmount: number | null;
}

/**
 * RF10. Money set aside on a calendar: each occurrence moves it from
 * `sourceAccountId` to the destination `accountId` as a transfer (RF5), when
 * the user executes it. The series ends like a recurrence's (RF7).
 *
 * `amountMode` says how much: a fixed `amount` in the destination's
 * `currency`, what the month's expected income leaves over its budget, or
 * what the month before left of its budget, of its income or in the source
 * account (MODEL.md § Resolución del monto de un ahorro). The computed modes
 * exist only in the base currency, bounded by `minAmount` and `maxAmount`.
 * `referenceRate` projects a fixed amount in a foreign currency until the
 * user has entered a rate for it (decision 44).
 *
 * Either account is null only after it was purged, which also pauses the
 * saving until it gets another one.
 */
export interface SavingSchedule extends Entity {
    userId: string;
    accountId: string | null;
    sourceAccountId: string | null;
    name: string;
    currency: Currency;
    recurrence: Recurrence;
    startDate: string;
    endDate: string | null;
    totalRepetitions: number | null;
    status: ScheduleStatus;
    amountMode: SavingAmountMode;
    amount: number | null;
    minAmount: number | null;
    maxAmount: number | null;
    referenceRate: number | null;
}

/**
 * RF7, RF10 and RF13. One occurrence of a recurrence, of a saving or a cuota
 * of a purchase in installments, exactly one of the three, materialized up to
 * 12 months ahead (decision 9), every cuota at once. `scheduledDate`
 * is its place in the calendar and never changes; `date` is when it is due,
 * which the user may move (decision 39). `edited` marks an occurrence whose
 * date or amount the user changed, so editing its parent leaves those alone.
 *
 * `amount` is positive, in the parent's currency. A pending occurrence of a
 * computed saving stores 0, since its amount is resolved from the month's
 * figures until it is executed; executing fixes it. `exchangeRate` is a
 * projection, re-resolved while the occurrence is pending (decision 16), and
 * `baseAmount` is `amount * exchangeRate`. `userId` repeats the parent's
 * (decision 40).
 *
 * A cuota's `scheduledDate` is the first day of the month its statement
 * closes in, and its `date` that statement's closing day, which it follows
 * (decision 98). Its status is `SKIPPED` for the cuotas billed before the
 * purchase was registered, which the user never skips (decision 102).
 */
export interface ScheduledOccurrence extends Entity {
    userId: string;
    recurringTransactionId: string | null;
    savingScheduleId: string | null;
    installmentPurchaseId: string | null;
    scheduledDate: string;
    date: string;
    amount: number;
    exchangeRate: number;
    baseAmount: number;
    status: OccurrenceStatus;
    edited: boolean;
}

/**
 * RF8. A person of the user's circle. `name` is the user's own name for them
 * and is always there; `linkedUserId` ties them to an account of the App once
 * that account accepted an invitation (RF12b). `linkedUserId` and `status`
 * are the server's to say (decision 111): a device writes them as they came
 * down, and the cloud keeps its own whatever is uploaded. `debtPermission` is
 * what the user lets that person do to them, and is the user's.
 *
 * The owner is `userId`, as in every other entity, rather than MODEL.md's
 * original `ownerId` (decision 45).
 */
export interface Contact extends Entity {
    userId: string;
    linkedUserId: string | null;
    name: string;
    status: ConnectionStatus;
    debtPermission: DebtPermission;
}

/**
 * RF12b. Something that happened on the other side of a connection, written by
 * the server and pulled like any row (decision 113). `name` is what the user
 * calls the other person, kept for when that person is purged. One about a
 * debt points to the user's own row of it, and `subject` is the debt's name,
 * kept for when it is gone. Reading it tombstones it, which reaches every
 * device.
 */
export interface Notification extends Entity {
    userId: string;
    kind: NotificationKind;
    contactId: string | null;
    name: string;
    debtId?: string | null;
    subject?: string | null;
}

/**
 * RF7, with RF8. The part of each occurrence of an expense recurrence, or of
 * each cuota of a purchase in installments (RF13), that is someone else's: a
 * fixed amount in the parent's currency, or a percentage of the occurrence.
 * Exactly one parent (decision 101), at most one per person and parent, with
 * an id derived from both (decision 48), and `userId` repeating the parent's.
 */
export interface RecurringSplit extends Entity {
    userId: string;
    recurringTransactionId: string | null;
    installmentPurchaseId: string | null;
    contactId: string;
    mode: SplitMode;
    value: number;
}

/**
 * RF9. Money owed to the user (`RECEIVABLE`) or by the user (`PAYABLE`) by a
 * person of their circle, in a category and a currency. `amount` is positive;
 * `exchangeRate` is frozen when the debt is created, or inherited from the
 * item it was born from, so `baseAmount` cancels that item's part exactly
 * (MODEL.md § Debt).
 *
 * `paidAmount` is derived from the transactions whose `paidDebtId` points
 * here, never edited as a counter (decision 17); `status` follows it, except
 * `CANCELLED`, which the user sets. Both are a cache the repository rewrites
 * whenever a payment changes. `paidBaseAmount` is `paidAmount * exchangeRate`.
 *
 * `contactId` is null only after the person was purged. `date` is the day the
 * debt arose, `YYYY-MM-DD` where its creator lives: the day of its
 * transaction for an adjudicated one, which the repository keeps in step, and
 * the one the user says for any other (decision 141). `dueDate` is a day too,
 * or null for a debt that weighs on no month. `originId` is the item it was
 * adjudicated from (RF4, RF7), and `originDebtId` the overpaid debt it
 * reverses.
 *
 * A debt with a linked person is shared (RF12b): each side has its own row,
 * and the other side's is its mirror (decision 5). `sharedId` is the id of
 * the creator's row on both, null on a debt shared with nobody, and
 * `createdByUserId` who created it. The server writes both (decision 114).
 * The creator owns the terms (name, amount, currency, date, due date,
 * direction, cancelling and deleting), stamped by `termsAt`; the other side owns the
 * answer, `approvalStatus`, stamped by `decisionAt`; each side owns the rest
 * of its own row, such as its category and rate (decision 115). A debt shared
 * with nobody is `AUTO`.
 *
 * `lines` is what the debt is made of, such as the things bought (decision
 * 166): when there are any, `amount` is their sum. It is the user's own
 * detail, so it never travels to a mirror, and an adjudicated debt has none,
 * since its transaction already holds the detail.
 */
export interface Debt extends Entity {
    userId: string;
    createdByUserId: string;
    contactId: string | null;
    sharedId: string | null;
    direction: DebtDirection;
    typeId: string;
    name: string;
    currency: Currency;
    amount: number;
    paidAmount: number;
    exchangeRate: number;
    baseAmount: number;
    paidBaseAmount: number;
    status: DebtStatus;
    approvalStatus: ApprovalStatus;
    date: string;
    dueDate: string | null;
    paidAt: string | null;
    originId: string | null;
    originDebtId: string | null;
    lines: DebtLine[];
    termsAt?: string | null;
    decisionAt?: string | null;
}

/**
 * One line of a debt's detail (decision 166): a positive amount in the
 * debt's currency.
 */
export interface DebtLine {
    name: string;
    amount: number;
}

/**
 * RF12b. A payment the other side of a shared debt registered, written by the
 * server on the user's own row of that debt (decision 118). It counts in what
 * was paid, and `transactionId` is the user's own transaction that records
 * it in an account, if any, which never counts by itself. `sourceId` is the
 * other side's payment, an id only; `deletedAt`, that they deleted it.
 * `dismissedAt` says the user set it aside without recording it, or saw that
 * the other side deleted the one they recorded (decision 145).
 */
export interface DebtPaymentNotice extends Entity {
    userId: string;
    debtId: string;
    sourceId: string;
    amount: number;
    paidAt: string;
    transactionId: string | null;
    dismissedAt?: string | null;
}

/**
 * RF12b. A recurrence or a purchase in installments another user splits with
 * this one, written by the server (decision 119). Its name, currency and
 * existence are the creator's; `typeId`, `exchangeRate` and the answer are
 * the user's, the answer stamped by `decisionAt`. Accepted, the user's part of
 * each pending occurrence commits the month it is due. `overlapDismissed` says
 * the user set aside the warning that a recurrence of their own looks like it.
 */
export interface SharedSeries extends Entity {
    userId: string;
    contactId: string | null;
    sourceId: string;
    name: string;
    currency: Currency;
    typeId: string;
    exchangeRate: number;
    approvalStatus: "PENDING" | "ACCEPTED" | "REJECTED";
    decisionAt: string | null;
    overlapDismissed: boolean;
}

/**
 * RF12b. The user's part of one occurrence of a shared series, as the
 * creator's occurrence stands: due on `date`, for `amount` in the series'
 * currency, and paid once the creator paid it, when its debt arrives instead.
 * Only the server writes it.
 */
export interface SharedOccurrence extends Entity {
    userId: string;
    seriesId: string;
    sourceId: string;
    date: string;
    amount: number;
    status: OccurrenceStatus;
}

/** Where a transaction came from (RF4); derived from its references, never stored. */
export type TransactionOrigin = "MANUAL" | "DEBT_PAYMENT" | "SCHEDULED" | "TRANSFER";

/** The user is local-only until there is a cloud account behind it. */
export function isLocalOnly(user: User): boolean {
    return !user.uid;
}
