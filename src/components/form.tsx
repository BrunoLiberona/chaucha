import type { JSX } from "react";
import { useRef, useState } from "react";
import type { ReactNode, SelectHTMLAttributes, InputHTMLAttributes } from "react";
import { dayToText, formatDayInput, parseDay } from "../lib/dates";
import { formatAmountInput } from "../lib/money";
import type { Currency } from "../types";

/**
 * Label, control and error or hint message, grouped as one form block.
 */
export function Field({
    label,
    error,
    hint,
    children,
}: {
    label: string;
    error?: string;
    hint?: ReactNode;
    children: ReactNode;
}): JSX.Element {
    return (
        <label className="block">
            <span className="mb-1.5 block text-sm font-medium text-slate-700">{label}</span>
            {children}
            {hint && !error && <span className="mt-1.5 block text-xs text-slate-500">{hint}</span>}
            {error && (
                <span role="alert" className="mt-1.5 block text-xs text-red-600">
                    {error}
                </span>
            )}
        </label>
    );
}

const control =
    "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900 " +
    "outline-none transition focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 " +
    "disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500";

/**
 * Text field with the base control styling.
 */
export function Input(props: InputHTMLAttributes<HTMLInputElement>): JSX.Element {
    return <input {...props} className={control} />;
}

/**
 * Password field with a button that shows the text on one click and hides it
 * on the next, so the user can check what they typed without holding it down.
 */
export function PasswordInput(
    props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">,
): JSX.Element {
    const [visible, setVisible] = useState(false);

    return (
        <div className="relative">
            <input {...props} type={visible ? "text" : "password"} className={`${control} pr-11`} />
            <button
                type="button"
                aria-label="Mostrar contraseña"
                aria-pressed={visible}
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-500 transition hover:text-slate-900"
                onClick={() => {
                    setVisible(!visible);
                }}
            >
                <svg
                    aria-hidden="true"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    className="size-5"
                >
                    <path d="M1.5 10S4.5 4 10 4s8.5 6 8.5 6-3 6-8.5 6-8.5-6-8.5-6Z" />
                    <circle cx="10" cy="10" r="2.5" />
                    {visible && <path d="M3 17 17 3" strokeLinecap="round" />}
                </svg>
            </button>
        </div>
    );
}

/**
 * Amount field that rewrites itself as the user types (see `formatAmountInput`):
 * only digits, thousands grouped, decimals as the currency allows. The caret is
 * put back after the same digit it followed, or regrouping would throw it to
 * the end on every keystroke.
 */
export function AmountInput({
    currency,
    allowNegative = false,
    onChange,
    ...props
}: InputHTMLAttributes<HTMLInputElement> & {
    currency: Currency;
    allowNegative?: boolean;
}): JSX.Element {
    return (
        <input
            {...props}
            className={control}
            inputMode="decimal"
            autoComplete="off"
            onChange={(event) => {
                reformatKeepingCaret(
                    event.target,
                    (text) => formatAmountInput(text, currency, allowNegative),
                    /[\d,-]/,
                );
                onChange?.(event);
            }}
        />
    );
}

/**
 * Rewrites a field's text with `format` and puts the caret back after the
 * same number of meaningful characters, or regrouping would throw it to the
 * end on every keystroke.
 */
function reformatKeepingCaret(
    input: HTMLInputElement,
    format: (text: string) => string,
    meaningful: RegExp,
): void {
    // Count the meaningful characters before the caret, then format.
    const caret = input.selectionStart ?? input.value.length;
    let before = 0;
    for (const character of input.value.slice(0, caret)) {
        if (meaningful.test(character)) before++;
    }
    input.value = format(input.value);

    // Put the caret back after as many meaningful characters.
    let position = 0;
    for (let seen = 0; position < input.value.length && seen < before; position++) {
        if (meaningful.test(input.value[position])) seen++;
    }
    input.setSelectionRange(position, position);
}

/**
 * Day field, always typed and shown as DD/MM/AAAA: the browser's own date
 * field follows the browser's language and shows American month-first dates.
 * The slashes go in while typing, and the button still opens the browser's
 * calendar, through a hidden date field whose pick comes back via `onPick`.
 */
