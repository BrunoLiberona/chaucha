import { describe, expect, it } from "vitest";
import { inboxFor, inboxSummary } from "./inbox";
import type {
    Debt,
    DebtPaymentNotice,
    Notification,
    SharedSeries,
    TransactionType,
} from "../types";

/**
 * What waits for the user from the people they are connected with (decision
 * 145): what to answer, what to record, what they rejected, and what is new,
 * each only while it still asks for something.
 */

const stamps = {
    createdAt: "2026-10-01T12:00:00.000Z",
    updatedAt: "2026-10-01T12:00:00.000Z",
    deletedAt: null,
};

/**
 * The user's categories: the expense wildcard a mirror arrives in, and one of
 * their own.
 */
const types: TransactionType[] = [
    {
        ...stamps,
        id: "otros",
        userId: "user-1",
        parentId: null,
        name: "Otros",
        icon: "📦",
        color: "#64748b",
        kind: "EXPENSE",
        isSystem: true,
        isImplicit: false,
    },
    {
        ...stamps,
        id: "salud",
        userId: "user-1",
        parentId: null,
        name: "Salud",
        icon: "💊",
        color: "#ef4444",
        kind: "EXPENSE",
        isSystem: false,
        isImplicit: false,
    },
];

/**
 * A CLP debt of the user's with Ana, open and not shared, unless told
 * otherwise.
 */
function aDebt(id: string, overrides: Partial<Debt> = {}): Debt {
    return {
        ...stamps,
        id,
        userId: "user-1",
        createdByUserId: "user-1",
        contactId: "ana",
        sharedId: null,
        direction: "PAYABLE",
        typeId: "salud",
        name: id,
        currency: "CLP",
        amount: 20000,
        paidAmount: 0,
        exchangeRate: 1,
        baseAmount: 20000,
        paidBaseAmount: 0,
        status: "OPEN",
        approvalStatus: "AUTO",
        date: "2026-10-01",
        dueDate: null,
        paidAt: null,
        originId: null,
        originDebtId: null,
        lines: [],
        ...overrides,
    };
}

/**
 * A mirror of a debt Ana created, waiting for the user's answer.
 */
function aMirror(id: string, overrides: Partial<Debt> = {}): Debt {
    return aDebt(id, {
        createdByUserId: "user-ana",
        sharedId: `ana-${id}`,
        approvalStatus: "PENDING",
        ...overrides,
    });
}

/**
 * A payment Ana registered of the debt, not recorded yet.
 */
function aNotice(id: string, overrides: Partial<DebtPaymentNotice> = {}): DebtPaymentNotice {
    return {
        ...stamps,
        id,
        userId: "user-1",
        debtId: "asado",
        sourceId: `source-${id}`,
        amount: 5000,
        paidAt: "2026-10-12T15:00:00.000Z",
        transactionId: null,
        dismissedAt: null,
        ...overrides,
    };
}

/**
 * A notice of the server, unread.
 */
function aNotification(id: string, overrides: Partial<Notification> = {}): Notification {
    return {
        ...stamps,
        id,
        userId: "user-1",
        kind: "DEBT_RECEIVED",
        contactId: "ana",
        name: "Ana",
        debtId: "asado",
        subject: "Asado",
        ...overrides,
    };
}

/**
 * Something Ana splits with the user, waiting for an answer.
 */
function aSeries(id: string, overrides: Partial<SharedSeries> = {}): SharedSeries {
    return {
        ...stamps,
        id,
        userId: "user-1",
        contactId: "ana",
        sourceId: `source-${id}`,
        name: id,
        currency: "CLP",
        typeId: "salud",
        exchangeRate: 1,
        approvalStatus: "PENDING",
        decisionAt: null,
        overlapDismissed: false,
        ...overrides,
    };
}

