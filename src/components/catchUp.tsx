import type { JSX, ReactNode } from "react";
import { useEffect, useState } from "react";
import { Button } from "./form";
import { useSync } from "../stores/sync";

/**
 * RF12. While the app waits for what is new in the cloud (decision 154), the
 * screens behind cannot be touched, so nothing written on them lands on a row
 * about to change. A turn that ends at once never shows: the cover is clear at
 * first and says it is syncing only if the wait lasts, and after a while it
 * lets the user in anyway.
 */
export function CatchUpGate({ children }: { children: ReactNode }): JSX.Element {
    const catchingUp = useSync((s) => s.catchingUp);

    return (
        <>
            <div inert={catchingUp}>{children}</div>
            {catchingUp && <CatchUpCover />}
        </>
    );
}

/**
 * What covers the screens during the wait.
 */
function CatchUpCover(): JSX.Element {
    const stopWaiting = useSync((s) => s.stopWaiting);
    const [shown, setShown] = useState(false);
    const [slow, setSlow] = useState(false);

    // Quiet first, then the word, then the way out.
    useEffect(() => {
        const show = setTimeout(() => {
            setShown(true);
        }, 400);
        const skip = setTimeout(() => {
            setSlow(true);
        }, 3000);
        return () => {
            clearTimeout(show);
            clearTimeout(skip);
        };
    }, []);

    return (
        <div
            data-catch-up
            className={`fixed inset-0 z-50 flex items-center justify-center p-6 transition-colors ${
                shown ? "bg-canvas/85 backdrop-blur-sm" : "bg-transparent"
            }`}
        >
            {shown && (
                <div
                    role="status"
                    className="flex max-w-xs flex-col items-center gap-3 text-center"
                >
                    <span
                        aria-hidden="true"
                        className="size-8 animate-spin rounded-full border-3 border-line border-t-primary"
                    />
                    <p className="font-medium text-ink">Sincronizando…</p>
                    <p className="text-sm text-muted">
                        Trayendo lo último de la nube antes de seguir.
                    </p>
                    {slow && (
                        <Button type="button" size="sm" variant="secondary" onClick={stopWaiting}>
                            Seguir sin esperar
                        </Button>
                    )}
                </div>
            )}
        </div>
    );
}
