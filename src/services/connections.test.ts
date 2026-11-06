import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Capacitor } from "@capacitor/core";
import {
    acceptInvite,
    cancelInvite,
    createInvite,
    previewInvite,
    rejectInvite,
    unlinkContact,
} from "./connections";
import { syncNow } from "./sync";
import { requireSupabase } from "../lib/supabase";
import type { Contact } from "../types";

/**
 * RF12b. The calls to the connection functions of `0019_connections.sql`,
 * against the mocked `src/lib/supabase.ts` (CLAUDE.md § Testing): what goes
 * up, what comes back, the words for each refusal, and the sync turn that
 * brings the link down.
 */
vi.mock("../lib/supabase", () => ({
    getSupabase: vi.fn(),
    requireSupabase: vi.fn(),
    isSupabaseConfigured: true,
}));

vi.mock("./sync", () => ({ syncNow: vi.fn() }));

const pauly: Contact = {
    id: "pauly",
    userId: "user-1",
    linkedUserId: null,
    name: "Pauly",
    status: "NONE",
    debtPermission: "MANUAL_REVIEW",
    createdAt: "2026-10-20T12:00:00.000Z",
    updatedAt: "2026-10-20T12:00:00.000Z",
    deletedAt: null,
};

let rpc: ReturnType<typeof vi.fn>;

beforeEach(() => {
    rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    vi.mocked(requireSupabase).mockReturnValue({ rpc } as unknown as SupabaseClient);
    vi.mocked(syncNow).mockClear();
});

describe("createInvite", () => {
    it("sends the person as Postgres stores it and returns a link with the token in the hash", async () => {
        // The person goes along because the outbox may not have uploaded it
        // yet; the hash never reaches a server's logs.
        rpc.mockResolvedValue({ data: "abc123", error: null });

        const link = await createInvite(pauly);

        expect(rpc).toHaveBeenCalledWith("create_invite", {
            contact: expect.objectContaining({
                id: "pauly",
                user_id: "user-1",
                debt_permission: "MANUAL_REVIEW",
            }) as unknown,
        });
        expect(link).toBe(`${window.location.origin}/conectar#abc123`);
        expect(syncNow).toHaveBeenCalled();
    });

    it("points the link to the deployed site from the Android app, whose own origin leads nowhere", async () => {
        // Inside the app the page is https://localhost: a link with that origin
        // would open nothing on the other person's phone.
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        rpc.mockResolvedValue({ data: "abc123", error: null });

        const link = await createInvite(pauly);

        expect(link).toBe("https://chaucha.vercel.app/conectar#abc123");
    });
});

describe("answering an invitation", () => {
    it("reads what the link says without changing anything", async () => {
        rpc.mockResolvedValue({ data: { status: "PENDING", name: "Pauly" }, error: null });

        expect(await previewInvite("abc123")).toEqual({ status: "PENDING", name: "Pauly" });
        expect(rpc).toHaveBeenCalledWith("preview_invite", { token: "abc123" });
        expect(syncNow).not.toHaveBeenCalled();
    });

    it("accepts as the person given, and rejects by the token alone", async () => {
        await acceptInvite("abc123", pauly);
        await rejectInvite("def456");

        expect(rpc).toHaveBeenCalledWith("accept_invite", {
            token: "abc123",
            contact: expect.objectContaining({ id: "pauly" }) as unknown,
        });
        expect(rpc).toHaveBeenCalledWith("reject_invite", { token: "def456" });
        expect(syncNow).toHaveBeenCalledTimes(2);
    });

    it("says in words why a link cannot be answered", async () => {
        rpc.mockResolvedValue({ data: null, error: { message: "invite_expired" } });

        await expect(acceptInvite("abc123", pauly)).rejects.toThrow("El enlace venció");
        expect(syncNow).not.toHaveBeenCalled();
    });

    it("says the cloud could not be reached when the request fails", async () => {
        rpc.mockRejectedValue(new TypeError("Failed to fetch"));

        await expect(rejectInvite("abc123")).rejects.toThrow("No se pudo conectar con la nube");
    });
});

describe("cancelInvite and unlinkContact", () => {
    it("go by the person's id", async () => {
        await cancelInvite("pauly");
        await unlinkContact("pauly");

        expect(rpc).toHaveBeenCalledWith("cancel_invite", { contact_id: "pauly" });
        expect(rpc).toHaveBeenCalledWith("unlink_contact", { contact_id: "pauly" });
    });

    it("say why a person cannot be unlinked", async () => {
        rpc.mockResolvedValue({ data: null, error: { message: "contact_unavailable" } });

        await expect(unlinkContact("pauly")).rejects.toThrow("ya está vinculada");
    });
});
