import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
    AuthApiError,
    AuthRetryableFetchError,
    AuthSessionMissingError,
    type Session,
    type SupabaseClient,
} from "@supabase/supabase-js";
import {
    getSession,
    getVerifiedSession,
    isEmailNotConfirmed,
    onAuthChange,
    requestPasswordReset,
    resendConfirmation,
    signIn,
    signOut,
    signUp,
    updatePassword,
} from "./auth";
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
    getUser: Mock;
    onAuthStateChange: Mock;
    resetPasswordForEmail: Mock;
    updateUser: Mock;
    resend: Mock;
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
        getUser: vi.fn().mockResolvedValue({ data: { user: {} }, error: null }),
        onAuthStateChange: vi.fn().mockReturnValue({ data: { subscription: { unsubscribe } } }),
        resetPasswordForEmail: vi.fn().mockResolvedValue({ data: {}, error: null }),
        updateUser: vi.fn().mockResolvedValue({ data: {}, error: null }),
        resend: vi.fn().mockResolvedValue({ data: {}, error: null }),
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
        auth.signUp.mockResolvedValue({
            data: {},
            error: new Error("Password is known to be weak and easy to guess"),
        });

        await expect(signUp("bruno@correo.com", "12345678")).rejects.toThrow("weak");
    });

    it("answers an email that already has an account like a new one, so the screen reveals nothing", async () => {
        // GoTrue rejects an already confirmed account with this code, while an
        // unconfirmed one gets a fake success: both must look the same.
        auth.signUp.mockResolvedValue({
            data: {},
            error: Object.assign(new Error("User already registered"), {
                code: "user_already_exists",
            }),
        });

        await expect(signUp("bruno@correo.com", "12345678")).resolves.toEqual({
            session: null,
            needsEmailConfirmation: true,
        });
    });
    it("explains in Spanish that it has to wait when the email was sent too recently", async () => {
        // Signing up again with an unconfirmed email sends the link again, unless
        // the last one went out less than a minute ago.
        auth.signUp.mockResolvedValue({
            data: {},
            error: new AuthApiError(
                "For security purposes, you can only request this after 42 seconds.",
                429,
                "over_email_send_rate_limit",
            ),
        });

        await expect(signUp("bruno@correo.com", "12345678")).rejects.toThrow(/Espera un momento/);
    });
});

describe("resendConfirmation", () => {
    it("sends the sign-up link again to that email", async () => {
        await resendConfirmation("bruno@correo.com");

        expect(auth.resend).toHaveBeenCalledWith({ type: "signup", email: "bruno@correo.com" });
    });

    it("explains in Spanish that it has to wait when the last link went out too recently", async () => {
        auth.resend.mockResolvedValue({
            data: {},
            error: new AuthApiError(
                "For security purposes, you can only request this after 42 seconds.",
                429,
                "over_email_send_rate_limit",
            ),
        });

        await expect(resendConfirmation("bruno@correo.com")).rejects.toThrow(/Espera un momento/);
    });

    it("propagates any other failure as is", async () => {
        auth.resend.mockResolvedValue({ data: {}, error: new Error("Failed to fetch") });

        await expect(resendConfirmation("bruno@correo.com")).rejects.toThrow("Failed to fetch");
    });
});

