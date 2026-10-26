import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { JSX } from "react";
import { useState } from "react";
import { MemoryRouter } from "react-router-dom";
import { Amount, Bar, Segmented, Tabs } from "./ui";

/**
 * The shared pieces whose behavior a screen relies on: what the bar measures,
 * that a set of options is one choice, and how an amount says which way it
 * goes.
 */

describe("Bar", () => {
    it("sizes each part against the whole, so the free share is what is left", () => {
        const { container } = render(
            <Bar
                total={1000}
                segments={[
                    { value: 600, tone: "positive" },
                    { value: 100, tone: "pending" },
                ]}
            />,
        );

        const parts = container.querySelectorAll<HTMLElement>("[data-segment]");
        expect([...parts].map((part) => part.style.width)).toEqual(["60%", "10%"]);
        expect(container.querySelector("[data-mark]")).toBeNull();
    });

    it("stretches to fit what went over and marks where the whole ended", () => {
        const { container } = render(
            <Bar
                total={600}
                segments={[
                    { value: 600, tone: "danger" },
                    { value: 200, tone: "danger-soft" },
                ]}
            />,
        );

        const parts = container.querySelectorAll<HTMLElement>("[data-segment]");
        expect([...parts].map((part) => part.style.width)).toEqual(["75%", "25%"]);
        expect(container.querySelector<HTMLElement>("[data-mark]")?.style.left).toBe("75%");
    });

    it("says what it shows in words when given a label, and hides itself when not", () => {
        render(
            <Bar total={100} segments={[{ value: 40, tone: "positive" }]} label="Gastado 40 %" />,
        );
        expect(screen.getByRole("img", { name: "Gastado 40 %" })).toBeInTheDocument();

        const { container } = render(<Bar total={100} segments={[]} />);
        expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
    });
});

describe("Segmented", () => {
    /**
     * Two options held in state, as a form would.
     */
    function Choice(): JSX.Element {
        const [value, setValue] = useState("OUT");
        return (
            <fieldset>
                <legend>Movimiento</legend>
                <Segmented
                    options={[
                        ["OUT", "Sale de la cuenta"],
                        ["IN", "Entra a la cuenta"],
                    ]}
                    selected={value}
                    input={{
                        name: "direction",
                        onChange: (event) => {
                            setValue(event.target.value);
                        },
                    }}
                />
            </fieldset>
        );
    }

    it("is one choice among radios, so picking one leaves the other unpicked", async () => {
        render(<Choice />);

        await userEvent.click(screen.getByRole("radio", { name: "Entra a la cuenta" }));

        expect(screen.getByRole("radio", { name: "Entra a la cuenta" })).toBeChecked();
        expect(screen.getByRole("radio", { name: "Sale de la cuenta" })).not.toBeChecked();
    });
});

describe("Tabs", () => {
    it("marks the current view for screen readers, not only by its look", () => {
        render(
            <MemoryRouter>
                <Tabs
                    label="Vista"
                    items={[
                        { to: "/a", label: "Instancias", current: true },
                        { to: "/b", label: "Todas", current: false },
                    ]}
                />
            </MemoryRouter>,
        );

        expect(screen.getByRole("link", { name: "Instancias" })).toHaveAttribute(
            "aria-current",
            "page",
        );
        expect(screen.getByRole("link", { name: "Todas" })).not.toHaveAttribute("aria-current");
    });
});

describe("Amount", () => {
    it("shows what comes in with a plus and what goes out with a minus", () => {
        render(
            <>
                <Amount amount={1850000} currency="CLP" signed />
                <Amount amount={-64210} currency="CLP" signed />
            </>,
        );

        expect(screen.getByText("+$1.850.000")).toBeInTheDocument();
        expect(screen.getByText("-$64.210")).toBeInTheDocument();
    });
});
