import { z } from "zod";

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
