import { z } from "zod";
import { isCreditType } from "./accounts";
import { parseDay } from "./dates";
import { currencyDecimals, parseAmount, parsePercent, parseRate } from "./money";

/** RF1: a name is required to use the application. */
export const profileSchema = z.object({
    name: z
        .string()
        .trim()
        .min(1, "Necesitamos un nombre para empezar")
        .max(60, "Máximo 60 caracteres"),
    baseCurrency: z
        .string()
        .trim()
        .toUpperCase()
        .length(3, "Usa el código ISO de 3 letras, como CLP"),
    timezone: z.string().trim().min(1, "Elige una zona horaria"),
});

export type ProfileValues = z.infer<typeof profileSchema>;

export const emailSchema = z.email("Correo inválido");

const credentialsShape = z.object({
    email: emailSchema,
    password: z.string(),
    confirmation: z.string().optional(),
});

export type CredentialsValues = z.infer<typeof credentialsShape>;

/**
 * RF1. A new account's password has to pass the rules and be typed twice; on
 * sign-in any password goes through, since accounts created before the rules
 * keep the one they had until they change it.
 */
export function credentialsSchema(isNew: boolean): typeof credentialsShape {
    return credentialsShape.superRefine((values, ctx) => {
        if (isNew) {
            checkNewPassword(values, ctx);
        } else if (values.password === "") {
            ctx.addIssue({ code: "custom", path: ["password"], message: "Escribe tu contraseña" });
        }
    });
}

/**
 * Reports a password that breaks the rules, or else a confirmation that does
 * not match it.
 */
function checkNewPassword(
    values: { password?: string; confirmation?: string },
    ctx: z.RefinementCtx,
): void {
    // The same rules the Auth server enforces (`password_requirements`), ASCII
    // only like it, so a password the form accepts is never refused there.
    const rules = z
        .string()
        .min(8, "Mínimo 8 caracteres")
        .regex(/[A-Z]/, "Incluye al menos una mayúscula")
        .regex(/[a-z]/, "Incluye al menos una minúscula")
        .regex(/[0-9]/, "Incluye al menos un número");
    const password = rules.safeParse(values.password ?? "");
    if (!password.success) {
        ctx.addIssue({
            code: "custom",
            path: ["password"],
            message: password.error.issues[0].message,
        });
        return;
    }

    if (values.confirmation !== values.password) {
        ctx.addIssue({
            code: "custom",
            path: ["confirmation"],
            message: "Las contraseñas no coinciden",
        });
    }
}

export const recoveryRequestSchema = z.object({
    email: emailSchema,
});

export type RecoveryRequestValues = z.infer<typeof recoveryRequestSchema>;

export const newPasswordSchema = z
    .object({
        password: z.string(),
        confirmation: z.string(),
    })
    .superRefine(checkNewPassword);

export type NewPasswordValues = z.infer<typeof newPasswordSchema>;

/**
 * RF2. The form works on text, exactly as typed, and the schema turns it into
 * the model: amounts are read the Chilean way (see `parseAmount`), and fields
 * that do not apply to the chosen type come out as null whatever the form still
 * holds, so switching the type back and forth cannot leave stray values behind.
 *
 * `balance` is not the initial balance but what the bank shows on `asOf`
 * (decision 95): the balance of a debit account, which may be negative, or the
 * credit still available on a credit one. The form works the initial balance
 * out of it, with the movements already registered, so the schema hands both
 * over. A debit balance left empty is zero; a credit account has to say what
 * it has available. `asOf` is typed as DD/MM/AAAA and may not come after
 * `today`, which is not typed: the form sets it where the user lives.
 */
