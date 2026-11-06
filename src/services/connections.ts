import { requireSupabase } from "../lib/supabase";
import { publicOrigin } from "../lib/platform";
import type { Contact } from "../types";
import { toRemoteRow } from "./rows";
import { syncNow } from "./sync";

/**
 * RF8, RF12b. Connections between users of the App, through the functions of
 * `0019_connections.sql`: they need the cloud, and the server writes the link
 * itself (decision 111), so none of this goes through the outbox. The person
 * goes along as it is on this device, since the outbox may not have uploaded
 * it yet. Each call ends with a sync turn, which brings the link down.
 */

/** How an invitation stands for whoever opened its link. */
export type InviteStatus = "PENDING" | "OWN" | "ANSWERED" | "EXPIRED" | "CONNECTED" | "INVALID";

/** An invitation as its link shows it: the inviter's name only while it can be answered. */
export interface InvitePreview {
    status: InviteStatus;
    name?: string;
}

/**
 * Creates the invitation link for a person of the circle, valid for 7 days
 * (decision 110). An earlier link for the same person stops working.
 */
export async function createInvite(contact: Contact): Promise<string> {
    const token = await call<string>("create_invite", { contact: toRemoteRow(contact) });
    return `${publicOrigin()}/conectar#${token}`;
}

/**
 * What the link of a token says to the signed-in user.
 */
export async function previewInvite(token: string): Promise<InvitePreview> {
    return call<InvitePreview>("preview_invite", { token }, false);
}

/**
 * Accepts an invitation as the person of the circle given, already on this
 * device with what the inviter may do to the user.
 */
export async function acceptInvite(token: string, contact: Contact): Promise<void> {
    await call("accept_invite", { token, contact: toRemoteRow(contact) });
}

/**
 * Rejects an invitation; the inviter is told.
 */
export async function rejectInvite(token: string): Promise<void> {
    await call("reject_invite", { token });
}

/**
 * Gives up on inviting a person: the pending link stops working.
 */
export async function cancelInvite(contactId: string): Promise<void> {
    await call("cancel_invite", { contact_id: contactId });
}

/**
 * Unlinks a person from the account behind them; the other side is told.
 */
export async function unlinkContact(contactId: string): Promise<void> {
    await call("unlink_contact", { contact_id: contactId });
}

/**
 * Shares a debt that existed before its person was linked (decision 117);
 * its mirror and its new state come down with the sync turn.
 */
export async function shareDebt(debtId: string): Promise<void> {
    await call("share_debt", { debt_id: debtId });
}

/**
 * Calls one of the functions, failing with why in words, and runs a sync
 * turn afterwards when it changed something.
 */
async function call<T = null>(
    name: string,
    args: Record<string, unknown>,
    changes = true,
): Promise<T> {
    let response;
    try {
        response = await requireSupabase().rpc(name, args);
    } catch {
        throw new Error("No se pudo conectar con la nube. Revisa tu conexión.");
    }
    if (response.error) throw new Error(reasonOf(response.error.message));
    if (changes) syncNow();
    // Without generated database types the answer is `any`.
    return response.data as T;
}

/**
 * The words for an error the functions raise.
 */
function reasonOf(message: string): string {
    const reasons: Record<string, string> = {
        contact_unavailable: "Esa persona ya está vinculada a una cuenta o fue eliminada.",
        invite_invalid: "El enlace no es válido.",
        invite_own: "Es tu propia invitación.",
        invite_answered: "Ese enlace ya se usó o se canceló.",
        invite_expired: "El enlace venció. Pide uno nuevo.",
        invite_connected: "Ya están conectados.",
        debt_unavailable:
            "Solo se comparte una deuda abierta tuya que ya llegó a la nube. Espera a que se sincronice.",
        debt_not_shared: "Esa persona no recibe tus deudas: su permiso no lo permite.",
    };
    return reasons[message] ?? "No se pudo conectar con la nube. Revisa tu conexión.";
}
