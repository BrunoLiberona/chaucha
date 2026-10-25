import type { JSX } from "react";
import { useEffect } from "react";
import { Link } from "react-router-dom";
import { Button, Card } from "../components/form";
import { dayToText } from "../lib/dates";
import type { DiscardedEdit, SyncedTable } from "../lib/outbox";
import { backTo } from "../lib/listSearch";
import { BACK } from "../lib/scroll";
import { syncHeadline } from "../lib/syncStatus";
import { timestampToDay } from "../lib/transactions";
import { useSession } from "../stores/session";
import { useSync } from "../stores/sync";

/**
 * RF12: how the device is doing with the cloud, and what the user has to
 * know about it: the local edits a newer version replaced, what the cloud
 * refused, and the occurrences two devices paid offline.
 */
export default function Sync(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const isSignedIn = useSession((s) => s.isSignedIn);
    const sync = useSync();
    const { status, pending, refused, discarded, loadDetails } = sync;

    // The detail follows the counts: each turn or write may change it.
    const userId = user?.id;
    useEffect(() => {
        if (userId) void loadDetails(userId);
    }, [userId, status, pending, refused, discarded, loadDetails]);

    if (!user) return null;
    const headline = syncHeadline(sync);

    /** The day and time of an instant, in the user's time zone. */
    function when(instant: string): string {
        const time = new Intl.DateTimeFormat("es-CL", {
            timeZone: user?.timezone,
            hour: "2-digit",
            minute: "2-digit",
        }).format(new Date(instant));
        return `${dayToText(timestampToDay(instant, user?.timezone ?? "UTC"))} ${time}`;
    }

    /** What a row is, in words. */
    function subject(table: SyncedTable, row: Record<string, unknown> | null): string {
        if (!row) return "Algo que ya no está en este dispositivo";
        const name = typeof row.name === "string" ? `«${row.name}»` : "";
        const named = (id: unknown): string =>
            `«${(typeof id === "string" ? sync.names.get(id) : undefined) ?? "sin nombre"}»`;
        const day = (instant: unknown): string =>
            typeof instant === "string" ? when(instant).split(" ")[0] : "";
        switch (table) {
            case "users":
                return "Tus preferencias";
            case "accounts":
                return `La cuenta ${name}`;
            case "creditStatements":
                return `La facturación del ${dayToText(String(row.startDate))} al ${dayToText(
                    String(row.endDate),
                )} de ${named(row.accountId)}`;
            case "transactionTypes":
                return `La categoría ${name}`;
            case "budgetRules":
                return `El presupuesto constante de ${named(row.typeId)}`;
            case "budgets":
                return `El presupuesto de ${named(row.typeId)} de ${String(row.month)}/${String(row.year)}`;
            case "contacts":
                return `La persona ${name}`;
            case "recurringTransactions":
                return `La recurrencia ${name}`;
            case "recurringSplits":
                return `Un reparto de ${named(row.recurringTransactionId ?? row.installmentPurchaseId)}`;
            case "savingSchedules":
                return `El ahorro ${name}`;
            case "installmentPurchases":
                return `La compra en cuotas ${name}`;
            case "scheduledOccurrences":
                return `La instancia del ${dayToText(String(row.date))} de ${named(
                    row.recurringTransactionId ?? row.savingScheduleId ?? row.installmentPurchaseId,
                )}`;
            case "transfers":
                return `Un traspaso del ${day(row.timestamp)}`;
            case "transactions":
                return `La transacción ${name} del ${day(row.timestamp)}`;
            case "transactionItems":
                return `El ítem ${name} de una transacción`;
            case "debts":
                return `La deuda ${name}`;
            case "debtPaymentNotices":
                return `Un pago de la deuda ${named(row.debtId)}`;
            case "sharedSeries":
                return `Lo que te comparten de ${name}`;
            case "sharedOccurrences":
                return `Tu parte del ${dayToText(String(row.date))}`;
            case "notifications":
                return `Un aviso sobre «${String(row.name)}»`;
        }
    }

    /** Why an edit was lost. */
    function reason(edit: DiscardedEdit): string {
        return edit.reason === "purged"
            ? "Se purgó en otro dispositivo."
            : "Otro dispositivo guardó una versión más nueva.";
    }

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">Sincronización</h1>
                    <Link
                        to={backTo("/dashboard")}
                        state={BACK}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                {!isSignedIn && !user.uid ? (
                    <Card title="Estado">
                        <p className="text-sm text-slate-600">
                            Este dispositivo no tiene cuenta: todo se guarda solo aquí.
                        </p>
                    </Card>
                ) : (
                    <Card title="Estado">
                        <p
                            className={`text-sm font-medium ${headline.warning ? "text-amber-700" : "text-slate-900"}`}
                        >
                            {headline.text}
                        </p>
                        {sync.lastSynced && (
                            <p className="mt-1 text-sm text-slate-600">
                                Última sincronización: {when(sync.lastSynced)}
                            </p>
                        )}
                        <div className="mt-4">
                            <Button
                                variant="secondary"
                                disabled={status === "syncing"}
                                onClick={sync.syncNow}
                            >
                                Sincronizar ahora
                            </Button>
                        </div>
                    </Card>
                )}

                {sync.discardedEdits.length > 0 && (
                    <Card
                        title="Cambios reemplazados"
                        description="Otro dispositivo los cambió después y quedó su versión."
                    >
                        <ul className="divide-y divide-slate-100 text-sm">
                            {sync.discardedEdits.map((edit) => (
                                <li key={edit.id} className="py-2">
                                    <p className="font-medium text-slate-900">
                                        {subject(edit.table, edit.row)}
                                    </p>
                                    <p className="text-slate-600">
                                        {reason(edit)} {when(edit.at)}
                                    </p>
                                </li>
                            ))}
                        </ul>
                        <div className="mt-4">
                            <Button onClick={() => void sync.acknowledge()}>Entendido</Button>
                        </div>
                    </Card>
                )}

                {sync.refusedRows.length > 0 && (
                    <Card
                        title="Cambios rechazados"
                        description="La nube no los aceptó. Siguen en este dispositivo y se reintentan cuando cambian, o con Sincronizar ahora."
                    >
                        <ul className="divide-y divide-slate-100 text-sm">
                            {sync.refusedRows.map((row) => (
                                <li key={`${row.table}:${row.rowId}`} className="py-2">
                                    <p className="font-medium text-slate-900">
                                        {subject(row.table, row.row)}
                                    </p>
                                    <p className="text-slate-600">{row.error}</p>
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}

                {sync.paidTwice.length > 0 && (
                    <Card
                        title="Instancias pagadas dos veces"
                        description="Dos dispositivos las pagaron sin conexión. Se conservan los dos pagos: borra el que sobre."
                    >
                        <ul className="divide-y divide-slate-100 text-sm">
                            {sync.paidTwice.map((paid) => (
                                <li key={paid.occurrence.id} className="py-2">
                                    <p className="font-medium text-slate-900">
                                        «{paid.name}» del {dayToText(paid.occurrence.date)}
                                    </p>
                                    <div className="mt-1 flex flex-wrap gap-3">
                                        {[
                                            ...paid.transactionIds.map(
                                                (id) => `/movimientos/${id}`,
                                            ),
                                            ...paid.transferIds.map(
                                                (id) => `/movimientos/traspasos/${id}`,
                                            ),
                                        ].map((to, at) => (
                                            <Link
                                                key={to}
                                                to={to}
                                                className="font-medium text-slate-900 underline underline-offset-2"
                                            >
                                                Pago {at + 1}
                                            </Link>
                                        ))}
                                    </div>
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}
            </div>
        </div>
    );
}
