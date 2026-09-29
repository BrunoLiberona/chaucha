import type { JSX } from "react";
import { Link } from "react-router-dom";
import { useSession } from "../stores/session";

/**
 * Main screen. Today it only confirms who you are and which mode you are in;
 * the monthly summary arrives with RF6.
 */
export default function Dashboard(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const isSignedIn = useSession((s) => s.isSignedIn);

    if (!user) return null;

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <div>
                        <h1 className="text-xl font-semibold text-slate-900">Hola, {user.name}</h1>
                        <p className="text-sm text-slate-600">
                            {isSignedIn
                                ? "Sincronizando con tu cuenta"
                                : "Modo local — solo en este dispositivo"}
                        </p>
                    </div>
                    <nav className="flex gap-1">
                        <Link
                            to="/movimientos"
                            className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                        >
                            Movimientos
                        </Link>
                        <Link
                            to="/cuentas"
                            className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                        >
                            Cuentas
                        </Link>
                        <Link
                            to="/categorias"
                            className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                        >
                            Categorías
                        </Link>
                        <Link
                            to="/ajustes"
                            className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                        >
                            Ajustes
                        </Link>
                    </nav>
                </header>

                <section className="rounded-2xl bg-white p-6 shadow-sm">
                    <p className="text-sm text-slate-600">
                        Moneda base <strong className="text-slate-900">{user.baseCurrency}</strong>{" "}
                        · Zona horaria <strong className="text-slate-900">{user.timezone}</strong>
                    </p>
                    <p className="mt-4 text-sm text-slate-500">
                        El resumen del mes llega con RF6. Por ahora puedes registrar tus{" "}
                        <Link
                            to="/movimientos"
                            className="font-medium underline underline-offset-2"
                        >
                            movimientos
                        </Link>
                        , tus{" "}
                        <Link to="/cuentas" className="font-medium underline underline-offset-2">
                            cuentas bancarias
                        </Link>{" "}
                        y ordenar tus{" "}
                        <Link to="/categorias" className="font-medium underline underline-offset-2">
                            categorías y presupuestos
                        </Link>
                        .
                    </p>
                </section>
            </div>
        </div>
    );
}
