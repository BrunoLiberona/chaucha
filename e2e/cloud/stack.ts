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
};

/**
 * Creates a confirmed account straight through the stack's admin API: what
 * is under test is syncing, not signing up, which has its own path in RF1.
 */
export async function createAccountInCloud(): Promise<{ email: string; password: string }> {
    const email = `rf12-${crypto.randomUUID()}@example.test`;
    const password = crypto.randomUUID();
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
