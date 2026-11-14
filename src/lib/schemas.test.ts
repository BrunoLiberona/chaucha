import { describe, expect, it } from "vitest";
import {
    accountSchema,
    credentialsSchema,
    debtSchema,
    newPasswordSchema,
    occurrenceSchema,
    onboardingSchema,
    profileSchema,
    recurringSchema,
    savingSchema,
    transactionSchema,
    transactionTypeSchema,
    transferSchema,
    type AccountFormValues,
    type DebtFormValues,
    type RecurringFormValues,
    type SavingFormValues,
    type TransactionFormValues,
    type TransferFormValues,
} from "./schemas";

describe("profileSchema", () => {
    it("normalises what the user typed instead of rejecting it", () => {
        const parsed = profileSchema.parse({
            name: "  Bruno  ",
            baseCurrency: " clp ",
            timezone: "America/Santiago",
        });

        expect(parsed).toEqual({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });
    });

    it("requires a name, because RF1 does not let anyone in without one", () => {
        const result = profileSchema.safeParse({
            name: "   ",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Necesitamos un nombre para empezar");
    });

    it("caps the name at 60 characters", () => {
        const result = profileSchema.safeParse({
            name: "a".repeat(61),
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Máximo 60 caracteres");
    });

    it("accepts any three-letter code, since the currency catalogue is open", () => {
        const parsed = profileSchema.parse({
            name: "Bruno",
            baseCurrency: "NOK",
            timezone: "America/Santiago",
        });

        expect(parsed.baseCurrency).toBe("NOK");
    });

    it("rejects a currency that is not three letters", () => {
        const result = profileSchema.safeParse({
            name: "Bruno",
            baseCurrency: "PESOS",
            timezone: "America/Santiago",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Usa el código ISO de 3 letras, como CLP");
    });

    it("requires a time zone, which is what decides the month of a transaction", () => {
        const result = profileSchema.safeParse({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Elige una zona horaria");
    });
});

describe("credentialsSchema", () => {
    const strong = { email: "bruno@correo.com", password: "Clave1234", confirmation: "Clave1234" };

    it("accepts a well-formed pair", () => {
        const parsed = credentialsSchema(true).parse(strong);

        expect(parsed.email).toBe("bruno@correo.com");
    });

    it("rejects a malformed email", () => {
        const result = credentialsSchema(true).safeParse({ ...strong, email: "bruno@" });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Correo inválido");
    });

    it.each([
        ["Clave12", "Mínimo 8 caracteres"],
        ["clave1234", "Incluye al menos una mayúscula"],
        ["CLAVE1234", "Incluye al menos una minúscula"],
        ["ClaveClave", "Incluye al menos un número"],
    ])("rejects a new password the account would refuse: %s", (password, message) => {
        const result = credentialsSchema(true).safeParse({
            ...strong,
            password,
            confirmation: password,
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues.map((issue) => issue.message)).toEqual([message]);
    });

    it("asks to type a new password twice, so a typo does not lock the user out", () => {
        const result = credentialsSchema(true).safeParse({ ...strong, confirmation: "Clave1243" });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].path[0]).toBe("confirmation");
        expect(result.error?.issues[0].message).toBe("Las contraseñas no coinciden");
    });

    it("lets an existing password through on sign-in, since older ones predate the rules", () => {
        const result = credentialsSchema(false).safeParse({
            email: "bruno@correo.com",
            password: "123456",
        });

        expect(result.success).toBe(true);
    });

    it("still asks for some password on sign-in", () => {
        const result = credentialsSchema(false).safeParse({
            email: "bruno@correo.com",
            password: "",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Escribe tu contraseña");
    });
});

describe("newPasswordSchema", () => {
    it("holds a changed password to the same rules as a new account", () => {
        const result = newPasswordSchema.safeParse({
            password: "clave1234",
            confirmation: "clave1234",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Incluye al menos una mayúscula");
    });

    it("asks for the confirmation to match", () => {
        const result = newPasswordSchema.safeParse({
            password: "Clave1234",
            confirmation: "Clave12345",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].path[0]).toBe("confirmation");
    });

    it("accepts a strong password typed twice", () => {
        const result = newPasswordSchema.safeParse({
            password: "Clave1234",
            confirmation: "Clave1234",
        });

        expect(result.success).toBe(true);
    });
});

describe("onboardingSchema", () => {
    const profile = { name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" };

    it("ignores credentials on the local path", () => {
        const result = onboardingSchema(false).safeParse({ ...profile, email: "", password: "" });

        expect(result.success).toBe(true);
    });

    it("demands credentials on the account path, one issue per field", () => {
        const result = onboardingSchema(true).safeParse({ ...profile, email: "", password: "" });

        expect(result.success).toBe(false);
        expect(result.error?.issues.map((issue) => issue.path[0])).toEqual(["email", "password"]);
        expect(result.error?.issues.map((issue) => issue.message)).toEqual([
            "Correo inválido",
            "Mínimo 8 caracteres",
        ]);
    });

    it("asks for the password twice on the account path", () => {
        const result = onboardingSchema(true).safeParse({
            ...profile,
            email: "bruno@correo.com",
            password: "Clave1234",
            confirmation: "",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues.map((issue) => issue.path[0])).toEqual(["confirmation"]);
    });

    it("still validates the profile on the account path", () => {
        const result = onboardingSchema(true).safeParse({
            ...profile,
            name: "",
            email: "bruno@correo.com",
            password: "Clave1234",
            confirmation: "Clave1234",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].path[0]).toBe("name");
    });
});

describe("accountSchema", () => {
    const debit: AccountFormValues = {
        name: "Cuenta RUT",
        institution: "BancoEstado",
        type: "SIGHT",
        currency: "CLP",
        balance: "250.000",
        asOf: "20/10/2026",
        today: "2026-10-22",
        creditLimit: "",
        statementClosingDay: "",
        paymentDueDay: "",
        paymentAccountId: "",
        installmentRelease: "GRADUAL",
        setAsideAccountId: "",
        countsInSurplus: false,
    };

    const card: AccountFormValues = {
        ...debit,
        name: "Visa",
        institution: "Banco de Chile",
        type: "CREDIT_CARD",
        balance: "700.000",
        creditLimit: "1.500.000",
        statementClosingDay: "25",
        paymentDueDay: "5",
        paymentAccountId: "account-1",
        installmentRelease: "GRADUAL",
        setAsideAccountId: "",
        countsInSurplus: false,
    };

    /**
     * The fields that failed, in order, which is what the form shows the user.
     */
    function failedFields(values: AccountFormValues): unknown[] {
        const result = accountSchema.safeParse(values);
        return result.error?.issues.map((issue) => issue.path[0]) ?? [];
    }

    it("turns a debit account into the model, with what the bank shows and on which day", () => {
        expect(accountSchema.parse(debit)).toEqual({
            name: "Cuenta RUT",
            institution: "BancoEstado",
            type: "SIGHT",
            currency: "CLP",
            shown: 250000,
            asOf: "2026-10-20",
            creditLimit: null,
            statementClosingDay: null,
            paymentDueDay: null,
            paymentAccountId: null,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
        });
    });

    it("reads a card's available credit, not its debt, which is hard to know (decision 95)", () => {
        expect(accountSchema.parse(card)).toEqual({
            name: "Visa",
            institution: "Banco de Chile",
            type: "CREDIT_CARD",
            currency: "CLP",
            shown: 700000,
            asOf: "2026-10-20",
            creditLimit: 1500000,
            statementClosingDay: 25,
            paymentDueDay: 5,
            paymentAccountId: "account-1",
            installmentRelease: "GRADUAL",
            setAsideAccountId: null,
            countsInSurplus: false,
        });
    });

    it("drops what a debit account cannot have, even if the form still holds it", () => {
        // Switching the type in the form leaves the hidden fields filled in.
        const parsed = accountSchema.parse({ ...card, type: "CHECKING", balance: "10.000" });

        expect(parsed).toMatchObject({
            shown: 10000,
            creditLimit: null,
            statementClosingDay: null,
            paymentDueDay: null,
            paymentAccountId: null,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
        });
    });

    it("keeps the surplus mark only on a debit account, since a credit one closes owing", () => {
        expect(accountSchema.parse({ ...debit, countsInSurplus: true }).countsInSurplus).toBe(true);
        // Marked as debit, then switched to a card in the form.
        expect(accountSchema.parse({ ...card, countsInSurplus: true }).countsInSurplus).toBe(false);
    });

    it("gives a credit line a limit but no statement (decision 22)", () => {
        const parsed = accountSchema.parse({ ...card, type: "CREDIT_LINE" });

        expect(parsed).toMatchObject({
            shown: 700000,
            creditLimit: 1500000,
            statementClosingDay: null,
            paymentDueDay: null,
            paymentAccountId: null,
            installmentRelease: null,
            setAsideAccountId: null,
            countsInSurplus: false,
        });
    });

    it("leaves the statement dates and the paying account optional on a card", () => {
        const parsed = accountSchema.parse({
            ...card,
            statementClosingDay: "",
            paymentDueDay: "",
            paymentAccountId: "",
        });

        expect(parsed).toMatchObject({
            statementClosingDay: null,
            paymentDueDay: null,
            paymentAccountId: null,
            installmentRelease: "GRADUAL",
            setAsideAccountId: null,
            countsInSurplus: false,
        });
    });

    it("reads an empty debit balance as zero, so the field can start blank", () => {
        expect(accountSchema.parse({ ...debit, balance: "" }).shown).toBe(0);
    });

    it("asks a credit account for its available credit instead of assuming one", () => {
        expect(failedFields({ ...card, balance: " " })).toEqual(["balance"]);
        expect(accountSchema.parse({ ...card, balance: "0" }).shown).toBe(0);
    });

    it("allows an overdrawn debit account", () => {
        expect(accountSchema.parse({ ...debit, balance: "-5.000" }).shown).toBe(-5000);
    });

    it("rejects negative available credit", () => {
        expect(failedFields({ ...card, balance: "-5.000" })).toEqual(["balance"]);
    });

    it("takes what the bank showed up to today, and not on a day still to come", () => {
        expect(accountSchema.parse({ ...debit, asOf: "22/10/2026" }).asOf).toBe("2026-10-22");
        expect(failedFields({ ...debit, asOf: "23/10/2026" })).toEqual(["asOf"]);
        expect(failedFields({ ...debit, asOf: "" })).toEqual(["asOf"]);
        expect(failedFields({ ...debit, asOf: "31/09/2026" })).toEqual(["asOf"]);
    });

    it("requires a limit above zero on credit accounts", () => {
        expect(failedFields({ ...card, creditLimit: "0" })).toEqual(["creditLimit"]);
        expect(failedFields({ ...card, creditLimit: "" })).toEqual(["creditLimit"]);
    });

    it("does not ask a debit account for a limit", () => {
        expect(failedFields({ ...debit, creditLimit: "" })).toEqual([]);
    });

    it("rejects a day that no month has", () => {
        expect(failedFields({ ...card, statementClosingDay: "32", paymentDueDay: "0" })).toEqual([
            "statementClosingDay",
            "paymentDueDay",
        ]);
        expect(failedFields({ ...card, paymentDueDay: "5,5" })).toEqual(["paymentDueDay"]);
    });

    it("reads the amounts in the account's currency", () => {
        expect(failedFields({ ...debit, balance: "100,50" })).toEqual(["balance"]);
        expect(accountSchema.parse({ ...debit, currency: "USD", balance: "100,50" }).shown).toBe(
            100.5,
        );
    });

    it("requires a name and an institution", () => {
        expect(failedFields({ ...debit, name: " ", institution: "" })).toEqual([
            "name",
            "institution",
        ]);
    });
});

describe("transactionTypeSchema", () => {
    const valid = { name: " Café ", icon: "☕", color: "#78716c", kind: "EXPENSE", parentId: "" };

    it("reads a root type, trimming the name and turning the empty parent into null", () => {
        expect(transactionTypeSchema.parse(valid)).toEqual({
            name: "Café",
            icon: "☕",
            color: "#78716c",
            kind: "EXPENSE",
            parentId: null,
        });
    });

    it("keeps the chosen parent", () => {
        expect(transactionTypeSchema.parse({ ...valid, parentId: "p" }).parentId).toBe("p");
    });

    it("asks for a name and an icon", () => {
        const result = transactionTypeSchema.safeParse({ ...valid, name: "  ", icon: "" });

        expect(result.success).toBe(false);
        expect(result.error?.issues.map((issue) => issue.path[0]).sort()).toEqual(["icon", "name"]);
    });

    it("refuses a color outside the hex form the database accepts", () => {
        expect(transactionTypeSchema.safeParse({ ...valid, color: "red" }).success).toBe(false);
    });
});

describe("transactionSchema", () => {
    const simple: TransactionFormValues = {
        name: " Líder ",
        day: "29/09/2026",
        accountId: "rut",
        accountCurrency: "CLP",
        statementId: "",
        currency: "CLP",
        baseCurrency: "CLP",
        exchangeRate: "",
        charged: "",
        direction: "OUT",
        split: false,
        fromSavings: false,
        items: [{ id: "", name: "", typeId: "super", quantity: "1", amount: "25.990", shares: [] }],
    };

    it("marks as paid with savings only money that leaves the account (decision 163)", () => {
        expect(transactionSchema.parse({ ...simple, fromSavings: true }).fromSavings).toBe(true);
        expect(
            transactionSchema.parse({ ...simple, direction: "IN", fromSavings: true }).fromSavings,
        ).toBe(false);
    });

    it("turns the simple form into a single item named after the transaction", () => {
        expect(transactionSchema.parse(simple)).toEqual({
            name: "Líder",
            day: "2026-09-29",
            accountId: "rut",
            accountRate: null,
            statementId: null,
            fromSavings: false,
            items: [
                {
                    id: undefined,
                    name: "Líder",
                    typeId: "super",
                    currency: "CLP",
                    quantity: 1,
                    amount: -25990,
                    exchangeRate: 1,
                    shares: [],
                },
            ],
        });
    });

    it("signs the amount by the direction, never by what was typed", () => {
        const parsed = transactionSchema.parse({ ...simple, direction: "IN" });

        expect(parsed.items[0].amount).toBe(25990);
    });

    it("ignores rows the simple form hides, left over from a breakdown", () => {
        const parsed = transactionSchema.parse({
            ...simple,
            items: [
                ...simple.items,
                { id: "", name: "", typeId: "", quantity: "x", amount: "", shares: [] },
            ],
        });

        expect(parsed.items).toHaveLength(1);
    });

    it("keeps each line of a breakdown with its own name, quantity and id", () => {
        const parsed = transactionSchema.parse({
            ...simple,
            split: true,
            fromSavings: false,
            items: [
                {
                    id: "a",
                    name: " Abarrotes ",
                    typeId: "super",
                    quantity: "3",
                    amount: "18.000",
                    shares: [],
                },
                {
                    id: "",
                    name: "Fruta",
                    typeId: "feria",
                    quantity: "1",
                    amount: "6.000",
                    shares: [],
                },
            ],
        });

        expect(
            parsed.items.map((item) => [item.id, item.name, item.quantity, item.amount]),
        ).toEqual([
            ["a", "Abarrotes", 3, -18000],
            [undefined, "Fruta", 1, -6000],
        ]);
    });

    it("reports each broken line on its own fields", () => {
        const result = transactionSchema.safeParse({
            ...simple,
            split: true,
            fromSavings: false,
            items: [
                {
                    id: "",
                    name: "Bien",
                    typeId: "super",
                    quantity: "1",
                    amount: "1.000",
                    shares: [],
                },
                { id: "", name: " ", typeId: "", quantity: "1,5", amount: "0", shares: [] },
            ],
        });

        expect(result.error?.issues.map((issue) => issue.path.join(".")).sort()).toEqual([
            "items.1.amount",
            "items.1.name",
            "items.1.quantity",
            "items.1.typeId",
        ]);
    });

    it("asks for a rate only when the account is not in the base currency", () => {
        const dollars = {
            ...simple,
            accountCurrency: "USD",
            currency: "USD",
            items: [{ ...simple.items[0], amount: "12,50" }],
        };

        expect(transactionSchema.safeParse(dollars).error?.issues[0].path).toEqual([
            "exchangeRate",
        ]);
        expect(
            transactionSchema.parse({ ...dollars, exchangeRate: "950,25" }).items[0],
        ).toMatchObject({
            currency: "USD",
            amount: -12.5,
            exchangeRate: 950.25,
        });
        expect(
            transactionSchema.parse({ ...simple, exchangeRate: "999" }).items[0].exchangeRate,
        ).toBe(1);
    });

    it("converts to an account in the base currency by what was charged, with no rate to ask", () => {
        // USD 20 charged to the Cuenta RUT as $19.000: the peso rate is that one.
        const parsed = transactionSchema.parse({
            ...simple,
            currency: "USD",
            exchangeRate: "999",
            charged: "19.000",
            items: [{ ...simple.items[0], amount: "20" }],
        });

        expect(parsed.accountRate).toBe(950);
        expect(parsed.items[0]).toMatchObject({ currency: "USD", amount: -20, exchangeRate: 950 });
    });

    it("converts what a breakdown adds up to, not its first line", () => {
        const parsed = transactionSchema.parse({
            ...simple,
            currency: "USD",
            charged: "19.000",
            split: true,
            fromSavings: false,
            items: [
                { ...simple.items[0], name: "Libro", amount: "15" },
                { ...simple.items[0], name: "Envío", amount: "5" },
            ],
        });

        expect(parsed.accountRate).toBe(950);
        expect(parsed.items.map((item) => item.exchangeRate)).toEqual([950, 950]);
    });

    it("asks for the rate to the base currency apart when neither side is in it", () => {
        // EUR 10 on a dollar account, charged as USD 10,80.
        const euros = {
            ...simple,
            accountCurrency: "USD",
            currency: "EUR",
            charged: "10,80",
            items: [{ ...simple.items[0], amount: "10" }],
        };

        expect(transactionSchema.safeParse(euros).error?.issues[0].path).toEqual(["exchangeRate"]);
        const parsed = transactionSchema.parse({ ...euros, exchangeRate: "1020" });
        expect(parsed.accountRate).toBeCloseTo(1.08);
        expect(parsed.items[0].exchangeRate).toBe(1020);
    });

    it("needs no rate to the base currency for a transaction in it on a foreign account", () => {
        const parsed = transactionSchema.parse({
            ...simple,
            accountCurrency: "USD",
            charged: "20",
            items: [{ ...simple.items[0], amount: "19.000" }],
        });

        expect(parsed.accountRate).toBeCloseTo(20 / 19000);
        expect(parsed.items[0].exchangeRate).toBe(1);
    });

    it("asks how much reached the account, on its own field", () => {
        const result = transactionSchema.safeParse({
            ...simple,
            currency: "USD",
            items: [{ ...simple.items[0], amount: "20" }],
        });

        expect(result.error?.issues.map((issue) => issue.path.join("."))).toEqual(["charged"]);
    });

    it("reads the day as DD/MM/AAAA, reporting a day that does not exist on the field", () => {
        expect(transactionSchema.parse({ ...simple, day: "05/10/2026" }).day).toBe("2026-10-05");
        expect(transactionSchema.safeParse({ ...simple, day: "31/09/2026" }).error?.issues).toEqual(
            [expect.objectContaining({ path: ["day"], message: "Esa fecha no existe" })],
        );
    });

    it("turns an empty account into none, which only a purged account's transaction has", () => {
        expect(transactionSchema.parse({ ...simple, accountId: "" }).accountId).toBeNull();
    });

    it("turns each part of a line into an amount, a percentage rounded to the currency", () => {
        const parsed = transactionSchema.parse({
            ...simple,
            items: [
                {
                    ...simple.items[0],
                    amount: "10.000",
                    shares: [
                        {
                            id: "debt-1",
                            contactId: "ana",
                            mode: "PERCENT",
                            value: "33,33",
                            dueDate: "30/11/2026",
                        },
                        { id: "", contactId: "beto", mode: "FIXED", value: "2.500", dueDate: "" },
                    ],
                },
            ],
        });

        expect(parsed.items[0].shares).toEqual([
            { id: "debt-1", contactId: "ana", amount: 3333, dueDate: "2026-11-30" },
            { id: undefined, contactId: "beto", amount: 2500, dueDate: null },
        ]);
    });

    it("refuses parts that add up to more than their line, on the line", () => {
        const result = transactionSchema.safeParse({
            ...simple,
            items: [
                {
                    ...simple.items[0],
                    amount: "10.000",
                    shares: [
                        { id: "", contactId: "ana", mode: "PERCENT", value: "60", dueDate: "" },
                        { id: "", contactId: "beto", mode: "FIXED", value: "5.000", dueDate: "" },
                    ],
                },
            ],
        });

        expect(result.error?.issues).toEqual([
            expect.objectContaining({
                path: ["items", 0, "shares"],
                message: "Lo adjudicado no puede pasar del monto del ítem",
            }),
        ]);
    });

    it("reports each broken part on its own fields, and shares nothing coming in", () => {
        const broken = {
            ...simple,
            items: [
                {
                    ...simple.items[0],
                    shares: [
                        {
                            id: "",
                            contactId: "",
                            mode: "PERCENT" as const,
                            value: "120",
                            dueDate: "31/09/2026",
                        },
                    ],
                },
            ],
        };

        expect(
            transactionSchema.safeParse(broken).error?.issues.map((issue) => issue.path.join(".")),
        ).toEqual([
            "items.0.shares.0.contactId",
            "items.0.shares.0.value",
            "items.0.shares.0.dueDate",
        ]);
        expect(transactionSchema.parse({ ...broken, direction: "IN" }).items[0].shares).toEqual([]);
    });
});

describe("debtSchema", () => {
    const debt: DebtFormValues = {
        direction: "PAYABLE",
        name: " Dentista ",
        contactId: "ana",
        typeId: "salud",
        currency: "CLP",
        baseCurrency: "CLP",
        exchangeRate: "",
        amount: "20.000",
        date: "01/10/2026",
        dueDate: "20/10/2026",
        lines: [],
    };

    it("reads the amount positive, the date and due date as days and the base currency at 1", () => {
        expect(debtSchema.parse(debt)).toEqual({
            direction: "PAYABLE",
            name: "Dentista",
            contactId: "ana",
            typeId: "salud",
            currency: "CLP",
            amount: 20000,
            exchangeRate: 1,
            date: "2026-10-01",
            dueDate: "2026-10-20",
            lines: [],
        });
    });

    it("takes the amount from the detail's lines when there are any, ignoring the one typed (decision 166)", () => {
        const parsed = debtSchema.parse({
            ...debt,
            amount: "1",
            lines: [
                { name: " Leche ", amount: "7.980" },
                { name: "Leche condensada", amount: "4.590" },
            ],
        });

        expect(parsed.amount).toBe(12570);
        expect(parsed.lines).toEqual([
            { name: "Leche", amount: 7980 },
            { name: "Leche condensada", amount: 4590 },
        ]);
    });

    it("points at the line that has no name or no amount", () => {
        const result = debtSchema.safeParse({
            ...debt,
            lines: [{ name: " ", amount: "0" }],
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues.map((issue) => issue.path.join("."))).toEqual(
            expect.arrayContaining(["lines.0.name", "lines.0.amount"]),
        );
    });

    it("needs the day the debt arose, on its field", () => {
        expect(
            debtSchema.safeParse({ ...debt, date: "" }).error?.issues.map((issue) => issue.path),
        ).toEqual([["date"]]);
    });

    it("leaves the due date out when there is none, so it weighs on no month", () => {
        expect(debtSchema.parse({ ...debt, dueDate: "  " }).dueDate).toBeNull();
    });

    it("asks for a rate only in a foreign currency", () => {
        const dollars = { ...debt, currency: "USD", amount: "100" };

        expect(debtSchema.safeParse(dollars).error?.issues[0].path).toEqual(["exchangeRate"]);
        expect(debtSchema.parse({ ...dollars, exchangeRate: "950" }).exchangeRate).toBe(950);
    });

    it("reports a missing category, a zero amount and a day that does not exist", () => {
        const result = debtSchema.safeParse({
            ...debt,
            typeId: "",
            amount: "0",
            dueDate: "31/09/2026",
        });

        expect(result.error?.issues.map((issue) => issue.path[0]).sort()).toEqual([
            "amount",
            "dueDate",
            "typeId",
        ]);
    });

    it("turns an empty person into none, which only a purged person's debt has", () => {
        expect(debtSchema.parse({ ...debt, contactId: "" }).contactId).toBeNull();
    });
});

describe("transferSchema", () => {
    const transfer: TransferFormValues = {
        name: " Traspaso ",
        day: "02/10/2026",
        fromAccountId: "rut",
        toAccountId: "ahorro",
        fromCurrency: "CLP",
        toCurrency: "CLP",
        baseCurrency: "CLP",
        typeId: "traspaso",
        amount: "100.000",
        received: "",
        baseRate: "",
    };

    /**
     * The messages the schema reports, by field.
     */
    function errors(values: TransferFormValues): Record<string, string> {
        const result = transferSchema.safeParse(values);
        if (result.success) return {};
        return Object.fromEntries(
            result.error.issues.map((issue) => [issue.path.join("."), issue.message]),
        );
    }

    it("reads a transfer within one currency, where the same amount arrives as leaves", () => {
        expect(transferSchema.parse(transfer)).toEqual({
            name: "Traspaso",
            day: "2026-10-02",
            fromAccountId: "rut",
            toAccountId: "ahorro",
            typeId: "traspaso",
            amount: 100000,
            received: 100000,
            baseRate: 1,
        });
    });

    it("asks what arrives when the currencies differ, read in the destination's currency", () => {
        const values = { ...transfer, fromCurrency: "USD", amount: "100,50", received: "95.000" };

        expect(transferSchema.parse(values)).toMatchObject({ amount: 100.5, received: 95000 });
        expect(errors({ ...values, received: "" })).toHaveProperty("received");
    });

    it("asks the rate to the base currency only when neither account is in it", () => {
        const values = {
            ...transfer,
            fromCurrency: "USD",
            toCurrency: "EUR",
            amount: "100",
            received: "90",
        };

        expect(errors(values)).toHaveProperty("baseRate");
        expect(transferSchema.parse({ ...values, baseRate: "950" }).baseRate).toBe(950);
        expect(
            transferSchema.parse({ ...values, toCurrency: "CLP", received: "95.000" }).baseRate,
        ).toBe(1);
    });

    it("refuses the same account on both sides", () => {
        expect(errors({ ...transfer, toAccountId: "rut" })).toEqual({
            toAccountId: "Elige una cuenta distinta a la de origen",
        });
    });

    it("refuses a zero amount and a missing category", () => {
        expect(errors({ ...transfer, amount: "0", typeId: "" })).toEqual({
            amount: "Ingresa un monto mayor que cero",
            typeId: "Elige una categoría",
        });
    });

    it("turns a purged side into no account", () => {
        expect(transferSchema.parse({ ...transfer, fromAccountId: "" }).fromAccountId).toBeNull();
    });
});

describe("recurringSchema", () => {
    const rent: RecurringFormValues = {
        name: " Arriendo ",
        accountId: "rut",
        typeId: "arriendo",
        currency: "CLP",
        baseCurrency: "CLP",
        askRate: false,
        referenceRate: "",
        amount: "450.000",
        recurrence: "MONTHLY",
        startDate: "05/10/2026",
        ending: "NEVER",
        endDate: "",
        totalRepetitions: "",
        shared: false,
        splits: [],
    };

    /**
     * The messages the schema reports, by field.
     */
    function errors(values: RecurringFormValues): Record<string, string> {
        const result = recurringSchema.safeParse(values);
        if (result.success) return {};
        return Object.fromEntries(
            result.error.issues.map((issue) => [issue.path.join("."), issue.message]),
        );
    }

    it("reads an endless recurrence with its amount in positive", () => {
        expect(recurringSchema.parse(rent)).toEqual({
            name: "Arriendo",
            accountId: "rut",
            typeId: "arriendo",
            amount: 450000,
            recurrence: "MONTHLY",
            startDate: "2026-10-05",
            endDate: null,
            totalRepetitions: null,
            referenceRate: null,
            splits: [],
        });
    });

    it("reads each person's part, a fixed amount in the currency or a percentage", () => {
        const shared = {
            ...rent,
            shared: true,
            splits: [
                { contactId: "ana", mode: "FIXED" as const, value: "150.000" },
                { contactId: "beto", mode: "PERCENT" as const, value: "12,5" },
            ],
        };

        expect(recurringSchema.parse(shared).splits).toEqual([
            { contactId: "ana", mode: "FIXED", value: 150000 },
            { contactId: "beto", mode: "PERCENT", value: 12.5 },
        ]);
        expect(recurringSchema.parse({ ...shared, shared: false }).splits).toEqual([]);
    });

    it("reports a missing person and a percentage past 100 on their own row", () => {
        expect(
            errors({
                ...rent,
                shared: true,
                splits: [
                    { contactId: "", mode: "FIXED", value: "1.000" },
                    { contactId: "beto", mode: "PERCENT", value: "120" },
                ],
            }),
        ).toEqual({
            "splits.0.contactId": "Elige una persona",
            "splits.1.value": "Un porcentaje va entre 0 y 100",
        });
    });

    it("reads only the way of ending the user chose, whatever the other field holds", () => {
        const both = { ...rent, endDate: "05/01/2027", totalRepetitions: "6" };

        expect(recurringSchema.parse({ ...both, ending: "DATE" })).toMatchObject({
            endDate: "2027-01-05",
            totalRepetitions: null,
        });
        expect(recurringSchema.parse({ ...both, ending: "COUNT" })).toMatchObject({
            endDate: null,
            totalRepetitions: 6,
        });
    });

    it("refuses an end before the start and a count that is not a whole number", () => {
        expect(errors({ ...rent, ending: "DATE", endDate: "01/10/2026" })).toEqual({
            endDate: "Tiene que ser posterior al inicio",
        });
        expect(errors({ ...rent, ending: "COUNT", totalRepetitions: "2,5" })).toEqual({
            totalRepetitions: "Un número entero mayor que cero",
        });
        expect(errors({ ...rent, ending: "COUNT", totalRepetitions: "" })).toHaveProperty(
            "totalRepetitions",
        );
    });

    it("asks the rate only in a foreign currency with none to project with", () => {
        const dollars = { ...rent, currency: "USD", amount: "20" };

        expect(recurringSchema.parse(dollars).referenceRate).toBeNull();
        expect(errors({ ...dollars, askRate: true })).toHaveProperty("referenceRate");
        expect(
            recurringSchema.parse({ ...dollars, askRate: true, referenceRate: "950" }),
        ).toMatchObject({ amount: 20, referenceRate: 950 });
    });

    it("refuses a zero amount, a missing category and a day that does not exist", () => {
        expect(errors({ ...rent, amount: "0", typeId: "", startDate: "31/02/2026" })).toEqual({
            amount: "Ingresa un monto mayor que cero",
            typeId: "Elige una categoría",
            startDate: "Esa fecha no existe",
        });
    });
});

describe("occurrenceSchema", () => {
    it("reads a day and an amount in the recurrence's currency", () => {
        expect(
            occurrenceSchema.parse({ date: "02/11/2026", amount: "455.000", currency: "CLP" }),
        ).toEqual({ date: "2026-11-02", amount: 455000 });
        expect(
            occurrenceSchema.parse({ date: "02/11/2026", amount: "12,5", currency: "USD" }),
        ).toMatchObject({ amount: 12.5 });
    });

    it("refuses a zero amount", () => {
        const result = occurrenceSchema.safeParse({
            date: "02/11/2026",
            amount: "0",
            currency: "CLP",
        });

        expect(result.success).toBe(false);
    });

    it("lets a computed saving's occurrence leave the amount empty, which keeps it computed", () => {
        expect(
            occurrenceSchema.parse({
                date: "02/11/2026",
                amount: " ",
                currency: "CLP",
                computed: true,
            }),
        ).toEqual({ date: "2026-11-02", amount: 0 });
        expect(
            occurrenceSchema.safeParse({ date: "02/11/2026", amount: "", currency: "CLP" }).success,
        ).toBe(false);
    });
});

describe("savingSchema", () => {
    const fixed: SavingFormValues = {
        surplusAccountIds: ["rut"],
        name: " Fondo ",
        accountId: "ahorro",
        sourceAccountId: "rut",
        currency: "CLP",
        baseCurrency: "CLP",
        askRate: false,
        referenceRate: "",
        amountMode: "FIXED",
        amount: "100.000",
        minAmount: "5",
        maxAmount: "",
        recurrence: "MONTHLY",
        startDate: "25/10/2026",
        ending: "NEVER",
        endDate: "",
        totalRepetitions: "",
    };

    it("reads a fixed saving, ignoring the bounds it does not take", () => {
        expect(savingSchema.parse(fixed)).toEqual({
            name: "Fondo",
            accountId: "ahorro",
            sourceAccountId: "rut",
            amountMode: "FIXED",
            amount: 100000,
            minAmount: null,
            maxAmount: null,
            recurrence: "MONTHLY",
            startDate: "2026-10-25",
            endDate: null,
            totalRepetitions: null,
            referenceRate: null,
        });
    });

    it("reads a computed saving with optional bounds, and no fixed amount", () => {
        const parsed = savingSchema.parse({
            ...fixed,
            amountMode: "REMAINING_BUDGET",
            minAmount: "10.000",
            maxAmount: "",
        });

        expect(parsed).toMatchObject({ amount: null, minAmount: 10000, maxAmount: null });
    });

    it("refuses a computed saving outside the base currency, and bounds the wrong way round", () => {
        const computed = { ...fixed, amountMode: "REMAINING_INCOME" as const };

        expect(
            savingSchema.safeParse({ ...computed, currency: "USD" }).error?.issues[0].path,
        ).toEqual(["amountMode"]);
        expect(
            savingSchema.safeParse({ ...computed, minAmount: "50.000", maxAmount: "10.000" }).error
                ?.issues[0].path,
        ).toEqual(["maxAmount"]);
    });

    it("takes a surplus only from one of the accounts marked for it", () => {
        const surplus = { ...fixed, amountMode: "SURPLUS" as const };

        expect(savingSchema.safeParse(surplus).success).toBe(true);
        expect(
            savingSchema.safeParse({ ...surplus, surplusAccountIds: [] }).error?.issues[0].path,
        ).toEqual(["sourceAccountId"]);
    });

    it("refuses the same account on both sides", () => {
        expect(
            savingSchema.safeParse({ ...fixed, sourceAccountId: "ahorro" }).error?.issues[0].path,
        ).toEqual(["sourceAccountId"]);
    });

    it("ends on a date or after a number of repetitions, as chosen", () => {
        expect(
            savingSchema.parse({ ...fixed, ending: "COUNT", totalRepetitions: "6" })
                .totalRepetitions,
        ).toBe(6);
        expect(
            savingSchema.parse({ ...fixed, ending: "DATE", endDate: "31/12/2026" }).endDate,
        ).toBe("2026-12-31");
    });

    it("asks the rate only for a fixed foreign amount that has none to project with", () => {
        const dollars = { ...fixed, currency: "USD", amount: "100", askRate: true };

        expect(savingSchema.safeParse(dollars).error?.issues[0].path).toEqual(["referenceRate"]);
        expect(savingSchema.parse({ ...dollars, referenceRate: "950" }).referenceRate).toBe(950);
    });
});
