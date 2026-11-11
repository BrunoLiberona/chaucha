import { describe, expect, it } from "vitest";
import {
    availableCredit,
    currentBalance,
    initialBalanceFor,
    listedBalance,
    openingFor,
    reservedInstallments,
    shortfallBefore,
    shownOn,
    surplusBefore,
    type Holdings,
} from "./accounts";
import { amortization } from "./installments";
import type {
    Account,
    CreditStatement,
    InstallmentPurchase,
    RecurringTransaction,
    ScheduledOccurrence,
    Transaction,
    TransactionItem,
} from "../types";

/**
 * RF2. A card's available credit holds every cuota still to come of its
 * purchases in installments (decision 92), read from each purchase's whole
 * calendar and not only the 12 months already materialized.
 */

const stamps = {
    createdAt: "2026-08-01T12:00:00.000Z",
    updatedAt: "2026-08-01T12:00:00.000Z",
    deletedAt: null,
};

/** The card the purchases are on, which frees its credit bit by bit. */
const card = { id: "visa", installmentRelease: null, capitalFactor: 0 };

/**
 * What only recurrences marked as purchases in installments hold, as they
 * were before RF13 (decision 104).
 */
function legacy(recurring: RecurringTransaction[], occurrences: ScheduledOccurrence[]): Holdings {
    return {
        purchases: [],
        recurring,
        occurrences,
        settled: new Set(),
        closing: new Map(),
        forgiven: [],
    };
}

/**
 * A purchase of 12 monthly cuotas of $50.000 on the Visa, from 15 August.
 */
function aPurchase(overrides: Partial<RecurringTransaction> = {}): RecurringTransaction {
    return {
        ...stamps,
        id: "tele",
        userId: "user-1",
        accountId: "visa",
        typeId: "tecnologia",
        name: "Televisor",
        currency: "CLP",
        amount: 50000,
        recurrence: "MONTHLY",
        startDate: "2026-08-15",
        endDate: null,
        totalRepetitions: 12,
        referenceRate: null,
        status: "ACTIVE",
        isInstallment: true,
        ...overrides,
    };
}

/**
 * An occurrence of the purchase on its calendar date.
 */
function anOccurrence(
    scheduledDate: string,
    status: ScheduledOccurrence["status"],
    amount = 50000,
): ScheduledOccurrence {
    return {
        ...stamps,
        id: `tele-${scheduledDate}`,
        userId: "user-1",
        recurringTransactionId: "tele",
        savingScheduleId: null,
        installmentPurchaseId: null,
        scheduledDate,
        date: scheduledDate,
        amount,
        exchangeRate: 1,
        baseAmount: amount,
        status,
        edited: amount !== 50000,
    };
}

/**
 * A CLP account of the given type, with no movements of its own yet.
 */
function anAccount(id: string, type: Account["type"], overrides: Partial<Account> = {}): Account {
    return {
        ...stamps,
        id,
        userId: "user-1",
        name: id,
        institution: "Banco",
        type,
        currency: "CLP",
        initialBalance: 0,
        creditLimit: null,
        statementClosingDay: null,
        paymentDueDay: null,
        paymentAccountId: null,
        installmentRelease: null,
        setAsideAccountId: null,
        countsInSurplus: false,
        capitalFactor: 0,
        ...overrides,
    };
}

/**
 * A statement of the Visa over a period.
 */
function aStatement(startDate: string, endDate: string): CreditStatement {
    return {
        ...stamps,
        id: `visa-${endDate}`,
        userId: "user-1",
        accountId: "visa",
        startDate,
        endDate,
        dueDate: null,
        edited: false,
    };
}

/**
 * A one-line movement on an account, signed from its side.
 */
