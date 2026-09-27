import { describe, expect, it, vi } from "vitest";
import { COMMON_CURRENCIES, detectCurrency, detectTimezone, listTimezones } from "./currencies";

describe("detectCurrency", () => {
    it("maps the browser region to its currency", () => {
        vi.spyOn(navigator, "language", "get").mockReturnValue("es-CL");

        expect(detectCurrency()).toBe("CLP");
    });

    it("resolves a language with no region through its likely region", () => {
        vi.spyOn(navigator, "language", "get").mockReturnValue("pt");

        expect(detectCurrency()).toBe("BRL");
    });

    it("falls back to CLP for an unmapped region", () => {
        vi.spyOn(navigator, "language", "get").mockReturnValue("ja-JP");

        expect(detectCurrency()).toBe("CLP");
    });
});

describe("listTimezones", () => {
    it("puts the device's own time zone first and lists it once", () => {
        const zones = listTimezones();
        const detected = detectTimezone();

        expect(zones[0]).toBe(detected);
        expect(zones.filter((tz) => tz === detected)).toHaveLength(1);
    });

    it("offers the full IANA catalogue, not a hand-picked shortlist", () => {
        expect(listTimezones().length).toBeGreaterThan(100);
    });
});

describe("COMMON_CURRENCIES", () => {
    it("holds unique three-letter ISO codes", () => {
        const codes = COMMON_CURRENCIES.map((currency) => currency.code);

        expect(new Set(codes).size).toBe(codes.length);
        expect(codes.every((code) => /^[A-Z]{3}$/.test(code))).toBe(true);
    });
});
