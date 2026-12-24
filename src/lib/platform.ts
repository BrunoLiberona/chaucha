import { Capacitor } from "@capacitor/core";

/**
 * The APK of the latest release (decision 171): the file is always named the
 * same, so the address does not change with the version.
 */
export const DOWNLOAD_URL =
    "https://github.com/BrunoLiberona/chaucha/releases/latest/download/chaucha.apk";

/**
 * Where the App lives for someone opening a link it hands out: an invitation
 * or the return of an email. On the web that is the page itself; inside the
 * Android app the page is served from `https://localhost`, which leads nowhere
 * outside the device, so links point to the deployed site instead.
 */
export function publicOrigin(): string {
    if (!Capacitor.isNativePlatform()) return window.location.origin;
    return import.meta.env.VITE_PUBLIC_URL ?? "https://chaucha.vercel.app";
}
