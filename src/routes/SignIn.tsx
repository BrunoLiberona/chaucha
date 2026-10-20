import type { JSX } from "react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useNavigate } from "react-router-dom";
import { Alert, Button, Field, Input, Screen } from "../components/form";
import { credentialsSchema, type CredentialsValues } from "../lib/schemas";
import { BACK } from "../lib/scroll";
import { useSession } from "../stores/session";

/**
 * Sign-in with an account that already exists.
 */
export default function SignIn(): JSX.Element {
    const navigate = useNavigate();
    const logIn = useSession((s) => s.logIn);
    const hasLocalUser = useSession((s) => s.user !== null);
    const [failure, setFailure] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<CredentialsValues>({
        resolver: zodResolver(credentialsSchema),
        defaultValues: { email: "", password: "" },
    });

    /**
     * Signs in and adopts the account's data on this device.
     */
    async function onSubmit(values: CredentialsValues): Promise<void> {
        setFailure(null);
        try {
            await logIn(values.email, values.password);
            await navigate("/dashboard", { replace: true });
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo iniciar sesión");
        }
    }

    return (
        <Screen title="Inicia sesión" subtitle="Entra con la cuenta que ya tienes.">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Correo" error={errors.email?.message}>
                    <Input
                        {...register("email")}
                        type="email"
                        autoComplete="email"
                        autoFocus
                        placeholder="tu@correo.com"
                    />
                </Field>

                <Field label="Contraseña" error={errors.password?.message}>
                    <Input
                        {...register("password")}
                        type="password"
                        autoComplete="current-password"
                    />
                </Field>

                {hasLocalUser && (
                    <Alert tone="info">
                        Este dispositivo ya tiene datos guardados sin cuenta. Al entrar se
                        reemplazarán por los de la cuenta. Si querías conservarlos, vuelve atrás y
                        crea una cuenta nueva desde ajustes.
                    </Alert>
                )}

                {failure && <Alert>{failure}</Alert>}

                <Button type="submit" className="w-full" disabled={isSubmitting}>
                    {isSubmitting ? "Entrando…" : "Entrar"}
                </Button>
            </form>

            <p className="mt-4 text-center text-sm text-slate-600">
                <Link
                    to="/recuperar"
                    className="font-medium text-slate-900 underline underline-offset-2"
                >
                    ¿Olvidaste tu contraseña?
                </Link>
            </p>

            <p className="mt-6 text-center text-sm text-slate-600">
                <Link
                    to={hasLocalUser ? "/ajustes" : "/bienvenida"}
                    state={BACK}
                    className="font-medium text-slate-900 underline underline-offset-2"
                >
                    Volver
                </Link>
            </p>
        </Screen>
    );
}
