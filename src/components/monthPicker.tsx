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
        "flex size-10 items-center justify-center rounded-lg text-xl text-slate-600 transition hover:bg-slate-100 hover:text-slate-900";

    return (
        <div className="flex items-center justify-between rounded-2xl bg-white p-2 shadow-sm">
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
            <p aria-live="polite" className="font-medium text-slate-900 first-letter:uppercase">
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
