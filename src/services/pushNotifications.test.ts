import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Capacitor } from "@capacitor/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { startPush, stopPushForUser } from "./pushNotifications";
import { syncNow } from "./sync";
import { requireSupabase } from "../lib/supabase";

/**
 * RF12b. The Android app's side of push notifications (decision 152): the
 * phone registers for the signed-in account, a tap opens `/avisos`, and
 * signing out stops it. The native plugin does not exist in jsdom, so it is
 * replaced; the cloud goes through the mocked `src/lib/supabase.ts`.
 */
vi.mock("../lib/supabase", () => ({
    getSupabase: vi.fn(),
    requireSupabase: vi.fn(),
    isSupabaseConfigured: true,
}));

vi.mock("./sync", () => ({ syncNow: vi.fn() }));

type Listener = (event: unknown) => void;
const listeners = new Map<string, Listener>();

const plugin = vi.hoisted(() => ({
    addListener: vi.fn(),
    checkPermissions: vi.fn(),
    requestPermissions: vi.fn(),
    createChannel: vi.fn(),
    register: vi.fn(),
    unregister: vi.fn(),
}));

vi.mock("@capacitor/push-notifications", () => ({ PushNotifications: plugin }));

let rpc: ReturnType<typeof vi.fn>;

beforeEach(() => {
    vi.stubEnv("VITE_FCM_CONFIGURED", "true");
    listeners.clear();
    rpc = vi.fn().mockResolvedValue({ data: null, error: null });
    vi.mocked(requireSupabase).mockReturnValue({ rpc } as unknown as SupabaseClient);
    plugin.addListener.mockImplementation((name: string, listener: Listener) => {
        listeners.set(name, listener);
        return Promise.resolve({ remove: () => Promise.resolve() });
    });
    plugin.checkPermissions.mockResolvedValue({ receive: "prompt" });
    plugin.requestPermissions.mockResolvedValue({ receive: "granted" });
    plugin.createChannel.mockResolvedValue(undefined);
    plugin.register.mockResolvedValue(undefined);
    plugin.unregister.mockResolvedValue(undefined);
});

afterEach(() => {
    vi.unstubAllEnvs();
});

describe("push notifications", () => {
    it("does nothing on the web, which has no phone to notify", () => {
        const stop = startPush(vi.fn());
        stop();

        expect(plugin.addListener).not.toHaveBeenCalled();
        expect(plugin.register).not.toHaveBeenCalled();
    });

    it("registers the phone for the signed-in account once the user allows it", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);

        startPush(vi.fn());
        await vi.waitFor(() => {
            expect(plugin.register).toHaveBeenCalled();
        });
        listeners.get("registration")?.({ value: "fcm-token" });

        expect(plugin.requestPermissions).toHaveBeenCalled();
        expect(plugin.createChannel).toHaveBeenCalledWith(
            expect.objectContaining({ id: "avisos" }),
        );
        expect(rpc).toHaveBeenCalledWith("register_push_token", { token: "fcm-token" });
    });

    it("never registers when the app was built without Firebase, which would crash it", () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        vi.stubEnv("VITE_FCM_CONFIGURED", "");

        startPush(vi.fn());

        expect(plugin.addListener).not.toHaveBeenCalled();
        expect(plugin.register).not.toHaveBeenCalled();
    });

    it("never registers a phone whose user said no", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        plugin.requestPermissions.mockResolvedValue({ receive: "denied" });

        startPush(vi.fn());
        await vi.waitFor(() => {
            expect(plugin.requestPermissions).toHaveBeenCalled();
        });

        expect(plugin.register).not.toHaveBeenCalled();
    });

    it("opens /avisos from a tapped notification", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        const open = vi.fn();

        startPush(open);
        await vi.waitFor(() => {
            expect(listeners.has("pushNotificationActionPerformed")).toBe(true);
        });
        listeners.get("pushNotificationActionPerformed")?.({
            notification: { data: { route: "/avisos" } },
        });

        expect(open).toHaveBeenCalledWith("/avisos");
    });

    it("brings down the row of one that arrives with the app open, without holding the screens", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        const open = vi.fn();

        startPush(open);
        await vi.waitFor(() => {
            expect(listeners.has("pushNotificationReceived")).toBe(true);
        });
        listeners.get("pushNotificationReceived")?.({});

        expect(syncNow).toHaveBeenCalled();
        expect(open).not.toHaveBeenCalled();
    });

    it("stops sending this account's notifications to the phone on signing out", async () => {
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        startPush(vi.fn());
        await vi.waitFor(() => {
            expect(listeners.has("registration")).toBe(true);
        });
        listeners.get("registration")?.({ value: "fcm-token" });

        await stopPushForUser();

        expect(rpc).toHaveBeenCalledWith("unregister_push_token", { token: "fcm-token" });
        expect(plugin.unregister).toHaveBeenCalled();
    });
});
