import { db } from "../lib/db";
import { newId, now } from "../lib/id";
import type { Contact, DebtPermission } from "../types";
import { debtsOfContact, detachContact } from "./debts";

/**
 * What the user names a person. Linking them to an account of the App is the
 * server's to say (decision 111), and what that person may do to the user is
 * set apart, with `setDebtPermission`.
 */
export type ContactInput = Pick<Contact, "name">;

/**
 * What purging a person would do, for the confirmation: the splits of
 * recurrences they had a part in go with them, their settled debts stay
 * without a person, and an open debt keeps them from being purged at all.
 */
export interface ContactPurgePreview {
    splits: number;
    openDebts: number;
    settledDebts: number;
}

/**
 * Every person of the user's circle, deleted ones included: what they took
 * part in keeps showing their name (RF8). Alphabetical, as pickers show them.
 */
export async function listContacts(userId: string): Promise<Contact[]> {
    const contacts = await db.contacts.where("userId").equals(userId).toArray();
    return contacts.sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/**
 * Adds a person with just a name (RF8). With no account of the App behind
 * them, there is nothing to connect or ask permission for yet.
 */
export async function createContact(userId: string, input: ContactInput): Promise<Contact> {
    const timestamp = now();
    const contact: Contact = {
        id: newId(),
        userId,
        linkedUserId: null,
        name: checkName(input.name),
        status: "NONE",
        debtPermission: "NONE",
        createdAt: timestamp,
        updatedAt: timestamp,
        deletedAt: null,
    };
    await db.contacts.add(contact);
    return contact;
}

/**
 * A person's name, trimmed, failing when there is none or it is too long.
 */
function checkName(name: string): string {
    const trimmed = name.trim();
    if (trimmed === "") throw new Error("Ponle un nombre a la persona");
    if (trimmed.length > 60) throw new Error("Máximo 60 caracteres");
    return trimmed;
}

/**
 * Renames a person. A deleted one is restored first, like a category.
 */
export async function updateContact(id: string, input: ContactInput): Promise<Contact> {
    const current = await requireContact(id);
    if (current.deletedAt) throw new Error("La persona está eliminada: restáurala para editarla");

    const updated: Contact = { ...current, name: checkName(input.name), updatedAt: now() };
    await db.contacts.put(updated);
    return updated;
}

/**
 * What the user lets the person do to them once linked (RF8): nothing, debts
 * that wait for the user's approval, or debts that count right away. Set
 * before inviting them or accepting their invitation, and changeable later.
 */
export async function setDebtPermission(
    id: string,
    debtPermission: DebtPermission,
): Promise<Contact> {
    const current = await requireContact(id);
    if (current.debtPermission === debtPermission) return current;

    const updated: Contact = { ...current, debtPermission, updatedAt: now() };
    await db.contacts.put(updated);
    return updated;
}

/**
 * Looks a person up, failing when they do not exist.
 */
async function requireContact(id: string): Promise<Contact> {
    const contact = await db.contacts.get(id);
    if (!contact) throw new Error(`No existe la persona ${id}`);
    return contact;
}

/**
 * Logical deletion (decision 6): the person leaves pickers, but keeps their
 * name wherever they already were. Their splits stay in force, since what
 * was agreed did not change (decision 46).
 */
export async function deleteContact(id: string): Promise<Contact> {
    const current = await requireContact(id);
    if (current.deletedAt) return current;

    const timestamp = now();
    const deleted: Contact = { ...current, deletedAt: timestamp, updatedAt: timestamp };
    await db.contacts.put(deleted);
    return deleted;
}

/**
 * Undoes a logical deletion.
 */
export async function restoreContact(id: string): Promise<Contact> {
    const current = await requireContact(id);
    const restored: Contact = { ...current, deletedAt: null, updatedAt: now() };
    await db.contacts.put(restored);
    return restored;
}

/**
 * How many live splits a person has, which is what purging them removes and
 * what deleting them warns about.
 */
export async function countSplitsOf(id: string): Promise<number> {
    const splits = await db.recurringSplits.where("contactId").equals(id).toArray();
    return splits.filter((split) => !split.deletedAt).length;
}

/**
 * What purging a deleted person will take with them.
 */
export async function contactPurgePreview(id: string): Promise<ContactPurgePreview> {
    await requireContact(id);
    const debts = await debtsOfContact(id);
    return { splits: await countSplitsOf(id), openDebts: debts.open, settledDebts: debts.settled };
}

/**
 * Physical deletion of a person already deleted logically (MODEL.md §
 * Contact). Not while they have open debts: a debt still owed with nobody on
 * the other side means nothing. Their settled debts stay without a person,
 * and their splits go with them, since a part of nobody means nothing
 * (decision 46).
 *
 * Requiring the logical deletion first is what makes it a two-step decision,
 * since this one cannot be undone.
 */
export async function purgeContact(id: string): Promise<void> {
    await db.transaction("rw", db.contacts, db.recurringSplits, db.debts, async () => {
        const current = await requireContact(id);
        if (!current.deletedAt) throw new Error("Solo se puede purgar una persona ya eliminada");
        const { open } = await debtsOfContact(id);
        if (open > 0) {
            throw new Error(
                `${current.name} tiene ${String(open)} ${open === 1 ? "deuda abierta" : "deudas abiertas"}: salda o anula antes de purgarla`,
            );
        }

        await detachContact(id, now());
        await db.recurringSplits.where("contactId").equals(id).delete();
        await db.contacts.delete(id);
    });
}
