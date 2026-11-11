import { describe, expect, it } from "vitest";
import { isCuotaSetAside, setAsidePlan, setAsideTotal } from "./setAsides";
import type {
    CreditStatement,
    ScheduledOccurrence,
    Transaction,
    TransactionItem,
    Transfer,
} from "../types";

/**
 * RF2's weekly set-asides (decision 126): a statement split into weeks from
 * Monday to Sunday, clipped to its period, each with what the card spent in
 * it and what was set aside for it, with its cuotas apart (decision 128). A
 * week must never lose a movement or a set-aside the statement holds, nor
 * count a cuota, or the difference would lie.
 */

const stamps = {
    createdAt: "2026-09-01T12:00:00.000Z",
    updatedAt: "2026-09-01T12:00:00.000Z",
    deletedAt: null,
};

// From a Wednesday to a Thursday.
const october: CreditStatement = {
    ...stamps,
    id: "oct",
    userId: "user-1",
    accountId: "visa",
    startDate: "2026-09-23",
    endDate: "2026-10-22",
    dueDate: "2026-11-05",
    edited: false,
};

/**
 * A CLP transaction of one item, signed from its account's side.
 */
function aTransaction(
    id: string,
    accountId: string,
    timestamp: string,
    amount: number,
    transferId: string | null = null,
): Transaction & { items: TransactionItem[] } {
    return {
        ...stamps,
        id,
        userId: "user-1",
        accountId,
        accountRate: null,
        name: id,
        timestamp,
        statementId: null,
        paidDebtId: null,
        scheduledOccurrenceId: null,
        transferId,
        fromSavings: false,
        items: [
            {
                ...stamps,
                id: `${id}-0`,
                userId: "user-1",
                transactionId: id,
                typeId: "otros",
                name: id,
                currency: "CLP",
                quantity: 1,
                amount,
                exchangeRate: 1,
                baseAmount: amount,
                position: 0,
            },
        ],
    };
}

/**
 * A transfer to MercadoPago setting aside for a card the days given.
 */
function aSetAside(id: string, cardId: string, from: string, to: string): Transfer {
    return {
        ...stamps,
        id,
        userId: "user-1",
        fromAccountId: "rut",
        toAccountId: "mp",
        timestamp: `${from}T15:00:00.000Z`,
        exchangeRate: null,
        scheduledOccurrenceId: null,
        statementId: null,
        setAsideCardId: cardId,
        setAsideFrom: from,
        setAsideTo: to,
    };
}

/**
 * The two legs of a set-aside of `amount`.
 */
function legs(id: string, amount: number): (Transaction & { items: TransactionItem[] })[] {
    return [
        aTransaction(`${id}-out`, "rut", "2026-10-01T15:00:00.000Z", -amount, id),
        aTransaction(`${id}-in`, "mp", "2026-10-01T15:00:00.000Z", amount, id),
    ];
}

const timezone = "America/Santiago";
const noCuotas = { ids: new Set<string>(), pending: [] };

/**
 * The weeks of October with no cuotas.
 */
function weeksOf(
    movements: (Transaction & { items: TransactionItem[] })[],
    transfers: Transfer[] = [],
    transactions: (Transaction & { items: TransactionItem[] })[] = [],
): ReturnType<typeof setAsidePlan>["weeks"] {
    return setAsidePlan(october, movements, noCuotas, transfers, transactions, timezone).weeks;
}

/**
 * A pending cuota of a purchase in installments on the Visa.
 */
function aCuota(id: string, amount: number): ScheduledOccurrence {
    return {
        ...stamps,
        id,
        userId: "user-1",
        recurringTransactionId: null,
        savingScheduleId: null,
        installmentPurchaseId: "tele",
        scheduledDate: "2026-10-01",
        date: "2026-10-22",
        amount,
        exchangeRate: 1,
        baseAmount: amount,
        status: "PENDING",
        edited: false,
    };
}

