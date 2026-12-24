import type { JSX } from "react";
import { Link } from "react-router-dom";
import { Alert, Screen } from "../components/form";

/**
 * The Android app, for whoever gets the link (`/descargar`, decision 171). It
 * asks for no user, and the link is the same for every version: GitHub sends
 * it to the APK of the latest release.
 */
export default function Download(): JSX.Element {
    return (
        <Screen
            title="Chaucha para Android"
            subtitle="Tus finanzas en una app, con avisos en el teléfono. Es gratis."
        >
            <div className="space-y-5">
                <a
                    href="https://github.com/BrunoLiberona/chaucha/releases/latest/download/chaucha.apk"
                    className="block rounded-lg bg-primary px-4 py-2.5 text-center text-sm font-medium text-on-primary transition hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                >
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
                    En un iPhone o un computador,{" "}
                    <Link
                        to="/dashboard"
                        className="font-medium text-ink underline underline-offset-2"
                    >
                        usa Chaucha en el navegador
                    </Link>
                    .
                </p>
            </div>
        </Screen>
    );
}