export const accountSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1, "Ponle un nombre a la cuenta")
            .max(60, "Máximo 60 caracteres"),
        institution: z
            .string()
            .trim()
            .min(1, "Indica el banco o institución")
            .max(60, "Máximo 60 caracteres"),
        type: z.enum(["CHECKING", "SIGHT", "SAVINGS", "CREDIT_CARD", "CREDIT_LINE"]),
        currency: profileSchema.shape.baseCurrency,
        balance: z.string(),
        asOf: z.string(),
        today: z.string(),
        creditLimit: z.string(),
        statementClosingDay: z.string(),
        paymentDueDay: z.string(),
        paymentAccountId: z.string(),
        installmentRelease: z.enum(["GRADUAL", "AT_END", "NONE"]),
        setAsideAccountId: z.string(),
        countsInSurplus: z.boolean(),
    })
    .transform((values, ctx) => {
        const credit = isCreditType(values.type);
        const card = values.type === "CREDIT_CARD";

        /**
         * Reads an amount field, reporting the problem on that field.
         */
        function amount(field: "balance" | "creditLimit", text: string): number | null {
            const parsed = parseAmount(text, values.currency);
            if ("error" in parsed) {
                ctx.addIssue({ code: "custom", path: [field], message: parsed.error });
                return null;
            }
            return parsed.value;
        }

        /**
         * Reads an optional day of the month, reporting the problem on that field.
         */
        function day(field: "statementClosingDay" | "paymentDueDay", text: string): number | null {
            const trimmed = text.trim();
            if (trimmed === "") return null;
            const value = Number(trimmed);
            if (!Number.isInteger(value) || value < 1 || value > 31) {
                ctx.addIssue({ code: "custom", path: [field], message: "Un día entre 1 y 31" });
                return null;
            }
            return value;
        }

        // A debit balance may be negative (an overdrawn account); what a credit
        // account has available may not, and it is never just assumed.
        let shown = 0;
        if (credit && values.balance.trim() === "") {
            ctx.addIssue({
                code: "custom",
                path: ["balance"],
                message: "Indica el disponible que muestra el banco",
            });
        } else if (values.balance.trim() !== "") {
            shown = amount("balance", values.balance) ?? 0;
        }
        if (credit && shown < 0) {
            ctx.addIssue({
                code: "custom",
                path: ["balance"],
                message: "El disponible no puede ser negativo",
            });
        }

        // The day the bank showed it, which cannot be one still to come.
        let asOf = values.today;
        const parsedAsOf = parseDay(values.asOf);
        if ("error" in parsedAsOf) {
            ctx.addIssue({ code: "custom", path: ["asOf"], message: parsedAsOf.error });
        } else if (parsedAsOf.value > values.today) {
            ctx.addIssue({
                code: "custom",
                path: ["asOf"],
                message: "No puede ser posterior a hoy",
            });
        } else {
            asOf = parsedAsOf.value;
        }

        // Only credit accounts have a limit, and a limit of zero is no credit.
        let creditLimit: number | null = null;
        if (credit) {
            creditLimit = amount("creditLimit", values.creditLimit);
            if (creditLimit !== null && creditLimit <= 0) {
                ctx.addIssue({
                    code: "custom",
                    path: ["creditLimit"],
                    message: "El cupo tiene que ser mayor que cero",
                });
            }
        }

        // Statement dates, the paying and set-aside accounts and how purchases in
        // installments free the credit belong to credit cards only (decision
        // 22, RF13). A credit account closes owing, so it is never surplus
        // (decision 127).
        return {
            name: values.name,
            institution: values.institution,
            type: values.type,
            currency: values.currency,
            shown,
            asOf,
            creditLimit,
            statementClosingDay: card
                ? day("statementClosingDay", values.statementClosingDay)
                : null,
            paymentDueDay: card ? day("paymentDueDay", values.paymentDueDay) : null,
            paymentAccountId:
                card && values.paymentAccountId !== "" ? values.paymentAccountId : null,
            installmentRelease: card ? values.installmentRelease : null,
            setAsideAccountId:
                card && values.setAsideAccountId !== "" ? values.setAsideAccountId : null,
            countsInSurplus: !credit && values.countsInSurplus,
        };
    });

export type AccountFormValues = z.input<typeof accountSchema>;
export type AccountValues = z.output<typeof accountSchema>;

/**
 * RF3. The parent picker holds "" for a root, which the schema turns into null.
 * Whether the parent is a valid one, and whether the kind matches it, cuts
 * across types and is the repository's call.
 */
