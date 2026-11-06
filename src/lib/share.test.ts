import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
import { shareMessage } from "./share";

/**
 * Decision 159: an invitation leaves through the system's share sheet, the
 * native one in the Android app, the browser's on the web, and is copied
 * where there is none.
 */

const plugin = vi.hoisted(() => ({ share: vi.fn() }));

vi.mock("@capacitor/share", () => ({ Share: plugin }));

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
    plugin.share.mockResolvedValue({});
    writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => {
    vi.restoreAllMocks();
    Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
});

describe("sharing a message", () => {
    it("goes through the app's own sheet, since the WebView has no Web Share", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);

        expect(await shareMessage("Hola\nhttps://x", "Invitar")).toBe("shared");
        expect(plugin.share).toHaveBeenCalledWith({
            text: "Hola\nhttps://x",
            dialogTitle: "Invitar",
        });
    });

    it("says the app's sheet was closed without sharing", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        plugin.share.mockRejectedValue(new Error("Share canceled"));

        expect(await shareMessage("Hola", "Invitar")).toBe("cancelled");
    });

    it("uses the browser's sheet where there is one, and does not copy when closed", async () => {
        const share = vi.fn().mockRejectedValue(new DOMException("closed", "AbortError"));
        Object.defineProperty(navigator, "share", { value: share, configurable: true });

        expect(await shareMessage("Hola", "Invitar")).toBe("cancelled");
        expect(share).toHaveBeenCalledWith({ text: "Hola", title: "Invitar" });
        expect(writeText).not.toHaveBeenCalled();
    });

    it("copies the message in a browser that cannot share it", async () => {
        expect(await shareMessage("Hola\nhttps://x", "Invitar")).toBe("copied");
        expect(writeText).toHaveBeenCalledWith("Hola\nhttps://x");
    });
});
