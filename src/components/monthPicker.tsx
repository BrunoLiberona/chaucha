import type { JSX } from "react";
import { formatYearMonth, shiftYearMonth } from "../lib/transactionTypes";
import type { YearMonth } from "../types";

/**
 * Steps through months one at a time (RF6): the monthly summary and the
 * movements list both show one month.
 */
export function MonthPicker({
    month,
    onChange,
}: {
    month: YearMonth;
    onChange: (month: YearMonth) => void;
}): JSX.Element {
    const step =
        "flex size-10 items-center justify-center rounded-full text-xl text-ink-soft transition hover:bg-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-primary";

    return (
        <div className="flex items-center gap-1">
            <button
                type="button"
                aria-label="Mes anterior"
                className={step}
                onClick={() => {
                    onChange(shiftYearMonth(month, -1));
                }}
            >
                ‹
            </button>
            <p
                aria-live="polite"
                className="min-w-44 text-center text-lg font-semibold text-ink first-letter:uppercase"
            >
                {formatYearMonth(month)}
            </p>
            <button
                type="button"
                aria-label="Mes siguiente"
                className={step}
                onClick={() => {
                    onChange(shiftYearMonth(month, 1));
                }}
            >
                ›
            </button>
        </div>
    );
}
