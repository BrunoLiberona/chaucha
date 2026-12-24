import type { JSX } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import type { LinkProps, To } from "react-router-dom";
import { formatMoney, signedMoney } from "../lib/money";
import { BACK } from "../lib/scroll";
import type { Tone } from "../lib/styles";
import { stepsBack, useOrigin } from "../lib/visits";
import type { Currency } from "../types";

/**
 * The top of a screen: its title, what it belongs to below it, and its main
 * actions on the right. `back` goes above the title, for the screens that
 * open from another one; the sections of the navigation have none.
 */
export function PageHeader({
    title,
    subtitle,
    back,
    actions,
}: {
    title: ReactNode;
    subtitle?: ReactNode;
    back?: ReactNode;
    actions?: ReactNode;
}): JSX.Element {
    return (
        <header className="space-y-2">
            {back && <div>{back}</div>}
            <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
                <div className="min-w-0">
                    <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
                    {subtitle && <p className="truncate text-sm text-muted">{subtitle}</p>}
                </div>
                {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
            </div>
        </header>
    );
}

/**
 * The "Volver" link of a screen that opens from another. It goes to the one
 * it was opened from, which opens where it was left, and to `to` only when
 * there is none (decision 168). It steps back in the history instead of adding
 * to it, so the phone's back button does not open again what was just left.
 */
export function BackLink({ to, onClick }: Pick<LinkProps, "to" | "onClick">): JSX.Element {
    const navigate = useNavigate();
    const origin = useOrigin();

    return (
        <Link
            to={origin ?? to}
            replace
            state={BACK}
            onClick={(event) => {
                onClick?.(event);

                // Opening it in another tab is left to the browser.
                const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
                const steps = stepsBack();
                if (event.defaultPrevented || modified || steps === null) return;
                event.preventDefault();
                void navigate(steps);
            }}
            className="-ml-1 inline-flex items-center gap-1 rounded-md px-1 py-1 text-sm font-medium text-ink-soft transition hover:text-ink focus-visible:outline-2 focus-visible:outline-primary"
        >
            <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                className="size-4"
            >
                <path d="M12.5 4.5 7 10l5.5 5.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Volver
        </Link>
    );
}

/**
 * A link to another screen, as text with an arrow, never as a button: buttons
 * do something, and a "Ver…" shaped like one next to an action reads as a tab
 * (decision 144).
 */
export function MoreLink({ children, ...props }: LinkProps): JSX.Element {
    return (
        <Link
            {...props}
            className="inline-flex items-center gap-1 rounded-md text-sm font-medium text-primary underline-offset-4 transition hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
            {children}
            <svg
                aria-hidden="true"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                className="size-4"
            >
                <path d="M7.5 4.5 13 10l-5.5 5.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
        </Link>
    );
}

/**
 * The icon of a button that creates something. Every create, edit and delete
 * carries its icon, which tabs and options never do (decision 144).
 */
export function PlusIcon(): JSX.Element {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="size-4 shrink-0"
        >
            <path d="M10 4v12M4 10h12" strokeLinecap="round" />
        </svg>
    );
}

/**
 * The icon of a button that edits something in place.
 */
