import type { Session } from "@supabase/supabase-js";
import { db } from "../lib/db";
import { requireSupabase } from "../lib/supabase";
import { getCurrentUser, updateUser } from "../repositories/users";
import type { User } from "../types";

/**
 * Synchronization of the `User` entity (RF1). The rest of RF12 — mutation
 * queue, incremental pull, conflict resolution — arrives with the other
 * entities; this holds only the piece RF1 needs: adopting a session and leaving
 * the user row consistent between device and cloud.
 */

/**
 * Shape of the `users` row in Postgres, in snake_case.
 */
interface RemoteUser {
    id: string;
    uid: string;
    name: string;
    email: string | null;
    base_currency: string;
    timezone: string;
    created_at: string;
    updated_at: string;
    deleted_at: string | null;
}

/**
 * Translates the remote row into the client model.
 */
function toLocal(row: RemoteUser): User {
    return {
        id: row.id,
        uid: row.uid,
        name: row.name,
        email: row.email,
        baseCurrency: row.base_currency,
        timezone: row.timezone,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
    };
}

/**
 * Translates the client model into the remote row.
 */
function toRemote(user: User): RemoteUser {
    if (!user.uid) throw new Error("No se puede subir un usuario sin uid");
    return {
        id: user.id,
        uid: user.uid,
        name: user.name,
        email: user.email ?? null,
        base_currency: user.baseCurrency,
        timezone: user.timezone,
        created_at: user.createdAt,
        updated_at: user.updatedAt,
        deleted_at: user.deletedAt ?? null,
    };
}

/**
 * Looks up an account's user. Null when the account has no row of its own yet.
 */
async function fetchRemoteUser(uid: string): Promise<User | null> {
    const supabase = requireSupabase();
    // Without generated database types PostgREST returns `any`; the generic on
    // `maybeSingle` is what restores type checking at this boundary.
    const { data, error } = await supabase
        .from("users")
        .select("*")
        .eq("uid", uid)
        .maybeSingle<RemoteUser>();

    if (error) throw error;
    return data ? toLocal(data) : null;
}

/**
 * Uploads the user, creating or updating it according to its `id`.
 */
export async function pushUser(user: User): Promise<void> {
    const supabase = requireSupabase();
    const { error } = await supabase.from("users").upsert(toRemote(user), { onConflict: "id" });
    if (error) throw error;
}

/**
 * Reconciles a freshly obtained session with whatever is on the device.
 *
 * Two paths, and the difference matters:
 *
 * - **The account already has a user in the cloud** — either an existing
 *   account was signed into, or the page was reloaded with a live session. The
 *   cloud's user row wins. If it is a different user from the one on the device,
 *   the whole replica is replaced, accounts included: Settings warns about it
 *   before signing in, and leaving them would keep rows pointing at a user no
 *   longer on the device. If it is the same user, their data stays: until RF12
 *   uploads it, the device holds the only copy.
 * - **The account has no user** — this is the sign-up of someone who had been
 *   using the app in local mode. The local row keeps its `id` and only gets
 *   `uid` and `email` filled in (decision 18), which is what later allows
 *   uploading everything already created without reassigning its `userId`.
 *
 * Merging the local data into the existing account instead of discarding it is
 * RF12's job, once there is a queue to upload it through.
 */
export async function adoptSession(session: Session): Promise<User> {
    // Find out whether the account already came with data in the cloud.
    const uid = session.user.id;
    const email = session.user.email ?? null;
    const remote = await fetchRemoteUser(uid);

    // An existing account was signed into: the cloud wins.
    if (remote) {
        const local = await getCurrentUser();
        await db.transaction("rw", db.tables, async () => {
            if (local?.id !== remote.id) {
                await Promise.all(db.tables.map((table) => table.clear()));
            }
            await db.users.put(remote);
        });
        return remote;
    }

    // This is the sign-up of someone who was in local mode, so a local row must
    // exist; without one there is nothing to migrate nor to associate.
    const local = await getCurrentUser();
    if (!local) {
        throw new Error(
            "La cuenta no tiene un usuario asociado y no hay datos locales que migrar.",
        );
    }

    // The row keeps its `id` and only gains `uid` and `email` (decision 18).
    const migrated = await updateUser(local.id, { uid, email });
    await pushUser(migrated);
    return migrated;
}
