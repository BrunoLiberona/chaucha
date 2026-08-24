import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

/**
 * RF1 requires the application to work fully without an account, so missing
 * credentials cannot be an error: without them the app runs in local mode and
 * the only thing disabled is signing up.
 */
export const isSupabaseConfigured = Boolean(url) && Boolean(anonKey);

let client: SupabaseClient | null = null;

/** Returns the client, or null when the project has no credentials. */
export function getSupabase(): SupabaseClient | null {
    // The check is repeated here instead of reusing `isSupabaseConfigured`
    // because this is the one that lets TypeScript rule out `undefined`.
    if (!url || !anonKey) return null;

    client ??= createClient(url, anonKey);
    return client;
}

/** For flows that already verified there is a cloud behind. */
export function requireSupabase(): SupabaseClient {
    const supabase = getSupabase();
    if (!supabase) {
        throw new Error(
            "Supabase no está configurado. Copia .env.example a .env y completa las credenciales.",
        );
    }
    return supabase;
}
