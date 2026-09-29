import { z } from "zod";
import { isCreditType } from "./accounts";
import { parseAmount } from "./money";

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
export const passwordSchema = z.string().min(8, "Mínimo 8 caracteres");

export const credentialsSchema = z.object({
    email: emailSchema,
    password: passwordSchema,
});

export type CredentialsValues = z.infer<typeof credentialsSchema>;

export const recoveryRequestSchema = z.object({
    email: emailSchema,
});

export type RecoveryRequestValues = z.infer<typeof recoveryRequestSchema>;

export const newPasswordSchema = z.object({
    password: passwordSchema,
});

export type NewPasswordValues = z.infer<typeof newPasswordSchema>;

/**
 * RF2. The form works on text, exactly as typed, and the schema turns it into
 * the model: amounts are read the Chilean way (see `parseAmount`), and fields
 * that do not apply to the chosen type come out as null whatever the form still
 * holds, so switching the type back and forth cannot leave stray values behind.
 *
 * `balance` is the initial balance on a debit account and the initial debt on a
 * credit one, typed as a positive number and stored negated (decision 21). Left
 * empty it is zero, so the field can start blank instead of holding a 0 to erase.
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
        creditLimit: z.string(),
        statementClosingDay: z.string(),
        paymentDueDay: z.string(),
        paymentAccountId: z.string(),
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

        // A debit balance may be negative (an overdrawn account); a debt may not,
        // since its sign is what the type already says.
        const balance = values.balance.trim() === "" ? 0 : (amount("balance", values.balance) ?? 0);
        if (credit && balance < 0) {
            ctx.addIssue({
                code: "custom",
                path: ["balance"],
                message: "La deuda no puede ser negativa",
            });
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

        // Statement dates and the paying account belong to credit cards only
        // (decision 22).
        return {
            name: values.name,
            institution: values.institution,
            type: values.type,
            currency: values.currency,
            // `|| 0` turns a negated zero into a plain one.
            initialBalance: (credit ? -balance : balance) || 0,
            creditLimit,
            statementClosingDay: card
                ? day("statementClosingDay", values.statementClosingDay)
                : null,
            paymentDueDay: card ? day("paymentDueDay", values.paymentDueDay) : null,
            paymentAccountId:
                card && values.paymentAccountId !== "" ? values.paymentAccountId : null,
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

const onboardingShape = z.object({
    ...profileSchema.shape,
    email: z.string().optional(),
    password: z.string().optional(),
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

        const password = passwordSchema.safeParse(values.password);
        if (!password.success) {
            ctx.addIssue({
                code: "custom",
                path: ["password"],
                message: password.error.issues[0].message,
            });
        }
    });
}
