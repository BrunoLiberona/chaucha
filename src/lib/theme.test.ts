import { afterEach, describe, expect, it, vi } from "vitest";
import { applyTheme, chooseTheme, followSystemTheme, readTheme } from "./theme";

/**
 * Light or dark per device (decision 123): the device decides until the user
 * does, and what the user decides outlasts a reload.
 */

/**
 * A device in `dark` mode or not, whose switch the test can flip.
 */
function deviceIn(dark: boolean): { flip: (to: boolean) => void } {
    const listeners: (() => void)[] = [];
    const query = {
        matches: dark,
        addEventListener: (_: string, listener: () => void) => listeners.push(listener),
        removeEventListener: () => undefined,
    };
    vi.spyOn(window, "matchMedia").mockReturnValue(query as unknown as MediaQueryList);
    return {
        flip: (to) => {
            query.matches = to;
            listeners.forEach((listener) => {
                listener();
            });
        },
    };
}

afterEach(() => {
    vi.restoreAllMocks();
    delete document.documentElement.dataset.theme;
});

describe("the theme", () => {
    it("follows the device until the user chooses", () => {
        deviceIn(true);

        applyTheme();

        expect(readTheme()).toBe("system");
        expect(document.documentElement.dataset.theme).toBe("dark");
    });

    it("keeps the user's choice over the device's, also after a reload", () => {
        deviceIn(true);

        chooseTheme("light");
        expect(document.documentElement.dataset.theme).toBe("light");

        // A reload reads it back from the device.
        delete document.documentElement.dataset.theme;
        applyTheme();
        expect(document.documentElement.dataset.theme).toBe("light");
    });

    it("goes back to the device when the user hands the choice back", () => {
        deviceIn(false);
        chooseTheme("dark");

        chooseTheme("system");

        expect(readTheme()).toBe("system");
        expect(document.documentElement.dataset.theme).toBe("light");
    });

    it("switches with the device while the app is open, unless the user fixed one", () => {
        const device = deviceIn(false);
        followSystemTheme();
        applyTheme();

        device.flip(true);
        expect(document.documentElement.dataset.theme).toBe("dark");

        chooseTheme("light");
        device.flip(true);
        expect(document.documentElement.dataset.theme).toBe("light");
    });
});
