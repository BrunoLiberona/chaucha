import { Capacitor } from "@capacitor/core";
import { Share } from "@capacitor/share";

/**
 * Hands a message to the system's share sheet (decision 159), so the user
 * picks where it goes: WhatsApp, Telegram, an email. The Android app's
 * WebView has no Web Share, so there it goes through the native plugin; a
 * browser without it copies the message instead. Says which happened, or
 * that the user closed the sheet without sharing.
 */
export async function shareMessage(
    text: string,
    title: string,
): Promise<"shared" | "copied" | "cancelled"> {
    // The app's own sheet.
    if (Capacitor.isNativePlatform()) {
        try {
            await Share.share({ text, dialogTitle: title });
            return "shared";
        } catch {
            return "cancelled";
        }
    }

    // The browser's, where there is one.
    if (typeof navigator.share === "function") {
        try {
            await navigator.share({ text, title });
            return "shared";
        } catch (error) {
            if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
        }
    }

    await navigator.clipboard.writeText(text);
    return "copied";
}
