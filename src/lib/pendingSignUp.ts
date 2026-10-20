/**
 * A sign-up waiting on its email confirmation. It lives on the device next to
 * Supabase's own session, and not in `User`, which syncs: until the email is
 * confirmed there is no account for it to sync with.
 */
export interface PendingSignUp {
    email: string;
    /**
     * The account was created from onboarding, so it was the way in: the app
     * stays locked until it is confirmed (decision 81). Whoever signed up from
     * local mode keeps using the app meanwhile.
     */
    cloudFirst: boolean;
}

const KEY = "pending-sign-up";

/**
 * The sign-up this device is waiting on, if any. Unreadable storage counts as
 * none: the worst that happens is the app not offering to resend the link.
 */
export function readPendingSignUp(): PendingSignUp | null {
    try {
        const stored = localStorage.getItem(KEY);
        return stored ? (JSON.parse(stored) as PendingSignUp) : null;
    } catch {
        return null;
    }
}

/**
 * Remembers the sign-up across reloads, or forgets it with null.
 */
export function rememberPendingSignUp(pending: PendingSignUp | null): void {
    try {
        if (pending) localStorage.setItem(KEY, JSON.stringify(pending));
        else localStorage.removeItem(KEY);
    } catch {
        // Without storage it is only remembered until the next reload.
    }
}
