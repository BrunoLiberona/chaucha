import type { JSX } from "react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useNavigate } from "react-router-dom";
import { Alert, Button, Field, PasswordInput, Screen } from "../components/form";
import { newPasswordSchema, type NewPasswordValues } from "../lib/schemas";
import { useSession } from "../stores/session";

/**
 * Where the recovery link lands. The link itself signs the account in, since the
 * entry point waits for supabase-js to read the token before mounting; all that
 * is left is choosing the new password.
 */
export default function ResetPassword(): JSX.Element {
    const navigate = useNavigate();
    const status = useSession((s) => s.status);
    const isSignedIn = useSession((s) => s.isSignedIn);
    const changePassword = useSession((s) => s.changePassword);
    const [failure, setFailure] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<NewPasswordValues>({
        resolver: zodResolver(newPasswordSchema),
        defaultValues: { password: "", confirmation: "" },
    });

    /**
     * Saves the new password and lets the user in.
     */
    async function onSubmit(values: NewPasswordValues): Promise<void> {
        setFailure(null);
        try {
            await changePassword(values.password);
            await navigate("/dashboard", { replace: true });
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo cambiar la contraseña");
        }
    }

    // Until the session is known, a valid link is indistinguishable from a used one.
    if (status === "loading") {
        return (
            <Screen title="Elige una contraseña nueva">
                <p className="text-sm text-slate-500">Cargando…</p>
            </Screen>
        );
    }

    // Without a session the link was used already, expired, or was never valid.
    if (!isSignedIn) {
        return (
            <Screen title="Elige una contraseña nueva">
                <div className="space-y-4">
                    <Alert tone="info">
                        El enlace no es válido o ya expiró. Los enlaces sirven una sola vez y por
                        tiempo limitado.
                    </Alert>
                    <p className="text-center text-sm text-slate-600">
                        <Link
                            to="/recuperar"
                            className="font-medium text-slate-900 underline underline-offset-2"
                        >
                            Pide otro enlace
                        </Link>
                    </p>
                </div>
            </Screen>
        );
    }

    return (
        <Screen
            title="Elige una contraseña nueva"
            subtitle="La usarás para entrar desde ahora en todos tus dispositivos."
        >
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field
                    label="Contraseña nueva"
                    error={errors.password?.message}
                    hint="Mínimo 8 caracteres, con mayúscula, minúscula y número."
                >
                    <PasswordInput
                        {...register("password")}
                        autoComplete="new-password"
                        autoFocus
                    />
                </Field>
                <Field label="Repite la contraseña nueva" error={errors.confirmation?.message}>
                    <PasswordInput {...register("confirmation")} autoComplete="new-password" />
                </Field>

                {failure && <Alert>{failure}</Alert>}

                <Button type="submit" className="w-full" disabled={isSubmitting}>
                    {isSubmitting ? "Guardando…" : "Guardar contraseña"}
                </Button>
            </form>
        </Screen>
    );
}
