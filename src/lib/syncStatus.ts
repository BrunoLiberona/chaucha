import type { SyncSummary } from "../repositories/outbox";
import type { SyncStatus } from "../services/sync";

/**
 * How the device is doing with the cloud, in a few words (RF12): what the
 * user most needs to know first. Losing something comes before not being
 * connected, which comes before what is merely waiting. `warning` says it
 * needs a look.
 */
export function syncHeadline(
    state: Pick<SyncSummary, "pending" | "refused" | "discarded"> & { status: SyncStatus },
): { text: string; warning: boolean } {
    if (state.discarded > 0) {
        return {
            text:
                state.discarded === 1
                    ? "1 cambio tuyo se reemplazó"
                    : `${String(state.discarded)} cambios tuyos se reemplazaron`,
            warning: true,
        };
    }
    if (state.refused > 0) {
        return {
            text:
                state.refused === 1
                    ? "1 cambio no se pudo subir"
                    : `${String(state.refused)} cambios no se pudieron subir`,
            warning: true,
        };
    }
    if (state.status === "offline") {
        return {
            text:
                state.pending > 0
                    ? `Sin conexión · ${changes(state.pending)} por subir`
                    : "Sin conexión",
            warning: false,
        };
    }
    if (state.status === "syncing") return { text: "Sincronizando…", warning: false };
    if (state.pending > 0) return { text: `${changes(state.pending)} por subir`, warning: false };
    return { text: "Al día", warning: false };
}

/**
 * "1 cambio", "3 cambios".
 */
function changes(count: number): string {
    return count === 1 ? "1 cambio" : `${String(count)} cambios`;
}
