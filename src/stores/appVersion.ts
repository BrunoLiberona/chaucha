import { Capacitor } from "@capacitor/core";
import { create } from "zustand";
import { installedBuild, latestBuild, minimumBuild } from "../services/appVersion";

/**
 * Which version of the Android app this is and whether it can go on
 * (decision 172). On the web everything stays empty: it is always the last.
 */
interface AppVersionState {
    installed: number | null;
    latest: number | null;
    /** Below the minimum, with a newer one to install. */
    outdated: boolean;

    /** Asks again, on opening the app and on coming back to it. */
    check: () => Promise<void>;
}

export const useAppVersion = create<AppVersionState>((set) => ({
    installed: null,
    latest: null,
    outdated: false,

    async check() {
        if (!Capacitor.isNativePlatform()) return;
        const installed = await installedBuild();
        set({ installed });

        // What cannot be asked never blocks: offline, the app works as always.
        // Nor does a minimum nothing published satisfies, which would leave
        // no way out.
        const [minimum, latest] = await Promise.all([minimumBuild(), latestBuild()]);
        set({
            latest,
            outdated:
                minimum !== null && installed < minimum && (latest === null || latest > installed),
        });
    },
}));
