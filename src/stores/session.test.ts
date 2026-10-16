import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { AuthSessionMissingError, type Session, type SupabaseClient } from "@supabase/supabase-js";
import { useSession } from "./session";
import * as auth from "../services/auth";
import type * as AuthModule from "../services/auth";
import { requireSupabase } from "../lib/supabase";
import { db } from "../lib/db";
import { createUser, getCurrentUser } from "../repositories/users";

/**
 * Integration tests: the real repositories, the real Dexie replica and the real
 * `sync` service run here. Only the two edges the machine cannot reach are
 * replaced — Supabase auth and the network — because it is precisely the wiring
 * between store, database and cloud that RF1's acceptance criteria describe.
 */
vi.mock("../services/auth", async (importOriginal) => ({
    getSession: vi.fn(),
    getVerifiedSession: vi.fn(),
    updatePassword: vi.fn(),
    // Pure classification of errors: the real one, so the test cannot drift from it.
    isSessionGone: (await importOriginal<typeof AuthModule>()).isSessionGone,
    signUp: vi.fn(),
    signIn: vi.fn(),
    signOut: vi.fn(),
    onAuthChange: vi.fn(),
}));

vi.mock("../lib/supabase", () => ({
    getSupabase: vi.fn(),
    requireSupabase: vi.fn(),
    isSupabaseConfigured: true,
}));

const initialState = useSession.getState();

const session = {
    user: { id: "auth-uid", email: "bruno@correo.com" },
} as unknown as Session;

const profile = { name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" };

let maybeSingle: Mock;
let upsert: Mock;
let rpc: Mock;

beforeEach(() => {
    // Every test starts on a device that never ran onboarding and a cloud that
    // holds no user for this account.
    useSession.setState(initialState, true);

    maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
    upsert = vi.fn().mockResolvedValue({ error: null });
    const from = vi.fn(() => ({
        select: () => ({ eq: () => ({ maybeSingle }) }),
        upsert,
    }));
    rpc = vi.fn().mockResolvedValue({ data: { now: "", stale: [] }, error: null });
    vi.mocked(requireSupabase).mockReturnValue({ from, rpc } as unknown as SupabaseClient);

    vi.mocked(auth.getSession).mockResolvedValue(null);
    vi.mocked(auth.getVerifiedSession).mockResolvedValue(null);
});

describe("bootstrap", () => {
    it("finishes on a fresh device, so the guard can send it to onboarding", async () => {
        await useSession.getState().bootstrap();

        expect(useSession.getState()).toMatchObject({
            status: "ready",
            user: null,
            isSignedIn: false,
        });
    });

    it("recovers the local user without any account (RF1, local mode)", async () => {
        const local = await createUser(profile);

        await useSession.getState().bootstrap();

        expect(useSession.getState().user?.id).toBe(local.id);
        expect(useSession.getState().isSignedIn).toBe(false);
    });

    it("adopts an existing session and marks the device as signed in", async () => {
        vi.mocked(auth.getVerifiedSession).mockResolvedValue(session);
        await createUser(profile);

        await useSession.getState().bootstrap();

        expect(useSession.getState()).toMatchObject({ status: "ready", isSignedIn: true });
        expect(useSession.getState().user?.uid).toBe("auth-uid");
    });

    it("falls back to local mode when the cloud does not answer", async () => {
        vi.mocked(auth.getVerifiedSession).mockResolvedValue(session);
        maybeSingle.mockRejectedValue(new Error("sin conexión"));
        const local = await createUser(profile);

        await useSession.getState().bootstrap();

        expect(useSession.getState()).toMatchObject({ status: "ready", isSignedIn: false });
        expect(useSession.getState().user?.id).toBe(local.id);
    });
});

describe("startLocal", () => {
    it("creates the user on the device and blocks nothing (RF1)", async () => {
        await useSession.getState().startLocal(profile);

        expect(useSession.getState().user).toMatchObject({ name: "Bruno", uid: null });
        expect(await db.users.count()).toBe(1);
    });
});

describe("register", () => {
    it("leaves the app usable when sign-up is waiting on email confirmation", async () => {
        vi.mocked(auth.signUp).mockResolvedValue({ session: null, needsEmailConfirmation: true });

        await useSession.getState().register(profile, "bruno@correo.com", "12345678");

        expect(useSession.getState()).toMatchObject({
            awaitingEmailConfirmation: true,
            isSignedIn: false,
        });

        // The local user exists anyway: this is what RF1 means by not blocking.
        expect(await getCurrentUser()).toMatchObject({ name: "Bruno" });
    });

    it("signs in and links the user when the session comes back immediately", async () => {
        vi.mocked(auth.signUp).mockResolvedValue({ session, needsEmailConfirmation: false });

        await useSession.getState().register(profile, "bruno@correo.com", "12345678");

        expect(useSession.getState().isSignedIn).toBe(true);
        expect(useSession.getState().user).toMatchObject({
            uid: "auth-uid",
            email: "bruno@correo.com",
        });
        expect(upsert).toHaveBeenCalled();
    });

    it("reuses the local user instead of creating a second one", async () => {
        vi.mocked(auth.signUp).mockResolvedValue({ session, needsEmailConfirmation: false });
        const local = await createUser({ ...profile, name: "Nombre viejo" });

        await useSession.getState().register(profile, "bruno@correo.com", "12345678");

        expect(await db.users.count()).toBe(1);
        expect(useSession.getState().user?.id).toBe(local.id);
        expect(useSession.getState().user?.name).toBe("Bruno");
    });

    it("keeps the local user when sign-up fails, so nothing typed is lost", async () => {
        vi.mocked(auth.signUp).mockRejectedValue(new Error("El correo ya está en uso"));

        await expect(
            useSession.getState().register(profile, "bruno@correo.com", "12345678"),
        ).rejects.toThrow("El correo ya está en uso");
        expect(await getCurrentUser()).toMatchObject({ name: "Bruno" });
    });
});

describe("logIn", () => {
    it("adopts the account's data on this device", async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        await createUser(profile);

        await useSession.getState().logIn("bruno@correo.com", "12345678");

        expect(useSession.getState().isSignedIn).toBe(true);
        expect(useSession.getState().user?.uid).toBe("auth-uid");
    });
});

