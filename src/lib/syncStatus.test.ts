import { describe, expect, it } from "vitest";
import { syncHeadline } from "./syncStatus";

describe("syncHeadline", () => {
    const calm = { status: "idle" as const, pending: 0, refused: 0, discarded: 0 };

    it("says the device is up to date when nothing is waiting", () => {
        expect(syncHeadline(calm)).toEqual({ text: "Al día", warning: false });
    });

    it("says what is waiting, and that it is offline, without alarm", () => {
        expect(syncHeadline({ ...calm, pending: 3 }).text).toBe("3 cambios por subir");
        expect(syncHeadline({ ...calm, status: "offline", pending: 1 })).toEqual({
            text: "Sin conexión · 1 cambio por subir",
            warning: false,
        });
        expect(syncHeadline({ ...calm, status: "syncing", pending: 1 }).text).toBe(
            "Sincronizando…",
        );
    });

    it("puts what was lost first, as a warning, even offline", () => {
        // The user can still act on what the cloud refused; what was replaced
        // is gone, and they should hear it before anything else.
        const troubled = { status: "offline" as const, pending: 2, refused: 1, discarded: 2 };

        expect(syncHeadline(troubled)).toEqual({
            text: "2 cambios tuyos se reemplazaron",
            warning: true,
        });
        expect(syncHeadline({ ...troubled, discarded: 0 })).toEqual({
            text: "1 cambio no se pudo subir",
            warning: true,
        });
    });
});
