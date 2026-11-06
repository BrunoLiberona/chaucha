// RF12b · Sends a message from `push_messages` (0029_push.sql) to every
// device of its user, through Firebase Cloud Messaging (decision 152). Only
// the database calls it, with the secret it keeps in the Vault; tokens FCM
// says are gone are dropped, so a reinstalled phone stops collecting them.
//
// Secrets: PUSH_SECRET, the same as the Vault's `push_secret`, and
// FCM_SERVICE_ACCOUNT, the JSON of a Firebase service account.

import { createClient } from "npm:@supabase/supabase-js@2";
import { importPKCS8, SignJWT } from "npm:jose@5";

interface Message {
    user_id: string;
    title: string;
    body: string;
}

interface ServiceAccount {
    project_id: string;
    client_email: string;
    private_key: string;
}

Deno.serve(async (request: Request): Promise<Response> => {
    // Only the database knows the secret.
    const secret = Deno.env.get("PUSH_SECRET");
    if (!secret || request.headers.get("Authorization") !== `Bearer ${secret}`) {
        return new Response("Unauthorized", { status: 401 });
    }

    // The user's devices.
    const message = (await request.json()) as Message;
    const supabase = createClient(
        Deno.env.get("SUPABASE_URL") ?? "",
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    );
    const { data: tokens, error } = await supabase
        .from("push_tokens")
        .select("token")
        .eq("user_id", message.user_id);
    if (error) return new Response(error.message, { status: 500 });
    if (tokens.length === 0) return Response.json({ sent: 0 });

    // One request per device; FCM v1 has no multicast.
    const account = JSON.parse(Deno.env.get("FCM_SERVICE_ACCOUNT") ?? "{}") as ServiceAccount;
    const accessToken = await googleAccessToken(account);
    const endpoint = `https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`;
    const gone: string[] = [];
    let sent = 0;
    for (const { token } of tokens as { token: string }[]) {
        const response = await fetch(endpoint, {
            method: "POST",
            headers: {
                Authorization: `Bearer ${accessToken}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                message: {
                    token,
                    notification: { title: message.title, body: message.body },
                    data: { route: "/avisos" },
                    android: {
                        priority: "high",
                        notification: { channel_id: "avisos", icon: "ic_stat_chaucha" },
                    },
                },
            }),
        });
        if (response.ok) {
            sent++;
        } else if (response.status === 404 || response.status === 400) {
            // UNREGISTERED or a token FCM no longer recognizes.
            gone.push(token);
        } else {
            console.error("FCM", response.status, await response.text());
        }
    }

    // Tokens of uninstalled apps.
    if (gone.length > 0) await supabase.from("push_tokens").delete().in("token", gone);
    return Response.json({ sent, dropped: gone.length });
});

/**
 * An OAuth access token for FCM, from the service account's key.
 */
async function googleAccessToken(account: ServiceAccount): Promise<string> {
    const key = await importPKCS8(account.private_key, "RS256");
    const assertion = await new SignJWT({
        scope: "https://www.googleapis.com/auth/firebase.messaging",
    })
        .setProtectedHeader({ alg: "RS256", typ: "JWT" })
        .setIssuer(account.client_email)
        .setAudience("https://oauth2.googleapis.com/token")
        .setIssuedAt()
        .setExpirationTime("1h")
        .sign(key);

    const response = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
            assertion,
        }),
    });
    const { access_token } = (await response.json()) as { access_token: string };
    return access_token;
}
