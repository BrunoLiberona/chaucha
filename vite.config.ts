import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { existsSync } from "node:fs";

// The Android app registers for push notifications only when built with its
// Firebase config (decision 152): without it, the native plugin crashes the app.
process.env.VITE_FCM_CONFIGURED = existsSync("android/app/google-services.json") ? "true" : "";

export default defineConfig({
    plugins: [react(), tailwindcss()],
    test: {
        // The code under test touches the DOM, IndexedDB and `navigator`, so it
        // needs a browser-like environment rather than bare Node.
        environment: "jsdom",
        setupFiles: ["./src/test/setup.ts"],
        // Unit and integration tests live next to the code they cover. The
        // end-to-end suite is Playwright's and lives in `e2e/`.
        include: ["src/**/*.test.{ts,tsx}"],
        // A mock left behind by one test must never reach the next one.
        restoreMocks: true,
        clearMocks: true,
        // Each jsdom worker takes about 500 MB. The default of one per core
        // (21 on a 22-thread laptop) exhausts 16 GB of RAM and freezes the machine.
        maxWorkers: 4,
    },
});
