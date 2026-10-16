import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import Sync from "./Sync";
import { useSession } from "../stores/session";
import { useSync } from "../stores/sync";
import type { ScheduledOccurrence, User } from "../types";

/**
 * RF12: the sync screen against the real stores, with their actions
 * replaced by spies. What is under test is that the user reads, in words,
 * what was lost and what is stuck, and can act on it.
 */

const initialSession = useSession.getState();
const initialSync = useSync.getState();

const user: User = {
    id: "user-1",
    createdAt: "2026-08-30T12:00:00.000Z",
    updatedAt: "2026-08-30T12:00:00.000Z",
    deletedAt: null,
    name: "Bruno",
    baseCurrency: "CLP",
    timezone: "America/Santiago",
    uid: "auth-uid",
    email: "bruno@correo.com",
};

const occurrence = {
    id: "occurrence-1",
    date: "2026-10-05",
    scheduledDate: "2026-10-05",
} as ScheduledOccurrence;

let loadDetails: Mock;
let acknowledge: Mock;
let syncNow: Mock;

beforeEach(() => {
    loadDetails = vi.fn().mockResolvedValue(undefined);
    acknowledge = vi.fn().mockResolvedValue(undefined);
    syncNow = vi.fn();
    useSession.setState(initialSession, true);
    useSession.setState({ status: "ready", user, isSignedIn: true });
    useSync.setState(initialSync, true);
    useSync.setState({ loadDetails, acknowledge, syncNow });
});

/**
 * Renders the screen inside a router, which its links need.
 */
function renderSync(): void {
    render(
        <MemoryRouter>
            <Sync />
        </MemoryRouter>,
    );
}

describe("Sync", () => {
    it("says the device is up to date, and syncs again when asked", async () => {
        useSync.setState({ lastSynced: "2026-10-16T15:30:00.000Z" });
        const person = userEvent.setup();
        renderSync();

        expect(screen.getByText("Al día")).toBeVisible();
        expect(screen.getByText(/Última sincronización: 16\/10\/2026 12:30/)).toBeVisible();
        await person.click(screen.getByRole("button", { name: "Sincronizar ahora" }));
        expect(syncNow).toHaveBeenCalled();
        expect(loadDetails).toHaveBeenCalledWith("user-1");
    });

    it("tells in words what was lost and why, and forgets it once read", async () => {
        useSync.setState({
            discarded: 2,
            names: new Map([["type-1", "Supermercado"]]),
            discardedEdits: [
                {
                    id: 2,
                    table: "accounts",
                    rowId: "account-1",
                    row: { id: "account-1", name: "Vieja" },
                    reason: "purged",
                    at: "2026-10-16T15:00:00.000Z",
                },
                {
                    id: 1,
                    table: "budgets",
                    rowId: "budget-1",
                    row: { id: "budget-1", typeId: "type-1", year: 2026, month: 10 },
                    reason: "stale",
                    at: "2026-10-16T14:00:00.000Z",
                },
            ],
        });
        const person = userEvent.setup();
        renderSync();

        expect(screen.getByText("2 cambios tuyos se reemplazaron")).toBeVisible();
        expect(screen.getByText("La cuenta «Vieja»")).toBeVisible();
        expect(screen.getByText(/Se purgó en otro dispositivo/)).toBeVisible();
        expect(screen.getByText("El presupuesto de «Supermercado» de 10/2026")).toBeVisible();
        expect(screen.getByText(/Otro dispositivo guardó una versión más nueva/)).toBeVisible();

        await person.click(screen.getByRole("button", { name: "Entendido" }));
        expect(acknowledge).toHaveBeenCalled();
    });

    it("shows what the cloud refused, with its reason", () => {
        useSync.setState({
            refused: 1,
            refusedRows: [
                {
                    table: "transactions",
                    rowId: "transaction-1",
                    row: { id: "transaction-1", name: "Líder", timestamp: "2026-10-12T15:00:00Z" },
                    error: "violates check constraint",
                },
            ],
        });
        renderSync();

        expect(screen.getByText("La transacción «Líder» del 12/10/2026")).toBeVisible();
        expect(screen.getByText("violates check constraint")).toBeVisible();
    });

    it("leads to each payment of an occurrence paid twice, to delete the one too many", () => {
        useSync.setState({
            paidTwice: [
                {
                    occurrence,
                    name: "Arriendo",
                    transactionIds: ["transaction-1", "transaction-2"],
                    transferIds: [],
                },
            ],
        });
        renderSync();

        expect(screen.getByText("«Arriendo» del 05/10/2026")).toBeVisible();
        expect(screen.getByRole("link", { name: "Pago 1" })).toHaveAttribute(
            "href",
            "/movimientos/transaction-1",
        );
        expect(screen.getByRole("link", { name: "Pago 2" })).toHaveAttribute(
            "href",
            "/movimientos/transaction-2",
        );
    });

    it("says there is nothing to sync on a device without an account", () => {
        useSession.setState({ user: { ...user, uid: null, email: null }, isSignedIn: false });
        renderSync();

        expect(screen.getByText(/Este dispositivo no tiene cuenta/)).toBeVisible();
        expect(screen.queryByRole("button", { name: "Sincronizar ahora" })).toBeNull();
    });
});
