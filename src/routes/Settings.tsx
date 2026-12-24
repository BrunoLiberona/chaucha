import type { JSX } from "react";
import { Capacitor } from "@capacitor/core";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useNavigate } from "react-router-dom";
import { ConfirmationPending, ResendConfirmation } from "../components/account";
import { MoreLink, PageHeader, Segmented } from "../components/ui";
import { Alert, Button, Card, Field, Input, PasswordInput, Select } from "../components/form";
import { COMMON_CURRENCIES, listTimezones } from "../lib/currencies";
import {
    credentialsSchema,
    newPasswordSchema,
    profileSchema,
    type CredentialsValues,
    type NewPasswordValues,
    type ProfileValues,
} from "../lib/schemas";
import { chooseTheme, readTheme, type ThemeChoice } from "../lib/theme";
import { useAppVersion } from "../stores/appVersion";
import { useSession, type Unsent } from "../stores/session";
import type { User } from "../types";

/**
 * Settings: preferences, account creation from local mode, and sign-out.
 */
export default function Settings(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const isSignedIn = useSession((s) => s.isSignedIn);
    const cloudAvailable = useSession((s) => s.cloudAvailable);
    const installed = useAppVersion((s) => s.installed);

    if (!user) return null;

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader title="Ajustes" />

                <PreferencesCard user={user} />

                <AppearanceCard />

                {!isSignedIn && cloudAvailable && !user.uid && <CreateAccountCard />}

                {/* The device belongs to an account, but its session expired or was
                    closed elsewhere: creating another account would be the wrong offer. */}
                {!isSignedIn && user.uid && (
                    <Card title="Cuenta">
                        <p className="text-sm text-ink-soft">
                            Tu sesión se cerró.{" "}
                            <Link
                                to="/entrar"
                                className="font-medium text-ink underline underline-offset-2"
                            >
                                Inicia sesión
                            </Link>{" "}
                            para volver a sincronizar con tu cuenta.
                        </p>
                    </Card>
                )}

                {isSignedIn && <SignOutCard email={user.email ?? null} />}

                {isSignedIn && <ChangePasswordCard />}

                {Capacitor.isNativePlatform() ? (
                    <Card
                        title="Versión de la app"
                        description={installed === null ? undefined : `1.${String(installed)}`}
                    >
                        <MoreLink to="/descargar">Actualizar la app</MoreLink>
                    </Card>
                ) : (
                    <Card
                        title="App para Android"
                        description="La misma Chaucha, con avisos en el teléfono."
                    >
                        <MoreLink to="/descargar">Descargar la app</MoreLink>
                    </Card>
                )}
            </div>
        </div>
    );
}

/**
 * Signing out. What has not gone up would be lost with the replica, so when
 * something is left the card says what, and the user waits for the
 * connection or signs out anyway (decision 66).
 */
function SignOutCard({ email }: { email: string | null }): JSX.Element {
    const navigate = useNavigate();
    const logOut = useSession((s) => s.logOut);
    const [unsent, setUnsent] = useState<Unsent | null>(null);
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /** Signs out, or shows what would be lost. */
    async function signOut(force: boolean): Promise<void> {
        setBusy(true);
        setFailure(null);
        try {
            const left = await logOut(force);
            if (!left) {
                await navigate("/bienvenida", { replace: true });
                return;
            }
            setUnsent(left);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo cerrar la sesión.");
        } finally {
            setBusy(false);
        }
    }

    return (
        <Card title="Cuenta" description={`Sesión iniciada como ${email ?? "tu cuenta"}.`}>
            {!unsent && (
                <Button variant="secondary" disabled={busy} onClick={() => void signOut(false)}>
                    Cerrar sesión
                </Button>
            )}

            {unsent && (
                <div className="rounded-lg border border-danger-line bg-danger-soft p-3 text-sm text-danger">
                    {unsent.pending > 0 && (
                        <p>
                            {unsent.pending === 1
                                ? "Queda 1 cambio sin subir"
                                : `Quedan ${String(unsent.pending)} cambios sin subir`}
                            : la nube no responde.
                        </p>
                    )}
                    {unsent.refused > 0 && (
                        <p>
                            {unsent.refused === 1
                                ? "1 cambio fue rechazado por la nube y no puede subir."
                                : `${String(unsent.refused)} cambios fueron rechazados por la nube y no pueden subir.`}
                        </p>
                    )}
                    <p className="mt-1">Si cierras sesión ahora, se pierden.</p>
                    <div className="mt-3 flex flex-wrap gap-2">
                        <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={() => void signOut(false)}
                        >
                            {busy ? "Intentando…" : "Esperar"}
                        </Button>
                        <Button disabled={busy} onClick={() => void signOut(true)}>
                            Cerrar igual
                        </Button>
                    </div>
                </div>
            )}

            {failure && <Alert>{failure}</Alert>}
        </Card>
    );
}

