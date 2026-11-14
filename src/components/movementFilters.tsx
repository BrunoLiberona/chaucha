import type { JSX } from "react";
import { useState } from "react";
import { AmountInput, Button, DateInput, Field, Input, Select } from "./form";
import { dayToText, parseDay } from "../lib/dates";
import { NO_ACCOUNT, hasFilters, type MovementFilters } from "../lib/movementFilters";
import { amountToText, parseAmount } from "../lib/money";
import { TYPE_KIND_LABELS, isImplicit, typeLabel } from "../lib/transactionTypes";
import type { Account, TransactionType, TypeKind, User } from "../types";

/**
 * The filters beyond the month, folded away until the user opens them, or
 * open when the URL already brings some. The fields keep the text as typed and
 * apply it once it reads as a value, so a half-typed amount or day does not
 * empty the list. Without `accounts` there is no account to choose, as in a
 * card statement, whose movements are all on the card (RF2). With `range`
 * the panel also narrows by a range of days, as in a statement, which is its
 * own period (decision 125); elsewhere the period is chosen apart
 * (`PeriodFilter`, decision 142).
 */
export function FilterPanel({
    filters,
    types,
    accounts,
    user,
    range = false,
    onChange,
}: {
    filters: MovementFilters;
    types: TransactionType[];
    accounts?: Account[];
    user: User;
    range?: boolean;
    onChange: (changes: Partial<MovementFilters>) => void;
}): JSX.Element {
    const kinds = Object.keys(TYPE_KIND_LABELS) as TypeKind[];
    // A hidden "Otros" is its parent here: filtering by the parent takes it in.
    const sorted = [...types.filter((type) => !isImplicit(type))].sort((a, b) =>
        typeLabel(a, types).localeCompare(typeLabel(b, types), "es"),
    );
    // Open or folded is the user's call; the URL's filters only set how it
    // starts. A range chosen apart is not this panel's.
    const narrowed = hasFilters(range ? filters : { ...filters, from: null, to: null });
    const [open, setOpen] = useState(narrowed);
    const [texts, setTexts] = useState({
        name: filters.name,
        from: filters.from === null ? "" : dayToText(filters.from),
        to: filters.to === null ? "" : dayToText(filters.to),
        min: filters.min === null ? "" : amountToText(filters.min, user.baseCurrency),
        max: filters.max === null ? "" : amountToText(filters.max, user.baseCurrency),
    });

    /**
     * Keeps a field's text and applies it when it reads as a value: empty
     * means no filter, and anything unreadable leaves the filter as it was.
     */
    function type(field: keyof typeof texts, text: string): void {
        setTexts({ ...texts, [field]: text });
        if (field === "name") {
            onChange({ name: text });
        } else if (text.trim() === "") {
            onChange({ [field]: null });
        } else if (field === "from" || field === "to") {
            const parsed = parseDay(text);
            if ("value" in parsed) onChange({ [field]: parsed.value });
        } else {
            const parsed = parseAmount(text, user.baseCurrency);
            if ("value" in parsed) onChange({ [field]: parsed.value });
        }
    }

    /**
     * Empties every field and filter of the panel, keeping the period.
     */
    function clear(): void {
        setTexts({ name: "", from: "", to: "", min: "", max: "" });
        onChange({
            ...(range ? { from: null, to: null } : {}),
            statementId: null,
            name: "",
            typeId: null,
            accountId: null,
            min: null,
            max: null,
        });
    }

    return (
        <details
            open={open}
            onToggle={(event) => {
                setOpen(event.currentTarget.open);
            }}
            className="rounded-2xl border border-line bg-surface"
        >
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink-soft">
                Filtros
            </summary>
            <div className="space-y-4 px-4 pb-4">
                <Field label="Nombre">
                    <Input
                        value={texts.name}
                        maxLength={80}
                        onChange={(event) => {
                            type("name", event.target.value);
                        }}
                    />
                </Field>

                <div className="grid gap-4 sm:grid-cols-2">
                    <Field label="Categoría">
                        <Select
                            value={filters.typeId ?? ""}
                            onChange={(event) => {
                                onChange({ typeId: event.target.value || null });
                            }}
                        >
                            <option value="">Todas</option>
                            {kinds.map((kind) => (
                                <optgroup key={kind} label={TYPE_KIND_LABELS[kind]}>
                                    {sorted
                                        .filter((candidate) => candidate.kind === kind)
                                        .map((candidate) => (
                                            <option key={candidate.id} value={candidate.id}>
                                                {candidate.icon} {typeLabel(candidate, types)}
                                                {candidate.deletedAt ? " (eliminada)" : ""}
                                            </option>
                                        ))}
                                </optgroup>
                            ))}
                        </Select>
                    </Field>

                    {accounts && (
                        <Field label="Cuenta">
                            <Select
                                value={filters.accountId ?? ""}
                                onChange={(event) => {
                                    onChange({ accountId: event.target.value || null });
                                }}
                            >
                                <option value="">Todas</option>
                                {accounts.map((account) => (
                                    <option key={account.id} value={account.id}>
                                        {account.name}
                                        {account.deletedAt ? " (eliminada)" : ""}
                                    </option>
                                ))}
                                <option value={NO_ACCOUNT}>Sin cuenta (purgada)</option>
                            </Select>
                        </Field>
                    )}
                </div>

                {/* A range of days narrows a statement (decision 125). */}
                {range && (
                    <div className="grid gap-4 sm:grid-cols-2">
                        {(
                            [
                                ["from", "Desde"],
                                ["to", "Hasta"],
                            ] as const
                        ).map(([field, label]) => (
                            <Field key={field} label={label}>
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

                <div className="grid gap-4 sm:grid-cols-2">
                    {(
                        [
                            ["min", "Monto mínimo"],
                            ["max", "Monto máximo"],
                        ] as const
                    ).map(([field, label]) => (
                        <Field key={field} label={label}>
                            <AmountInput
                                currency={user.baseCurrency}
                                value={texts[field]}
                                onChange={(event) => {
                                    type(field, event.target.value);
                                }}
                            />
                        </Field>
                    ))}
                </div>

                {narrowed && (
                    <Button type="button" variant="ghost" onClick={clear}>
                        Limpiar filtros
                    </Button>
                )}
            </div>
        </details>
    );
}