export const transactionTypeSchema = z
    .object({
        name: z.string().trim().min(1, "Ponle un nombre al tipo").max(40, "Máximo 40 caracteres"),
        icon: z.string().trim().min(1, "Elige un ícono").max(16, "Usa un solo emoji"),
        color: z.string().regex(/^#[0-9a-f]{6}$/, "Elige un color"),
        kind: z.enum(["EXPENSE", "INCOME", "TRANSFER"]),
        parentId: z.string(),
    })
    .transform((values) => ({
        ...values,
        parentId: values.parentId === "" ? null : values.parentId,
    }));

export type TransactionTypeFormValues = z.input<typeof transactionTypeSchema>;
export type TransactionTypeValues = z.output<typeof transactionTypeSchema>;

/**
 * RF4. The form always holds a list of items: the simple form shows only the
 * first one's category and amount, and the schema names that item after the
 * transaction with a quantity of 1, so the breakdown never shows (RF4).
 *
 * Amounts are typed as positive numbers and `direction` gives them their
 * sign (decision 30). `currency` starts as the account's and may be another
 * one (RF11); `accountCurrency` and `baseCurrency` are not typed, the form
 * sets them from the account and the user. In another currency than the
 * account's, `charged` is what reached the account, in its currency, and the
 * conversion comes out as `accountRate` (decision 55). The rate to the base
 * currency is asked only when the transaction is not in it and cannot be
 * derived from what was charged, like a transfer's (decision 36).
 * `accountId` is "" only for a transaction whose account was purged, and
 * comes out as null, as does `accountCurrency`. `day` is typed as DD/MM/AAAA
 * and comes out as `YYYY-MM-DD`.
 *
 * Each line may be shared with people of the circle (RF4, RF9), each part a
 * fixed amount or a percentage of the line, which comes out as an amount
 * rounded to the currency. Only money that leaves the account is shared, and
 * the parts cannot add up to more than the line.
 *
 * `fromSavings` marks money that leaves the account as paid with savings,
 * outside the month's budget (decision 163); money coming in never is.
 */
export const transactionSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1, "Ponle un nombre a la transacción")
            .max(80, "Máximo 80 caracteres"),
        day: z.string(),
        accountId: z.string(),
        accountCurrency: z.string(),
        statementId: z.string(),
        currency: z.string(),
        baseCurrency: z.string(),
        exchangeRate: z.string(),
        charged: z.string(),
        direction: z.enum(["OUT", "IN"]),
        split: z.boolean(),
        fromSavings: z.boolean(),
        items: z
            .array(
                z.object({
                    id: z.string(),
                    name: z.string(),
                    typeId: z.string(),
                    quantity: z.string(),
                    amount: z.string(),
                    shares: z.array(
                        z.object({
                            id: z.string(),
                            contactId: z.string(),
                            mode: z.enum(["FIXED", "PERCENT"]),
                            value: z.string(),
                            dueDate: z.string(),
                        }),
                    ),
                }),
            )
            .min(1, "Agrega al menos un ítem"),
    })
    .transform((values, ctx) => {
        // The day, read the Chilean way.
        const parsedDay = parseDay(values.day);
        if ("error" in parsedDay) {
            ctx.addIssue({ code: "custom", path: ["day"], message: parsedDay.error });
        }

        // What reached the account, only in a currency other than its own.
        const converts =
            values.accountCurrency !== "" && values.currency !== values.accountCurrency;
        const charged = converts
            ? positiveAmount(values.charged, values.accountCurrency, (message) => {
                  ctx.addIssue({ code: "custom", path: ["charged"], message });
              })
            : 0;

        // The rate to the base currency: 1 in it, what was charged on an
        // account in it, and typed otherwise.
        const derived = converts && values.accountCurrency === values.baseCurrency;
        let exchangeRate = 1;
        if (values.currency !== values.baseCurrency && !derived) {
            const parsed = parseRate(values.exchangeRate);
            if ("error" in parsed) {
                ctx.addIssue({ code: "custom", path: ["exchangeRate"], message: parsed.error });
            } else {
                exchangeRate = parsed.value;
            }
        }

        // Each line, reporting problems on its own fields. The simple form has
        // a single line, whatever the hidden rows still hold.
        const sign = values.direction === "OUT" ? -1 : 1;
        const lines = values.split ? values.items : values.items.slice(0, 1);
        const items = lines.map((item, index) => {
            /**
             * Reports a problem on one field of this line.
             */
            function issue(field: string, message: string): void {
                ctx.addIssue({ code: "custom", path: ["items", index, field], message });
            }

            const name = values.split ? item.name.trim() : values.name;
            if (name === "") issue("name", "Ponle un nombre al ítem");
            if (name.length > 80) issue("name", "Máximo 80 caracteres");
            if (item.typeId === "") issue("typeId", "Elige una categoría");

            const quantity = values.split ? Number(item.quantity.trim()) : 1;
            if (!Number.isInteger(quantity) || quantity < 1) {
                issue("quantity", "Un número entero mayor que cero");
            }

            // Positive as typed: the direction is what signs it.
            const parsed = parseAmount(item.amount, values.currency);
            let amount = 0;
            if ("error" in parsed) issue("amount", parsed.error);
            else if (parsed.value <= 0) issue("amount", "Ingresa un monto mayor que cero");
            else amount = sign * parsed.value;

            // The parts of other people, as amounts of the line.
            const scale = 10 ** currencyDecimals(values.currency);
            const shares = (values.direction === "OUT" ? item.shares : []).map(
                (share, position) => {
                    /**
                     * Reports a problem on one field of this part.
                     */
                    function shareIssue(field: string, message: string): void {
                        ctx.addIssue({
                            code: "custom",
                            path: ["items", index, "shares", position, field],
                            message,
                        });
                    }

                    if (share.contactId === "") shareIssue("contactId", "Elige una persona");
                    const value =
                        share.mode === "PERCENT"
                            ? parsePercent(share.value)
                            : parseAmount(share.value, values.currency);
                    let shareAmount = 0;
                    if ("error" in value) shareIssue("value", value.error);
                    else if (value.value <= 0)
                        shareIssue("value", "Ingresa un monto mayor que cero");
                    else if (share.mode === "FIXED") shareAmount = value.value;
                    else
                        shareAmount =
                            Math.round((Math.abs(amount) * value.value * scale) / 100) / scale;

                    // The debt's due date, when the user gives one.
                    let dueDate: string | null = null;
                    if (share.dueDate.trim() !== "") {
                        const parsed = parseDay(share.dueDate);
                        if ("error" in parsed) shareIssue("dueDate", parsed.error);
                        else dueDate = parsed.value;
                    }
                    return {
                        id: share.id === "" ? undefined : share.id,
                        contactId: share.contactId,
                        amount: shareAmount,
                        dueDate,
                    };
                },
            );
            if (shares.reduce((sum, share) => sum + share.amount, 0) > Math.abs(amount) + 1e-9) {
                issue("shares", "Lo adjudicado no puede pasar del monto del ítem");
            }

            return {
                id: item.id === "" ? undefined : item.id,
                name,
                typeId: item.typeId,
                currency: values.currency,
                quantity,
                amount,
                exchangeRate,
                shares,
            };
        });

        // The conversion to the account, over what the lines add up to.
        const total = items.reduce((sum, item) => sum + Math.abs(item.amount), 0);
        const accountRate = converts && total > 0 && charged > 0 ? charged / total : null;

        return {
            name: values.name,
            day: "value" in parsedDay ? parsedDay.value : "",
            accountId: values.accountId === "" ? null : values.accountId,
            accountRate,
            statementId: values.statementId === "" ? null : values.statementId,
            fromSavings: values.direction === "OUT" && values.fromSavings,
            items: derived
                ? items.map((item) => ({ ...item, exchangeRate: accountRate ?? 1 }))
                : items,
        };
    });

