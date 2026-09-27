import type { Currency } from "../types";

/**
 * Shortcuts for the picker. The model treats currency as an open catalogue
 * (ISO 4217), so this is interface convenience and not a constraint: any
 * three-letter code is valid.
 */
export const COMMON_CURRENCIES: { code: Currency; label: string }[] = [
    { code: "CLP", label: "Peso chileno" },
    { code: "USD", label: "Dólar estadounidense" },
    { code: "EUR", label: "Euro" },
    { code: "ARS", label: "Peso argentino" },
    { code: "BRL", label: "Real brasileño" },
    { code: "COP", label: "Peso colombiano" },
    { code: "MXN", label: "Peso mexicano" },
    { code: "PEN", label: "Sol peruano" },
    { code: "UYU", label: "Peso uruguayo" },
    { code: "GBP", label: "Libra esterlina" },
];

/** Available time zones, with the device's own listed first. */
export function listTimezones(): string[] {
    const supported =
        typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
    const detected = detectTimezone();
    if (supported.length === 0) return [detected];
    return [detected, ...supported.filter((tz) => tz !== detected)];
}

/**
 * The time zone reported by the browser, or UTC when it exposes none.
 */
export function detectTimezone(): string {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/** Currency suggested from the browser locale, defaulting to CLP. */
export function detectCurrency(): Currency {
    const region = new Intl.Locale(navigator.language).maximize().region;
    const byRegion: Record<string, Currency> = {
        CL: "CLP",
        AR: "ARS",
        BR: "BRL",
        CO: "COP",
        MX: "MXN",
        PE: "PEN",
        UY: "UYU",
        US: "USD",
        GB: "GBP",
    };
    if (!region) return "CLP";
    return byRegion[region] ?? "CLP";
}
