import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end suite. It drives a real browser against a real Vite server, which
 * is the only place where IndexedDB persistence across reloads, the route
 * guards and offline mode can be seen working together.
 *
 * The server runs in `test` mode so it picks up `.env.test`, which deliberately
 * leaves the Supabase credentials empty: these paths are RF1's local mode, and
 * they must not depend on anyone's `.env`.
 */
export default defineConfig({
    testDir: "./e2e",
    // RF12 against the local stack runs on its own: playwright.cloud.config.ts.
    testIgnore: "cloud/**",
    fullyParallel: true,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 2 : 0,
    reporter: process.env.CI ? "github" : "list",

    use: {
        baseURL: "http://localhost:5173",
        // Kept only for the retry of a failed test: traces are heavy, and this
        // is where they earn their weight.
        trace: "on-first-retry",
    },

    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],

    webServer: {
        command: "npm run dev -- --mode test",
        url: "http://localhost:5173",
        reuseExistingServer: !process.env.CI,
        stdout: "ignore",
        stderr: "pipe",
    },
});
