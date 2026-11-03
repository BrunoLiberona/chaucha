import type { JSX, ReactNode } from "react";
import { useId, useState } from "react";
import { DateInput, Field } from "./form";
import { MonthPicker } from "./monthPicker";
import { Segmented } from "./ui";
import { dayToText, parseDay } from "../lib/dates";
import { monthBounds, type Period } from "../lib/period";
import type { YearMonth } from "../types";

/**
 * Which days a list shows (decision 142): a month first, stepped through one
 * at a time, or a range of days the user types, which starts from the month
 * it leaves. With `allowAll` the list can also show every day, which is how
 * it starts when the URL brings no period. `children` goes under the choice
 * once there is a period, such as which of a debt's dates it is about.
 *
 * The days keep the text as typed and apply once it reads as a day, so a
 * half-typed one does not empty the list; the choice is kept here too, so
 * emptying both ends while typing does not take the fields away.
 */
export function PeriodFilter({
    label,
    period,
    fallbackMonth,
    allowAll = false,
    onChange,
    children,
}: {
    label: string;
    period: Period;
    fallbackMonth: YearMonth;
    allowAll?: boolean;
    onChange: (changes: Partial<Period>) => void;
    children?: ReactNode;
}): JSX.Element {
    const name = useId();
    const [mode, setMode] = useState<"MONTH" | "RANGE" | "ALL">(
        period.from !== null || period.to !== null
            ? "RANGE"
            : period.month !== null || !allowAll
              ? "MONTH"
              : "ALL",
    );
    const [texts, setTexts] = useState({
        from: period.from === null ? "" : dayToText(period.from),
        to: period.to === null ? "" : dayToText(period.to),
    });
    const month = period.month ?? fallbackMonth;
    const options: [string, string][] = [
        ["MONTH", "Un mes"],
        ["RANGE", "Rango personalizado"],
    ];
    if (allowAll) options.push(["ALL", "Todas"]);

    /**
     * Moves to another way of choosing the days. A range starts as the month
     * it leaves, and a list that can show every day stops having a month.
     */
    function choose(next: string): void {
        if (next === "MONTH") {
            setMode("MONTH");
            onChange({ month, from: null, to: null });
        } else if (next === "RANGE") {
            const bounds = monthBounds(month);
            setMode("RANGE");
            setTexts({ from: dayToText(bounds.from), to: dayToText(bounds.to) });
            onChange({ ...bounds, month: allowAll ? null : period.month });
        } else {
            setMode("ALL");
            setTexts({ from: "", to: "" });
            onChange({ month: null, from: null, to: null });
        }
    }

    /**
     * Keeps an end of the range as typed and applies it when it reads as a
     * day: empty means that end is open, and anything unreadable leaves it as
     * it was.
     */
    function type(field: "from" | "to", text: string): void {
        setTexts({ ...texts, [field]: text });
        if (text.trim() === "") {
            onChange({ [field]: null });
            return;
        }
        const parsed = parseDay(text);
        if ("value" in parsed) onChange({ [field]: parsed.value });
    }

    return (
        <div className="space-y-3 rounded-2xl border border-line bg-surface p-4">
            <fieldset>
                <legend className="mb-1.5 text-sm font-medium text-ink-soft">{label}</legend>
                <Segmented
                    options={options}
                    selected={mode}
                    input={{
                        name,
                        onChange: (event) => {
                            choose(event.target.value);
                        },
                    }}
                />
            </fieldset>

            {mode === "MONTH" && (
                <div className="flex justify-center">
                    <MonthPicker
                        month={month}
                        onChange={(next) => {
                            onChange({ month: next });
                        }}
                    />
                </div>
            )}

            {mode === "RANGE" && (
                <div className="grid gap-4 sm:grid-cols-2">
                    {(
                        [
                            ["from", "Desde"],
                            ["to", "Hasta"],
                        ] as const
                    ).map(([field, fieldLabel]) => (
                        <Field key={field} label={fieldLabel}>
                            <DateInput
                                value={texts[field]}
                                onChange={(event) => {
                                    type(field, event.target.value);
                                }}
                                onPick={(text) => {
                                    type(field, text);
                                }}
                            />
                        </Field>
                    ))}
                </div>
            )}

            {mode !== "ALL" && children}
        </div>
    );
}
