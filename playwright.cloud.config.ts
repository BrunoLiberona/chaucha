import { defineConfig, devices } from "@playwright/test";
import { LOCAL_STACK } from "./e2e/cloud/stack";

/**
 * RF12 end to end: two devices of the same account against the local
 * Supabase stack, which has to be up (`supabase start`). The two devices are
 * two origins of the same server, `localhost` and `127.0.0.1`, each with its
 * own replica and session, in browser contexts of their own.
 *
 * The server gets the stack's address and key from the environment, which
 * wins over any `.env`; `SUPABASE_URL` and the keys move it to a stack on
 * other ports. It runs one test at a time: each signs into a fresh account,
 * but cutting the connection is easier to follow without company.
 */
export default defineConfig({
    testDir: "./e2e/cloud",
    workers: 1,
    forbidOnly: Boolean(process.env.CI),
    retries: process.env.CI ? 2 : 0,
    reporter: process.env.CI ? "github" : "list",
    timeout: 90_000,

    use: {
        // The failure this suite has shown is intermittent: keep the trace of
        // the attempt that failed, not only of a retry that may pass.
        trace: "retain-on-failure",
    },

    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],

    webServer: {
        command: "npx vite --port 5176 --strictPort --host ::",
        url: "http://127.0.0.1:5176",
        reuseExistingServer: false,
        env: {
            VITE_SUPABASE_URL: LOCAL_STACK.url,
            VITE_SUPABASE_ANON_KEY: LOCAL_STACK.anonKey,
        },
        stdout: "ignore",
        stderr: "pipe",
    },
});