describe("inboxFor", () => {
    it("asks the user to answer only the open debts and series that wait for them", () => {
        const debts = [
            aMirror("cena"),
            aMirror("accepted", { approvalStatus: "ACCEPTED" }),
            aMirror("cancelled", { status: "CANCELLED" }),
            aMirror("deleted", { deletedAt: "2026-10-02T12:00:00.000Z" }),
            aDebt("mine", { sharedId: "mine", approvalStatus: "PENDING" }),
        ];
        const series = [aSeries("spotify"), aSeries("answered", { approvalStatus: "ACCEPTED" })];

        const inbox = inboxFor(debts, [], series, [], types);

        expect(inbox.toAnswer.map((debt) => debt.id)).toEqual(["cena"]);
        expect(inbox.seriesToAnswer.map((one) => one.id)).toEqual(["spotify"]);
    });

    it("asks to record only the payments still unrecorded and not set aside, of a live debt", () => {
        const debts = [aDebt("asado", { sharedId: "asado" }), aDebt("gone", { deletedAt: "x" })];
        const notices = [
            aNotice("waiting"),
            aNotice("recorded", { transactionId: "tx-1" }),
            aNotice("set-aside", { dismissedAt: "2026-10-13T12:00:00.000Z" }),
            aNotice("deleted", { deletedAt: "2026-10-13T12:00:00.000Z" }),
            aNotice("of-a-gone-debt", { debtId: "gone" }),
        ];

        expect(inboxFor(debts, notices, [], [], types).toRecord.map((notice) => notice.id)).toEqual(
            ["waiting"],
        );
    });

    it("tells of a payment the other side deleted after the user recorded it, until seen", () => {
        const debts = [aDebt("asado", { sharedId: "asado" })];
        const notices = [
            aNotice("orphan", { transactionId: "tx-1", deletedAt: "2026-10-13T12:00:00.000Z" }),
            aNotice("seen", {
                transactionId: "tx-2",
                deletedAt: "2026-10-13T12:00:00.000Z",
                dismissedAt: "2026-10-14T12:00:00.000Z",
            }),
        ];

        expect(inboxFor(debts, notices, [], [], types).orphaned.map((notice) => notice.id)).toEqual(
            ["orphan"],
        );
    });

    it("keeps a rejected debt of the user's in view while it still weighs on them (decision 124)", () => {
        const debts = [
            aDebt("uber", { sharedId: "uber", approvalStatus: "REJECTED" }),
            aDebt("closed", {
                sharedId: "closed",
                approvalStatus: "REJECTED",
                status: "CANCELLED",
            }),
            aMirror("theirs", { approvalStatus: "REJECTED" }),
        ];

        expect(inboxFor(debts, [], [], [], types).rejected.map((debt) => debt.id)).toEqual([
            "uber",
        ]);
    });

    it("keeps asking for a category while a debt someone else shared stays in the wildcard", () => {
        const debts = [
            aMirror("cena", { typeId: "otros", approvalStatus: "AUTO" }),
            aMirror("accepted", { typeId: "otros", approvalStatus: "ACCEPTED" }),
            aMirror("classified", { typeId: "salud", approvalStatus: "ACCEPTED" }),
            aMirror("to-answer", { typeId: "otros" }),
            aMirror("rejected", { typeId: "otros", approvalStatus: "REJECTED" }),
            aMirror("settled", { typeId: "otros", approvalStatus: "AUTO", status: "PAID" }),
            aDebt("mine", { typeId: "otros", sharedId: "mine" }),
        ];

        expect(inboxFor(debts, [], [], [], types).toClassify.map((debt) => debt.id)).toEqual([
            "cena",
            "accepted",
        ]);
    });
});

describe("inboxSummary", () => {
    it("says what waits in a few words, leaving out what is empty", () => {
        const inbox = inboxFor(
            [
                aMirror("cena"),
                aMirror("uber", { typeId: "otros", approvalStatus: "AUTO" }),
                aDebt("asado", { sharedId: "asado" }),
            ],
            [aNotice("one"), aNotice("two")],
            [aSeries("spotify")],
            [aNotification("new")],
            types,
        );

        expect(inboxSummary(inbox)).toBe(
            "2 por responder · 1 sin categoría · 2 pagos por anotar · 1 novedad",
        );
        expect(inboxSummary(inboxFor([], [], [], [], types))).toBeNull();
    });
});
