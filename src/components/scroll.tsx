import { useEffect, useLayoutEffect } from "react";
import { NavigationType, useLocation, useNavigationType } from "react-router-dom";
import { setVisits, visits } from "../lib/visits";

/**
 * Where each screen opens: a new one at the top, and one the user goes back to
 * without having done anything, by a link carrying `BACK` or the browser's
 * back button, where it was left. Changing a list's filters stays on the same
 * screen and does not move it. The visits it keeps are also where "Volver"
 * and the forms go back to (`src/lib/visits.ts`).
 */
export function ScrollKeeper(): null {
    const location = useLocation();
    const navigationType = useNavigationType();

    // The browser's own restoration would fight this one; the position of the
    // screen on top is kept up to date as the user scrolls.
    useEffect(() => {
        window.history.scrollRestoration = "manual";

        /**
         * Notes where the screen on top is now.
         */
        function remember(): void {
            const current = visits().at(-1);
            if (current) current.scrollY = window.scrollY;
        }
        window.addEventListener("scroll", remember, { passive: true });
        return () => {
            window.removeEventListener("scroll", remember);
            setVisits([]);
        };
    }, []);

    useLayoutEffect(() => {
        const stack = [...visits()];
        const current = stack.at(-1);

        // The router numbers the entries of the browser's history.
        const entry: unknown = window.history.state;
        const index =
            typeof entry === "object" &&
            entry !== null &&
            "idx" in entry &&
            typeof entry.idx === "number"
                ? entry.idx
                : null;
        const here = {
            key: location.key,
            pathname: location.pathname,
            url: `${location.pathname}${location.search}${location.hash}`,
            index,
        };

        // Another search on the same screen is a filter changing, not a screen.
        if (current?.pathname === location.pathname) {
            stack[stack.length - 1] = { ...current, ...here };
            setVisits(stack);
            return;
        }

        // Going back finds the visit it returns to: by its history entry with
        // the browser's button, by its screen with a "Volver" link.
        const state: unknown = location.state;
        const back =
            typeof state === "object" && state !== null && "back" in state && state.back === true;
        const returned =
            navigationType === NavigationType.Pop
                ? stack.findLastIndex((visit) => visit.key === location.key)
                : back
                  ? stack.findLastIndex(
                        (visit, at) =>
                            at < stack.length - 1 && visit.pathname === location.pathname,
                    )
                  : -1;
        if (returned >= 0) {
            const { scrollY } = stack[returned];
            setVisits([...stack.slice(0, returned), { ...here, scrollY }]);
            window.scrollTo(0, scrollY);
            return;
        }

        // Anything else is a new screen, which opens at the top. A replaced
        // entry takes the place of the one it replaces, as in the history, and
        // one reached with the browser's buttons only has the earlier ones below.
        if (navigationType === NavigationType.Replace) stack.pop();
        const below =
            navigationType === NavigationType.Pop && index !== null
                ? stack.filter((visit) => visit.index === null || visit.index < index)
                : stack;
        setVisits([...below, { ...here, scrollY: 0 }]);
        window.scrollTo(0, 0);
    }, [location, navigationType]);

    return null;
}
