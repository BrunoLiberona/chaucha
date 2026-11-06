import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { requireSupabase } from "../lib/supabase";
import { syncNow } from "./sync";

/**
 * RF12b. Push notifications in the Android app (decision 152): what waits for
 * the user in `/avisos` also reaches their phone. The server words and sends
 * each message (`0029_push.sql`); the device only says where to send it, and
 * stops it on signing out. On the web nothing of this runs.
 */

let registered: string | null = null;

/**
 * Asks for permission once an account backs the device, registers the phone
 * for its notifications, and listens for them: one that arrives while the app
 * is open brings its row down, and one tapped opens `/avisos`, where `open`
 * waits for that row. Returns what
 * stops listening.
 */
export function startPush(open: (route: string) => void): () => void {
    // Built without Firebase, registering would crash the app.
    if (!Capacitor.isNativePlatform() || !import.meta.env.VITE_FCM_CONFIGURED) {
        return () => undefined;
    }

    const listeners = Promise.all([
        PushNotifications.addListener("registration", ({ value }) => {
            registered = value;
            void register(value);
        }),
        PushNotifications.addListener("pushNotificationReceived", () => {
            syncNow();
        }),
        PushNotifications.addListener("pushNotificationActionPerformed", ({ notification }) => {
            const data = notification.data as { route?: string } | undefined;
            open(data?.route ?? "/avisos");
        }),
    ]);

    void (async () => {
        await listeners;
        // Android 13 and later ask the user; earlier ones grant it with the install.
        let permission = await PushNotifications.checkPermissions();
        if (permission.receive === "prompt") {
            permission = await PushNotifications.requestPermissions();
        }
        if (permission.receive !== "granted") return;

        // The channel the server names, so the user can silence it apart.
        await PushNotifications.createChannel({
            id: "avisos",
            name: "Avisos de tus personas",
            description: "Deudas por responder, pagos por anotar y novedades",
            importance: 4,
        });
        await PushNotifications.register();
    })().catch(() => {
        // Without Firebase configured or permission, the app works without push.
    });

    return () => {
        void listeners.then((handles) => {
            for (const handle of handles) void handle.remove();
        });
    };
}

/**
 * Tells the cloud this phone receives the signed-in user's notifications. Not
 * reaching it is fine: the next start registers it again.
 */
async function register(token: string): Promise<void> {
    try {
        const { error } = await requireSupabase().rpc("register_push_token", { token });
        if (error) throw error;
    } catch {
        // Offline: the next start tries again.
    }
}

/**
 * Stops sending the user's notifications to this phone, before signing out:
 * the next account on it must not receive them. Best effort, since signing
 * out never waits on the cloud.
 */
export async function stopPushForUser(): Promise<void> {
    if (!Capacitor.isNativePlatform() || !registered) return;
    const token = registered;
    registered = null;
    try {
        await requireSupabase().rpc("unregister_push_token", { token });
        await PushNotifications.unregister();
    } catch {
        // The token stays until FCM drops it or another account takes it.
    }
}
