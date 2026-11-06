/// <reference types="vite/client" />

/**
 * Declares the environment variables the application uses. Without this,
 * `import.meta.env.VITE_*` is `any` and type checking is lost exactly at the
 * boundary where configuration data comes in.
 *
 * They are optional on purpose: RF1 requires the app to run without credentials.
 */
interface ImportMetaEnv {
    readonly VITE_SUPABASE_URL?: string;
    readonly VITE_SUPABASE_ANON_KEY?: string;
    readonly VITE_PUBLIC_URL?: string;
    readonly VITE_FCM_CONFIGURED?: string;
}

interface ImportMeta {
    readonly env: ImportMetaEnv;
}
