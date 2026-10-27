import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Shell } from "./shell";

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
                </Route>
            </Routes>
        </MemoryRouter>,
    );
}

describe("the phone's bottom bar", () => {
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
