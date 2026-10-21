import type { JSX } from "react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useNavigate } from "react-router-dom";
import { ConfirmationPending, ResendConfirmation } from "../components/account";
import { Alert, Button, Field, Input, PasswordInput, Screen } from "../components/form";
import { credentialsSchema, type CredentialsValues } from "../lib/schemas";
import { isEmailNotConfirmed } from "../services/auth";
import { useSession } from "../stores/session";

type Mode = "wait" | "confirmed" | "other";

/**
 * Decision 81: an account created from onboarding holds the app here until its
 * email is confirmed. The link opened in this browser lets the user in on its
 * own; opened anywhere else, this device only finds out by signing in.
 */
export default function ConfirmEmail(): JSX.Element | null {
    const navigate = useNavigate();
    const pending = useSession((s) => s.pendingSignUp);
    const abandonSignUp = useSession((s) => s.abandonSignUp);
    const [mode, setMode] = useState<Mode>("wait");

    if (!pending) return null;

    if (mode !== "wait") {
        return (
            <CredentialsForm
                mode={mode}
                email={pending.email}
                onBack={() => {
                    setMode("wait");
                }}
            />
        );
    }

    return (
        <Screen title="Confirma tu correo" subtitle={<ConfirmationPending />}>
            <div className="space-y-4">
                <p className="text-sm text-slate-600">
                    La aplicación se abre cuando confirmes{" "}
                    <span className="font-medium text-slate-900">{pending.email}</span>. Si abriste
                    el enlace en otro navegador o dispositivo, vuelve aquí y toca «Ya lo confirmé».
                </p>

                <ResendConfirmation email={pending.email} />

                <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-4">
                    <Button
                        type="button"
                        onClick={() => {
                            setMode("confirmed");
                        }}
                    >
                        Ya lo confirmé
                    </Button>
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                            setMode("other");
                        }}
                    >
                        Usar otro correo
                    </Button>
                </div>

                <div className="border-t border-slate-200 pt-4">
                    <p className="text-sm text-slate-600">
                        También puedes seguir sin cuenta: tus datos quedan solo en este dispositivo,
                        y la cuenta se puede crear más adelante desde Ajustes.
                    </p>
                    <Button
                        type="button"
                        variant="ghost"
                        className="mt-2"
                        onClick={() => {
                            abandonSignUp();
                            void navigate("/dashboard", { replace: true });
                        }}
                    >
                        Usar sin cuenta
                    </Button>
                </div>
            </div>
        </Screen>
    );
}

/**
 * Signing in with the pending email once it was confirmed elsewhere, or
 * signing up again with another one, which keeps the app locked.
 */
function CredentialsForm({
    mode,
    email,
    onBack,
}: {
    mode: "confirmed" | "other";
    email: string;
    onBack: () => void;
}): JSX.Element {
    const navigate = useNavigate();
    const logIn = useSession((s) => s.logIn);
    const createAccount = useSession((s) => s.createAccountForCurrentUser);
    const [failure, setFailure] = useState<string | null>(null);
    const confirmed = mode === "confirmed";

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<CredentialsValues>({
        resolver: zodResolver(credentialsSchema(!confirmed)),
        defaultValues: { email: confirmed ? email : "", password: "", confirmation: "" },
    });

    /**
     * Signs in and enters the app, or signs up again and goes back to waiting.
     */
    async function onSubmit(values: CredentialsValues): Promise<void> {
        setFailure(null);
        try {
            if (confirmed) {
                await logIn(values.email, values.password);
                await navigate("/dashboard", { replace: true });
            } else {
                await createAccount(values.email, values.password, true);
                onBack();
            }
        } catch (error) {
            if (isEmailNotConfirmed(error)) {
                setFailure("Ese correo todavía no está confirmado. Abre el enlace que te llegó.");
                return;
            }
            setFailure(error instanceof Error ? error.message : "No se pudo continuar");
        }
    }

    return (
        <Screen
            title={confirmed ? "Entra con tu cuenta" : "Usar otro correo"}
            subtitle={
                confirmed
                    ? "Escribe la contraseña con la que creaste la cuenta."
                    : "Te enviaremos un enlace para confirmar el correo nuevo."
            }
        >
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Correo" error={errors.email?.message}>
                    <Input
                        {...register("email")}
                        type="email"
                        autoComplete="email"
                        readOnly={confirmed}
                        autoFocus={!confirmed}
                    />
                </Field>
                <Field
                    label="Contraseña"
                    error={errors.password?.message}
                    hint={
                        confirmed
                            ? undefined
                            : "Mínimo 8 caracteres, con mayúscula, minúscula y número."
                    }
                >
                    <PasswordInput
                        {...register("password")}
                        autoComplete={confirmed ? "current-password" : "new-password"}
                        autoFocus={confirmed}
                    />
                </Field>
                {!confirmed && (
                    <Field label="Repite la contraseña" error={errors.confirmation?.message}>
                        <PasswordInput {...register("confirmation")} autoComplete="new-password" />
                    </Field>
                )}

                {failure && <Alert>{failure}</Alert>}

                <div className="flex gap-2 pt-2">
                    <Button type="button" variant="secondary" onClick={onBack}>
                        Atrás
                    </Button>
                    <Button type="submit" className="flex-1" disabled={isSubmitting}>
                        {confirmed ? "Entrar" : "Crear cuenta"}
                    </Button>
                </div>
            </form>
        </Screen>
    );
}
