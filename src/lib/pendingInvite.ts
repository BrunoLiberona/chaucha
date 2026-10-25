/**
 * RF12b. An invitation link opened without a usable session (decision 121):
 * its token is kept on the device while the user signs in or creates an
 * account, and the invitation opens again once the session is there. It
 * lives next to Supabase's own session, like a pending sign-up, and not in
 * the replica, which syncs. It goes once read, or after the 7 days a link
 * lasts.
 */
interface PendingInvite {
    token: string;
    savedAt: string;
}

const KEY = "pending-invite";

/**
 * The token of the invitation waiting for a session, if any and still within
 * its 7 days. Unreadable storage counts as none: the user opens the link
 * again.
 */
export function readPendingInvite(): string | null {
    try {
        const stored = localStorage.getItem(KEY);
        if (!stored) return null;
        const pending = JSON.parse(stored) as PendingInvite;
        const week = 7 * 24 * 60 * 60 * 1000;
        if (Date.now() - Date.parse(pending.savedAt) > week) return null;
        return pending.token;
    } catch {
        return null;
    }
}

/**
 * Keeps the token of an invitation until there is a session, or forgets it
 * with null.
 */
export function rememberPendingInvite(token: string | null): void {
    try {
        if (token) {
            const pending: PendingInvite = { token, savedAt: new Date().toISOString() };
            localStorage.setItem(KEY, JSON.stringify(pending));
        } else {
            localStorage.removeItem(KEY);
        }
    } catch {
        // Without storage the user opens the link again after signing in.
    }
}