describe("setAsidePlan", () => {
    it("splits the period into weeks from Monday to Sunday, clipped to it and to each month, so what is set aside in a month covers only that month's spending", () => {
        const weeks = weeksOf([]);

        expect(weeks.map((week) => [week.from, week.to])).toEqual([
            ["2026-09-23", "2026-09-27"],
            ["2026-09-28", "2026-09-30"],
            ["2026-10-01", "2026-10-04"],
            ["2026-10-05", "2026-10-11"],
            ["2026-10-12", "2026-10-18"],
            ["2026-10-19", "2026-10-22"],
        ]);
    });

    it("adds up what the card spent each week, by the day where the user lives", () => {
        const movements = [
            aTransaction("zapatos", "visa", "2026-09-24T15:00:00.000Z", -30000),
            // 23:00 of Sunday 27 September in Santiago, already Monday in UTC.
            aTransaction("tarde", "visa", "2026-09-28T02:00:00.000Z", -5000),
            aTransaction("libro", "visa", "2026-09-29T15:00:00.000Z", -15000),
            // A refund takes from its week.
            aTransaction("devolucion", "visa", "2026-10-01T15:00:00.000Z", 4000),
        ];

        const weeks = weeksOf(movements);

        expect(weeks.map((week) => week.spent)).toEqual([35000, 15000, -4000, 0, 0, 0]);
    });

    it("puts a movement moved by hand into the statement in the week nearest its day", () => {
        // Bought on the closing day of the previous period, billed in this one.
        const moved = aTransaction("polera", "visa", "2026-09-22T15:00:00.000Z", -10000);

        const weeks = weeksOf([moved]);

        expect(weeks[0].spent).toBe(10000);
    });

    it("weighs each week against what reached the set-aside account for it", () => {
        const movements = [aTransaction("zapatos", "visa", "2026-09-24T15:00:00.000Z", -30000)];
        const transfers = [
            aSetAside("primera", "visa", "2026-09-23", "2026-09-27"),
            aSetAside("otra-vez", "visa", "2026-09-23", "2026-09-27"),
            // Another card's, and this card's for the previous period.
            aSetAside("master", "master", "2026-09-23", "2026-09-27"),
            aSetAside("septiembre", "visa", "2026-09-14", "2026-09-20"),
        ];
        const transactions = [
            ...legs("primera", 20000),
            ...legs("otra-vez", 5000),
            ...legs("master", 99000),
            ...legs("septiembre", 99000),
        ];

        const [first, second] = weeksOf(movements, transfers, transactions);

        expect(first.setAside).toBe(25000);
        expect(first.transfers.map((transfer) => transfer.id)).toEqual(["primera", "otra-vez"]);
        expect(second.setAside).toBe(0);
        expect(second.transfers).toEqual([]);
    });

    it("keeps a set-aside whose week moved with the closing in the week holding its first day", () => {
        // Set aside for 19 to 25 October before the bank moved the closing to the 22nd.
        const transfers = [aSetAside("ultima", "visa", "2026-10-19", "2026-10-25")];

        const weeks = weeksOf([], transfers, legs("ultima", 7000));

        expect(weeks[5].setAside).toBe(7000);
    });

    it("keeps a set-aside made for a week spanning two months in the month of its first day", () => {
        // Made before weeks were clipped to each month (decision 129).
        const transfers = [aSetAside("antigua", "visa", "2026-09-28", "2026-10-04")];

        const weeks = weeksOf([], transfers, legs("antigua", 12000));

        expect(weeks[1].setAside).toBe(12000);
        expect(weeks[2].setAside).toBe(0);
    });

    it("keeps the cuotas out of the week of the closing, confirmed or not, with their own set-aside", () => {
        // A cuota confirmed lands on the closing, Thursday 22 October.
        const confirmed = {
            ...aTransaction("cuota-1", "visa", "2026-10-22T15:00:00.000Z", -50000),
            scheduledOccurrenceId: "cuota-1",
        };
        const lunch = aTransaction("almuerzo", "visa", "2026-10-20T15:00:00.000Z", -8000);
        const transfers = [
            aSetAside("cuotas", "visa", "2026-09-23", "2026-10-22"),
            aSetAside("semana", "visa", "2026-10-19", "2026-10-22"),
        ];

        const plan = setAsidePlan(
            october,
            [confirmed, lunch],
            { ids: new Set(["cuota-1", "cuota-2"]), pending: [aCuota("cuota-2", 30000)] },
            transfers,
            [...legs("cuotas", 60000), ...legs("semana", 8000)],
            timezone,
        );

        expect(plan.weeks[5].spent).toBe(8000);
        expect(plan.weeks[5].setAside).toBe(8000);
        expect(plan.weeks[0].setAside).toBe(0);
        expect(plan.cuotas).toMatchObject({
            from: "2026-09-23",
            to: "2026-10-22",
            spent: 80000,
            setAside: 60000,
        });
        expect(plan.cuotas.transfers.map((transfer) => transfer.id)).toEqual(["cuotas"]);
    });
});

describe("isCuotaSetAside", () => {
    it("tells the cuotas' set-aside by its days going past a Sunday, which no week's do", () => {
        expect(isCuotaSetAside({ setAsideFrom: "2026-09-23", setAsideTo: "2026-10-22" })).toBe(
            true,
        );
        expect(isCuotaSetAside({ setAsideFrom: "2026-09-28", setAsideTo: "2026-10-04" })).toBe(
            false,
        );
        expect(isCuotaSetAside({ setAsideFrom: "2026-10-19", setAsideTo: "2026-10-22" })).toBe(
            false,
        );
    });
});

describe("setAsideTotal", () => {
    it("adds up the weeks and the cuotas of the statement, and no other's", () => {
        const transfers = [
            aSetAside("semana", "visa", "2026-09-28", "2026-10-04"),
            aSetAside("cuotas", "visa", "2026-09-23", "2026-10-22"),
            aSetAside("septiembre", "visa", "2026-09-14", "2026-09-20"),
        ];
        const transactions = [
            ...legs("semana", 10000),
            ...legs("cuotas", 50000),
            ...legs("septiembre", 99000),
        ];

        expect(setAsideTotal(october, transfers, transactions)).toBe(60000);
    });
});