export type TransactionFormValues = z.input<typeof transactionSchema>;
export type TransactionValues = z.output<typeof transactionSchema>;

/**
 * RF5. Amounts are typed as positive numbers, each in its account's currency:
 * what arrives is asked only when the two currencies differ, and the rate to
 * the base currency only when neither account is in it (decision 36). The
 * currencies are not typed: the form sets them from the accounts. An account
 * is "" only on a side whose account was purged, and comes out as null.
 */
export const transferSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1, "Ponle un nombre al traspaso")
            .max(80, "Máximo 80 caracteres"),
        day: z.string(),
        fromAccountId: z.string(),
        toAccountId: z.string(),
        fromCurrency: z.string(),
        toCurrency: z.string(),
        baseCurrency: z.string(),
        typeId: z.string(),
        amount: z.string(),
        received: z.string(),
        baseRate: z.string(),
    })
    .transform((values, ctx) => {
        /**
         * Reports a problem on one field.
         */
        function issue(field: string, message: string): void {
            ctx.addIssue({ code: "custom", path: [field], message });
        }

        // The day, read the Chilean way.
        const parsedDay = parseDay(values.day);
        if ("error" in parsedDay) issue("day", parsedDay.error);

        // Two different accounts, and a category.
        if (values.fromAccountId !== "" && values.fromAccountId === values.toAccountId) {
            issue("toAccountId", "Elige una cuenta distinta a la de origen");
        }
        if (values.typeId === "") issue("typeId", "Elige una categoría");

        // What leaves, and what arrives: the same amount within one currency.
        const amount = positiveAmount(values.amount, values.fromCurrency, (message) => {
            issue("amount", message);
        });
        const received =
            values.fromCurrency === values.toCurrency
                ? amount
                : positiveAmount(values.received, values.toCurrency, (message) => {
                      issue("received", message);
                  });

        // The rate, only when neither side is in the base currency.
        let baseRate = 1;
        if (
            values.fromCurrency !== values.baseCurrency &&
            values.toCurrency !== values.baseCurrency
        ) {
            const parsed = parseRate(values.baseRate);
            if ("error" in parsed) issue("baseRate", parsed.error);
            else baseRate = parsed.value;
        }

        return {
            name: values.name,
            day: "value" in parsedDay ? parsedDay.value : "",
            fromAccountId: values.fromAccountId === "" ? null : values.fromAccountId,
            toAccountId: values.toAccountId === "" ? null : values.toAccountId,
            typeId: values.typeId,
            amount,
            received,
            baseRate,
        };
    });

/**
 * An amount typed in a currency, which has to be above zero. Problems go to
 * `report`, and the result is then 0.
 */
