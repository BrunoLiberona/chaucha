import type { JSX } from "react";
import { useState } from "react";
import { Capacitor } from "@capacitor/core";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useNavigate } from "react-router-dom";
import { Alert, Button, Field, Input, PasswordInput, Screen, Select } from "../components/form";
import { isSaving } from "../lib/submit";
import {
    COMMON_CURRENCIES,
    detectCurrency,
    detectTimezone,
    listTimezones,
} from "../lib/currencies";
import { onboardingSchema, type OnboardingValues } from "../lib/schemas";
import { useSession } from "../stores/session";

type Mode = "choose" | "local" | "account";

/**
 * RF1: on first entry the user is asked whether to create an account, and on
 * either path a name, base currency and time zone are requested before letting
 * them in.
 */
export default function Onboarding(): JSX.Element {
    const [mode, setMode] = useState<Mode>("choose");
    const cloudAvailable = useSession((s) => s.cloudAvailable);
    const confirmedElsewhere = useSession((s) => s.confirmedElsewhere);
    const dismissConfirmedElsewhere = useSession((s) => s.dismissConfirmedElsewhere);

    // A confirmation link opened in another browser than the one that signed
    // up, such as the mail app's: the account is fine, but its user is still
    // only over there (decision 81).
    if (confirmedElsewhere) {
        return (
            <Screen
                title="Tu cuenta quedó confirmada"
                subtitle="Vuelve a la aplicación donde te registraste y entra ahí con tu contraseña. Después podrás iniciar sesión también aquí."
            >
                <Button type="button" className="w-full" onClick={dismissConfirmedElsewhere}>
                    Entendido
                </Button>
            </Screen>
        );
    }

    if (mode === "choose") {
        return (
            <Screen
                title="Te damos la bienvenida"
                subtitle="Elige cómo quieres usar la aplicación. Puedes cambiar de opinión después."
            >
                <div className="space-y-3">
                    <ModeCard
                        title="Crear una cuenta"
                        description="Tus datos se sincronizan entre todos tus dispositivos."
                        disabled={!cloudAvailable}
                        disabledReason="Falta configurar las credenciales de Supabase en .env"
                        onClick={() => {
                            setMode("account");
                        }}
                    />
                    <ModeCard
                        title="Usar sin cuenta"
                        description="Todo se guarda solo en este dispositivo. Puedes crear una cuenta más adelante y llevarte tus datos."
                        onClick={() => {
                            setMode("local");
                        }}
                    />
                </div>

                {cloudAvailable && (
                    <p className="mt-6 text-center text-sm text-ink-soft">
                        ¿Ya tienes una cuenta?{" "}
                        <Link
                            to="/entrar"
                            className="font-medium text-ink underline underline-offset-2"
                        >
                            Inicia sesión
                        </Link>
                    </p>
                )}

                {!Capacitor.isNativePlatform() && (
                    <p className="mt-3 text-center text-sm text-ink-soft">
                        ¿Usas Android?{" "}
                        <Link
                            to="/descargar"
                            className="font-medium text-ink underline underline-offset-2"
                        >
                            Descarga la app
                        </Link>
                    </p>
                )}
            </Screen>
        );
    }

    return (
        <ProfileForm
            mode={mode}
            onBack={() => {
                setMode("choose");
            }}
        />
    );
}

/**
 * Selectable card for each of the two ways to start.
 */
function ModeCard({
    title,
    description,
    onClick,
    disabled,
    disabledReason,
}: {
    title: string;
    description: string;
    onClick: () => void;
    disabled?: boolean;
    disabledReason?: string;
}): JSX.Element {
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            className="w-full rounded-xl border border-line p-4 text-left transition hover:border-line-strong hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-line disabled:hover:bg-surface"
        >
            <span className="block font-medium text-ink">{title}</span>
            <span className="mt-1 block text-sm text-ink-soft">
                {disabled && disabledReason ? disabledReason : description}
            </span>
        </button>
    );
}

/**
 * Second step: name and preferences, plus credentials when creating an account.
 */