/**
 * Form for name, base currency and time zone.
 */
function PreferencesCard({ user }: { user: User }): JSX.Element {
    const savePreferences = useSession((s) => s.savePreferences);
    const [saved, setSaved] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const timezones = listTimezones();

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting, isDirty },
        reset,
    } = useForm<ProfileValues>({
        resolver: zodResolver(profileSchema),
        defaultValues: {
            name: user.name,
            baseCurrency: user.baseCurrency,
            timezone: user.timezone,
        },
    });

    /**
     * Saves preferences on the device and uploads them when an account backs it.
     */
    async function onSubmit(values: ProfileValues): Promise<void> {
        setFailure(null);
        setSaved(false);
        try {
            await savePreferences(values);
            reset(values);
            setSaved(true);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
    }

    return (
        <Card title="Preferencias">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Nombre" error={errors.name?.message}>
                    <Input {...register("name")} />
                </Field>

                <Field
                    label="Moneda base"
                    error={errors.baseCurrency?.message}
                    hint="Cambiarla no convierte lo ya registrado: los montos en moneda base quedan congelados al registrar."
                >
                    <Select {...register("baseCurrency")}>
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
                    <Select {...register("timezone")}>
                        {timezones.map((tz) => (
                            <option key={tz} value={tz}>
                                {tz}
                            </option>
                        ))}
                    </Select>
                </Field>

                {failure && <Alert>{failure}</Alert>}
                {saved && <Alert tone="success">Preferencias guardadas.</Alert>}

                <Button type="submit" disabled={isSubmitting || !isDirty}>
                    {isSubmitting ? "Guardando…" : "Guardar"}
                </Button>
            </form>
        </Card>
    );
}

/**
 * Light or dark on this device, or whatever the device itself uses, which is
 * where it starts (decision 123). It applies on choosing, with nothing to save.
 */
function AppearanceCard(): JSX.Element {
    const [theme, setTheme] = useState<ThemeChoice>(readTheme);

    return (
        <Card
            title="Apariencia"
            description="Solo en este dispositivo. Automático sigue el modo del equipo."
        >
            <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-ink-soft">Modo</legend>
                <Segmented
                    options={[
                        ["system", "Automático"],
                        ["light", "Claro"],
                        ["dark", "Oscuro"],
                    ]}
                    selected={theme}
                    input={{
                        name: "theme",
                        onChange: (event) => {
                            const choice = event.target.value as ThemeChoice;
                            chooseTheme(choice);
                            setTheme(choice);
                        },
                    }}
                />
            </fieldset>
        </Card>
    );
}

