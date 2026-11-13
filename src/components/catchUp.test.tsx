import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { CatchUpGate } from "./catchUp";
import type * as sync from "../services/sync";
import { syncAndWait } from "../services/sync";
import { useSync } from "../stores/sync";

/**
 * RF12, decision 154. While the app waits for what is new in the cloud, the
 * screens cannot be touched, a short wait never shows, and neither a bad
 * connection nor no connection keeps the user out. The turn itself is the
 * loop's, tested in `sync.test.ts`; here it is one that ends when told to.
 */
vi.mock("../services/sync", async (importOriginal) => ({
    ...(await importOriginal<typeof sync>()),
    syncAndWait: vi.fn(),
}));

let endTurn: (() => void) | null = null;

beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(syncAndWait).mockImplementation(
        () =>
            new Promise((resolve) => {
                endTurn = resolve;
            }),
    );
});

afterEach(() => {
    vi.useRealTimers();
    act(() => {
        useSync.getState().stopWaiting();
    });
});

/**
 * A screen with something to press, behind the gate.
 */
function renderScreen(): void {
    render(
        <CatchUpGate>
            <button type="button">Guardar</button>
        </CatchUpGate>,
    );
}

describe("waiting for the cloud", () => {
    it("holds the screens until the turn brings down what is new, so no edit lands on a stale row", async () => {
        renderScreen();

        act(() => {
            void useSync.getState().catchUp();
        });

        expect(
            screen.getByRole("button", { name: "Guardar", hidden: true }).closest("[inert]"),
        ).not.toBeNull();

        await act(async () => {
            endTurn?.();
            await Promise.resolve();
        });

        expect(screen.getByRole("button", { name: "Guardar" }).closest("[inert]")).toBeNull();
    });

    it("says it is syncing only when the wait lasts, so a quick turn does not flicker", () => {
        renderScreen();
        act(() => {
            void useSync.getState().catchUp();
        });

        expect(screen.queryByText("Sincronizando…")).toBeNull();

        act(() => {
            vi.advanceTimersByTime(400);
        });

        expect(screen.getByRole("status")).toHaveTextContent("Sincronizando…");
    });

    it("lets the user in on asking, once the wait drags on", () => {
        renderScreen();
        act(() => {
            void useSync.getState().catchUp();
        });

        act(() => {
            vi.advanceTimersByTime(3000);
        });
        act(() => {
            screen.getByRole("button", { name: "Seguir sin esperar" }).click();
        });

        expect(screen.queryByRole("status")).toBeNull();
        expect(screen.getByRole("button", { name: "Guardar" }).closest("[inert]")).toBeNull();
    });

    it("holds the screens again for the next wait after the user skipped one", async () => {
        renderScreen();
        act(() => {
            void useSync.getState().catchUp();
        });
        const skipped = endTurn;
        act(() => {
            useSync.getState().stopWaiting();
        });

        act(() => {
            void useSync.getState().catchUp();
        });
        await act(async () => {
            skipped?.();
            await Promise.resolve();
        });

        expect(useSync.getState().catchingUp).toBe(true);
    });

    it("lets the user in by itself after 10 seconds, since a bad connection must not keep them out", async () => {
        renderScreen();
        act(() => {
            void useSync.getState().catchUp();
        });

        await act(async () => {
            vi.advanceTimersByTime(10_000);
            await Promise.resolve();
        });

        expect(useSync.getState().catchingUp).toBe(false);
    });

    it("covers the screens while an account's data comes down, with no way past it", async () => {
        // Signing in on a new device pulls everything before there is a
        // screen to show: skipping it would only show an empty app.
        renderScreen();
        let done: () => void = () => undefined;

        act(() => {
            void useSync.getState().holdFor(
                new Promise<void>((resolve) => {
                    done = resolve;
                }),
            );
        });
        act(() => {
            vi.advanceTimersByTime(10_000);
        });

        expect(screen.getByRole("status")).toHaveTextContent("Trayendo tus datos…");
        expect(screen.queryByRole("button", { name: "Seguir sin esperar" })).toBeNull();
        expect(
            screen.getByRole("button", { name: "Guardar", hidden: true }).closest("[inert]"),
        ).not.toBeNull();

        await act(async () => {
            done();
            await Promise.resolve();
        });

        expect(screen.queryByRole("status")).toBeNull();
    });

    it("holds nothing while the device knows it is offline", () => {
        vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
        renderScreen();

        act(() => {
            void useSync.getState().catchUp();
        });

        expect(useSync.getState().catchingUp).toBe(false);
        expect(syncAndWait).not.toHaveBeenCalled();
    });
});
