import { useEffect } from "react";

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
