import { App } from "@capacitor/app";
import { getSupabase } from "../lib/supabase";

/**
 * The build the Android app runs: the commit count it was compiled at, which
 * the user sees as `1.<build>`.
 */
export async function installedBuild(): Promise<number> {
    return Number((await App.getInfo()).build);
}

/**
 * The oldest build that still works, which only the cloud knows (decision
 * 172), or null when it cannot be asked.
 */
export async function minimumBuild(): Promise<number | null> {
    const supabase = getSupabase();
    if (!supabase) return null;
    try {
        const { data } = await supabase
            .from("app_versions")
            .select("minimum_build")
            .eq("platform", "android")
            .maybeSingle<{ minimum_build: number }>();
        return data?.minimum_build ?? null;
    } catch {
        return null;
    }
}

/**
 * The build of the last published release, or null when it cannot be asked.
 */
export async function latestBuild(): Promise<number | null> {
    try {
        const response = await fetch(
            "https://api.github.com/repos/BrunoLiberona/chaucha/releases/latest",
        );
        if (!response.ok) return null;
        const release = (await response.json()) as { tag_name?: string };
        const build = /^android-(\d+)$/.exec(release.tag_name ?? "")?.[1];
        return build ? Number(build) : null;
    } catch {
        return null;
    }
}