function positiveAmount(text: string, currency: string, report: (message: string) => void): number {
    const parsed = parseAmount(text, currency);
    if ("error" in parsed) report(parsed.error);
    else if (parsed.value <= 0) report("Ingresa un monto mayor que cero");
    else return parsed.value;
    return 0;
}

export type TransferFormValues = z.input<typeof transferSchema>;
export type TransferValues = z.output<typeof transferSchema>;

/**
 * RF7. The amount is typed positive in the account's currency, which the form
 * sets from the account: the category's kind signs it when an occurrence is
 * paid. The series ends never, on a date, or after a number of repetitions,
 * and only the chosen way is read. The rate is asked only when the account is
 * in a foreign currency the user never entered a rate for (decision 44). An
 * account is "" only on a recurrence whose account was purged.
 *
 * Each split is a person and their part, a fixed amount in the recurrence's
 * currency or a percentage. Only an expense is split, which the form says
 * through `shared`: the splits of an income are ignored whatever it holds.
 */
export const recurringSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1, "Ponle un nombre a la recurrencia")
            .max(80, "Máximo 80 caracteres"),
        accountId: z.string(),
        typeId: z.string(),
        currency: z.string(),
        baseCurrency: z.string(),
        askRate: z.boolean(),
        referenceRate: z.string(),
        amount: z.string(),
        recurrence: z.enum(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]),
        startDate: z.string(),
        ending: z.enum(["NEVER", "DATE", "COUNT"]),
        endDate: z.string(),
        totalRepetitions: z.string(),
        shared: z.boolean(),
        splits: z.array(
            z.object({
                contactId: z.string(),
                mode: z.enum(["FIXED", "PERCENT"]),
                value: z.string(),
            }),
        ),
    })
    .transform((values, ctx) => {
        /**
         * Reports a problem on one field.
         */
        function issue(field: string | (string | number)[], message: string): void {
            ctx.addIssue({ code: "custom", path: Array.isArray(field) ? field : [field], message });
        }

        // The category and the amount.
        if (values.typeId === "") issue("typeId", "Elige una categoría");
        const amount = positiveAmount(values.amount, values.currency, (message) => {
            issue("amount", message);
        });

        // The start, and the end the user chose.
        const start = parseDay(values.startDate);
        if ("error" in start) issue("startDate", start.error);
        let endDate: string | null = null;
        if (values.ending === "DATE") {
            const end = parseDay(values.endDate);
            if ("error" in end) issue("endDate", end.error);
            else if ("value" in start && end.value < start.value) {
                issue("endDate", "Tiene que ser posterior al inicio");
            } else endDate = end.value;
        }
        let totalRepetitions: number | null = null;
        if (values.ending === "COUNT") {
            const count = Number(values.totalRepetitions.trim());
            if (values.totalRepetitions.trim() === "" || !Number.isInteger(count) || count < 1) {
                issue("totalRepetitions", "Un número entero mayor que cero");
            } else totalRepetitions = count;
        }

        // The rate, only when there is none to project with.
        let referenceRate: number | null = null;
        if (values.askRate && values.currency !== values.baseCurrency) {
            const parsed = parseRate(values.referenceRate);
            if ("error" in parsed) issue("referenceRate", parsed.error);
            else referenceRate = parsed.value;
        }

        // Each person's part, reported on its own row.
        const splits = (values.shared ? values.splits : []).map((split, index) => {
            if (split.contactId === "") issue(["splits", index, "contactId"], "Elige una persona");
            const parsed =
                split.mode === "PERCENT"
                    ? parsePercent(split.value)
                    : parseAmount(split.value, values.currency);
            let value = 0;
            if ("error" in parsed) issue(["splits", index, "value"], parsed.error);
            else if (parsed.value <= 0) {
                issue(["splits", index, "value"], "Ingresa un monto mayor que cero");
            } else value = parsed.value;
            return { contactId: split.contactId, mode: split.mode, value };
        });

        return {
            name: values.name,
            accountId: values.accountId === "" ? null : values.accountId,
            typeId: values.typeId,
            amount,
            recurrence: values.recurrence,
            startDate: "value" in start ? start.value : "",
            endDate,
            totalRepetitions,
            referenceRate,
            splits,
        };
    });

export type RecurringFormValues = z.input<typeof recurringSchema>;
export type RecurringValues = z.output<typeof recurringSchema>;

/**
 * RF7. One occurrence's day and amount, changed without touching its
 * recurrence. The amount is in the recurrence's currency, which the form
 * carries. On a computed saving (RF10) the amount may be left empty, which
 * keeps it computed from the month and comes out as 0.
 */
