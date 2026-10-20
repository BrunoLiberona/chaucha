import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Button } from "./form";
import { useSession } from "../stores/session";

/**
 * What to expect after signing up. Supabase answers an email that already has an
 * account exactly like a new one, and then sends nothing, so the message must
 * hold true in both cases without revealing which one it is.
 */
export function ConfirmationPending(): JSX.Element {
    return (
        <>
            Si ese correo no tenía cuenta, te llegará un enlace para confirmarla. Si ya tenía una,
            no enviamos nada:{" "}
            <Link to="/entrar" className="font-medium underline underline-offset-2">
                inicia sesión
            </Link>{" "}
            o{" "}
            <Link to="/recuperar" className="font-medium underline underline-offset-2">
                recupera tu contraseña
            </Link>
            .
        </>
    );
}

/**
 * Sends the confirmation link again. After each send the button rests for a
 * minute, which is as often as Supabase emails the same account. The success
 * hedges like `ConfirmationPending`, since nothing goes to an email that is
 * already confirmed or has no account.
 */
export function ResendConfirmation({ email }: { email: string }): JSX.Element {
    const resendConfirmation = useSession((s) => s.resendConfirmation);
    const [busy, setBusy] = useState(false);
    const [rest, setRest] = useState(0);
    const [sent, setSent] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    // Count the rest down a second at a time.
    useEffect(() => {
        if (rest === 0) return undefined;
        const timer = setTimeout(() => {
            setRest(rest - 1);
        }, 1000);
        return () => {
            clearTimeout(timer);
        };
    }, [rest]);

    /** Asks for the link again and starts the rest. */
    async function resend(): Promise<void> {
        setBusy(true);
        setSent(false);
        setFailure(null);
        try {
            await resendConfirmation(email);
            setSent(true);
            setRest(60);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo reenviar el correo.");
        } finally {
            setBusy(false);
        }
    }

    let label = "Reenviar correo";
    if (busy) label = "Reenviando…";
    else if (rest > 0) label = `Reenviar en ${String(rest)} s`;

    return (
        <div className="space-y-3">
            <Button
                type="button"
                variant="secondary"
                disabled={busy || rest > 0}
                onClick={() => void resend()}
            >
                {label}
            </Button>
            {sent && (
                <Alert tone="success">
                    Listo. Si {email} espera su confirmación, te llegará un enlace nuevo.
                </Alert>
            )}
            {failure && <Alert>{failure}</Alert>}
        </div>
    );
}
