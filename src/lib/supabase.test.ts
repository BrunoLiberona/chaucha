import { afterEach, describe, expect, it, vi } from "vitest";
import { getSupabase, isSupabaseConfigured, requireSupabase } from "./supabase";

/**
 * RF1 requires the application to work with no account, so missing credentials
 * cannot be an error. Both halves are tested: the module read with no
 * environment, and the module read again with one.
 *
 * The credentials are captured at import time, so changing them means importing
 * the module afresh — that is what `resetModules` plus a dynamic import do.
 */

afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
});

describe("without credentials", () => {
    it("reports the cloud as unavailable rather than failing", () => {
        expect(isSupabaseConfigured).toBe(false);
        expect(getSupabase()).toBeNull();
    });

    it("explains what to do when a flow does need the cloud", () => {
        expect(() => requireSupabase()).toThrow(/Copia .env.example a .env/);
    });
});

describe("with credentials", () => {
    it("builds the client and reuses the same instance", async () => {
        vi.stubEnv("VITE_SUPABASE_URL", "https://proyecto.supabase.co");
        vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon-key");
        vi.resetModules();

        const supabase = await import("./supabase");

        expect(supabase.isSupabaseConfigured).toBe(true);
        // One client per device: a second one would open its own session and
        // its own realtime socket.
        expect(supabase.getSupabase()).toBe(supabase.getSupabase());
        expect(supabase.requireSupabase()).toBe(supabase.getSupabase());
    });

    it("is unavailable when only one of the two is set", async () => {
        vi.stubEnv("VITE_SUPABASE_URL", "https://proyecto.supabase.co");
        vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
        vi.resetModules();

        const supabase = await import("./supabase");

        expect(supabase.isSupabaseConfigured).toBe(false);
        expect(supabase.getSupabase()).toBeNull();
    });
});