export const occurrenceSchema = z
    .object({
        date: z.string(),
        amount: z.string(),
        currency: z.string(),
        computed: z.boolean().optional(),
    })
    .transform((values, ctx) => {
        const day = parseDay(values.date);
        if ("error" in day) ctx.addIssue({ code: "custom", path: ["date"], message: day.error });
        const amount =
            values.computed === true && values.amount.trim() === ""
                ? 0
                : positiveAmount(values.amount, values.currency, (message) => {
                      ctx.addIssue({ code: "custom", path: ["amount"], message });
                  });
        return { date: "value" in day ? day.value : "", amount };
    });

export type OccurrenceFormValues = z.input<typeof occurrenceSchema>;
export type OccurrenceValues = z.output<typeof occurrenceSchema>;

/**
 * RF13. A purchase in installments on a card, in the card's currency, which
 * the form carries. `nextMonth` is the month the statement of the next cuota
 * to bill closes in: the first cuota's, unless some were billed before the
 * purchase was registered (`priorInstallments`), and the first cuota's month
 * is worked out back from it (decision 102).
 *
 * The value of the cuota may be left empty while it is not known (decision
 * 99). With `unequal`, each cuota has its own field in `values` instead, any
 * of them empty. Splits are read as a recurrence's (RF7).
 */
export const installmentSchema = z
    .object({
        name: z
            .string()
            .trim()
            .min(1, "Ponle un nombre a la compra")
            .max(80, "Máximo 80 caracteres"),
        accountId: z.string(),
        typeId: z.string(),
        currency: z.string(),
        purchaseDate: z.string(),
        amount: z.string(),
        installments: z.string(),
        priorInstallments: z.string(),
        nextMonth: z.string(),
        cuotaAmount: z.string(),
        unequal: z.boolean(),
        values: z.array(z.string()),
        keepAvailable: z.boolean(),
        splits: z.array(
            z.object({
                contactId: z.string(),
                mode: z.enum(["FIXED", "PERCENT"]),
                value: z.string(),
            }),
        ),
    })
    .transform((values, ctx) => {
        /**
         * Reports a problem on one field.
         */
        function issue(field: string | (string | number)[], message: string): void {
            ctx.addIssue({ code: "custom", path: Array.isArray(field) ? field : [field], message });
        }

        /**
         * Reads a whole number typed in a field, within bounds.
         */
        function count(
            field: "installments" | "priorInstallments",
            min: number,
            max: number,
        ): number {
            const text = values[field].trim();
            const value = Number(text === "" && field === "priorInstallments" ? "0" : text);
            if (text === "" && field === "installments") issue(field, "Indica cuántas cuotas son");
            else if (!Number.isInteger(value) || value < min || value > max) {
                issue(field, `Un número entero entre ${String(min)} y ${String(max)}`);
            } else return value;
            return min;
        }

        if (values.accountId === "") issue("accountId", "Elige una tarjeta");
        if (values.typeId === "") issue("typeId", "Elige una categoría");
        const day = parseDay(values.purchaseDate);
        if ("error" in day) issue("purchaseDate", day.error);
        const amount = positiveAmount(values.amount, values.currency, (message) => {
            issue("amount", message);
        });

        // How many cuotas, and how many the bank billed before this.
        const installments = count("installments", 1, 99);
        const priorInstallments = count("priorInstallments", 0, Math.max(0, installments - 1));
        let firstMonth = "";
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(values.nextMonth)) {
            issue("nextMonth", "Elige la facturación");
        } else {
            const [year, month] = values.nextMonth.split("-").map(Number);
            const index = year * 12 + month - 1 - priorInstallments;
            firstMonth = `${String(Math.floor(index / 12))}-${String((index % 12) + 1).padStart(2, "0")}`;
        }

        // The value of the cuotas: one for all, one each, or not known yet.
        let cuotaAmount: number | null = null;
        let cuotaValues: (number | null)[] | null = null;
        if (values.unequal) {
            cuotaValues = values.values.slice(0, installments).map((text, index) => {
                if (text.trim() === "") return null;
                const value = positiveAmount(text, values.currency, (message) => {
                    issue(["values", index], message);
                });
                return value === 0 ? null : value;
            });
            while (cuotaValues.length < installments) cuotaValues.push(null);
        } else if (values.cuotaAmount.trim() !== "") {
            const value = positiveAmount(values.cuotaAmount, values.currency, (message) => {
                issue("cuotaAmount", message);
            });
            cuotaAmount = value === 0 ? null : value;
        }

        // Each person's part, reported on its own row.
        const splits = values.splits.map((split, index) => {
            if (split.contactId === "") issue(["splits", index, "contactId"], "Elige una persona");
            const parsed =
                split.mode === "PERCENT"
                    ? parsePercent(split.value)
                    : parseAmount(split.value, values.currency);
            let value = 0;
            if ("error" in parsed) issue(["splits", index, "value"], parsed.error);
            else if (parsed.value <= 0) {
                issue(["splits", index, "value"], "Ingresa un monto mayor que cero");
            } else value = parsed.value;
            return { contactId: split.contactId, mode: split.mode, value };
        });

        return {
            name: values.name,
            accountId: values.accountId,
            typeId: values.typeId,
            amount,
            installments,
            priorInstallments,
            firstMonth,
            purchaseDate: "value" in day ? day.value : "",
            cuotaAmount,
            values: cuotaValues,
            keepAvailable: values.keepAvailable,
            splits,
        };
    });

