import { describe, expect, it } from "vitest";
import { dayToText, formatDayInput, parseDay } from "./dates";

/**
 * Days are typed and shown as DD/MM/AAAA whatever the browser's language, and
 * a misread day would file a transaction in the wrong month.
 */

describe("parseDay", () => {
    it("reads day first, as it is written in Chile", () => {
        expect(parseDay("05/09/2026")).toEqual({ value: "2026-09-05" });
        expect(parseDay(" 29/09/2026 ")).toEqual({ value: "2026-09-29" });
    });

    it("refuses anything that is not a full DD/MM/AAAA", () => {
        expect(parseDay("5/9/2026")).toHaveProperty("error");
        expect(parseDay("2026-09-05")).toHaveProperty("error");
        expect(parseDay("")).toHaveProperty("error");
    });

    it("refuses a day that does not exist instead of rolling it over", () => {
        expect(parseDay("31/02/2026")).toEqual({ error: "Esa fecha no existe" });
        expect(parseDay("29/02/2027")).toEqual({ error: "Esa fecha no existe" });
        expect(parseDay("10/13/2026")).toEqual({ error: "Esa fecha no existe" });
        expect(parseDay("29/02/2028")).toEqual({ value: "2028-02-29" });
    });
});

describe("dayToText", () => {
    it("writes a day back so parseDay reads it unchanged", () => {
        expect(dayToText("2026-09-05")).toBe("05/09/2026");
        expect(parseDay(dayToText("2026-09-05"))).toEqual({ value: "2026-09-05" });
    });
});

describe("formatDayInput", () => {
    it("puts the slashes in while typing digits", () => {
        expect(formatDayInput("2")).toBe("2");
        expect(formatDayInput("29")).toBe("29");
        expect(formatDayInput("290")).toBe("29/0");
        expect(formatDayInput("29092026")).toBe("29/09/2026");
    });

    it("drops anything else, and digits past the year", () => {
        expect(formatDayInput("29-09-2026")).toBe("29/09/2026");
        expect(formatDayInput("29/09/20261")).toBe("29/09/2026");
        expect(formatDayInput("ab")).toBe("");
    });
});
