import type { JSX } from "react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link } from "react-router-dom";
import { Alert, Button, Field, Input, Screen } from "../components/form";
import { recoveryRequestSchema, type RecoveryRequestValues } from "../lib/schemas";
import { useSession } from "../stores/session";

/**
 * Asks for a link to set a new password. The answer is the same whether or not
 * the email has an account, so the form cannot be used to find out who does.
 */
export default function ForgotPassword(): JSX.Element {
    const requestPasswordReset = useSession((s) => s.requestPasswordReset);
    const hasLocalUser = useSession((s) => s.user !== null);
    const [sent, setSent] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<RecoveryRequestValues>({
        resolver: zodResolver(recoveryRequestSchema),
        defaultValues: { email: "" },
    });

    /**
     * Requests the link and reports it without saying whether the account exists.
     */
    async function onSubmit(values: RecoveryRequestValues): Promise<void> {
        setFailure(null);
        try {
            await requestPasswordReset(values.email);
            setSent(true);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo enviar el enlace");
        }
    }

    return (
        <Screen
            title="Recupera tu contraseña"
            subtitle="Te enviaremos un enlace para elegir una contraseña nueva."
        >
            {sent ? (
                <Alert tone="info">
                    Si ese correo tiene una cuenta, en unos minutos te llegará un enlace para elegir
                    una contraseña nueva. Si no llega, revisa la carpeta de spam o confirma que
                    escribiste bien el correo.
                </Alert>
            ) : (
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

                    {/* The link signs the account in, so it replaces local data exactly as
                        signing in does, and has to warn just the same. */}
                    {hasLocalUser && (
                        <Alert tone="info">
                            Este dispositivo ya tiene datos guardados sin cuenta. Al abrir el enlace
                            se reemplazarán por los de la cuenta.
                        </Alert>
                    )}

                    {failure && <Alert>{failure}</Alert>}

                    <Button type="submit" className="w-full" disabled={isSubmitting}>
                        {isSubmitting ? "Enviando…" : "Enviar enlace"}
                    </Button>
                </form>
            )}

            <p className="mt-6 text-center text-sm text-slate-600">
                <Link
                    to="/entrar"
                    className="font-medium text-slate-900 underline underline-offset-2"
                >
                    Volver a iniciar sesión
                </Link>
            </p>
        </Screen>
    );
}
