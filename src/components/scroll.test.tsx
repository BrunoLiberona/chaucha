import { beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JSX } from "react";
import { Link, MemoryRouter, Route, Routes, useNavigate, useSearchParams } from "react-router-dom";
import { BACK } from "../lib/scroll";
import { ScrollKeeper } from "./scroll";

/**
 * Where each screen opens: at the top when it is new, where it was left when
 * the user goes back to it without having done anything.
 */

let scrollTo: MockInstance<(x: number, y: number) => void>;

beforeEach(() => {
    scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
});

/**
 * Scrolls the page as the user would, down to `y`.
 */
function scrollDown(y: number): void {
    Object.defineProperty(window, "scrollY", { value: y, configurable: true });
    act(() => {
        window.dispatchEvent(new Event("scroll"));
    });
}

/**
 * Where the page was last moved to, or null when nothing moved it.
 */
function lastScroll(): number | null {
    const call = scrollTo.mock.calls.at(-1);
    return call ? call[1] : null;
}

/**
 * A list, a detail with "Volver" and "Guardar", and a home that opens the list.
 */
function renderApp(): void {
    render(
        <MemoryRouter initialEntries={["/inicio"]}>
            <ScrollKeeper />
            <Routes>
                <Route path="/inicio" element={<Link to="/lista">Lista</Link>} />
                <Route path="/lista" element={<List />} />
                <Route path="/lista/a" element={<Detail />} />
            </Routes>
        </MemoryRouter>,
    );
}

/**
 * A filtered list that opens its detail and goes back home.
 */
function List(): JSX.Element {
    const [, setSearchParams] = useSearchParams();
    return (
        <>
            <h1>Lista</h1>
            <Link to="/lista/a">Detalle</Link>
            <Link to="/inicio" state={BACK}>
                Volver al inicio
            </Link>
            <button
                type="button"
                onClick={() => {
                    setSearchParams({ estado: "abiertas" }, { replace: true });
                }}
            >
                Filtrar
            </button>
        </>
    );
}

/**
 * A detail with the three ways out: "Volver", saving, and the browser's back.
 */
function Detail(): JSX.Element {
    const navigate = useNavigate();
    return (
        <>
            <h1>Detalle</h1>
            <Link to="/lista" state={BACK}>
                Volver
            </Link>
            <button type="button" onClick={() => void navigate("/lista")}>
                Guardar
            </button>
            <button type="button" onClick={() => void navigate(-1)}>
                Atrás
            </button>
        </>
    );
}

describe("posición del scroll", () => {
    it("abre arriba una pantalla nueva aunque la anterior estuviera bajada", async () => {
        renderApp();
        await userEvent.click(screen.getByRole("link", { name: "Lista" }));
        scrollDown(800);

        await userEvent.click(screen.getByRole("link", { name: "Detalle" }));

        expect(screen.getByRole("heading", { name: "Detalle" })).toBeInTheDocument();
        expect(lastScroll()).toBe(0);
    });

    it("con Volver deja cada pantalla donde estaba, también al volver dos veces", async () => {
        renderApp();
        scrollDown(300);
        await userEvent.click(screen.getByRole("link", { name: "Lista" }));
        scrollDown(800);
        await userEvent.click(screen.getByRole("link", { name: "Detalle" }));
        scrollDown(50);

        await userEvent.click(screen.getByRole("link", { name: "Volver" }));
        expect(screen.getByRole("heading", { name: "Lista" })).toBeInTheDocument();
        expect(lastScroll()).toBe(800);

        await userEvent.click(screen.getByRole("link", { name: "Volver al inicio" }));
        expect(lastScroll()).toBe(300);
    });

    it("con el botón atrás del navegador deja la pantalla donde estaba", async () => {
        renderApp();
        await userEvent.click(screen.getByRole("link", { name: "Lista" }));
        scrollDown(800);
        await userEvent.click(screen.getByRole("link", { name: "Detalle" }));

        await userEvent.click(screen.getByRole("button", { name: "Atrás" }));

        expect(screen.getByRole("heading", { name: "Lista" })).toBeInTheDocument();
        expect(lastScroll()).toBe(800);
    });

    it("abre arriba la lista a la que se vuelve después de guardar, que pudo cambiar", async () => {
        renderApp();
        await userEvent.click(screen.getByRole("link", { name: "Lista" }));
        scrollDown(800);
        await userEvent.click(screen.getByRole("link", { name: "Detalle" }));

        await userEvent.click(screen.getByRole("button", { name: "Guardar" }));

        expect(screen.getByRole("heading", { name: "Lista" })).toBeInTheDocument();
        expect(lastScroll()).toBe(0);
    });

    it("no mueve la lista al cambiar sus filtros, y Volver la deja donde quedó filtrada", async () => {
        renderApp();
        await userEvent.click(screen.getByRole("link", { name: "Lista" }));
        scrollDown(800);
        const moves = scrollTo.mock.calls.length;

        await userEvent.click(screen.getByRole("button", { name: "Filtrar" }));
        expect(scrollTo.mock.calls).toHaveLength(moves);

        scrollDown(200);
        await userEvent.click(screen.getByRole("link", { name: "Detalle" }));
        await userEvent.click(screen.getByRole("link", { name: "Volver" }));
        expect(lastScroll()).toBe(200);
    });

    it("con Volver a una pantalla por la que no se pasó la abre arriba", async () => {
        render(
            <MemoryRouter initialEntries={["/lista/a"]}>
                <ScrollKeeper />
                <Routes>
                    <Route path="/lista" element={<List />} />
                    <Route path="/lista/a" element={<Detail />} />
                </Routes>
            </MemoryRouter>,
        );
        scrollDown(500);

        await userEvent.click(screen.getByRole("link", { name: "Volver" }));

        expect(screen.getByRole("heading", { name: "Lista" })).toBeInTheDocument();
        expect(lastScroll()).toBe(0);
    });
});
