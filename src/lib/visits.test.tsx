import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JSX } from "react";
import { BrowserRouter, Link, MemoryRouter, Route, Routes } from "react-router-dom";
import { ScrollKeeper } from "../components/scroll";
import { BackLink } from "../components/ui";
import { useLeave } from "./visits";

/**
 * Where "Volver" and the forms go back to (decision 168): the screen they were
 * opened from, without leaving themselves in the history.
 */

beforeEach(() => {
    vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
});

afterEach(() => {
    window.history.replaceState(null, "", "/");
});

/**
 * Two screens that open the same form, whose own list is `/lista`.
 */
function Screens(): JSX.Element {
    return (
        <>
            <ScrollKeeper />
            <Routes>
                <Route path="/" element={<Link to="/resumen?mes=2026-10">Resumen</Link>} />
                <Route path="/entrar" element={<Link to="/form">Formulario</Link>} />
                <Route
                    path="/resumen"
                    element={
                        <>
                            <h1>Resumen</h1>
                            <Link to="/form">Formulario</Link>
                        </>
                    }
                />
                <Route path="/lista" element={<h1>Lista</h1>} />
                <Route path="/form" element={<Form />} />
            </Routes>
        </>
    );
}

/**
 * A form with its ways out, which can open itself again with another search.
 */
function Form(): JSX.Element {
    const leave = useLeave();
    return (
        <>
            <h1>Formulario</h1>
            <BackLink to="/lista" />
            <Link to="/form?instancia=1">Registrarlo así</Link>
            <button type="button" onClick={() => void leave.back("/lista")}>
                Guardar
            </button>
            <button type="button" onClick={() => void leave.to("/lista")}>
                Crear
            </button>
        </>
    );
}

/**
 * Opens the form from the summary, in the browser's own history.
 */
async function openFromSummary(): Promise<void> {
    window.history.replaceState(null, "", "/");
    render(
        <BrowserRouter>
            <Screens />
        </BrowserRouter>,
    );
    await userEvent.click(screen.getByRole("link", { name: "Resumen" }));
    await userEvent.click(screen.getByRole("link", { name: "Formulario" }));
}

/**
 * The place of the screen shown in the browser's history.
 */
function place(): unknown {
    return (window.history.state as { idx: number }).idx;
}

describe("volver a donde se abrió", () => {
    it.each(["Volver", "Guardar"])(
        "%s regresa a la pantalla de origen con su búsqueda, sin sumar al historial",
        async (name) => {
            await openFromSummary();
            expect(place()).toBe(2);

            await userEvent.click(screen.getByText(name));

            expect(await screen.findByRole("heading", { name: "Resumen" })).toBeVisible();
            expect(window.location.search).toBe("?mes=2026-10");
            expect(place()).toBe(1);
        },
    );

    it("se salta el formulario vacío cuando se abrió otra vez sobre sí mismo", async () => {
        await openFromSummary();
        await userEvent.click(screen.getByRole("link", { name: "Registrarlo así" }));
        expect(place()).toBe(3);

        await userEvent.click(screen.getByRole("button", { name: "Guardar" }));

        expect(await screen.findByRole("heading", { name: "Resumen" })).toBeVisible();
        expect(place()).toBe(1);
    });

    it("al crear va a la lista en lugar del formulario, que atrás ya no reabre", async () => {
        await openFromSummary();
        await userEvent.click(screen.getByRole("button", { name: "Crear" }));
        expect(await screen.findByRole("heading", { name: "Lista" })).toBeVisible();

        window.history.back();

        await waitFor(() => {
            expect(screen.getByRole("heading", { name: "Resumen" })).toBeVisible();
        });
    });

    it.each(["Volver", "Guardar"])(
        "%s va a la lista propia cuando la pantalla se abrió directo",
        async (name) => {
            render(
                <MemoryRouter initialEntries={["/form"]}>
                    <Screens />
                </MemoryRouter>,
            );

            await userEvent.click(screen.getByText(name));

            expect(screen.getByRole("heading", { name: "Lista" })).toBeVisible();
        },
    );

    it("no regresa a la pantalla de entrar, que solo mandaría de vuelta", () => {
        render(
            <MemoryRouter initialEntries={["/entrar"]}>
                <Screens />
            </MemoryRouter>,
        );
        return userEvent.click(screen.getByRole("link", { name: "Formulario" })).then(() => {
            expect(screen.getByRole("link", { name: "Volver" })).toHaveAttribute("href", "/lista");
        });
    });
});
