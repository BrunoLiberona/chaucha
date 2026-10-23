import type { JSX } from "react";
import { useFieldArray, useWatch, type Control, type FieldErrors } from "react-hook-form";
import { Link } from "react-router-dom";
import { AmountInput, Button, Field, Input, Select } from "./form";
import { formatMoney, parseAmount, parsePercent } from "../lib/money";
import { occurrenceShares } from "../lib/recurrence";
import type { Contact, RecurringSplit } from "../types";

/** One person's part as a form types it: a fixed amount or a percentage. */
export interface SplitRow {
    contactId: string;
    mode: "FIXED" | "PERCENT";
    value: string;
}

/** The part of a form that the splits fieldset reads and writes. */
export interface SplitsForm {
    splits: SplitRow[];
}

/**
 * Who else each occurrence of a recurrence, or each cuota of a purchase in
 * installments, is partly for (RF7, RF13), as a fixed amount or a
 * percentage, and what that leaves of `amount` as the user's own part.
 * People are the active ones, plus any deleted one the parent already shared
 * with. The form holds the rows in `splits`, as `SplitRow`s.
 */
export function SplitsFieldset({
    control,
    errors,
    contacts,
    splits,
    currency,
    amount,
    description,
}: {
    control: Control<SplitsForm>;
    errors: FieldErrors<SplitsForm>;
    contacts: Contact[];
    splits: RecurringSplit[];
    currency: string;
    amount: string;
    description: string;
}): JSX.Element {
    const { fields, append, remove } = useFieldArray({ control, name: "splits" });
    const rows = useWatch({ control, name: "splits" });
    const options = contacts.filter(
        (contact) => !contact.deletedAt || splits.some((split) => split.contactId === contact.id),
    );

    // The user's own part of an occurrence of the default amount, once
    // everything typed reads as a value.
    const total = parseAmount(amount, currency);
    const parsed = rows.map((row) => ({
        contactId: row.contactId,
        mode: row.mode,
        parsed: row.mode === "PERCENT" ? parsePercent(row.value) : parseAmount(row.value, currency),
    }));
    const own =
        "value" in total && parsed.every((row) => "value" in row.parsed)
            ? total.value -
              occurrenceShares(
                  { amount: total.value, exchangeRate: 1 },
                  parsed.map((row) => ({
                      contactId: row.contactId,
                      mode: row.mode,
                      value: "value" in row.parsed ? row.parsed.value : 0,
                      deletedAt: null,
                  })),
              ).reduce((sum, share) => sum + share.amount, 0)
            : null;

    return (
        <fieldset className="space-y-3">
            <legend className="mb-1.5 text-sm font-medium text-slate-700">Reparto</legend>
            <p className="text-sm text-slate-600">{description}</p>
            {fields.map((field, index) => (
                <div
                    key={field.id}
                    role="group"
                    aria-label={`Parte ${String(index + 1)}`}
                    className="grid gap-3 rounded-lg border border-slate-200 p-3 sm:grid-cols-3"
                >
                    <Field label="Persona" error={errors.splits?.[index]?.contactId?.message}>
                        <Select
                            {...control.register(
                                `splits.${String(index)}.contactId` as `splits.${number}.contactId`,
                            )}
                        >
                            <option value="">Elige una persona</option>
                            {options.map((contact) => (
                                <option key={contact.id} value={contact.id}>
                                    {contact.name}
                                    {contact.deletedAt ? " (eliminada)" : ""}
                                </option>
                            ))}
                        </Select>
                    </Field>
                    <Field label="Cómo">
                        <Select
                            {...control.register(
                                `splits.${String(index)}.mode` as `splits.${number}.mode`,
                            )}
                        >
                            <option value="PERCENT">Porcentaje</option>
                            <option value="FIXED">Monto fijo</option>
                        </Select>
                    </Field>
                    <Field
                        label={rows[index]?.mode === "FIXED" ? `Monto (${currency})` : "Porcentaje"}
                        error={errors.splits?.[index]?.value?.message}
                    >
                        {rows[index]?.mode === "FIXED" ? (
                            <AmountInput
                                {...control.register(
                                    `splits.${String(index)}.value` as `splits.${number}.value`,
                                )}
                                currency={currency}
                            />
                        ) : (
                            <Input
                                {...control.register(
                                    `splits.${String(index)}.value` as `splits.${number}.value`,
                                )}
                                inputMode="decimal"
                                autoComplete="off"
                            />
                        )}
                    </Field>
                    <div className="sm:col-span-3">
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                                remove(index);
                            }}
                        >
                            Quitar
                        </Button>
                    </div>
                </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2">
                {options.some((contact) => !contact.deletedAt) ? (
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={() => {
                            append({ contactId: "", mode: "PERCENT", value: "" });
                        }}
                    >
                        Repartir con alguien
                    </Button>
                ) : (
                    <p className="text-sm text-slate-600">
                        Para repartir, agrega primero a alguien a{" "}
                        <Link to="/personas" className="font-medium underline underline-offset-2">
                            tus personas
                        </Link>
                        .
                    </p>
                )}
                {fields.length > 0 && own !== null && (
                    <p className="text-sm text-slate-600">
                        Tu parte{" "}
                        <strong className="text-slate-900 tabular-nums">
                            {formatMoney(own, currency)}
                        </strong>
                    </p>
                )}
            </div>
        </fieldset>
    );
}
