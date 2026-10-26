import "fake-indexeddb/auto";
import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";
import { db } from "../lib/db";
import { forgetSearches } from "../lib/listSearch";

/**
 * Runs before every test file.
 *
 * `fake-indexeddb/auto` installs an in-memory IndexedDB over the global object,
 * which is what lets Dexie run under Node without a browser. The jest-dom import
 * adds the DOM matchers (`toBeInTheDocument`, `toBeDisabled`, …) to `expect`.
 */

// jsdom lays nothing out, so it does not implement scrolling: the app moves
// the page on every navigation, which would only fill the output with notices.
window.scrollTo = (): void => undefined;

// Nor does it implement media queries: the device is in light mode unless a
// test says otherwise.
window.matchMedia = (query: string): MediaQueryList =>
    ({
        matches: false,
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
    }) as unknown as MediaQueryList;

afterEach(async () => {
    // Unmount whatever the test rendered, so a stale component cannot answer a
    // query in the next one.
    cleanup();
    forgetSearches();
    localStorage.clear();

    // The local replica is a module-level singleton shared by every test in the
    // file. Dropping and reopening it is what guarantees each test starts from
    // an empty device.
    await db.delete();
    await db.open();
});
