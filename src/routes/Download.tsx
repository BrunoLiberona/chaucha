import type { JSX } from "react";
import { Capacitor } from "@capacitor/core";
import { Alert, Screen } from "../components/form";
import { MoreLink } from "../components/ui";
import { DOWNLOAD_URL } from "../lib/platform";
import { buttonClass } from "../lib/styles";
import { useAppVersion } from "../stores/appVersion";

/**
 * The Android app (`/descargar`, decision 171): how to get it, for whoever
 * opens the link in a browser, with or without a user, and how to update it
 * for whoever opens it in the app.
 */
export default function Download(): JSX.Element {
    return Capacitor.isNativePlatform() ? <Update /> : <Install />;
}

/**
 * The first download, from a browser.
 */
function Install(): JSX.Element {
    return (
        <Screen
            title="Chaucha para Android"
            subtitle="Tus finanzas en una app, con avisos en el teléfono. Es gratis."
        >
            <div className="space-y-5">
                <a href={DOWNLOAD_URL} className={`w-full ${buttonClass()}`}>
                    Descargar la app
                </a>

                <ol className="list-decimal space-y-2 pl-5 text-sm text-ink-soft">
                    <li>Abre esta página en tu teléfono Android y descarga la app.</li>
                    <li>
                        Abre el archivo descargado. La primera vez, Android te pide permiso para
                        instalar apps desde el navegador: acéptalo.
                    </li>
                    <li>
                        Entra con tu cuenta. Para actualizarla, descárgala de nuevo e instálala
                        encima: no pierdes nada.
                    </li>
                </ol>

                <Alert tone="info">
                    ¿Tenías la app desde antes de esta página? Android no deja instalar esta encima.
                    Entra a Sincronización en la app antigua, revisa que no quede nada por subir,
                    desinstálala y luego instala esta. Sin una cuenta, lo que tengas en ella se
                    pierde al desinstalarla.
                </Alert>

                <p className="text-sm text-ink-soft">
                    En un iPhone o un computador, usa Chaucha en el navegador, en este mismo sitio.
                </p>

                <MoreLink to="/">Ir al inicio</MoreLink>
            </div>
        </Screen>
    );
}

/**
 * A newer version, from the app itself: which one it has, and whether there
 * is another to install over it.
 */
function Update(): JSX.Element {
    const installed = useAppVersion((s) => s.installed);
    const latest = useAppVersion((s) => s.latest);
    const upToDate = installed !== null && latest !== null && latest <= installed;

    return (
        <Screen
            title="Actualizar la app"
            subtitle={installed === null ? undefined : `Tienes la versión 1.${String(installed)}.`}
        >
            <div className="space-y-5">
                {upToDate ? (
                    <Alert tone="success">Ya tienes la última versión.</Alert>
                ) : (
                    <>
                        <p className="text-sm text-ink-soft">
                            {latest === null
                                ? "No pudimos ver si hay una más nueva. Puedes descargar la última igual."
                                : `Hay una nueva, la 1.${String(latest)}.`}
                        </p>
                        <a href={DOWNLOAD_URL} className={`w-full ${buttonClass()}`}>
                            Descargar la actualización
                        </a>
                        <p className="text-sm text-ink-soft">
                            Cuando termine la descarga, abre el archivo y elige Actualizar. Se
                            instala encima: tus datos se conservan.
                        </p>
                    </>
                )}

                <MoreLink to="/">Ir al inicio</MoreLink>
            </div>
        </Screen>
    );
}
