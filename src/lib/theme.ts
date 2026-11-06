import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";

/**
 * Light or dark (decision 123). By default the app follows the device, and
 * the user can fix either one in Settings. The choice belongs to the device,
 * not to the account: a phone in dark mode and a computer in light is a
 * reasonable mix. It lives next to the other device-only preferences in
 * `localStorage`, and the colors switch through `data-theme` on `<html>`,
 * which `src/index.css` reads. `index.html` sets it once before the first
 * paint, so the page never flashes the other theme.
 */
export type ThemeChoice = "system" | "light" | "dark";

const KEY = "theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

/**
 * What the user chose on this device; the device's own setting when nothing
 * is stored or the storage cannot be read.
 */
export function readTheme(): ThemeChoice {
    try {
        const stored = localStorage.getItem(KEY);
        return stored === "light" || stored === "dark" ? stored : "system";
    } catch {
        return "system";
    }
}

/**
 * Keeps the user's choice on the device and shows it at once.
 */
export function chooseTheme(choice: ThemeChoice): void {
    try {
        if (choice === "system") localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, choice);
    } catch {
        // Without storage the choice still holds until the page reloads.
    }
    applyTheme(choice);
}

/**
 * Paints the page in the theme `choice` resolves to, and gives the browser's
 * bar the page's own background. In the Android app, which draws behind the
 * system bars, their icons turn dark on the light theme and light on the dark.
 */
export function applyTheme(choice: ThemeChoice = readTheme()): void {
    const dark = choice === "dark" || (choice === "system" && matchMedia(DARK_QUERY).matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";

    const canvas = getComputedStyle(document.documentElement)
        .getPropertyValue("--color-canvas")
        .trim();
    if (canvas) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", canvas);

    if (Capacitor.isNativePlatform()) {
        void SystemBars.setStyle({
            style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
        }).catch(() => undefined);
    }
}

/**
 * Follows the device when it switches between light and dark, as long as the
 * user left the choice to it. Returns what stops following.
 */
export function followSystemTheme(): () => void {
    const query = matchMedia(DARK_QUERY);
    const follow = (): void => {
        if (readTheme() === "system") applyTheme("system");
    };
    query.addEventListener("change", follow);
    return () => {
        query.removeEventListener("change", follow);
    };
}
