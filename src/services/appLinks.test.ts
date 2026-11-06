import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
import { startAppLinks } from "./appLinks";

/**
 * RF12b. The Android app follows the links of the site Android hands to it
 * (decision 159), so an invitation opens inside the app. The native plugin
 * does not exist in jsdom, so it is replaced.
 */

type Listener = (event: { url: string }) => void;
let listener: Listener | null = null;

const plugin = vi.hoisted(() => ({
    addListener: vi.fn(),
    getLaunchUrl: vi.fn(),
}));

vi.mock("@capacitor/app", () => ({ App: plugin }));

beforeEach(() => {
    listener = null;
    plugin.addListener.mockImplementation((_name: string, handler: Listener) => {
        listener = handler;
        return Promise.resolve({ remove: () => Promise.resolve() });
    });
    plugin.getLaunchUrl.mockResolvedValue(undefined);
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("links handed to the app", () => {
    it("does nothing on the web, where the browser already opens the link", () => {
        startAppLinks(vi.fn());

        expect(plugin.addListener).not.toHaveBeenCalled();
    });

    it("opens an invitation inside the app, its token included", () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        const open = vi.fn();
        startAppLinks(open);

        listener?.({ url: "https://chaucha.vercel.app/conectar#abc123" });

        expect(open).toHaveBeenCalledWith("/conectar#abc123");
    });

    it("ignores a link to any other site", () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        const open = vi.fn();
        startAppLinks(open);

        listener?.({ url: "https://example.com/conectar#abc123" });

        expect(open).not.toHaveBeenCalled();
    });

    it("follows the link that started the app once, even if it also arrives as opened", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        plugin.getLaunchUrl.mockResolvedValue({ url: "https://chaucha.vercel.app/conectar#abc" });
        const open = vi.fn();
        startAppLinks(open);
        await vi.waitFor(() => {
            expect(open).toHaveBeenCalledTimes(1);
        });

        listener?.({ url: "https://chaucha.vercel.app/conectar#abc" });

        expect(open).toHaveBeenCalledTimes(1);
        expect(open).toHaveBeenCalledWith("/conectar#abc");
    });
});