export function PencilIcon(): JSX.Element {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            className="size-4 shrink-0"
        >
            <path
                d="M12.5 4.5 15.5 7.5M4 16l1-4 8.5-8.5a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2L8 15l-4 1Z"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

/**
 * The icon of a button that deletes something.
 */
export function TrashIcon(): JSX.Element {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.75"
            className="size-4 shrink-0"
        >
            <path
                d="M4 6h12M8 6V4.5h4V6M5.5 6l.8 9.5h7.4l.8-9.5M8.5 9v4M11.5 9v4"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

/**
 * Two or more mutually exclusive options shown side by side, built on radio
 * buttons so the keyboard and screen readers treat them as one choice.
 * `input` is what the form library hands each radio, such as `register(...)`.
 */
export function Segmented({
    options,
    selected,
    input,
}: {
    options: readonly (readonly [string, string])[];
    selected: string;
    input: InputHTMLAttributes<HTMLInputElement>;
}): JSX.Element {
    return (
        <div className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-sunken p-1">
            {options.map(([value, label]) => (
                <label
                    key={value}
                    className={`cursor-pointer rounded-lg px-3 py-2 text-center text-sm font-medium transition has-focus-visible:outline-2 has-focus-visible:outline-primary ${
                        selected === value
                            ? "bg-raised text-ink shadow-sm"
                            : "text-ink-soft hover:text-ink"
                    }`}
                >
                    <input
                        {...input}
                        type="radio"
                        value={value}
                        checked={selected === value}
                        className="sr-only"
                    />
                    {label}
                </label>
            ))}
        </div>
    );
}

/**
 * Links between views of the same thing, shown like `Segmented`. The current
 * one is marked with `aria-current`, which is what tells it apart for screen
 * readers as well.
 */
export function Tabs({
    label,
    items,
}: {
    label: string;
    items: { to: To; label: string; current: boolean }[];
}): JSX.Element {
    return (
        <nav aria-label={label} className="flex gap-1 rounded-xl bg-sunken p-1">
            {items.map((item) => (
                <Link
                    key={item.label}
                    to={item.to}
                    aria-current={item.current ? "page" : undefined}
                    className={`flex-1 rounded-lg px-3 py-2 text-center text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-primary ${
                        item.current
                            ? "bg-raised text-ink shadow-sm"
                            : "text-ink-soft hover:text-ink"
                    }`}
                >
                    {item.label}
                </Link>
            ))}
        </nav>
    );
}

/**
 * An amount in its currency, with figures that line up in a column. Signed,
 * it carries its sign in front (`signedMoney`); what comes in also takes the
 * positive color, and what goes out stays in the text color: spending is the
 * normal case, not an alarm.
 */
export function Amount({
    amount,
    currency,
    signed = false,
    className = "",
}: {
    amount: number;
    currency: Currency;
    signed?: boolean;
    className?: string;
}): JSX.Element {
    const incoming = signed && amount > 0;

    return (
        <span className={`tabular-nums ${incoming ? "text-positive" : ""} ${className}`}>
            {signed ? signedMoney(amount, currency) : formatMoney(amount, currency)}
        </span>
    );
}

/**
 * A short state next to what it describes: pending, paid, overdue. Each state
 * keeps its tone everywhere in the app.
 */
export function Badge({
    tone = "neutral",
    children,
}: {
    tone?: Tone;
    children: ReactNode;
}): JSX.Element {
    const tones = {
        neutral: "bg-sunken text-ink-soft",
        positive: "bg-positive-soft text-positive",
        pending: "bg-pending-soft text-pending",
        danger: "bg-danger-soft text-danger",
    };

    return (
        <span
            className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}
        >
            {children}
        </span>
    );
}

export interface BarSegment {
    value: number;
    tone: "positive" | "positive-soft" | "pending" | "danger" | "danger-soft";
}

/**
 * Chaucha's signature: parts of a whole as one segmented bar, always in the
 * same order and colors (spent, committed, free; used, reserved, available).
 * When the parts add up to more than the whole, the bar stretches to fit them
 * and a mark shows where the whole ended. `label` says the same in words for
 * screen readers; without it the bar is decoration next to its figures.
 */
export function Bar({
    segments,
    total,
    label,
}: {
    segments: BarSegment[];
    total: number;
    label?: string;
}): JSX.Element {
    const tones = {
        positive: "bg-positive-bar",
        "positive-soft": "bg-positive-bar-soft",
        pending: "bg-pending-bar",
        danger: "bg-danger-bar",
        "danger-soft": "bg-danger-bar-soft",
    };
    const used = segments.reduce((sum, segment) => sum + Math.max(segment.value, 0), 0);
    const scale = Math.max(total, used);
    const percent = (value: number): string =>
        `${String(scale > 0 ? (Math.max(value, 0) / scale) * 100 : 0)}%`;

    return (
        <div
            role={label ? "img" : undefined}
            aria-label={label}
            aria-hidden={label ? undefined : true}
            className="relative flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-sunken"
        >
            {segments.map((segment, index) =>
                segment.value > 0 ? (
                    <div
                        key={index}
                        data-segment={segment.tone}
                        className={`h-full first:rounded-l-full last:rounded-r-full ${tones[segment.tone]}`}
                        style={{ width: percent(segment.value) }}
                    />
                ) : null,
            )}
            {used > total && total > 0 && (
                <div
                    data-mark="total"
                    className="absolute inset-y-0 w-0.5 bg-ink"
                    style={{ left: percent(total) }}
                />
            )}
        </div>
    );
}

/**
 * One line of a list: an optional icon, what it is with its details below,
 * and its figure on the right, where every row keeps it in the same column.
 * With `to` the whole row is the link.
 */
export function ListRow({
    to,
    state,
    leading,
    title,
    meta,
    trailing,
    trailingMeta,
}: {
    to?: To;
    state?: unknown;
    leading?: ReactNode;
    title: ReactNode;
    meta?: ReactNode;
    trailing?: ReactNode;
    trailingMeta?: ReactNode;
}): JSX.Element {
    const content = (
        <>
            {leading}
            <div className="min-w-0 flex-1">
                <p className="truncate font-medium text-ink">{title}</p>
                {meta && <p className="truncate text-sm text-muted">{meta}</p>}
            </div>
            {(trailing ?? trailingMeta) && (
                <div className="shrink-0 text-right">
                    {trailing && <p className="font-medium text-ink tabular-nums">{trailing}</p>}
                    {trailingMeta && <p className="text-xs text-muted">{trailingMeta}</p>}
                </div>
            )}
        </>
    );
    const row = "flex items-center gap-3 px-4 py-3";

    return to === undefined ? (
        <div className={row}>{content}</div>
    ) : (
        <Link
            to={to}
            state={state}
            className={`${row} transition hover:bg-subtle focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary`}
        >
            {content}
        </Link>
    );
}

/**
 * What a screen shows when it has nothing yet: what would be here, and the
 * action that adds the first one.
 */
export function EmptyState({
    title,
    children,
    action,
}: {
    title: string;
    children?: ReactNode;
    action?: ReactNode;
}): JSX.Element {
    return (
        <div className="rounded-2xl border border-dashed border-line-strong px-6 py-10 text-center">
            <p className="font-medium text-ink">{title}</p>
            {children && <div className="mx-auto mt-1 max-w-sm text-sm text-muted">{children}</div>}
            {action && <div className="mt-4">{action}</div>}
        </div>
    );
}
