import type { Page } from "@playwright/test";

/**
 * The local Supabase stack the cloud suite runs against. The keys are the
 * demo ones every local stack signs with, not secrets; the environment moves
 * them, as on a machine where Windows reserved the default ports.
 */
export const LOCAL_STACK = {
    url: process.env.SUPABASE_URL ?? "http://127.0.0.1:54321",
    anonKey:
        process.env.SUPABASE_ANON_KEY ??
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0",
    serviceKey:
        process.env.SUPABASE_SERVICE_ROLE_KEY ??
        "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU",
    /** Mailpit, where the stack's emails land instead of being sent. */
    mailpit: process.env.MAILPIT_URL ?? "http://127.0.0.1:54324",
};

/**
 * Creates a confirmed account straight through the stack's admin API: what
 * is under test is syncing, not signing up, which has its own path in RF1.
 */
export async function createAccountInCloud(): Promise<{ email: string; password: string }> {
    const email = `rf12-${crypto.randomUUID()}@example.test`;
    const password = `Clave-${crypto.randomUUID()}`;
    const response = await fetch(`${LOCAL_STACK.url}/auth/v1/admin/users`, {
        method: "POST",
        headers: {
            apikey: LOCAL_STACK.serviceKey,
            Authorization: `Bearer ${LOCAL_STACK.serviceKey}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify({ email, password, email_confirm: true }),
    });
    if (!response.ok) {
        throw new Error(`The local stack did not create the account: ${await response.text()}`);
    }
    return { email, password };
}

/**
 * Signs an account up through the public API, as the app would, leaving it
 * waiting on its confirmation email.
 */
export async function signUpInCloud(): Promise<{ email: string; password: string }> {
    const email = `rf1-${crypto.randomUUID()}@example.test`;
    const password = `Clave-${crypto.randomUUID()}`;
    const response = await fetch(`${LOCAL_STACK.url}/auth/v1/signup`, {
        method: "POST",
        headers: { apikey: LOCAL_STACK.anonKey, "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
    });
    if (!response.ok) {
        throw new Error(`The local stack did not sign the account up: ${await response.text()}`);
    }
    return { email, password };
}

/**
 * The emails Mailpit holds for an address, newest first.
 */
export async function emailsTo(email: string): Promise<{ ID: string }[]> {
    const query = encodeURIComponent(`to:"${email}"`);
    const response = await fetch(`${LOCAL_STACK.mailpit}/api/v1/search?query=${query}`);
    const { messages } = (await response.json()) as { messages: { ID: string }[] };
    return messages;
}

/**
 * The confirmation link of the newest email to an address, sent back to
 * `origin`. The stack sends every link to its `site_url`, where nothing is
 * listening during the suite; GoTrue takes any port of that same host.
 */
export async function confirmationLink(email: string, origin: string): Promise<string> {
    const [newest] = await emailsTo(email);
    const response = await fetch(`${LOCAL_STACK.mailpit}/api/v1/message/${newest.ID}`);
    const { Text } = (await response.json()) as { Text: string };
    const link = /https?:\/\/\S+\/auth\/v1\/verify\S+/.exec(Text)?.[0];
    if (!link) throw new Error(`No confirmation link in the email to ${email}`);

    const url = new URL(link);
    url.searchParams.set("redirect_to", origin);
    return url.toString();
}

/**
 * Waits, as a person would, for the screens the app holds while it brings
 * down what is new (decision 154) before typing or clicking on them: held,
 * they take neither.
 */
export async function waitsForTheCloud(page: Page): Promise<void> {
    const cover = page.locator("[data-catch-up]");
    await page.addLocatorHandler(cover, async () => {
        await cover.waitFor({ state: "detached" });
    });
}
