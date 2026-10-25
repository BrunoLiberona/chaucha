import type { JSX } from "react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Button, Card } from "../components/form";
import { dayToText } from "../lib/dates";
import { timestampToDay } from "../lib/transactions";
import { useNotifications } from "../stores/notifications";
import { useSession } from "../stores/session";
import type { Notification } from "../types";
import { BackLink, PageHeader } from "../components/ui";

/**
 * RF12b: what happened on the other side of the user's connections
 * (`/avisos`, decision 113), until the user says they read it.
 */
export default function Notifications(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const status = useNotifications((s) => s.status);
    const notifications = useNotifications((s) => s.notifications);
    const load = useNotifications((s) => s.load);
    const dismiss = useNotifications((s) => s.dismiss);

    useEffect(() => {
        void load();
    }, [load]);

    if (!user) return null;

    /** What a notice says, in words. */
    function text(notification: Notification): string {
        const who = notification.name;
        switch (notification.kind) {
            case "CONNECTION_ACCEPTED":
                return `${who} aceptó tu invitación: ya están conectados.`;
            case "CONNECTION_REJECTED":
                return `${who} rechazó tu invitación.`;
            case "CONNECTION_BROKEN":
                return `${who} se desconectó de ti. Las deudas que tenían se quedan, cada uno con la suya.`;
        }
    }

    return (
        <div className="min-h-dvh bg-canvas p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader title="Avisos" back={<BackLink to="/dashboard" />} />

                {status !== "ready" && <p className="text-sm text-muted">Cargando…</p>}

                {status === "ready" && (
                    <Card title="De tus conexiones">
                        {notifications.length === 0 ? (
                            <p className="text-sm text-ink-soft">No tienes avisos sin leer.</p>
                        ) : (
                            <ul aria-label="Avisos" className="divide-y divide-line text-sm">
                                {notifications.map((notification) => (
                                    <li
                                        key={notification.id}
                                        className="flex items-start justify-between gap-3 py-2"
                                    >
                                        <div>
                                            <p className="text-ink">
                                                {notification.contactId ? (
                                                    <Link
                                                        to={`/personas/${notification.contactId}`}
                                                        className="hover:underline"
                                                    >
                                                        {text(notification)}
                                                    </Link>
                                                ) : (
                                                    text(notification)
                                                )}
                                            </p>
                                            <p className="text-xs text-muted">
                                                {dayToText(
                                                    timestampToDay(
                                                        notification.createdAt,
                                                        user.timezone,
                                                    ),
                                                )}
                                            </p>
                                        </div>
                                        <Button
                                            variant="secondary"
                                            onClick={() => void dismiss(notification.id)}
                                        >
                                            Entendido
                                        </Button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Card>
                )}
            </div>
        </div>
    );
}
