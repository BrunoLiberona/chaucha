// Building an Intl formatter costs fifty times what formatting with one does,
// and the month's figures read the day of every transaction several times per
// render, so each formatter is built once per set of options and kept.
const DATE_FORMATS = new Map<string, Intl.DateTimeFormat>();
const NUMBER_FORMATS = new Map<string, Intl.NumberFormat>();

/**
 * The `en-CA` date formatter in `timezone` with these options, which writes
 * dates as YYYY-MM-DD, built the first time it is asked for.
 */
export function dateFormat(
    timezone: string,
    options: Omit<Intl.DateTimeFormatOptions, "timeZone">,
): Intl.DateTimeFormat {
    const key = `${timezone}|${JSON.stringify(options)}`;
    const known = DATE_FORMATS.get(key);
    if (known) return known;
    const built = new Intl.DateTimeFormat("en-CA", { ...options, timeZone: timezone });
    DATE_FORMATS.set(key, built);
    return built;
}

/**
 * The Chilean number formatter with these options, built the first time it is
 * asked for. Throws like the constructor on a currency Intl does not know.
 */
export function numberFormat(options: Intl.NumberFormatOptions): Intl.NumberFormat {
    const key = JSON.stringify(options);
    const known = NUMBER_FORMATS.get(key);
    if (known) return known;
    const built = new Intl.NumberFormat("es-CL", options);
    NUMBER_FORMATS.set(key, built);
    return built;
}
