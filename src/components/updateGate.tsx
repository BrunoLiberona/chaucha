import type { JSX, ReactNode } from "react";
import { useEffect } from "react";
import { DOWNLOAD_URL } from "../lib/platform";
import { buttonClass } from "../lib/styles";
import { useAppVersion } from "../stores/appVersion";
import { useSync } from "../stores/sync";
import { Screen } from "./form";

/**
 * Keeps an Android app too old to work from being used until it is updated
 * (decision 172). It asks on opening and on every return to the app, which
 * may stay open for days. The sync loop runs outside the screens, so what was
 * left to upload keeps going up meanwhile.
 */
export function UpdateGate({ children }: { children: ReactNode }): JSX.Element {
    const outdated = useAppVersion((s) => s.outdated);
    const installed = useAppVersion((s) => s.installed);
    const check = useAppVersion((s) => s.check);
    const pending = useSync((s) => s.pending);

    useEffect(() => {
        void check();
        const onVisibility = (): void => {
            if (document.visibilityState === "visible") void check();
        };
        document.addEventListener("visibilitychange", onVisibility);
        return () => {
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, [check]);

    if (!outdated) return <>{children}</>;
    return (
        <Screen
            title="Actualiza Chaucha para seguir"
            subtitle={`Tienes la versión 1.${String(installed)}, que ya no es compatible. Instala la nueva encima: tus datos se conservan.`}
        >
            <div className="space-y-5">
                <a href={DOWNLOAD_URL} className={`w-full ${buttonClass()}`}>
                    Descargar la actualización
                </a>
                <p className="text-sm text-ink-soft">
                    Cuando termine la descarga, abre el archivo y elige Actualizar.
                </p>
                {pending > 0 && (
                    <p className="text-sm text-muted">
                        {pending === 1
                            ? "Queda 1 cambio por subir a la nube. Sube solo si hay conexión, y se conserva al actualizar."
                            : `Quedan ${String(pending)} cambios por subir a la nube. Suben solos si hay conexión, y se conservan al actualizar.`}
                    </p>
                )}
            </div>
        </Screen>
    );
}
