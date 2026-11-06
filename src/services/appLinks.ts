import { App } from "@capacitor/app";
import { Capacitor } from "@capacitor/core";
import { publicOrigin } from "../lib/platform";

/**
 * RF12b. In the Android app, a link to the site that Android hands to the app
 * instead of the browser (decision 159): an invitation (`/conectar#token`)
 * opens on the same screen inside the app. Both the link that started the app
 * and the one that reached it while open are followed, once each. On the web
 * nothing of this runs. Returns what stops listening.
 */
export function startAppLinks(open: (route: string) => void): () => void {
    if (!Capacitor.isNativePlatform()) return () => undefined;
    const site = new URL(publicOrigin()).host;
    let last: string | null = null;

    /**
     * Opens the screen a link of the site points to, ignoring any other link
     * and the one just followed.
     */
    function follow(url: string): void {
        const parsed = new URL(url);
        if (parsed.host !== site || url === last) return;
        last = url;
        open(`${parsed.pathname}${parsed.search}${parsed.hash}`);
    }

    const listener = App.addListener("appUrlOpen", ({ url }) => {
        follow(url);
    });
    void App.getLaunchUrl().then((launch) => {
        if (launch?.url) follow(launch.url);
    });

    return () => {
        void listener.then((handle) => handle.remove());
    };
}