describe("logOut", () => {
    it("wipes the device, so one account's data never mixes with the next", async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        vi.mocked(auth.signOut).mockResolvedValue(undefined);
        await createUser(profile);
        await useSession.getState().logIn("bruno@correo.com", "12345678");

        await useSession.getState().logOut();

        expect(useSession.getState()).toMatchObject({ user: null, isSignedIn: false });
        expect(await db.users.count()).toBe(0);
    });

    it("uploads what is pending before wiping it, since the device holds the only copy", async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        vi.mocked(auth.signOut).mockResolvedValue(undefined);
        await createUser(profile);
        await useSession.getState().logIn("bruno@correo.com", "12345678");

        await useSession.getState().logOut();

        expect(rpc).toHaveBeenCalledWith("push_changes", expect.anything());
        expect(vi.mocked(auth.signOut).mock.invocationCallOrder[0]).toBeGreaterThan(
            rpc.mock.invocationCallOrder[0],
        );
    });

    it("stays signed in with the replica intact and says what is left when it cannot go up", async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        vi.mocked(auth.signOut).mockResolvedValue(undefined);
        await createUser(profile);
        await useSession.getState().logIn("bruno@correo.com", "12345678");
        rpc.mockResolvedValue({ data: null, error: { code: "", message: "Failed to fetch" } });

        const unsent = await useSession.getState().logOut();

        expect(unsent).toEqual({ pending: await db.outbox.count(), refused: 0 });
        expect(unsent?.pending).toBeGreaterThan(0);
        expect(auth.signOut).not.toHaveBeenCalled();
        expect(useSession.getState().isSignedIn).toBe(true);
        expect(await db.users.count()).toBe(1);
    });

    it("counts what the cloud refused, which signing out would lose too", async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        vi.mocked(auth.signOut).mockResolvedValue(undefined);
        await createUser(profile);
        await useSession.getState().logIn("bruno@correo.com", "12345678");
        rpc.mockResolvedValue({ data: null, error: { code: "23503", message: "violates" } });

        const unsent = await useSession.getState().logOut();

        expect(unsent?.refused).toBeGreaterThan(0);
        expect(unsent?.pending).toBe(0);
        expect(auth.signOut).not.toHaveBeenCalled();
    });

    it("signs out anyway when told to, knowing what is lost", async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        vi.mocked(auth.signOut).mockResolvedValue(undefined);
        await createUser(profile);
        await useSession.getState().logIn("bruno@correo.com", "12345678");
        rpc.mockResolvedValue({ data: null, error: { code: "", message: "Failed to fetch" } });

        expect(await useSession.getState().logOut(true)).toBeNull();

        expect(auth.signOut).toHaveBeenCalled();
        expect(useSession.getState()).toMatchObject({ user: null, isSignedIn: false });
        expect(await db.outbox.count()).toBe(0);
    });
});

