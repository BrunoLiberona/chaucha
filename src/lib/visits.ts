import { useSyncExternalStore } from "react";
import { useNavigate } from "react-router-dom";
import { BACK } from "./scroll";

/** A screen visited in this tab, as its history entry holds it. */
export interface Visit {
    key: string;
    pathname: string;
    /** Its path with the search it last showed. */
    url: string;
    /** Its place in the browser's history, null where there is none, as in tests. */
    index: number | null;
    scrollY: number;
}

/**
 * The screens that led to the one on top, in this tab. `ScrollKeeper` keeps
 * it as the user moves; it is empty after reloading the page.
 */
let VISITS: readonly Visit[] = [];

/** Whoever shows where the user came from. */
const LISTENERS = new Set<() => void>();

/**
 * The screens that led to the one on top, which goes last.
 */
export function visits(): readonly Visit[] {
    return VISITS;
}

/**
 * Replaces the screens that led to the one on top.
 */
export function setVisits(next: readonly Visit[]): void {
    VISITS = next;
    for (const listener of LISTENERS) listener();
}

/**
 * Where the screen on top was opened from, or null when it was opened
 * directly, by a link from outside or after a reload.
 */
export function useOrigin(): string | null {
    return useSyncExternalStore(subscribe, () => origin()?.url ?? null);
}

/**
 * Registers whoever shows where the user came from.
 */
function subscribe(listener: () => void): () => void {
    LISTENERS.add(listener);
    return () => {
        LISTENERS.delete(listener);
    };
}

/**
 * The visit under the one on top. Inside the app, the screens to enter it do
 * not count: they would only send the user forward again.
 */
export function origin(): Visit | null {
    const entrances = ["/bienvenida", "/confirmar", "/entrar", "/recuperar", "/conectar"];
    const current = VISITS.at(-1);
    const previous = VISITS.at(-2);
    if (!current || !previous) return null;
    if (entrances.includes(previous.pathname) && !entrances.includes(current.pathname)) return null;
    return previous;
}

/**
 * How many entries of the browser's history separate the screen on top from
 * its origin, as `navigate` takes it, or null when it is not known.
 */
export function stepsBack(): number | null {
    const from = origin()?.index ?? null;
    const at = VISITS.at(-1)?.index ?? null;
    return from === null || at === null || from >= at ? null : from - at;
}

/** The ways out of a form once it did its work (decision 168). */
export interface Leave {
    /**
     * Back to the screen it was opened from, or to `fallback` when there is
     * none.
     */
    back: (fallback: string) => Promise<void>;
    /** To `url`, which takes the form's place in the history. */
    to: (url: string) => Promise<void>;
}

/**
 * How a form is left after saving or deleting. Neither way leaves it in the
 * history, where the phone's back button would open it again. The screen gone
 * back to opens at the top, because what it shows may have changed.
 */
export function useLeave(): Leave {
    const navigate = useNavigate();

    return {
        back: async (fallback) => {
            const from = origin();
            const steps = stepsBack();
            if (from) from.scrollY = 0;
            if (steps !== null) await navigate(steps);
            else await navigate(from?.url ?? fallback, { replace: true, state: from && BACK });
        },
        to: async (url) => {
            await navigate(url, { replace: true });
        },
    };
}
