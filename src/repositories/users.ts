import { db } from "../lib/db";
import { newId, now } from "../lib/id";
import type { Currency, User } from "../types";

/**
 * Minimum data needed to register the device's user.
 */
export interface CreateUserInput {
    name: string;
    baseCurrency: Currency;
    timezone: string;
    uid?: string | null;
    email?: string | null;
}

/**
 * A device holds one user at a time. The table is plural for consistency with
 * the rest of the schema, and so that signing out and into another account
 * needs no special case.
 */
export async function getCurrentUser(): Promise<User | null> {
    const users = await db.users.toArray();
    const active = users.filter((u) => !u.deletedAt);
    return active[0] ?? null;
}

/**
 * Creates the device's user. In local mode `uid` and `email` stay null
 * (decision 18).
 */
export async function createUser(input: CreateUserInput): Promise<User> {
    const timestamp = now();
    const user: User = {
        id: newId(),
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
        name: input.name.trim(),
        baseCurrency: input.baseCurrency,
        timezone: input.timezone,
        uid: input.uid ?? null,
        email: input.email ?? null,
    };
    await db.users.add(user);
    return user;
}

export type UserPatch = Partial<Pick<User, "name" | "baseCurrency" | "timezone" | "uid" | "email">>;

/**
 * Applies changes and refreshes `updatedAt`, which is what orders conflict
 * resolution.
 */
export async function updateUser(id: string, patch: UserPatch): Promise<User> {
    await db.users.update(id, { ...patch, updatedAt: now() });
    const updated = await db.users.get(id);
    if (!updated) throw new Error(`No existe el usuario ${id}`);
    return updated;
}
