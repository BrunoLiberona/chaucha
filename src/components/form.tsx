import type { JSX } from "react";
import type { ReactNode, SelectHTMLAttributes, InputHTMLAttributes } from "react";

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
