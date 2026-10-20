import { useEffect, useLayoutEffect, useRef } from "react";
import { NavigationType, useLocation, useNavigationType } from "react-router-dom";

/**
 * Where each screen opens: a new one at the top, and one the user goes back to
 * without having done anything, by a link carrying `BACK` or the browser's
 * back button, where it was left. Changing a list's filters stays on the same
 * screen and does not move it.
 */
export function ScrollKeeper(): null {
    const location = useLocation();
    const navigationType = useNavigationType();
    const visits = useRef<Visit[]>([]);

    // The browser's own restoration would fight this one; the position of the
    // screen on top is kept up to date as the user scrolls.
    useEffect(() => {
        window.history.scrollRestoration = "manual";

        /**
         * Notes where the screen on top is now.
         */
        function remember(): void {
            const current = visits.current.at(-1);
            if (current) current.scrollY = window.scrollY;
        }
        window.addEventListener("scroll", remember, { passive: true });
        return () => {
            window.removeEventListener("scroll", remember);
        };
    }, []);

    useLayoutEffect(() => {
        const stack = visits.current;
        const current = stack.at(-1);

        // Another search on the same screen is a filter changing, not a screen.
        if (current?.pathname === location.pathname) {
            current.key = location.key;
            return;
        }

        // Going back finds the visit it returns to: by its history entry with
        // the browser's button, by its screen with a "Volver" link.
        const state: unknown = location.state;
        const back =
            typeof state === "object" && state !== null && "back" in state && state.back === true;
        const index =
            navigationType === NavigationType.Pop
                ? stack.findLastIndex((visit) => visit.key === location.key)
                : back
                  ? stack.findLastIndex(
                        (visit, at) =>
                            at < stack.length - 1 && visit.pathname === location.pathname,
                    )
                  : -1;
        if (index >= 0) {
            stack.length = index + 1;
            const returned = stack[index];
            returned.key = location.key;
            window.scrollTo(0, returned.scrollY);
            return;
        }

        // Anything else is a new screen, which opens at the top. A replaced
        // entry takes the place of the one it replaces, as in the history.
        if (navigationType === NavigationType.Replace) stack.pop();
        stack.push({ key: location.key, pathname: location.pathname, scrollY: 0 });
        window.scrollTo(0, 0);
    }, [location, navigationType]);

    return null;
}

/** A screen visited in this tab, as its history entry holds it. */
interface Visit {
    key: string;
    pathname: string;
    scrollY: number;
}
