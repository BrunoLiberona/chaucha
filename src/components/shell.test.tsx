import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Capacitor } from "@capacitor/core";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Shell } from "./shell";
import { useAppVersion } from "../stores/appVersion";
import { useDebts } from "../stores/debts";
import { useNotifications } from "../stores/notifications";
import type { Notification } from "../types";

/**
 * The frame of every screen: the sections it leads to, and when the phone's
 * bottom bar steps aside.
 */

/**
 * The shell around a stand-in for each screen, opened at `path`.
 */
function renderAt(path: string): void {
    render(
        <MemoryRouter initialEntries={[path]}>
            <Routes>
                <Route element={<Shell />}>
                    <Route path="/dashboard" element={<p>Pantalla de inicio</p>} />
                    <Route path="/movimientos" element={<p>Lista de movimientos</p>} />
                    <Route path="/movimientos/nueva" element={<p>Formulario</p>} />
                    <Route path="/categorias" element={<p>Pantalla de categorías</p>} />
                    <Route path="/recurrentes/todas" element={<p>Configuración</p>} />
                    <Route path="/deudas/nueva" element={<p>Nueva deuda</p>} />
                </Route>
            </Routes>
        </MemoryRouter>,
    );
}

describe("the link to the Android app", () => {
    it("ofrece descargarla en el navegador, y actualizarla en la app, con una marca si hay una nueva", async () => {
        const events = userEvent.setup();
        renderAt("/dashboard");
        await events.click(screen.getByRole("button", { name: "Más" }));
        const web = within(screen.getByRole("navigation", { name: "Más secciones" }));
        expect(web.getByRole("link", { name: "Descargar la app" })).toHaveAttribute(
            "href",
            "/descargar",
        );

        cleanup();
        vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
        useAppVersion.setState({ installed: 349, latest: 365 });
        renderAt("/dashboard");
        await events.click(screen.getByRole("button", { name: "Más" }));
        const app = within(screen.getByRole("navigation", { name: "Más secciones" }));
        expect(
            app.getByRole("link", { name: "Actualizar la app 1 pendiente" }),
        ).toBeInTheDocument();
        expect(app.queryByRole("link", { name: "Descargar la app" })).not.toBeInTheDocument();
    });
});

