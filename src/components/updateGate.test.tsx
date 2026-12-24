import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Capacitor } from "@capacitor/core";
import { getSupabase } from "../lib/supabase";
import Download from "../routes/Download";
import { useAppVersion } from "../stores/appVersion";
import { useSync } from "../stores/sync";
import { UpdateGate } from "./updateGate";

/**
 * The minimum version of the Android app (decision 172): what blocks it, and
 * above all what must not. The native plugin does not exist in jsdom, and the
 * cloud and GitHub are replaced.
 */

vi.mock("@capacitor/app", () => ({
    App: { getInfo: () => Promise.resolve({ build: "349" }) },
}));
vi.mock("../lib/supabase", () => ({ isSupabaseConfigured: true, getSupabase: vi.fn() }));

/**
 * Sets what the cloud says the minimum is, and GitHub the latest release,
 * each null when it does not answer.
 */
function answer(minimum: number | null, latest: number | null): void {
    const maybeSingle = (): Promise<unknown> =>
        minimum === null
            ? Promise.reject(new Error("offline"))
            : Promise.resolve({ data: { minimum_build: minimum }, error: null });
    vi.mocked(getSupabase).mockReturnValue({
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle }) }) }),
    } as unknown as ReturnType<typeof getSupabase>);
    vi.stubGlobal(
        "fetch",
        latest === null
            ? vi.fn().mockRejectedValue(new Error("offline"))
            : vi.fn().mockResolvedValue({
                  ok: true,
                  json: () => Promise.resolve({ tag_name: `android-${String(latest)}` }),
              }),
    );
}

/**
 * Opens the app behind the gate and waits for the check to end.
 */
async function open(): Promise<void> {
    render(
        <MemoryRouter>
            <UpdateGate>
                <p>Mis cuentas</p>
            </UpdateGate>
        </MemoryRouter>,
    );
    await vi.waitFor(() => {
        expect(useAppVersion.getState().installed).toBe(349);
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
    useAppVersion.setState({ installed: null, latest: null, outdated: false });
    useSync.setState({ pending: 0 });
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
});

describe("an app below the minimum", () => {
    it("no deja seguir y ofrece la nueva, diciendo que lo pendiente no se pierde", async () => {
        answer(360, 365);
        useSync.setState({ pending: 2 });
        await open();

        expect(
            await screen.findByRole("heading", { name: "Actualiza Chaucha para seguir" }),
        ).toBeInTheDocument();
        expect(screen.queryByText("Mis cuentas")).not.toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Descargar la actualización" })).toHaveAttribute(
            "href",
            expect.stringContaining("/releases/latest/download/chaucha.apk"),
        );
        expect(screen.getByText(/Quedan 2 cambios por subir/)).toBeInTheDocument();
    });

    it("lo nota al volver a la app, que puede llevar días abierta", async () => {
        answer(1, 349);
        await open();
        expect(screen.getByText("Mis cuentas")).toBeInTheDocument();

        answer(360, 365);
        fireEvent(document, new Event("visibilitychange"));

        expect(
            await screen.findByRole("heading", { name: "Actualiza Chaucha para seguir" }),
        ).toBeInTheDocument();
    });

    it("sigue bloqueada aunque GitHub no conteste, porque el mínimo lo dice la nube", async () => {
        answer(360, null);
        await open();

        expect(await screen.findByText(/ya no es compatible/)).toBeInTheDocument();
    });
});

describe("an app that must keep working", () => {
    it.each([
        ["sin conexión, porque la app funciona sin ella", null, null],
        ["justo en el mínimo", 349, 365],
        ["si no hay nada más nuevo que instalar, o no tendría salida", 9999, 349],
    ])("%s", async (_why, minimum, latest) => {
        answer(minimum, latest);
        await open();

        expect(screen.getByText("Mis cuentas")).toBeInTheDocument();
    });

    it("en el navegador no pregunta nada: siempre es la última", () => {
        answer(9999, 9999);
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
        render(
            <UpdateGate>
                <p>Mis cuentas</p>
            </UpdateGate>,
        );

        expect(screen.getByText("Mis cuentas")).toBeInTheDocument();
        expect(fetch).not.toHaveBeenCalled();
    });
});

describe("/descargar inside the app", () => {
    it("dice si hay una versión nueva o si ya es la última, y deja volver al inicio", () => {
        useAppVersion.setState({ installed: 349, latest: 365 });
        const { rerender } = render(<Download />, { wrapper: MemoryRouter });
        expect(screen.getByText("Hay una nueva, la 1.365.")).toBeInTheDocument();
        expect(
            screen.getByRole("link", { name: "Descargar la actualización" }),
        ).toBeInTheDocument();
        expect(screen.getByRole("link", { name: "Ir al inicio" })).toHaveAttribute("href", "/");

        useAppVersion.setState({ latest: 349 });
        rerender(<Download />);
        expect(screen.getByText("Ya tienes la última versión.")).toBeInTheDocument();
        expect(
            screen.queryByRole("link", { name: "Descargar la actualización" }),
        ).not.toBeInTheDocument();
    });
});
