import type { JSX } from "react";
import type { ReactNode, SelectHTMLAttributes, InputHTMLAttributes } from "react";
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
                // Count the meaningful characters before the caret, then format.
                const input = event.target;
                const meaningful = /[\d,-]/;
                const caret = input.selectionStart ?? input.value.length;
                const before = input.value.slice(0, caret).replace(/[^\d,-]/g, "").length;
                input.value = formatAmountInput(input.value, currency, allowNegative);

                // Put the caret back after as many meaningful characters.
                let position = 0;
                for (let seen = 0; position < input.value.length && seen < before; position++) {
                    if (meaningful.test(input.value[position])) seen++;
                }
                input.setSelectionRange(position, position);

                onChange?.(event);
            }}
        />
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