/** RF1: a local-mode user can create an account later on. */
function CreateAccountCard(): JSX.Element {
    const createAccount = useSession((s) => s.createAccountForCurrentUser);
    const pending = useSession((s) => s.pendingSignUp);
    const abandonSignUp = useSession((s) => s.abandonSignUp);
    const [failure, setFailure] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<CredentialsValues>({
        resolver: zodResolver(credentialsSchema(true)),
        defaultValues: { email: "", password: "", confirmation: "" },
    });

    /**
     * Creates the account while keeping the data already on this device.
     */
    async function onSubmit(values: CredentialsValues): Promise<void> {
        setFailure(null);
        try {
            await createAccount(values.email, values.password);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo crear la cuenta");
        }
    }

    // Remembered across reloads, so the link can be asked for again until it is used.
    if (pending) {
        return (
            <Card title="Crear una cuenta">
                <div className="space-y-4">
                    <Alert tone="info">
                        <ConfirmationPending /> Tus datos de este dispositivo se subirán la primera
                        vez que inicies sesión.
                    </Alert>
                    <p className="text-sm text-ink-soft">
                        Esperando la confirmación de{" "}
                        <span className="font-medium text-ink">{pending.email}</span>.
                    </p>
                    <ResendConfirmation email={pending.email} />
                    <Button type="button" variant="ghost" onClick={abandonSignUp}>
                        Usar otro correo
                    </Button>
                </div>
            </Card>
        );
    }

    return (
        <Card
            title="Crear una cuenta"
            description="Tus datos de este dispositivo se conservan y pasan a sincronizarse."
        >
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field label="Correo" error={errors.email?.message}>
                    <Input {...register("email")} type="email" autoComplete="email" />
                </Field>
                <Field
                    label="Contraseña"
                    error={errors.password?.message}
                    hint="Mínimo 8 caracteres, con mayúscula, minúscula y número."
                >
                    <PasswordInput {...register("password")} autoComplete="new-password" />
                </Field>
                <Field label="Repite la contraseña" error={errors.confirmation?.message}>
                    <PasswordInput {...register("confirmation")} autoComplete="new-password" />
                </Field>

                {failure && <Alert>{failure}</Alert>}

                <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting ? "Creando…" : "Crear cuenta"}
                </Button>
            </form>

            <p className="mt-4 text-sm text-ink-soft">
                ¿Ya tienes una cuenta?{" "}
                <Link to="/entrar" className="font-medium text-ink underline underline-offset-2">
                    Inicia sesión
                </Link>
                , teniendo en cuenta que los datos de este dispositivo se reemplazarán por los de
                esa cuenta.
            </p>
        </Card>
    );
}

/** RF1: a signed-in user can replace their password. */
function ChangePasswordCard(): JSX.Element {
    const changePassword = useSession((s) => s.changePassword);
    const [failure, setFailure] = useState<string | null>(null);
    const [changed, setChanged] = useState(false);

    const {
        register,
        handleSubmit,
        reset,
        formState: { errors, isSubmitting },
    } = useForm<NewPasswordValues>({
        resolver: zodResolver(newPasswordSchema),
        defaultValues: { password: "", confirmation: "" },
    });

    /**
     * Replaces the password and clears the field, so it does not linger on screen.
     */
    async function onSubmit(values: NewPasswordValues): Promise<void> {
        setFailure(null);
        setChanged(false);
        try {
            await changePassword(values.password);
            reset();
            setChanged(true);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo cambiar la contraseña");
        }
    }

    return (
        <Card title="Contraseña" description="Cambia la contraseña con la que entras a tu cuenta.">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <Field
                    label="Contraseña nueva"
                    error={errors.password?.message}
                    hint="Mínimo 8 caracteres, con mayúscula, minúscula y número."
                >
                    <PasswordInput {...register("password")} autoComplete="new-password" />
                </Field>
                <Field label="Repite la contraseña nueva" error={errors.confirmation?.message}>
                    <PasswordInput {...register("confirmation")} autoComplete="new-password" />
                </Field>

                {failure && <Alert>{failure}</Alert>}
                {changed && <Alert tone="success">Contraseña actualizada.</Alert>}

                <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting ? "Cambiando…" : "Cambiar contraseña"}
                </Button>
            </form>
        </Card>
    );
}
