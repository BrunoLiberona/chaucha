import { useEffect, useLayoutEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";

/**
 * The last search each filtered list showed in this tab, by its path, so
 * going back to it after an operation keeps the filters the user had.
 */
const REMEMBERED = new Map<string, string>();

/**
 * Remembers the search a list shows while it shows it.
 */
export function useRememberSearch(path: string, search: URLSearchParams): void {
    const text = search.toString();
    useEffect(() => {
        REMEMBERED.set(path, text);
    }, [path, text]);
}

/**
 * The page's search, and a way to replace it that builds on the last one
 * written rather than on the one rendered. The router commits a navigation in
 * a transition, so until it does the page still renders the previous search:
 * a change built from it, like a keystroke right after clearing the filters,
 * would bring back what was just cleared. It replaces the entry, so typing
 * does not pile up history.
 */
export function useFilterSearch(): [
    URLSearchParams,
    (update: (current: URLSearchParams) => URLSearchParams) => void,
] {
    const [search, setSearch] = useSearchParams();
    const latest = useRef(search);

    // A navigation from elsewhere, or this one committed, is the latest now.
    useLayoutEffect(() => {
        latest.current = search;
    }, [search]);

    /**
     * Writes what `update` makes of the latest search.
     */
    function replace(update: (current: URLSearchParams) => URLSearchParams): void {
        const next = update(new URLSearchParams(latest.current));
        latest.current = next;
        setSearch(next, { replace: true });
    }

    return [search, replace];
}

/**
 * The search a list last showed, empty when it has not been open in this tab.
 */
export function rememberedSearch(path: string): URLSearchParams {
    return new URLSearchParams(REMEMBERED.get(path) ?? "");
}

/**
 * Where to go back to a list: its path with the search it last showed.
 */
export function backTo(path: string, search = rememberedSearch(path)): string {
    const text = search.toString();
    return text === "" ? path : `${path}?${text}`;
}

/**
 * Forgets every list's search, as if the tab had just opened.
 */
export function forgetSearches(): void {
    REMEMBERED.clear();
}