function ProfileForm({
    mode,
    onBack,
}: {
    mode: "local" | "account";
    onBack: () => void;
}): JSX.Element {
    const navigate = useNavigate();
    const startLocal = useSession((s) => s.startLocal);
    const register = useSession((s) => s.register);
    const [failure, setFailure] = useState<string | null>(null);

    const timezones = listTimezones();
    const wantsAccount = mode === "account";

    const {
        register: field,
        handleSubmit,
        formState: { errors, isSubmitting, isSubmitSuccessful },
    } = useForm<OnboardingValues>({
        // In local mode there are no credentials to validate, and
        // `shouldUnregister` keeps unmounted fields out of the values.
        resolver: zodResolver(onboardingSchema(wantsAccount)),
        defaultValues: {
            name: "",
            baseCurrency: detectCurrency(),
            timezone: detectTimezone(),
            email: "",
            password: "",
            confirmation: "",
        },
        shouldUnregister: true,
    });
    const busy = isSaving(isSubmitting, isSubmitSuccessful, failure);

    /**
     * Registers the user through the chosen path and enters the application.
     */
    async function onSubmit(values: OnboardingValues): Promise<void> {
        setFailure(null);
        try {
            const profile = {
                name: values.name,
                baseCurrency: values.baseCurrency,
                timezone: values.timezone,
            };
            if (wantsAccount) {
                const { email, password } = values;
                if (!email || !password) {
                    setFailure("Faltan el correo y la contraseña.");
                    return;
                }
                await register(profile, email, password);
            } else {
                await startLocal(profile);
            }

            // Pending its confirmation, the guards take an account on to wait for it.
            await navigate("/dashboard", { replace: true });
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo completar el registro");
        }
    }

    return (
        <Screen
            title={wantsAccount ? "Crea tu cuenta" : "Cuéntanos de ti"}
            subtitle="La moneda base y la zona horaria se usan para todos los cálculos de presupuesto."
        >
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Nombre" error={errors.name?.message}>
                    <Input {...field("name")} autoFocus placeholder="Tu nombre" />
                </Field>

                <Field
                    label="Moneda base"
                    error={errors.baseCurrency?.message}
                    hint="Los presupuestos y totales se expresan siempre en esta moneda."
                >
                    <Select {...field("baseCurrency")}>
                        {COMMON_CURRENCIES.map((currency) => (
                            <option key={currency.code} value={currency.code}>
                                {currency.code} — {currency.label}
                            </option>
                        ))}
                    </Select>
                </Field>

                <Field
                    label="Zona horaria"
                    error={errors.timezone?.message}
                    hint="Determina a qué mes pertenece cada transacción."
                >
                    <Select {...field("timezone")}>
                        {timezones.map((tz) => (
                            <option key={tz} value={tz}>
                                {tz}
                            </option>
                        ))}
                    </Select>
                </Field>

                {wantsAccount && (
                    <>
                        <Field label="Correo" error={errors.email?.message}>
                            <Input
                                {...field("email")}
                                type="email"
                                autoComplete="email"
                                placeholder="tu@correo.com"
                            />
                        </Field>
                        <Field
                            label="Contraseña"
                            error={errors.password?.message}
                            hint="Mínimo 8 caracteres, con mayúscula, minúscula y número."
                        >
                            <PasswordInput {...field("password")} autoComplete="new-password" />
                        </Field>
                        <Field label="Repite la contraseña" error={errors.confirmation?.message}>
                            <PasswordInput {...field("confirmation")} autoComplete="new-password" />
                        </Field>
                    </>
                )}

                {failure && <Alert>{failure}</Alert>}

                <div className="flex gap-2 pt-2">
                    <Button type="button" variant="secondary" onClick={onBack}>
                        Atrás
                    </Button>
                    <Button type="submit" className="flex-1" disabled={busy}>
                        {busy ? "Un momento…" : "Empezar"}
                    </Button>
                </div>
            </form>
        </Screen>
    );
}
