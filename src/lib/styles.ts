/** The tone of a state, the same wherever the state shows (see `Badge`). */
export type Tone = "neutral" | "positive" | "pending" | "danger";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

/**
 * The classes of a button, for a `<button>` or for a link that acts as one,
 * so both look the same wherever they appear. `primary` is the one main
 * action of a screen, `secondary` its alternatives, `ghost` the quiet ones,
 * and `danger` what deletes or cannot be undone. A button always does
 * something: going to another screen is a `MoreLink`, and creating, editing or
 * deleting carries its icon from `ui.tsx` (decision 144).
 */
export function buttonClass(variant: ButtonVariant = "primary", size: "md" | "sm" = "md"): string {
    const sizes = {
        md: "min-h-10 px-4 text-sm",
        sm: "min-h-8 px-3 text-sm",
    };
    const variants = {
        primary: "bg-primary text-on-primary hover:bg-primary-hover",
        secondary: "border border-line-strong bg-surface text-ink hover:bg-subtle",
        ghost: "text-ink-soft hover:bg-sunken hover:text-ink",
        danger: "border border-danger-line bg-surface text-danger hover:bg-danger-soft",
    };

    return (
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition " +
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary " +
        "disabled:cursor-not-allowed disabled:opacity-50 " +
        `${sizes[size]} ${variants[variant]}`
    );
}
