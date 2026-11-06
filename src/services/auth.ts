import { getSupabase, requireSupabase } from "../lib/supabase";
import { publicOrigin } from "../lib/platform";
import { isAuthApiError, isAuthSessionMissingError, type Session } from "@supabase/supabase-js";

/**
 * Result of a sign-up. It may come back without a session when the project
 * requires email confirmation.
 */
export interface SignUpResult {
    session: Session | null;
    /** Supabase returns no session when the project requires email confirmation. */
    needsEmailConfirmation: boolean;
}

/**
 * Registers the account in Supabase.
 */
export async function signUp(email: string, password: string): Promise<SignUpResult> {
    const supabase = requireSupabase();
    const { data, error } = await supabase.auth.signUp({ email, password });

    // An already confirmed account is rejected outright, while an unconfirmed one
    // gets a fake success. Answering both as pending keeps the screen from telling
    // anyone which emails have an account.
    if (error?.code === "user_already_exists") {
        return { session: null, needsEmailConfirmation: true };
    }
    if (error) throw explainRateLimit(error);
    return { session: data.session, needsEmailConfirmation: !data.session };
}

/**
 * Emails the sign-up link again. Signing up again with an unconfirmed email
 * does the same; this is the way when there is no password at hand. Supabase
 * answers the same for an email that is already confirmed or has no account,
 * and then sends nothing, so a success says nothing about it.
 */
export async function resendConfirmation(email: string): Promise<void> {
    const supabase = requireSupabase();
    const { error } = await supabase.auth.resend({ type: "signup", email });
    if (error) throw explainRateLimit(error);
}

/**
 * GoTrue refuses to email the same account again within a minute, and the
 * whole project past its hourly quota, with a message in English that the
 * screen would show as is.
 */
function explainRateLimit(error: Error): Error {
    if (!isAuthApiError(error) || error.code !== "over_email_send_rate_limit") return error;
    return new Error(
        "Ya se envió un correo hace muy poco. Espera un momento y vuelve a intentarlo.",
        { cause: error },
    );
}

/**
 * Whether a sign-in failed because the account never confirmed its email.
 * GoTrue only says so when the password is right, so offering to resend the
 * link reveals nothing to whoever does not know it.
 */
export function isEmailNotConfirmed(error: unknown): boolean {
    return isAuthApiError(error) && error.code === "email_not_confirmed";
}

/**
 * Signs in with email and password.
 */
export async function signIn(email: string, password: string): Promise<Session> {
    const supabase = requireSupabase();
    const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
    });
    if (error) throw error;
    return data.session;
}

/**
 * Emails a link that signs the account in on `/restablecer`, where the new
 * password is set. Supabase answers the same whether or not the email has an
 * account, so a success says nothing about it. Only the interval between two
 * emails tells them apart, refusing just an existing account: that is said,
 * rather than promising a link that is not coming.
 */
export async function requestPasswordReset(email: string): Promise<void> {
    const supabase = requireSupabase();
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${publicOrigin()}/restablecer`,
    });
    if (error) throw explainRateLimit(error);
}

/**
 * Replaces the password of the account currently signed in.
 */
export async function updatePassword(password: string): Promise<void> {
    const supabase = requireSupabase();
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
}

/**
 * Signs out. With no credentials configured there is nothing to close.
 *
 * When the server cannot be reached, supabase-js keeps the session, answering
 * with the error or throwing it, and asks the server even to sign out only
 * here. The device forgets the session anyway, since signing out offline is a
 * choice the user made knowing it (RF12): it stops refreshing the token, and
 * drops it from storage, where the next start would adopt it again. The
 * token stays valid on the server until it expires.
 */
export async function signOut(): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) return;
    try {
        const { error } = await supabase.auth.signOut();
        if (!error) return;
    } catch {
        // Unreachable: forgotten here below, as when it answers with the error.
    }

    await supabase.auth.stopAutoRefresh();
    // The key the client keeps its session under, which it does not expose.
    const key = (supabase.auth as unknown as { storageKey: string }).storageKey;
    for (const suffix of ["", "-code-verifier", "-user"]) localStorage.removeItem(key + suffix);
}

/**
 * The current session, or null in local mode or without credentials.
 */
export async function getSession(): Promise<Session | null> {
    const supabase = getSupabase();
    if (!supabase) return null;
    const { data, error } = await supabase.auth.getSession();
    if (error) throw error;
    return data.session;
}

/**
 * The current session, confirmed with the server. `getSession` only reads the
 * local copy, which outlives a session revoked on the server (by a password
 * change, or by deleting the account) until its token expires; meanwhile every
 * auth call fails. Offline the local copy is kept, because being offline is not
 * being signed out.
 */
export async function getVerifiedSession(): Promise<Session | null> {
    const session = await getSession();
    if (!session) return null;

    // Ask the server whether this session still exists.
    const supabase = requireSupabase();
    const { error } = await supabase.auth.getUser();
    if (!error || !isSessionGone(error)) return session;

    // It does not: drop the local copy so nothing keeps using it.
    await supabase.auth.signOut({ scope: "local" });
    return null;
}

/**
 * Whether an auth failure means the session no longer exists on the server, as
 * opposed to the server being unreachable or rejecting the request itself.
 */
export function isSessionGone(error: unknown): boolean {
    if (isAuthSessionMissingError(error)) return true;
    return isAuthApiError(error) && (error.status === 401 || error.status === 403);
}

/** Reports sign-ins and sign-outs, including those from another tab. */
export function onAuthChange(cb: (session: Session | null) => void): (() => void) | undefined {
    const supabase = getSupabase();

    // With no cloud there is nothing to subscribe to: returning no unsubscriber
    // is more honest than returning one that does nothing.
    if (!supabase) return undefined;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
        cb(session);
    });
    return () => {
        data.subscription.unsubscribe();
    };
}