describe("the phone's bottom bar", () => {
    it("registers more than a movement from the plus, a movement first, and closes on choosing one", async () => {
        const events = userEvent.setup();
        renderAt("/dashboard");

        await events.click(screen.getByRole("button", { name: "Registrar" }));
        const menu = screen.getByRole("navigation", { name: "Registrar" });
        const choices = within(menu)
            .getAllByRole("link")
            .map((link) => link.getAttribute("href"));
        expect(choices).toEqual([
            "/movimientos/nueva",
            "/deudas/nueva",
            "/personas?nueva",
            "/recurrentes/nueva",
            "/cuotas/nueva",
            "/ahorros/nuevo",
        ]);

        await events.click(within(menu).getByRole("link", { name: /Deuda/ }));
        expect(screen.getByText("Nueva deuda")).toBeInTheDocument();
        expect(screen.queryByRole("navigation", { name: "Registrar" })).toBeNull();
    });

    it("closes the plus's choices on Escape, without leaving the screen", async () => {
        const events = userEvent.setup();
        renderAt("/dashboard");

        await events.click(screen.getByRole("button", { name: "Registrar" }));
        await events.keyboard("{Escape}");

        expect(screen.queryByRole("navigation", { name: "Registrar" })).toBeNull();
        expect(screen.getByText("Pantalla de inicio")).toBeInTheDocument();
    });

    it("keeps under Más what does not fit, and closes it on going to one", async () => {
        const events = userEvent.setup();
        renderAt("/dashboard");

        expect(screen.queryByRole("navigation", { name: "Más secciones" })).toBeNull();
        await events.click(screen.getByRole("button", { name: "Más" }));
        const more = screen.getByRole("navigation", { name: "Más secciones" });
        expect(within(more).queryByRole("link", { name: "Inicio" })).toBeNull();

        await events.click(within(more).getByRole("link", { name: "Categorías" }));

        expect(screen.getByText("Pantalla de categorías")).toBeInTheDocument();
        expect(screen.queryByRole("navigation", { name: "Más secciones" })).toBeNull();
    });

    it("closes Más on Escape, without leaving the screen", async () => {
        const events = userEvent.setup();
        renderAt("/dashboard");

        await events.click(screen.getByRole("button", { name: "Más" }));
        await events.keyboard("{Escape}");

        expect(screen.queryByRole("navigation", { name: "Más secciones" })).toBeNull();
        expect(screen.getByText("Pantalla de inicio")).toBeInTheDocument();
    });

    it("stays closed on coming back to where it was left open", async () => {
        const events = userEvent.setup();
        renderAt("/dashboard");

        // Open on Inicio, then leave through the bar itself and come back.
        await events.click(screen.getByRole("button", { name: "Más" }));
        // The sidebar comes first; the bottom bar is the second "Secciones".
        const [, bar] = screen.getAllByRole("navigation", { name: "Secciones" });
        await events.click(within(bar).getByRole("link", { name: "Movimientos" }));
        await events.click(within(bar).getByRole("link", { name: "Inicio" }));

        expect(screen.getByText("Pantalla de inicio")).toBeInTheDocument();
        expect(screen.queryByRole("navigation", { name: "Más secciones" })).toBeNull();
    });

    it("holds the page still while open, so only the menu is in play", async () => {
        const events = userEvent.setup();
        renderAt("/dashboard");

        await events.click(screen.getByRole("button", { name: "Más" }));
        expect(document.body.style.overflow).toBe("hidden");

        await events.keyboard("{Escape}");
        expect(document.body.style.overflow).toBe("");
    });

    it("stays on every tab of a section, since a tab is the section and not a form", () => {
        renderAt("/recurrentes/todas");

        expect(screen.getByRole("button", { name: "Más" })).toBeInTheDocument();
    });

    it("steps aside on a form, so it never covers the button that saves it", () => {
        renderAt("/movimientos/nueva");

        expect(screen.getByText("Formulario")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Más" })).toBeNull();
    });
});

describe("the sections", () => {
    it("reach the cards' statements without going through the accounts", () => {
        renderAt("/movimientos/nueva");

        const sidebar = screen.getByRole("navigation", { name: "Secciones" });
        expect(within(sidebar).getByRole("link", { name: "Facturaciones" })).toHaveAttribute(
            "href",
            "/facturaciones",
        );
    });

    it("mark the one the user is in, also on a screen that hangs from it", () => {
        renderAt("/movimientos/nueva");

        const sidebar = screen.getByRole("navigation", { name: "Secciones" });
        expect(within(sidebar).getByRole("link", { name: "Movimientos" })).toHaveAttribute(
            "aria-current",
            "page",
        );
        expect(within(sidebar).getByRole("link", { name: "Inicio" })).not.toHaveAttribute(
            "aria-current",
        );
    });
});

describe("the inbox", () => {
    const initialNotifications = useNotifications.getState();

    afterEach(() => {
        useNotifications.setState(initialNotifications, true);
    });

    it("is a section of its own, which says from anywhere how much waits in it", async () => {
        const events = userEvent.setup();
        const unread: Notification = {
            id: "new",
            userId: "user-1",
            kind: "DEBT_RECEIVED",
            contactId: "ana",
            name: "Ana",
            debtId: null,
            subject: "Cena",
            createdAt: "2026-10-20T12:00:00.000Z",
            updatedAt: "2026-10-20T12:00:00.000Z",
            deletedAt: null,
        };
        useNotifications.setState({
            status: "ready",
            notifications: [unread],
            load: vi.fn().mockResolvedValue(undefined),
        });
        useDebts.setState({ load: vi.fn().mockResolvedValue(undefined) });
        renderAt("/dashboard");

        const sidebar = screen.getAllByRole("navigation", { name: "Secciones" })[0];
        expect(within(sidebar).getByRole("link", { name: "Avisos 1 pendiente" })).toHaveAttribute(
            "href",
            "/avisos",
        );
        expect(screen.getByRole("button", { name: "Más 1 pendiente" })).toBeInTheDocument();

        await events.click(screen.getByRole("button", { name: "Más 1 pendiente" }));
        expect(
            within(screen.getByRole("navigation", { name: "Más secciones" })).getByRole("link", {
                name: "Avisos 1 pendiente",
            }),
        ).toBeInTheDocument();
    });
});