export function DateInput({
    onChange,
    onPick,
    ...props
}: InputHTMLAttributes<HTMLInputElement> & {
    onPick: (text: string) => void;
}): JSX.Element {
    const picker = useRef<HTMLInputElement>(null);

    return (
        <div className="relative">
            <input
                {...props}
                className={`${control} pr-11`}
                inputMode="numeric"
                autoComplete="off"
                placeholder="DD/MM/AAAA"
                maxLength={10}
                onChange={(event) => {
                    reformatKeepingCaret(event.target, formatDayInput, /\d/);
                    onChange?.(event);
                }}
            />
            <input
                ref={picker}
                type="date"
                tabIndex={-1}
                aria-hidden="true"
                className="pointer-events-none absolute right-0 bottom-0 h-full w-10 opacity-0"
                onChange={(event) => {
                    if (event.target.value !== "") onPick(dayToText(event.target.value));
                }}
            />
            <button
                type="button"
                aria-label="Elegir en el calendario"
                className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-slate-500 transition hover:text-slate-900"
                onClick={(event) => {
                    // The calendar opens on the day already typed, if it is one.
                    const shown = event.currentTarget.parentElement?.querySelector("input");
                    const parsed = parseDay(shown?.value ?? "");
                    if (!picker.current) return;
                    picker.current.value = "value" in parsed ? parsed.value : "";

                    // A browser without showPicker still has the text field.
                    try {
                        picker.current.showPicker();
                    } catch {
                        shown?.focus();
                    }
                }}
            >
                <svg
                    aria-hidden="true"
                    viewBox="0 0 20 20"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    className="size-5"
                >
                    <rect x="3" y="4.5" width="14" height="12" rx="2" />
                    <path d="M3 8.5h14M7 2.5v4M13 2.5v4" strokeLinecap="round" />
                </svg>
            </button>
        </div>
    );
}

/**
 * Dropdown with the base control styling.
 */
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>): JSX.Element {
    return <select {...props} className={control} />;
}

/**
 * Button in its three variants: primary, secondary and quiet action.
 */
export function Button({
    variant = "primary",
    className = "",
    ...props
}: InputHTMLAttributes<HTMLButtonElement> & {
    variant?: "primary" | "secondary" | "ghost";
    type?: "button" | "submit";
}): JSX.Element {
    const styles = {
        primary: "bg-slate-900 text-white hover:bg-slate-800",
        secondary: "border border-slate-300 bg-white text-slate-900 hover:bg-slate-50",
        ghost: "text-slate-600 hover:text-slate-900 hover:bg-slate-100",
    }[variant];

    return (
        <button
            {...props}
            className={`inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${styles} ${className}`}
        />
    );
}

/**
 * Highlighted error, information or success message.
 */
export function Alert({
    tone = "error",
    children,
}: {
    tone?: "error" | "info" | "success";
    children: ReactNode;
}): JSX.Element {
    const styles = {
        error: "border-red-200 bg-red-50 text-red-800",
        info: "border-slate-200 bg-slate-50 text-slate-700",
        success: "border-emerald-200 bg-emerald-50 text-emerald-800",
    }[tone];

    return (
        <div
            role={tone === "error" ? "alert" : "status"}
            className={`rounded-lg border px-3 py-2 text-sm ${styles}`}
        >
            {children}
        </div>
    );
}

/**
 * Centred container for the welcome and sign-in screens.
 */
export function Screen({
    title,
    subtitle,
    children,
}: {
    title: string;
    subtitle?: ReactNode;
    children: ReactNode;
}): JSX.Element {
    return (
        <div className="flex min-h-dvh items-center justify-center bg-slate-100 p-4">
            <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-sm sm:p-8">
                <h1 className="text-xl font-semibold text-slate-900">{title}</h1>
                {subtitle && <p className="mt-1.5 text-sm text-slate-600">{subtitle}</p>}
                <div className="mt-6">{children}</div>
            </div>
        </div>
    );
}

/**
 * Section with a title and description inside an inner page.
 */
export function Card({
    title,
    description,
    children,
}: {
    title: string;
    description?: string;
    children: ReactNode;
}): JSX.Element {
    return (
        <section className="rounded-2xl bg-white p-6 shadow-sm">
            <h2 className="font-medium text-slate-900">{title}</h2>
            {description && <p className="mt-1 text-sm text-slate-600">{description}</p>}
            <div className="mt-4">{children}</div>
        </section>
    );
}