export type InstallmentFormValues = z.input<typeof installmentSchema>;
export type InstallmentValues = z.output<typeof installmentSchema>;

/**
 * RF10. The currency is not typed: the form sets it from the destination
 * account. A fixed amount is typed in it; the computed modes, in the base
 * currency only, take an optional minimum and top instead. The series ends
 * like a recurrence's (RF7), and the rate is asked only for a fixed amount in
 * a foreign currency the user never entered a rate for (decision 44). An
 * account is "" only on a saving whose account was purged.
 */
export const savingSchema = z
    .object({
        name: z.string().trim().min(1, "Ponle un nombre al ahorro").max(80, "Máximo 80 caracteres"),
        accountId: z.string(),
        sourceAccountId: z.string(),
        currency: z.string(),
        baseCurrency: z.string(),
        askRate: z.boolean(),
        referenceRate: z.string(),
        amountMode: z.enum([
            "FIXED",
            "UNBUDGETED_INCOME",
            "REMAINING_BUDGET",
            "REMAINING_INCOME",
            "SURPLUS",
        ]),
        surplusAccountIds: z.array(z.string()),
        amount: z.string(),
        minAmount: z.string(),
        maxAmount: z.string(),
        recurrence: z.enum(["DAILY", "WEEKLY", "MONTHLY", "YEARLY"]),
        startDate: z.string(),
        ending: z.enum(["NEVER", "DATE", "COUNT"]),
        endDate: z.string(),
        totalRepetitions: z.string(),
    })
    .transform((values, ctx) => {
        /**
         * Reports a problem on one field.
         */
        function issue(field: string, message: string): void {
            ctx.addIssue({ code: "custom", path: [field], message });
        }

        // Two different accounts.
        if (values.accountId !== "" && values.accountId === values.sourceAccountId) {
            issue("sourceAccountId", "Elige una cuenta distinta a la de destino");
        }

        // The amount, fixed or computed within optional bounds.
        const fixed = values.amountMode === "FIXED";
        const amount = fixed
            ? positiveAmount(values.amount, values.currency, (message) => {
                  issue("amount", message);
              })
            : null;
        if (!fixed && values.currency !== values.baseCurrency) {
            issue("amountMode", `Solo un monto fijo puede ir en ${values.currency}`);
        }

        // The surplus is an account's, so it leaves from one marked for it.
        if (
            values.amountMode === "SURPLUS" &&
            !values.surplusAccountIds.includes(values.sourceAccountId)
        ) {
            issue("sourceAccountId", "Elige una de tus cuentas de excedentes");
        }

        /**
         * An optional bound of a computed saving, in the base currency.
         */
        function bound(field: "minAmount" | "maxAmount"): number | null {
            if (fixed || values[field].trim() === "") return null;
            return positiveAmount(values[field], values.baseCurrency, (message) => {
                issue(field, message);
            });
        }
        const minAmount = bound("minAmount");
        const maxAmount = bound("maxAmount");
        if (minAmount !== null && maxAmount !== null && minAmount > maxAmount) {
            issue("maxAmount", "El tope no puede ser menor que el mínimo");
        }

        // The start, and the end the user chose.
        const start = parseDay(values.startDate);
        if ("error" in start) issue("startDate", start.error);
        let endDate: string | null = null;
        if (values.ending === "DATE") {
            const end = parseDay(values.endDate);
            if ("error" in end) issue("endDate", end.error);
            else if ("value" in start && end.value < start.value) {
                issue("endDate", "Tiene que ser posterior al inicio");
            } else endDate = end.value;
        }
        let totalRepetitions: number | null = null;
        if (values.ending === "COUNT") {
            const count = Number(values.totalRepetitions.trim());
            if (values.totalRepetitions.trim() === "" || !Number.isInteger(count) || count < 1) {
                issue("totalRepetitions", "Un número entero mayor que cero");
            } else totalRepetitions = count;
        }

        // The rate, only when a fixed foreign amount has none to project with.
        let referenceRate: number | null = null;
        if (fixed && values.askRate && values.currency !== values.baseCurrency) {
            const parsed = parseRate(values.referenceRate);
            if ("error" in parsed) issue("referenceRate", parsed.error);
            else referenceRate = parsed.value;
        }

        return {
            name: values.name,
            accountId: values.accountId === "" ? null : values.accountId,
            sourceAccountId: values.sourceAccountId === "" ? null : values.sourceAccountId,
            amountMode: values.amountMode,
            amount,
            minAmount,
            maxAmount,
            recurrence: values.recurrence,
            startDate: "value" in start ? start.value : "",
            endDate,
            totalRepetitions,
            referenceRate,
        };
    });

