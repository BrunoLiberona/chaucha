import { describe, expect, it, vi } from "vitest";
import {
    amountToText,
    currencyDecimals,
    formatAmountInput,
    formatMoney,
    parseAmount,
    parsePercent,
    parseRate,
} from "./money";

/**
 * Every amount in the app enters through `parseAmount`. A misread here is not a
 * validation glitch but a balance off by a factor of a thousand, which is why
 * ambiguous input is rejected instead of guessed.
 */

describe("parseAmount", () => {
    it("reads Chilean thousands grouping, the way balances are written here", () => {
        expect(parseAmount("1.500.000", "CLP")).toEqual({ value: 1500000 });
    });

    it("reads plain digits too, since nobody should be forced to type the dots", () => {
        expect(parseAmount("1500000", "CLP")).toEqual({ value: 1500000 });
    });

    it("reads a comma as the decimal mark", () => {
        expect(parseAmount("1.234,56", "USD")).toEqual({ value: 1234.56 });
    });

    it("ignores spaces and the currency sign", () => {
        expect(parseAmount(" $ 25.000 ", "CLP")).toEqual({ value: 25000 });
    });

    it("accepts a negative amount, for an overdrawn account", () => {
        expect(parseAmount("-10.000", "CLP")).toEqual({ value: -10000 });
    });

    it("rejects a dot that cannot be a thousands separator instead of guessing", () => {
        // "10.5" read as 105 or as 10,5 would both be silent misreadings.
        const result = parseAmount("10.5", "USD");

        expect(result).toEqual({
            error: "Monto inválido. Usa coma para los decimales, como 1.500,50",
        });
    });

    it("rejects decimals on a currency that has none", () => {
        expect(parseAmount("1500,5", "CLP")).toEqual({ error: "CLP no usa decimales" });
    });

    it("rejects more decimals than the currency has", () => {
        expect(parseAmount("10,555", "USD")).toEqual({ error: "USD admite hasta 2 decimales" });
    });

    it("asks for an amount when the field is empty", () => {
        expect(parseAmount("  ", "CLP")).toEqual({ error: "Ingresa un monto" });
    });

    it("rejects text", () => {
        expect(parseAmount("mucho", "CLP")).toHaveProperty("error");
    });
});

describe("currencyDecimals", () => {
    it("follows ISO 4217: none for CLP, two for USD", () => {
        expect(currencyDecimals("CLP")).toBe(0);
        expect(currencyDecimals("USD")).toBe(2);
    });
});

describe("formatMoney", () => {
    it("shows the amount with its currency, in Chilean style", () => {
        expect(formatMoney(1500000, "CLP")).toMatch(/1\.500\.000/);
    });

    it("never shows a zero with a minus, as when negating the sum of no movements", () => {
        expect(formatMoney(-0, "CLP")).toBe(formatMoney(0, "CLP"));
        expect(formatMoney(-0.3, "CLP")).toBe(formatMoney(0, "CLP"));
        expect(formatMoney(-500, "CLP")).toMatch(/-500/);
    });

    it("reuses the currency's formatter, since every row of every list goes through it", () => {
        formatMoney(1, "CLP");
        const built = vi.spyOn(Intl, "NumberFormat");
        try {
            expect(formatMoney(2500, "CLP")).toMatch(/2\.500/);
            expect(formatMoney(3500, "CLP")).toMatch(/3\.500/);
            expect(built).not.toHaveBeenCalled();
        } finally {
            built.mockRestore();
        }
    });
});

describe("amountToText", () => {
    it("writes an amount that parseAmount reads back unchanged", () => {
        for (const [amount, currency] of [
            [1500000, "CLP"],
            [-25000, "CLP"],
            [1234.56, "USD"],
            [0, "CLP"],
        ] as const) {
            expect(parseAmount(amountToText(amount, currency), currency)).toEqual({
                value: amount,
            });
        }
    });
});

describe("formatAmountInput", () => {
    it("groups thousands as the user types, in the currency's style", () => {
        expect(formatAmountInput("1500000", "CLP", false)).toBe("1.500.000");
        expect(formatAmountInput("1.500.0001", "CLP", false)).toBe("15.000.001");
    });

    it("drops anything that is not a number", () => {
        expect(formatAmountInput("12a3 $4", "CLP", false)).toBe("1.234");
    });

    it("replaces a lone zero with what is typed after it", () => {
        expect(formatAmountInput("05", "CLP", false)).toBe("5");
        expect(formatAmountInput("0", "CLP", false)).toBe("0");
    });

    it("allows decimals only as far as the currency has them", () => {
        expect(formatAmountInput("1234,567", "USD", false)).toBe("1.234,56");
    });

    it("truncates decimals a currency lacks rather than gluing them to the integer", () => {
        // Pasted, or left over from switching USD to CLP: 1.234,5 must not become 12.345.
        expect(formatAmountInput("1234,5", "CLP", false)).toBe("1.234");
    });

    it("keeps a trailing comma, so the decimals can still be typed", () => {
        expect(formatAmountInput("12,", "USD", false)).toBe("12,");
        expect(formatAmountInput(",5", "USD", false)).toBe("0,5");
    });

    it("keeps the minus sign only where a negative amount makes sense", () => {
        expect(formatAmountInput("-5000", "CLP", true)).toBe("-5.000");
        expect(formatAmountInput("-", "CLP", true)).toBe("-");
        expect(formatAmountInput("-5000", "CLP", false)).toBe("5.000");
    });

    it("caps the digits, so the amount stays exact as a number", () => {
        expect(formatAmountInput("12345678901234567", "CLP", false)).toBe("1.234.567.890.123");
    });

    it("writes what parseAmount reads back as the same amount", () => {
        const typed = formatAmountInput("98765432,1", "USD", true);

        expect(parseAmount(typed, "USD")).toEqual({ value: 98765432.1 });
    });
});

describe("parseRate", () => {
    it("reads a rate like an amount, with up to six decimals", () => {
        expect(parseRate("950,25")).toEqual({ value: 950.25 });
        expect(parseRate("1.050,123456")).toEqual({ value: 1050.123456 });
    });

    it("refuses more decimals, a zero or a negative rate", () => {
        expect(parseRate("1,1234567")).toHaveProperty("error");
        expect(parseRate("0")).toHaveProperty("error");
        expect(parseRate("-950")).toHaveProperty("error");
    });

    it("rejects the same ambiguous dots amounts do", () => {
        expect(parseRate("950.25")).toHaveProperty("error");
    });
});

describe("parsePercent", () => {
    it("reads a percentage with a decimal comma, up to two decimals", () => {
        expect(parsePercent("12,5")).toEqual({ value: 12.5 });
        expect(parsePercent("100")).toEqual({ value: 100 });
        expect(parsePercent("33,333")).toEqual({
            error: "Un porcentaje admite hasta 2 decimales",
        });
    });

    it("refuses nothing and more than the whole", () => {
        expect(parsePercent("0")).toEqual({ error: "Un porcentaje va entre 0 y 100" });
        expect(parsePercent("100,5")).toEqual({ error: "Un porcentaje va entre 0 y 100" });
    });
});
