import { create } from "zustand";
import type { Session } from "@supabase/supabase-js";
import { clearLocalData } from "../lib/db";
import { forgetSearches } from "../lib/listSearch";
import { tellOtherTabs } from "../lib/tabs";
import { isSupabaseConfigured } from "../lib/supabase";
import { listPending } from "../repositories/outbox";
import { createUser, getCurrentUser, updateUser, type UserPatch } from "../repositories/users";
import { pushPending } from "../services/push";
import { adoptSession, pushUser } from "../services/sync";
import * as auth from "../services/auth";
import type { Currency, User } from "../types";

/**
 * What onboarding asks for before letting the user in.
 */
export interface OnboardingInput {
    name: string;
    baseCurrency: Currency;
    timezone: string;
}

/**
 * What signing out would lose: rows still waiting to go up, and rows the
 * cloud refused, which cannot.
 */
export interface Unsent {
    pending: number;
    refused: number;
}

/**
 * The device's session state and the actions that change it.
 */
interface SessionState {
    /** `loading` until it is known whether the device already had a user. */
    status: "loading" | "ready";
    user: User | null;
    /** There is an account behind the local user. */
    isSignedIn: boolean;
    /** Sign-up is waiting on email confirmation. */
    awaitingEmailConfirmation: boolean;
    cloudAvailable: boolean;

    bootstrap: () => Promise<void>;
    startLocal: (input: OnboardingInput) => Promise<void>;
    register: (input: OnboardingInput, email: string, password: string) => Promise<void>;
    createAccountForCurrentUser: (email: string, password: string) => Promise<void>;
    logIn: (email: string, password: string) => Promise<void>;
    /**
     * Signs out, unless something would be lost: then it stays signed in and
     * says what, and only `force` signs out anyway.
     */
    logOut: (force?: boolean) => Promise<Unsent | null>;
    requestPasswordReset: (email: string) => Promise<void>;
    changePassword: (password: string) => Promise<void>;
    savePreferences: (patch: UserPatch) => Promise<void>;
    reloadUser: () => Promise<void>;
    handleAuthChange: (session: Session | null) => Promise<void>;
}

export const useSession = create<SessionState>((set, get) => ({
    status: "loading",
    user: null,
    isSignedIn: false,
    awaitingEmailConfirmation: false,
    cloudAvailable: isSupabaseConfigured,

    async bootstrap() {
        // Without credentials or connectivity there is no session, and that is not an error.
        // The session is confirmed with the server: a revoked one still reads as valid locally.
        const session = await auth.getVerifiedSession().catch(() => null);

        if (session) {
            try {
                // This also covers a sign-up left waiting on email confirmation:
                // coming back with a session is when the local row gets adopted.
                const user = await adoptSession(session);
                set({
                    status: "ready",
                    user,
                    isSignedIn: true,
                    awaitingEmailConfirmation: false,
                });
                return;
            } catch {
                // If the cloud does not answer, carry on with whatever is on the
                // device: hanging on the loader forever is worse than local mode.
            }
        }

        // Local mode: the device's user, if onboarding already ran. When there
        // is none, the guarded route sends the visitor to create one.
        const user = await getCurrentUser();
        set({ status: "ready", user, isSignedIn: false });
    },

    /**
     * A session can also show up on its own: coming back from the confirmation
     * link, supabase-js reads the token from the URL after `bootstrap` already
     * queried. Without this the user would have to reload by hand.
     */
    async handleAuthChange(session) {
        // The session vanished without this tab signing out: another tab did, or
        // it expired or was revoked. Claiming it anyway makes every cloud call fail.
        if (!session) {
            if (!get().isSignedIn) return;
            const user = await getCurrentUser();
            set({ user, isSignedIn: false });
            return;
        }

        if (get().isSignedIn) return;
        const user = await adoptSession(session).catch(() => null);
        if (user) {
            set({ user, isSignedIn: true, awaitingEmailConfirmation: false });
        }
    },

    async startLocal(input) {
        const user = await createUser(input);
        set({ user, isSignedIn: false });
    },

    async register(input, email, password) {
        // The local user is created first and always: if sign-up fails, or is left
        // pending confirmation, the app has to stay usable anyway (RF1).
        const existing = await getCurrentUser();
        const user = existing ? await updateUser(existing.id, input) : await createUser(input);
        set({ user });
        await get().createAccountForCurrentUser(email, password);
    },

    async createAccountForCurrentUser(email, password) {
        const { session, needsEmailConfirmation } = await auth.signUp(email, password);
        if (!session) {
            set({ awaitingEmailConfirmation: needsEmailConfirmation });
            return;
        }
        const user = await adoptSession(session);
        set({ user, isSignedIn: true, awaitingEmailConfirmation: false });
    },

    async logIn(email, password) {
        const session = await auth.signIn(email, password);
        const user = await adoptSession(session);
        set({ user, isSignedIn: true, awaitingEmailConfirmation: false });
    },

    async logOut(force = false) {
        // The replica is wiped next, and with it the only copy of whatever has
        // not gone up yet: it goes up first, or the user decides (decision 66).
        if (get().user?.uid && !force) {
            const unsent = await unsentChanges();
            if (unsent.pending + unsent.refused > 0) return unsent;
        }

        await auth.signOut();
        await clearLocalData();
        forgetSearches();
        tellOtherTabs("signed-out");
        set({ user: null, isSignedIn: false, awaitingEmailConfirmation: false });
        return null;
    },

    async requestPasswordReset(email) {
        await auth.requestPasswordReset(email);
    },

    async changePassword(password) {
        try {
            await auth.updatePassword(password);
        } catch (error) {
            // The server revoked this session since it was verified: stop claiming it,
            // so the screen offers signing in again instead of a change that cannot work.
            if (auth.isSessionGone(error)) {
                await get().handleAuthChange(null);
                throw new Error(
                    "Tu sesión se cerró. Vuelve a iniciar sesión para cambiar la contraseña.",
                    { cause: error },
                );
            }
            throw error;
        }
    },

    async reloadUser() {
        set({ user: await getCurrentUser() });
    },

    async savePreferences(patch) {
        const current = get().user;
        if (!current) throw new Error("No hay usuario activo");

        const user = await updateUser(current.id, patch);
        set({ user });

        // The local write is already committed. Uploading is best-effort: offline
        // it is retried on the next sync (RF12), never lost.
        if (user.uid && isSupabaseConfigured) {
            try {
                await pushUser(user);
            } catch {
                // Offline this is retried on the next sync (RF12).
            }
        }
    },
}));

/**
 * Uploads what is pending, also retrying what the cloud refused, and counts
 * what is left. When the cloud cannot be reached, everything is.
 */
async function unsentChanges(): Promise<Unsent> {
    try {
        await pushPending(true);
    } catch {
        // Offline or unreachable: what is left is counted as is.
    }
    const entries = await listPending(true);
    const refused = entries.filter((entry) => entry.error).length;
    return { pending: entries.length - refused, refused };
}