describe("isEmailNotConfirmed", () => {
    it("recognizes the sign-in of an account whose email was never confirmed", () => {
        const error = new AuthApiError("Email not confirmed", 400, "email_not_confirmed");

        expect(isEmailNotConfirmed(error)).toBe(true);
    });

    it("does not mistake bad credentials for it, which would offer a resend that sends nothing", () => {
        const error = new AuthApiError("Invalid login credentials", 400, "invalid_credentials");

        expect(isEmailNotConfirmed(error)).toBe(false);
        expect(isEmailNotConfirmed(new Error("Failed to fetch"))).toBe(false);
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

describe("requestPasswordReset", () => {
    it("sends the recovery link back to the screen that sets the new password", async () => {
        await requestPasswordReset("bruno@correo.com");

        expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("bruno@correo.com", {
            redirectTo: `${window.location.origin}/restablecer`,
        });
    });

    it("propagates the failure, such as hitting the email rate limit", async () => {
        auth.resetPasswordForEmail.mockResolvedValue({
            data: {},
            error: new Error("Email rate limit exceeded"),
        });

        await expect(requestPasswordReset("bruno@correo.com")).rejects.toThrow("rate limit");
    });

    it("explains in Spanish that it has to wait when the last link went out too recently", async () => {
        auth.resetPasswordForEmail.mockResolvedValue({
            data: {},
            error: new AuthApiError(
                "For security purposes, you can only request this after 42 seconds.",
                429,
                "over_email_send_rate_limit",
            ),
        });

        await expect(requestPasswordReset("bruno@correo.com")).rejects.toThrow(/Espera un momento/);
    });
});

describe("updatePassword", () => {
    it("changes the password of the signed-in account", async () => {
        await updatePassword("nueva-clave");

        expect(auth.updateUser).toHaveBeenCalledWith({ password: "nueva-clave" });
    });

    it("propagates the failure instead of claiming the password changed", async () => {
        auth.updateUser.mockResolvedValue({
            data: {},
            error: new Error("New password should be different from the old password."),
        });

        await expect(updatePassword("la-misma")).rejects.toThrow("different");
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

describe("getVerifiedSession", () => {
    beforeEach(() => {
        auth.getSession.mockResolvedValue({ data: { session }, error: null });
    });

    it("returns the session once the server confirms it still exists", async () => {
        await expect(getVerifiedSession()).resolves.toBe(session);
    });

    it("drops a session the server revoked, which the local copy alone cannot tell", async () => {
        auth.getUser.mockResolvedValue({
            data: { user: null },
            error: new AuthSessionMissingError(),
        });

        await expect(getVerifiedSession()).resolves.toBeNull();
        expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    });

    it("drops the session of an account that was deleted", async () => {
        auth.getUser.mockResolvedValue({
            data: { user: null },
            error: new AuthApiError(
                "User from sub claim in JWT does not exist",
                403,
                "user_not_found",
            ),
        });

        await expect(getVerifiedSession()).resolves.toBeNull();
    });

    it("keeps the session when the server cannot be reached, because offline is not signed out", async () => {
        auth.getUser.mockResolvedValue({
            data: { user: null },
            error: new AuthRetryableFetchError("Failed to fetch", 0),
        });

        await expect(getVerifiedSession()).resolves.toBe(session);
        expect(auth.signOut).not.toHaveBeenCalled();
    });

    it("asks the server nothing when there is no session to verify", async () => {
        auth.getSession.mockResolvedValue({ data: { session: null }, error: null });

        await expect(getVerifiedSession()).resolves.toBeNull();
        expect(auth.getUser).not.toHaveBeenCalled();
    });
});

describe("signOut", () => {
    beforeEach(() => {
        Object.assign(auth, {
            stopAutoRefresh: vi.fn().mockResolvedValue(undefined),
            storageKey: "sb-127-auth-token",
        });
        localStorage.setItem("sb-127-auth-token", "{}");
        localStorage.setItem("sb-127-auth-token-code-verifier", "x");
    });

    it("forgets the session on the device when the server cannot be reached", async () => {
        // Signing out offline is a choice the user made knowing what is lost
        // (RF12). Left in storage, the next start would adopt the session, and
        // the device would be signed in again once back online.
        auth.signOut.mockResolvedValueOnce({ error: { message: "Failed to fetch" } });

        await signOut();

        expect(localStorage.getItem("sb-127-auth-token")).toBeNull();
        expect(localStorage.getItem("sb-127-auth-token-code-verifier")).toBeNull();
        expect((auth as unknown as { stopAutoRefresh: Mock }).stopAutoRefresh).toHaveBeenCalled();
    });

    it("forgets it too when the request to the server throws instead", async () => {
        // What supabase-js does when the connection is refused outright.
        auth.signOut.mockRejectedValueOnce(new TypeError("Failed to fetch"));

        await signOut();

        expect(localStorage.getItem("sb-127-auth-token")).toBeNull();
    });

    it("leaves storage to the client when the server took the sign-out", async () => {
        await signOut();

        expect(localStorage.getItem("sb-127-auth-token")).toBe("{}");
    });
});
