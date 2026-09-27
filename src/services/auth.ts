import { getSupabase, requireSupabase } from "../lib/supabase";
import type { Session } from "@supabase/supabase-js";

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
    if (error) throw error;
    return { session: data.session, needsEmailConfirmation: !data.session };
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
 * account, so a success says nothing about it.
 */
export async function requestPasswordReset(email: string): Promise<void> {
    const supabase = requireSupabase();
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/restablecer`,
    });
    if (error) throw error;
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
 */
export async function signOut(): Promise<void> {
    const supabase = getSupabase();
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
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
