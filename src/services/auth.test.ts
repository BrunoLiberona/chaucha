import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { getSession, onAuthChange, signIn, signOut, signUp } from "./auth";
import { getSupabase, requireSupabase } from "../lib/supabase";

/**
 * The Supabase client is replaced wholesale. What is worth testing here is this
 * project's logic — when a sign-up counts as pending confirmation, what happens
 * with no credentials configured — and not that the vendor's SDK works.
 */
vi.mock("../lib/supabase", () => ({
    getSupabase: vi.fn(),
    requireSupabase: vi.fn(),
    isSupabaseConfigured: true,
}));

interface AuthStub {
    signUp: Mock;
    signInWithPassword: Mock;
    signOut: Mock;
    getSession: Mock;
    onAuthStateChange: Mock;
}

let auth: AuthStub;
let unsubscribe: Mock;

beforeEach(() => {
    unsubscribe = vi.fn();
    auth = {
        signUp: vi.fn(),
        signInWithPassword: vi.fn(),
        signOut: vi.fn().mockResolvedValue({ error: null }),
        getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }),
        onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe } } }),
    };

    const client = { auth } as unknown as SupabaseClient;
    vi.mocked(getSupabase).mockReturnValue(client);
    vi.mocked(requireSupabase).mockReturnValue(client);
});

const session = {
    access_token: "token",
    user: { id: "auth-uid", email: "bruno@correo.com" },
} as unknown as Session;

describe("signUp", () => {
    it("reports a usable session when the project confirms immediately", async () => {
        auth.signUp.mockResolvedValue({ data: { session }, error: null });

        await expect(signUp("bruno@correo.com", "12345678")).resolves.toEqual({
            session,
            needsEmailConfirmation: false,
        });
    });

    it("reports a pending confirmation when Supabase returns no session", async () => {
        auth.signUp.mockResolvedValue({ data: { session: null }, error: null });

        await expect(signUp("bruno@correo.com", "12345678")).resolves.toEqual({
            session: null,
            needsEmailConfirmation: true,
        });
    });

    it("propagates the failure instead of pretending it signed up", async () => {
        auth.signUp.mockResolvedValue({ data: {}, error: new Error("El correo ya está en uso") });

        await expect(signUp("bruno@correo.com", "12345678")).rejects.toThrow(
            "El correo ya está en uso",
        );
    });
});

describe("signIn", () => {
    it("returns the session", async () => {
        auth.signInWithPassword.mockResolvedValue({ data: { session }, error: null });

        await expect(signIn("bruno@correo.com", "12345678")).resolves.toBe(session);
        expect(auth.signInWithPassword).toHaveBeenCalledWith({
            email: "bruno@correo.com",
            password: "12345678",
        });
    });

    it("propagates bad credentials", async () => {
        auth.signInWithPassword.mockResolvedValue({
            data: {},
            error: new Error("Credenciales inválidas"),
        });

        await expect(signIn("bruno@correo.com", "mala")).rejects.toThrow("Credenciales inválidas");
    });
});

describe("without credentials configured", () => {
    beforeEach(() => {
        vi.mocked(getSupabase).mockReturnValue(null);
    });

    it("signing out is a no-op, because local mode has no session to close", async () => {
        await expect(signOut()).resolves.toBeUndefined();
    });

    it("there is no session, and that is not an error (RF1)", async () => {
        await expect(getSession()).resolves.toBeNull();
    });

    it("onAuthChange returns no unsubscriber rather than one that does nothing", () => {
        expect(onAuthChange(vi.fn())).toBeUndefined();
    });
});

describe("onAuthChange", () => {
    it("hands the callback the session of each change", () => {
        const listener = vi.fn();
        onAuthChange(listener);

        // Fire the callback Supabase was handed, as the SDK would on a sign-in
        // happening in another tab.
        const emit = auth.onAuthStateChange.mock.calls[0][0] as (
            event: string,
            session: Session | null,
        ) => void;
        emit("SIGNED_IN", session);

        expect(listener).toHaveBeenCalledWith(session);
    });

    it("unsubscribes through the returned function", () => {
        const stop = onAuthChange(vi.fn());
        stop?.();

        expect(unsubscribe).toHaveBeenCalled();
    });
});
