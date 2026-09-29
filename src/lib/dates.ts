/**
 * Outcome of reading a day typed by the user: the `YYYY-MM-DD` day, or the
 * message that explains why it is not one.
 */
export type ParsedDay = { value: string } | { error: string };

/**
 * Reads a day written the Chilean way, `DD/MM/AAAA`, into the `YYYY-MM-DD`
 * form the model uses. Days are always typed and shown like this, whatever
 * language the browser is in: a native date field would follow the browser
 * and show American month-first dates.
 */
export function parseDay(text: string): ParsedDay {
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text.trim());
    if (!match) return { error: "Usa el formato DD/MM/AAAA" };

    // A day that does not exist, such as 31/02, rolls over into the next month.
    const [, day, month, year] = match;
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (date.getUTCDate() !== Number(day) || date.getUTCMonth() !== Number(month) - 1) {
        return { error: "Esa fecha no existe" };
    }
    return { value: `${year}-${month}-${day}` };
}

/**
 * The inverse of `parseDay`: a `YYYY-MM-DD` day written as `DD/MM/AAAA`.
 */
export function dayToText(day: string): string {
    const [year, month, date] = day.split("-");
    return `${date}/${month}/${year}`;
}

/**
 * Rewrites a day while it is being typed: only digits, with the slashes put
 * in as soon as the next part starts, so "29092026" reads "29/09/2026". A
 * slash is never left dangling at the end, or erasing would stumble on it.
 */
export function formatDayInput(text: string): string {
    const digits = text.replace(/\D/g, "").slice(0, 8);
    return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)]
        .filter((part) => part !== "")
        .join("/");
}