export type SavingFormValues = z.input<typeof savingSchema>;
export type SavingValues = z.output<typeof savingSchema>;

/**
 * RF9. The amount is typed positive and `direction` says who owes whom. The
 * rate is asked only for a currency other than the base one, and frozen when
 * the debt is created. The date is the day it arose (decision 141), and the
 * due date is optional: a debt without one weighs on no month. A person is
 * "" only on a debt whose person was purged, and comes out as null. With a
 * detail, the amount typed is ignored and the lines' sum is the amount
 * (decision 166).
 */
export const debtSchema = z
    .object({
        direction: z.enum(["RECEIVABLE", "PAYABLE"]),
        name: z
            .string()
            .trim()
            .min(1, "Ponle un nombre a la deuda")
            .max(80, "Máximo 80 caracteres"),
        contactId: z.string(),
        typeId: z.string(),
        currency: z.string(),
        baseCurrency: z.string(),
        exchangeRate: z.string(),
        amount: z.string(),
        date: z.string(),
        dueDate: z.string(),
        lines: z.array(z.object({ name: z.string(), amount: z.string() })),
    })
    .transform((values, ctx) => {
        /**
         * Reports a problem on one field.
         */
        function issue(field: string, message: string): void {
            ctx.addIssue({ code: "custom", path: [field], message });
        }

        if (values.typeId === "") issue("typeId", "Elige una categoría");

        // Each line of the detail, whose sum is then the amount (decision 166).
        const lines = values.lines.map((line, index) => {
            const name = line.name.trim();
            if (name === "") {
                ctx.addIssue({
                    code: "custom",
                    path: ["lines", index, "name"],
                    message: "Ponle un nombre",
                });
            }
            const amount = positiveAmount(line.amount, values.currency, (message) => {
                ctx.addIssue({ code: "custom", path: ["lines", index, "amount"], message });
            });
            return { name, amount };
        });
        const amount =
            lines.length > 0
                ? lines.reduce((sum, line) => sum + line.amount, 0)
                : positiveAmount(values.amount, values.currency, (message) => {
                      issue("amount", message);
                  });

        // The rate, only for a currency other than the base one.
        let exchangeRate = 1;
        if (values.currency !== values.baseCurrency) {
            const parsed = parseRate(values.exchangeRate);
            if ("error" in parsed) issue("exchangeRate", parsed.error);
            else exchangeRate = parsed.value;
        }

        // The day it arose, and the due date when there is one.
        const parsedDate = parseDay(values.date);
        if ("error" in parsedDate) issue("date", parsedDate.error);
        let dueDate: string | null = null;
        if (values.dueDate.trim() !== "") {
            const parsed = parseDay(values.dueDate);
            if ("error" in parsed) issue("dueDate", parsed.error);
            else dueDate = parsed.value;
        }

        return {
            direction: values.direction,
            name: values.name,
            contactId: values.contactId === "" ? null : values.contactId,
            typeId: values.typeId,
            currency: values.currency,
            amount,
            exchangeRate,
            date: "value" in parsedDate ? parsedDate.value : "",
            dueDate,
            lines,
        };
    });

export type DebtFormValues = z.input<typeof debtSchema>;
export type DebtValues = z.output<typeof debtSchema>;

const onboardingShape = z.object({
    ...profileSchema.shape,
    email: z.string().optional(),
    password: z.string().optional(),
    confirmation: z.string().optional(),
});

export type OnboardingValues = z.infer<typeof onboardingShape>;

/**
 * A single value type for both onboarding paths, with credentials required only
 * when an account is being created. Keeping the type stable avoids reshaping the
 * form halfway through when the user picks one option or the other.
 */
export function onboardingSchema(withAccount: boolean): typeof onboardingShape {
    return onboardingShape.superRefine((values, ctx) => {
        if (!withAccount) return;

        const email = emailSchema.safeParse(values.email);
        if (!email.success) {
            ctx.addIssue({
                code: "custom",
                path: ["email"],
                message: email.error.issues[0].message,
            });
        }

        checkNewPassword(values, ctx);
    });
}