describe("savePreferences", () => {
    it("refuses when there is no active user", async () => {
        await expect(useSession.getState().savePreferences({ name: "X" })).rejects.toThrow(
            "No hay usuario activo",
        );
    });

    it("writes to the device and uploads when an account backs it", async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        await createUser(profile);
        await useSession.getState().logIn("bruno@correo.com", "12345678");

        await useSession.getState().savePreferences({ baseCurrency: "USD" });

        expect(useSession.getState().user?.baseCurrency).toBe("USD");
        expect(await getCurrentUser()).toMatchObject({ baseCurrency: "USD" });
        expect(upsert).toHaveBeenCalled();
    });

    it("keeps the local write when the upload fails: offline it is retried, never lost", async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        await createUser(profile);
        await useSession.getState().logIn("bruno@correo.com", "12345678");
        upsert.mockRejectedValue(new Error("sin conexión"));

        await expect(
            useSession.getState().savePreferences({ name: "Bruno L." }),
        ).resolves.toBeUndefined();
        expect(await getCurrentUser()).toMatchObject({ name: "Bruno L." });
    });

    it("does not try to upload in local mode", async () => {
        await useSession.getState().startLocal(profile);

        await useSession.getState().savePreferences({ name: "Bruno L." });

        expect(upsert).not.toHaveBeenCalled();
    });
});

describe("handleAuthChange", () => {
    it("adopts a session that shows up on its own, such as the confirmation link", async () => {
        await createUser(profile);

        await useSession.getState().handleAuthChange(session);

        expect(useSession.getState().isSignedIn).toBe(true);
        expect(useSession.getState().user?.uid).toBe("auth-uid");
    });

    it("ignores it when the device is already signed in", async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        await createUser(profile);
        await useSession.getState().logIn("bruno@correo.com", "12345678");
        upsert.mockClear();

        await useSession.getState().handleAuthChange(session);

        expect(upsert).not.toHaveBeenCalled();
    });

    it("ignores a sign-out reported by another tab", async () => {
        await useSession.getState().startLocal(profile);

        await useSession.getState().handleAuthChange(null);

        expect(useSession.getState().user).not.toBeNull();
    });

    it("stops claiming a session that another tab closed, since it also cleared the device", async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        await createUser(profile);
        await useSession.getState().logIn("bruno@correo.com", "12345678");

        // Signing out in another tab wipes the replica both tabs share.
        await db.users.clear();
        await useSession.getState().handleAuthChange(null);

        expect(useSession.getState().isSignedIn).toBe(false);
        expect(useSession.getState().user).toBeNull();
    });

    it("keeps the device's data when the session ends on its own, such as expiring", async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        await createUser(profile);
        await useSession.getState().logIn("bruno@correo.com", "12345678");

        await useSession.getState().handleAuthChange(null);

        // Anything still on the device is kept: nothing is lost by a lapsed
        // session, and signing in again brings it back in sync.
        expect(useSession.getState().isSignedIn).toBe(false);
        expect(useSession.getState().user?.uid).toBe("auth-uid");
    });
});

describe("changePassword", () => {
    beforeEach(async () => {
        vi.mocked(auth.signIn).mockResolvedValue(session);
        await createUser(profile);
        await useSession.getState().logIn("bruno@correo.com", "12345678");
    });

    it("stops claiming a session the server no longer has, and says what to do", async () => {
        vi.mocked(auth.updatePassword).mockRejectedValue(new AuthSessionMissingError());

        await expect(useSession.getState().changePassword("nueva-clave")).rejects.toThrow(
            /Tu sesión se cerró/,
        );
        expect(useSession.getState().isSignedIn).toBe(false);
        expect(useSession.getState().user?.uid).toBe("auth-uid");
    });

    it("keeps the session for any other failure, which the screen reports as is", async () => {
        vi.mocked(auth.updatePassword).mockRejectedValue(
            new Error("New password should be different"),
        );

        await expect(useSession.getState().changePassword("la-misma-clave")).rejects.toThrow(
            "should be different",
        );
        expect(useSession.getState().isSignedIn).toBe(true);
    });
});
