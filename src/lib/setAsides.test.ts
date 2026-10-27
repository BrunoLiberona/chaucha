import { describe, expect, it } from "vitest";
import { setAsideWeeks } from "./setAsides";
import type { CreditStatement, Transaction, TransactionItem, Transfer } from "../types";

/**
 * RF2's weekly set-asides (decision 126): a statement split into weeks from
 * Monday to Sunday, clipped to its period, each with what the card spent in
 * it and what was set aside for it. A week must never lose a movement or a
 * set-aside the statement holds, or the difference would lie.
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

describe("setAsideWeeks", () => {
    it("splits the period into weeks from Monday to Sunday, clipped to it", () => {
        const weeks = setAsideWeeks(october, [], [], [], timezone);

        expect(weeks.map((week) => [week.from, week.to])).toEqual([
            ["2026-09-23", "2026-09-27"],
            ["2026-09-28", "2026-10-04"],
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

        const weeks = setAsideWeeks(october, movements, [], [], timezone);

        expect(weeks.map((week) => week.spent)).toEqual([35000, 11000, 0, 0, 0]);
    });

    it("puts a movement moved by hand into the statement in the week nearest its day", () => {
        // Bought on the closing day of the previous period, billed in this one.
        const moved = aTransaction("polera", "visa", "2026-09-22T15:00:00.000Z", -10000);

        const weeks = setAsideWeeks(october, [moved], [], [], timezone);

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

        const [first, second] = setAsideWeeks(
            october,
            movements,
            transfers,
            transactions,
            timezone,
        );

        expect(first.setAside).toBe(25000);
        expect(first.transfers.map((transfer) => transfer.id)).toEqual(["primera", "otra-vez"]);
        expect(second.setAside).toBe(0);
        expect(second.transfers).toEqual([]);
    });

    it("keeps a set-aside whose week moved with the closing in the week holding its first day", () => {
        // Set aside for 19 to 25 October before the bank moved the closing to the 22nd.
        const transfers = [aSetAside("ultima", "visa", "2026-10-19", "2026-10-25")];

        const weeks = setAsideWeeks(october, [], transfers, legs("ultima", 7000), timezone);

        expect(weeks[4].setAside).toBe(7000);
    });
});