function aMovement(
    id: string,
    accountId: string,
    timestamp: string,
    amount: number,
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
        transferId: null,
        fromSavings: false,
        items: [
            {
                ...stamps,
                id: `${id}-0`,
                userId: "user-1",
                transactionId: id,
                typeId: "super",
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

describe("reservedInstallments", () => {
    it("holds every cuota to come, at what each pending one says, and none of those settled", () => {
        // August paid, September skipped, October pending at another amount,
        // and the other nine not materialized yet.
        const occurrences = [
            anOccurrence("2026-08-15", "PAID"),
            anOccurrence("2026-09-15", "SKIPPED"),
            anOccurrence("2026-10-15", "PENDING", 55000),
        ];

        expect(reservedInstallments(card, legacy([aPurchase()], occurrences))).toBe(
            55000 + 9 * 50000,
        );
    });

    it("reaches past the 12 months already materialized", () => {
        const long = aPurchase({ totalRepetitions: 36 });

        expect(reservedInstallments(card, legacy([long], []))).toBe(36 * 50000);
    });

    it("holds nothing for a deleted purchase, another card's or a plain recurrence", () => {
        const recurring = [
            aPurchase({ id: "borrada", deletedAt: "2026-09-01T12:00:00.000Z" }),
            aPurchase({ id: "otra", accountId: "master" }),
            aPurchase({ id: "netflix", isInstallment: false }),
        ];

        expect(reservedInstallments(card, legacy(recurring, []))).toBe(0);
    });

    it("holds only the purchases started by a day, as the bank shows them then", () => {
        const later = aPurchase({ id: "notebook", startDate: "2026-10-21" });

        expect(reservedInstallments(card, legacy([aPurchase(), later], []), "2026-10-20")).toBe(
            12 * 50000,
        );
    });

    it("keeps holding a paused purchase, which the bank keeps charging", () => {
        expect(reservedInstallments(card, legacy([aPurchase({ status: "PAUSED" })], []))).toBe(
            12 * 50000,
        );
    });

    it("adds what each purchase of RF13 still owes, as the card frees it, made by the day asked", () => {
        const notebook: InstallmentPurchase = {
            ...stamps,
            id: "notebook",
            userId: "user-1",
            accountId: "visa",
            typeId: "tecnologia",
            name: "Notebook",
            currency: "CLP",
            amount: 900000,
            installments: 3,
            priorInstallments: 0,
            firstMonth: "2026-11",
            purchaseDate: "2026-10-21",
            cuotaAmount: null,
        };
        const cuotas = ["2026-11", "2026-12", "2027-01"].map((month) => ({
            ...anOccurrence(`${month}-01`, "PENDING", 300000),
            id: `notebook-${month}`,
            recurringTransactionId: null,
            installmentPurchaseId: "notebook",
        }));
        const both: Holdings = {
            purchases: [notebook],
            recurring: [aPurchase()],
            occurrences: cuotas,
            settled: new Set(),
            closing: new Map(),
            forgiven: [],
        };

        expect(reservedInstallments(card, both)).toBe(900000 + 12 * 50000);
        expect(reservedInstallments({ ...card, installmentRelease: "NONE" }, both)).toBe(
            12 * 50000,
        );
        expect(reservedInstallments(card, both, "2026-10-20")).toBe(12 * 50000);
    });
});

describe("availableCredit", () => {
    const visa: Account = {
        ...stamps,
        id: "visa",
        userId: "user-1",
        name: "Visa",
        institution: "Banco de Chile",
        type: "CREDIT_CARD",
        currency: "CLP",
        initialBalance: 0,
        creditLimit: 1000000,
        statementClosingDay: 22,
        paymentDueDay: 5,
        paymentAccountId: null,
        installmentRelease: null,
        setAsideAccountId: null,
        countsInSurplus: false,
        capitalFactor: 0,
    };

    it("takes the debt and what installments hold off the limit", () => {
        expect(availableCredit(visa, -100000, 500000)).toBe(400000);
        expect(availableCredit(visa, -100000)).toBe(900000);
    });
});

describe("a cuota confirmed before its statement closes (decision 131)", () => {
    const tz = "America/Santiago";
    const visa = anAccount("visa", "CREDIT_CARD", { creditLimit: 1000000 });
    const november = aStatement("2026-10-21", "2026-11-20");

    // A purchase of 300.000 in three cuotas of 105.000, the first one billed
    // in November and confirmed already, dated on its payment day.
    const notebook: InstallmentPurchase = {
        ...stamps,
        id: "notebook",
        userId: "user-1",
        accountId: "visa",
        typeId: "tecnologia",
        name: "Notebook",
        currency: "CLP",
        amount: 300000,
        installments: 3,
        priorInstallments: 0,
        firstMonth: "2026-11",
        purchaseDate: "2026-10-21",
        cuotaAmount: 105000,
    };
    const cuotas = ["2026-11", "2026-12", "2027-01"].map((month, index) => ({
        ...anOccurrence(`${month}-01`, index === 0 ? "PAID" : "PENDING", 105000),
        id: `notebook-${month}`,
        recurringTransactionId: null,
        installmentPurchaseId: "notebook",
    }));
    const confirmed = {
        ...aMovement("cuota", "visa", "2026-12-05T15:00:00.000Z", -105000),
        statementId: november.id,
        scheduledOccurrenceId: "notebook-2026-11",
    };
    const holdings: Holdings = {
        purchases: [notebook],
        recurring: [],
        occurrences: cuotas,
        settled: new Set(),
        closing: new Map([["notebook-2026-11", november.endDate]]),
        forgiven: [],
    };

    it("holds only what it pays off of the purchase until then, as the bank bills it at the close", () => {
        const balance = listedBalance(visa, [confirmed], holdings, "2026-10-30");
        const reserved = reservedInstallments(visa, holdings, undefined, "2026-10-30");

        expect(availableCredit(visa, balance, reserved)).toBe(700000);
        expect(shownOn(visa, "2026-10-30", [confirmed], [november], holdings, tz)).toBe(700000);
    });

    it("takes its interest from the credit once its statement closed", () => {
        const [paidOff] = amortization(300000, [105000, 105000, 105000]);
        const balance = listedBalance(visa, [confirmed], holdings, "2026-11-21");
        const reserved = reservedInstallments(visa, holdings, undefined, "2026-11-21");

        expect(balance).toBe(-105000);
        expect(availableCredit(visa, balance, reserved)).toBeCloseTo(
            1000000 - 105000 - (300000 - paidOff),
        );
        expect(shownOn(visa, "2026-11-21", [confirmed], [november], holdings, tz)).toBeCloseTo(
            1000000 - 105000 - (300000 - paidOff),
        );
    });
});

describe("what the bank forgave of a paid statement (decision 134)", () => {
    const tz = "America/Santiago";
    const cmr = anAccount("visa", "CREDIT_CARD", { creditLimit: 1000000 });
    const september = aStatement("2026-08-23", "2026-09-22");
    const zapatos = aMovement("zapatos", "visa", "2026-09-01T15:00:00.000Z", -80007);
    const pago = aMovement("pago", "visa", "2026-10-05T15:00:00.000Z", 80000);
    const holdings: Holdings = {
        ...legacy([], []),
        // Forgiven when October closes, the statement after (decision 135).
        forgiven: [{ accountId: "visa", endDate: "2026-10-22", amount: 7 }],
    };

    it("leaves the card's debt with it from the next close, as the bank does", () => {
        expect(listedBalance(cmr, [zapatos, pago], holdings, "2026-10-21")).toBe(-7);
        expect(listedBalance(cmr, [zapatos, pago], holdings, "2026-10-30")).toBe(0);
        expect(shownOn(cmr, "2026-10-30", [zapatos, pago], [september], holdings, tz)).toBe(
            1000000,
        );
    });

    it("leaves another card's alone", () => {
        const other = { ...holdings, forgiven: [{ ...holdings.forgiven[0], accountId: "master" }] };

        expect(listedBalance(cmr, [zapatos, pago], other, "2026-10-30")).toBe(-7);
    });
});

describe("what the bank holds beyond the estimate of purchases with interest (decision 136)", () => {
    const tz = "America/Santiago";
    const visa = anAccount("visa", "CREDIT_CARD", { creditLimit: 1000000 });

    /**
     * A purchase in three cuotas on the Visa, the first one billed in
     * November, each worth `cuota`.
     */
    function aPurchaseOf(id: string, amount: number, cuota: number): InstallmentPurchase {
        return {
            ...stamps,
            id,
            userId: "user-1",
            accountId: "visa",
            typeId: "tecnologia",
            name: id,
            currency: "CLP",
            amount,
            installments: 3,
            priorInstallments: 0,
            firstMonth: "2026-11",
            purchaseDate: "2026-10-21",
            cuotaAmount: cuota,
        };
    }

    /**
     * The purchase's three cuotas, the first `billed` of them billed already.
     */
    function cuotasOf(purchase: InstallmentPurchase, billed: number): ScheduledOccurrence[] {
        return ["2026-11", "2026-12", "2027-01"].map((month, index) => ({
            ...anOccurrence(`${month}-01`, index < billed ? "SKIPPED" : "PENDING"),
            id: `${purchase.id}-${month}`,
            recurringTransactionId: null,
            installmentPurchaseId: purchase.id,
            amount: purchase.cuotaAmount ?? 0,
            baseAmount: purchase.cuotaAmount ?? 0,
        }));
    }

    // A notebook of 300.000 in three cuotas of 110.000, with interest, and a
    // chair of 90.000 in three of 30.000, without.
    const notebook = aPurchaseOf("notebook", 300000, 110000);
    const chair = aPurchaseOf("chair", 90000, 30000);

    /**
     * What both purchases hold with the first `billed` cuotas of each billed.
     */
    function holdingsAfter(billed: number, purchases = [notebook, chair]): Holdings {
        return {
            ...legacy([], []),
            purchases,
            occurrences: purchases.flatMap((purchase) => cuotasOf(purchase, billed)),
        };
    }

    it("takes a gap too small to be a debt as capital the bank holds beyond the estimate", () => {
        // The bank holds 1.200 more of the notebook than its amortization says.
        const shown = 1000000 - 301200 - 90000;

        const opening = openingFor(visa, shown, "2026-10-25", [], [], holdingsAfter(0), tz);

        expect(opening.initialBalance).toBe(0);
        expect(opening.capitalFactor).toBeCloseTo(1200 / 300000);
        expect(shownOn({ ...visa, ...opening }, "2026-10-25", [], [], holdingsAfter(0), tz)).toBe(
            shown,
        );
    });

    it("fades with the capital of the purchases with interest, gone when they end", () => {
        const card = { ...visa, capitalFactor: 1200 / 300000 };
        const left = 300000 - amortization(300000, [110000, 110000, 110000])[0];

        expect(reservedInstallments(card, holdingsAfter(1))).toBeCloseTo(
            left * (1 + 1200 / 300000) + 60000,
        );
        expect(reservedInstallments(card, holdingsAfter(3))).toBe(0);
    });

    it("keeps a gap too large for an estimate as the debt the card had", () => {
        const opening = openingFor(
            visa,
            1000000 - 300000 - 90000 - 50000,
            "2026-10-25",
            [],
            [],
            holdingsAfter(0),
            tz,
        );

        expect(opening).toEqual({ initialBalance: -50000, capitalFactor: 0 });
    });

    it("keeps any gap as debt when no purchase bears interest", () => {
        const opening = openingFor(
            visa,
            1000000 - 90000 - 7,
            "2026-10-25",
            [],
            [],
            holdingsAfter(0, [chair]),
            tz,
        );

        expect(opening).toEqual({ initialBalance: -7, capitalFactor: 0 });
    });
});

describe("shortfallBefore", () => {
    it("carries what the checking and sight accounts closed the month before owing", () => {
        const accounts = [
            anAccount("falabella", "CHECKING", { initialBalance: 200000 }),
            anAccount("rut", "SIGHT", { initialBalance: 10000 }),
            anAccount("estado", "CHECKING", { initialBalance: 50000 }),
        ];
        const movements = [
            aMovement("super", "falabella", "2026-10-20T15:00:00.000Z", -300000),
            aMovement("bencina", "rut", "2026-10-25T15:00:00.000Z", -40000),
            // Back above zero in November, too late for it.
            aMovement("sueldo", "falabella", "2026-11-01T15:00:00.000Z", 900000),
        ];

        expect(shortfallBefore("2026-11", accounts, movements, "America/Santiago", "CLP")).toBe(
            100000 + 30000,
        );
    });

    it("leaves out credit, savings and foreign-currency accounts, and those deleted before", () => {
        const accounts = [
            anAccount("visa", "CREDIT_CARD", { initialBalance: -500000 }),
            anAccount("linea", "CREDIT_LINE", { initialBalance: -200000 }),
            anAccount("ahorro", "SAVINGS", { initialBalance: -1000 }),
            anAccount("dolares", "CHECKING", { currency: "USD", initialBalance: -100 }),
            anAccount("cerrada", "CHECKING", {
                initialBalance: -5000,
                deletedAt: "2026-09-10T12:00:00.000Z",
            }),
        ];

        expect(shortfallBefore("2026-11", accounts, [], "America/Santiago", "CLP")).toBe(0);
    });

    it("reads the month's close where the user lives", () => {
        const accounts = [anAccount("rut", "SIGHT")];
        // 31 October at 22:00 in Santiago is already November in UTC.
        const late = [aMovement("cena", "rut", "2026-11-01T01:00:00.000Z", -25000)];

        expect(shortfallBefore("2026-11", accounts, late, "America/Santiago", "CLP")).toBe(25000);
        expect(shortfallBefore("2026-11", accounts, late, "UTC", "CLP")).toBe(0);
    });

    it("forgets a debt collected later only from the month after it arrives", () => {
        // October closes 100.000 short, 50.000 of it lent; it comes back in
        // December, so November still carries it all and January carries less.
        const accounts = [anAccount("falabella", "CHECKING")];
        const movements = [
            aMovement("gastos", "falabella", "2026-10-15T15:00:00.000Z", -100000),
            aMovement("cobro", "falabella", "2026-12-10T15:00:00.000Z", 50000),
        ];
        const before = (month: string): number =>
            shortfallBefore(month, accounts, movements, "America/Santiago", "CLP");

        expect(before("2026-11")).toBe(100000);
        expect(before("2026-12")).toBe(100000);
        expect(before("2027-01")).toBe(50000);
    });
});

describe("surplusBefore", () => {
    it("adds what the accounts the user marked closed the month before with", () => {
        const accounts = [
            anAccount("mp", "SIGHT", { initialBalance: 80000, countsInSurplus: true }),
            anAccount("ahorro", "SAVINGS", { initialBalance: 500000, countsInSurplus: true }),
            // Not marked: its balance is the user's to spend, whatever its type.
            anAccount("rut", "SIGHT", { initialBalance: 300000 }),
        ];
        const movements = [
            aMovement("almuerzo", "mp", "2026-10-20T15:00:00.000Z", -30000),
            // Spent in November, too late for October's close.
            aMovement("regalo", "mp", "2026-11-02T15:00:00.000Z", -40000),
        ];

        expect(surplusBefore("2026-11", accounts, movements, "America/Santiago", "CLP")).toBe(
            50000 + 500000,
        );
    });

    it("counts nothing of a marked account that closed owing, which the shortfall already carries", () => {
        const accounts = [
            anAccount("falabella", "CHECKING", { initialBalance: -20000, countsInSurplus: true }),
        ];

        expect(surplusBefore("2026-11", accounts, [], "America/Santiago", "CLP")).toBe(0);
    });

    it("leaves out marked accounts in another currency, and those deleted before", () => {
        const accounts = [
            anAccount("dolares", "SAVINGS", {
                currency: "USD",
                initialBalance: 1000,
                countsInSurplus: true,
                capitalFactor: 0,
            }),
            anAccount("cerrada", "SAVINGS", {
                initialBalance: 90000,
                countsInSurplus: true,
                capitalFactor: 0,
                deletedAt: "2026-09-10T12:00:00.000Z",
            }),
        ];

        expect(surplusBefore("2026-11", accounts, [], "America/Santiago", "CLP")).toBe(0);
    });

    it("reads the month's close where the user lives", () => {
        const accounts = [anAccount("mp", "SIGHT", { countsInSurplus: true })];
        // 31 October at 22:00 in Santiago is already November in UTC.
        const late = [aMovement("venta", "mp", "2026-11-01T01:00:00.000Z", 25000)];

        expect(surplusBefore("2026-11", accounts, late, "America/Santiago", "CLP")).toBe(25000);
        expect(surplusBefore("2026-11", accounts, late, "UTC", "CLP")).toBe(0);
    });
});

describe("initialBalanceFor", () => {
    const tz = "America/Santiago";
    const rut = anAccount("rut", "SIGHT");
    const visa = anAccount("visa", "CREDIT_CARD", { creditLimit: 1000000 });

    // What the user registered: purchases up to the 20th, which the bank
    // already shows, one on the 21st it does not show yet, and one dated next
    // week.
    const movements = [
        aMovement("super", "rut", "2026-10-10T15:00:00.000Z", -40000),
        aMovement("sueldo", "rut", "2026-10-01T15:00:00.000Z", 900000),
        aMovement("bencina", "visa", "2026-10-15T15:00:00.000Z", -30000),
        aMovement("cena", "visa", "2026-10-20T23:00:00.000Z", -20000),
        aMovement("farmacia", "visa", "2026-10-21T15:00:00.000Z", -10000),
        aMovement("viaje", "visa", "2026-10-29T15:00:00.000Z", -200000),
    ];

    it("takes what a debit account had from what the bank shows", () => {
        const initial = initialBalanceFor(
            rut,
            1200000,
            "2026-10-20",
            movements,
            [],
            legacy([], []),
            tz,
        );

        expect(initial).toBe(1200000 - 900000 + 40000);
        expect(currentBalance({ ...rut, initialBalance: initial }, movements)).toBe(1200000);
    });

    it("takes a card's movements and cuotas to come from its available credit", () => {
        // 1.000.000 of limit, 600.000 held by the TV, 50.000 in purchases the
        // bank already shows, and 150.000 available: 200.000 owed from before.
        const tele = aPurchase();
        const initial = initialBalanceFor(
            visa,
            150000,
            "2026-10-20",
            movements,
            [],
            legacy([tele], []),
            tz,
        );

        expect(initial).toBe(-(1000000 - 150000 - 50000 - 12 * 50000));
        expect(
            shownOn(
                { ...visa, initialBalance: initial },
                "2026-10-20",
                movements,
                [],
                legacy([tele], []),
                tz,
            ),
        ).toBe(150000);
    });

    it("leaves for the balance what the bank does not show yet and what is still to come", () => {
        // The bank lags a day: the purchase of the 21st and next week's trip
        // are not in what it shows, so the app keeps counting them.
        const initial = initialBalanceFor(
            visa,
            950000,
            "2026-10-20",
            movements,
            [],
            legacy([], []),
            tz,
        );
        const balance = currentBalance({ ...visa, initialBalance: initial }, movements);

        expect(initial).toBe(0);
        expect(availableCredit(visa, balance)).toBe(950000 - 10000 - 200000);
    });

    it("does not take what a purchase in installments started after the day holds", () => {
        const later = aPurchase({ startDate: "2026-10-21" });

        expect(
            initialBalanceFor(visa, 950000, "2026-10-20", movements, [], legacy([later], []), tz),
        ).toBe(0);
    });

    it("counts a movement in another currency for what reached the account", () => {
        const dollars = {
            ...aMovement("libro", "visa", "2026-10-05T15:00:00.000Z", -20),
            accountRate: 950,
        };

        expect(
            initialBalanceFor(visa, 981000, "2026-10-20", [dollars], [], legacy([], []), tz),
        ).toBe(0);
    });

    it("ignores deleted movements and those of other accounts", () => {
        const deleted = {
            ...aMovement("devuelta", "rut", "2026-10-05T15:00:00.000Z", -5000),
            deletedAt: "2026-10-06T12:00:00.000Z",
        };
        const other = aMovement("otra", "estado", "2026-10-05T15:00:00.000Z", -7000);

        expect(
            initialBalanceFor(rut, 100000, "2026-10-20", [deleted, other], [], legacy([], []), tz),
        ).toBe(100000);
    });

    it("reads each movement's day where the user lives", () => {
        // The 20th at 23:00 in Santiago is already the 21st in UTC.
        const late = [aMovement("cena", "rut", "2026-10-21T02:00:00.000Z", -20000)];

        expect(initialBalanceFor(rut, 0, "2026-10-20", late, [], legacy([], []), tz)).toBe(20000);
        expect(initialBalanceFor(rut, 0, "2026-10-20", late, [], legacy([], []), "UTC")).toBe(0);
    });

    it("counts a cuota dated after the day if its statement already closed by then", () => {
        // The cuota is billed in the statement closing on the 20th but dated
        // 1 November so it weighs on November's budget: the bank already
        // charged it, so it must not be counted again once its date comes.
        const closing = aStatement("2026-09-21", "2026-10-20");
        const cuota = {
            ...aMovement("cuota", "visa", "2026-11-01T15:00:00.000Z", -50000),
            statementId: closing.id,
        };
        const initial = initialBalanceFor(
            visa,
            950000,
            "2026-10-20",
            [cuota],
            [closing],
            legacy([], []),
            tz,
        );

        expect(initial).toBe(0);
        expect(currentBalance({ ...visa, initialBalance: initial }, [cuota])).toBe(-50000);
    });

    it("leaves a movement moved to a later statement on its own day", () => {
        const next = aStatement("2026-10-21", "2026-11-20");
        const moved = {
            ...aMovement("tarde", "visa", "2026-10-25T15:00:00.000Z", -10000),
            statementId: next.id,
        };

        expect(
            initialBalanceFor(visa, 1000000, "2026-10-20", [moved], [next], legacy([], []), tz),
        ).toBe(0);
    });

    it("starts an account with nothing registered from what the bank shows", () => {
        expect(initialBalanceFor(rut, 250000, "2026-10-20", [], [], legacy([], []), tz)).toBe(
            250000,
        );
        expect(initialBalanceFor(visa, 700000, "2026-10-20", [], [], legacy([], []), tz)).toBe(
            -300000,
        );
    });
});
