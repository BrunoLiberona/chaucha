import type { Currency } from "../types";
import { numberFormat } from "./intl";

/**
 * Outcome of reading an amount typed by the user: the number, or the message
 * that explains why it is not one.
 */
export type ParsedAmount = { value: number } | { error: string };

/**
 * Reads an amount the way it is written in Chile: dots group thousands and a
 * comma marks the decimals, so "1.500.000" and "1500,50" are both valid.
 *
 * A dot followed by something other than three digits is rejected rather than
 * guessed at: "10.5" could be ten and a half or a typo of "10.500", and reading
 * it the wrong way stores an amount off by a factor of a thousand.
 */
export function parseAmount(text: string, currency: Currency): ParsedAmount {
    const allowed = currencyDecimals(currency);
    return parseDecimal(
        text,
        allowed,
        allowed === 0
            ? `${currency} no usa decimales`
            : `${currency} admite hasta ${String(allowed)} decimales`,
    );
}

/**
 * Reads an exchange rate, written like an amount. Rates carry more decimals
 * than any currency, so up to six are accepted, and only positive ones.
 */
export function parseRate(text: string): ParsedAmount {
    const parsed = parseDecimal(text, 6, "El tipo de cambio admite hasta 6 decimales");
    if ("value" in parsed && parsed.value <= 0) {
        return { error: "El tipo de cambio tiene que ser mayor que cero" };
    }
    return parsed;
}

/**
 * Reads a percentage, written like an amount: above zero, at most 100, and
 * with up to two decimals.
 */
export function parsePercent(text: string): ParsedAmount {
    const parsed = parseDecimal(text, 2, "Un porcentaje admite hasta 2 decimales");
    if ("value" in parsed && (parsed.value <= 0 || parsed.value > 100)) {
        return { error: "Un porcentaje va entre 0 y 100" };
    }
    return parsed;
}

/**
 * The reading shared by amounts, rates and percentages, with at most
 * `allowed` decimals.
 */
function parseDecimal(text: string, allowed: number, tooManyDecimals: string): ParsedAmount {
    // Spaces and the currency sign carry no information.
    const compact = text.replace(/[\s$]/g, "");
    if (compact === "") return { error: "Ingresa un monto" };

    // Either plain digits or properly grouped thousands, with optional decimals.
    // Checked piece by piece rather than with one pattern, whose nested
    // repetition is the shape that makes a regular expression backtrack.
    const digits = /^\d+$/;
    const parts = compact.replace(/^-/, "").split(",");
    const groups = parts[0].split(".");
    const wellGrouped =
        groups.length === 1 ||
        (groups[0].length <= 3 && groups.slice(1).every((g) => g.length === 3));
    const valid =
        parts.length <= 2 &&
        groups.every((group) => digits.test(group)) &&
        wellGrouped &&
        (parts.length === 1 || digits.test(parts[1]));
    if (!valid) {
        return { error: "Monto inválido. Usa coma para los decimales, como 1.500,50" };
    }

    // More decimals than allowed would be silently rounded later.
    const decimals = parts.length === 2 ? parts[1].length : 0;
    if (decimals > allowed) return { error: tooManyDecimals };

    return { value: Number(compact.replace(/\./g, "").replace(",", ".")) };
}

/**
 * Rewrites an amount while it is being typed: only digits, thousands grouped
 * with dots, and a decimal comma only if the currency has decimals. A leading
 * zero gives way to the next digit, so a field starting at 0 needs no erasing.
 *
 * The integer part is capped at 13 digits, well inside what a JavaScript number
 * holds exactly even with two decimals.
 */
export function formatAmountInput(
    text: string,
    currency: Currency,
    allowNegative: boolean,
): string {
    // The sign, if it makes sense for this field.
    const sign = allowNegative && text.trimStart().startsWith("-") ? "-" : "";

    // Digits and the first comma; typed dots are dropped, since grouping is ours.
    const decimals = currencyDecimals(currency);
    const [integerPart, ...fractionParts] = text.replace(/[^\d,]/g, "").split(",");
    const hasComma = decimals > 0 && fractionParts.length > 0;
    const fraction = fractionParts.join("").slice(0, decimals);

    // No leading zeros, but a comma always has a digit before it.
    let integer = integerPart.replace(/^0+/, "").slice(0, 13);
    if (integer === "" && (integerPart !== "" || hasComma)) integer = "0";

    // Thousands grouping, from the right.
    const groups: string[] = [];
    for (let end = integer.length; end > 0; end -= 3) {
        groups.unshift(integer.slice(Math.max(0, end - 3), end));
    }

    return sign + groups.join(".") + (hasComma ? `,${fraction}` : "");
}

/**
 * Decimal places a currency uses, as ISO 4217 defines them: none for CLP, two
 * for USD. Unknown codes fall back to two.
 */
export function currencyDecimals(currency: Currency): number {
    try {
        return (
            numberFormat({ style: "currency", currency }).resolvedOptions().maximumFractionDigits ??
            2
        );
    } catch {
        return 2;
    }
}

/**
 * Formats an amount with its currency for display, in Chilean style. One that
 * shows as zero never carries a minus.
 */
export function formatMoney(amount: number, currency: Currency): string {
    try {
        return numberFormat({ style: "currency", currency, signDisplay: "negative" }).format(
            amount,
        );
    } catch {
        return `${currency} ${amount.toLocaleString("es-CL")}`;
    }
}

/**
 * An amount with its sign in front, "-$25.990" or "+$900.000": the Chilean
 * format puts the minus after the currency sign, which reads worse.
 */
export function signedMoney(amount: number, currency: Currency): string {
    const sign = amount > 0 ? "+" : amount < 0 ? "-" : "";
    return sign + formatMoney(Math.abs(amount), currency);
}

/**
 * The inverse of `parseAmount`: an amount written so that the form shows it
 * back and reads it again unchanged.
 */
export function amountToText(amount: number, currency: Currency): string {
    return numberFormat({
        maximumFractionDigits: currencyDecimals(currency),
        useGrouping: true,
    }).format(amount);
}
