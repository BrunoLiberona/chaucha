import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Session } from "@supabase/supabase-js";
import { getSession } from "./services/auth";

/**
 * The entry point. Coming back from the email confirmation link, the token
 * travels in the URL hash, and supabase-js only reads it while its client
 * initialises. The router's first redirect (`/` to `/dashboard`) drops the
 * hash, so the application must not mount until the client has finished
 * reading it; otherwise the new account stays in local mode.
 *
 * `getSession` stands in for "the client finished initialising": supabase-js
 * does not answer it before consuming the URL. What gets mounted is replaced,
 * because what is under test is the order, not the application.
 */
vi.mock("./services/auth", () => ({
    getSession: vi.fn(),
}));

const render = vi.fn();

vi.mock("react-dom/client", () => ({
    createRoot: () => ({ render }),
}));

vi.mock("./App", () => ({
    default: () => null,
}));

beforeEach(() => {
    document.body.innerHTML = '<div id="root"></div>';
});

afterEach(() => {
    vi.resetModules();
});

describe("on startup", () => {
    it("does not mount the app until the auth client has read the token from the URL", async () => {
        let finishInitialising: (session: Session | null) => void = () => undefined;
        vi.mocked(getSession).mockReturnValue(
            new Promise((resolve) => {
                finishInitialising = resolve;
            }),
        );

        // Loading the module takes several ticks, so wait for the moment that
        // matters instead of guessing how many. It imports every screen, which
        // under the whole suite's load can take longer than the default second.
        const starting = import("./main");
        await vi.waitFor(
            () => {
                expect(getSession).toHaveBeenCalled();
            },
            { timeout: 5000 },
        );

        expect(render).not.toHaveBeenCalled();

        finishInitialising(null);
        await starting;

        expect(render).toHaveBeenCalledOnce();
    });

    it("mounts anyway when the cloud does not answer, because local mode must keep working", async () => {
        vi.mocked(getSession).mockRejectedValue(new Error("Failed to fetch"));

        await import("./main");

        expect(getSession).toHaveBeenCalled();
        expect(render).toHaveBeenCalledOnce();
    });
});
