import type { JSX } from "react";
import { Link } from "react-router-dom";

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
