import type { JSX } from "react";
import { useState } from "react";
import { AmountInput, Button, Card, Field, Input } from "./form";
import { formatMoney, parseAmount } from "../lib/money";
import {
    currentYearMonth,
    formatYearMonth,
    joinYearMonth,
    plannedBudget,
} from "../lib/transactionTypes";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { TransactionType } from "../types";

/**
 * RF3: the budget of an expense type. A leaf has its own, as a constant with
 * its history plus specific months; a parent's is the sum of its children's
 * (decision 1), so it only shows that sum.
 */
export function TypeBudget({
    type,
    subtypes,
}: {
    type: TransactionType;
    subtypes: TransactionType[];
}): JSX.Element | null {
    const user = useSession((s) => s.user);
    const rules = useTransactionTypes((s) => s.rules);
    const monthBudgets = useTransactionTypes((s) => s.monthBudgets);
    if (!user) return null;

    const month = currentYearMonth(user.timezone);
    const currency = user.baseCurrency;

    // A parent: the sum of its children this month.
    if (subtypes.length > 0) {
        const total = subtypes.reduce(
            (sum, child) => sum + (plannedBudget(child.id, month, rules, monthBudgets) ?? 0),
            0,
        );
        return (
            <Card
                title="Presupuesto"
                description="Una categoría con subcategorías suma el presupuesto de ellas."
            >
                <p className="text-sm text-slate-700">
                    Este mes: <strong>{formatMoney(total, currency)}</strong>
                </p>
            </Card>
        );
    }

    const ownRules = rules.filter((rule) => rule.typeId === type.id);
    const ownMonths = monthBudgets.filter((budget) => budget.typeId === type.id);

    return (
        <Card
            title="Presupuesto"
            description={`En ${currency}. El de este mes: ${formatAmount(plannedBudget(type.id, month, rules, monthBudgets), currency)}.`}
        >
            <div className="space-y-6">
                <ConstantBudget
                    typeId={type.id}
                    month={month}
                    currency={currency}
                    history={ownRules.map((rule) => ({
                        label: formatYearMonth(rule.validFrom),
                        amount: rule.amount,
                    }))}
                />
                <MonthBudgets
                    typeId={type.id}
                    month={month}
                    currency={currency}
                    months={ownMonths.map((budget) => ({
                        yearMonth: joinYearMonth(budget.year, budget.month),
                        amount: budget.amount,
                    }))}
                />
                {(ownRules.length > 0 || ownMonths.length > 0) && (
                    <RemoveBudget typeId={type.id} name={type.name} />
                )}
            </div>
        </Card>
    );
}

/**
 * An amount for display, or saying there is none.
 */
function formatAmount(amount: number | null, currency: string): string {
    return amount === null ? "sin presupuesto" : formatMoney(amount, currency);
}

/**
 * The constant budget: setting it applies from the current month on, and the
 * history shows every value it has had (decision 11).
 */
function ConstantBudget({
    typeId,
    month,
    currency,
    history,
}: {
    typeId: string;
    month: string;
    currency: string;
    history: { label: string; amount: number }[];
}): JSX.Element {
    const setConstantBudget = useTransactionTypes((s) => s.setConstantBudget);
    const [text, setText] = useState("");
    const [error, setError] = useState<string | null>(null);

    /**
     * Reads the amount and stores it as the constant from this month on.
     */
    async function save(): Promise<void> {
        setError(null);
        const parsed = parseAmount(text, currency);
        if ("error" in parsed) {
            setError(parsed.error);
            return;
        }
        try {
            await setConstantBudget(typeId, parsed.value);
            setText("");
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "No se pudo guardar");
        }
    }

    return (
        <section className="space-y-3">
            <h3 className="text-sm font-medium text-slate-900">Presupuesto constante</h3>

            {history.length > 0 ? (
                <ul aria-label="Historial del presupuesto constante" className="space-y-1">
                    {history.map((entry) => (
                        <li key={entry.label} className="flex justify-between text-sm">
                            <span className="text-slate-600">Desde {entry.label}</span>
                            <span className="text-slate-900 tabular-nums">
                                {formatMoney(entry.amount, currency)}
                            </span>
                        </li>
                    ))}
                </ul>
            ) : (
                <p className="text-sm text-slate-600">Todavía no tiene presupuesto constante.</p>
            )}

            <form
                className="flex items-end gap-2"
                onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                }}
            >
                <div className="flex-1">
                    <Field
                        label="Nuevo presupuesto constante"
                        error={error ?? undefined}
                        hint={`Rige desde ${formatYearMonth(month)} en adelante. Los meses pasados conservan el que tenían.`}
                    >
                        <AmountInput
                            currency={currency}
                            value={text}
                            onChange={(event) => {
                                setText(event.target.value);
                            }}
                            placeholder="0"
                        />
                    </Field>
                </div>
                <Button type="submit" variant="secondary">
                    Guardar
                </Button>
            </form>
        </section>
    );
}

/**
 * Budgets of specific months, which replace the constant only there. Past
 * months are only changed this way.
 */
function MonthBudgets({
    typeId,
    month,
    currency,
    months,
}: {
    typeId: string;
    month: string;
    currency: string;
    months: { yearMonth: string; amount: number }[];
}): JSX.Element {
    const setMonthBudget = useTransactionTypes((s) => s.setMonthBudget);
    const clearMonthBudget = useTransactionTypes((s) => s.clearMonthBudget);
    const [chosen, setChosen] = useState(month);
    const [text, setText] = useState("");
    const [error, setError] = useState<string | null>(null);

    /**
     * Reads the month and amount and stores them as that month's budget.
     */
    async function save(): Promise<void> {
        setError(null);
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(chosen)) {
            setError("Elige un mes");
            return;
        }
        const parsed = parseAmount(text, currency);
        if ("error" in parsed) {
            setError(parsed.error);
            return;
        }
        try {
            await setMonthBudget(typeId, chosen, parsed.value);
            setText("");
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "No se pudo guardar");
        }
    }

    return (
        <section className="space-y-3">
            <h3 className="text-sm font-medium text-slate-900">Meses específicos</h3>

            {months.length > 0 && (
                <ul aria-label="Meses con presupuesto propio" className="space-y-1">
                    {months.map((entry) => (
                        <li
                            key={entry.yearMonth}
                            className="flex items-center justify-between gap-2"
                        >
                            <span className="text-sm text-slate-600">
                                {formatYearMonth(entry.yearMonth)}
                            </span>
                            <span className="flex items-center gap-1">
                                <span className="text-sm text-slate-900 tabular-nums">
                                    {formatMoney(entry.amount, currency)}
                                </span>
                                <Button
                                    variant="ghost"
                                    aria-label={`Volver ${formatYearMonth(entry.yearMonth)} al constante`}
                                    onClick={() => void clearMonthBudget(typeId, entry.yearMonth)}
                                >
                                    Quitar
                                </Button>
                            </span>
                        </li>
                    ))}
                </ul>
            )}

            <form
                className="space-y-2"
                onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                }}
            >
                <div className="grid gap-2 sm:grid-cols-2">
                    <Field label="Mes">
                        <Input
                            type="month"
                            value={chosen}
                            onChange={(event) => {
                                setChosen(event.target.value);
                            }}
                        />
                    </Field>
                    <Field label="Presupuesto del mes" error={error ?? undefined}>
                        <AmountInput
                            currency={currency}
                            value={text}
                            onChange={(event) => {
                                setText(event.target.value);
                            }}
                            placeholder="0"
                        />
                    </Field>
                </div>
                <p className="text-xs text-slate-500">
                    Reemplaza al constante solo en ese mes. Un 0 es no gastar nada ahí; para volver
                    al constante, quítalo.
                </p>
                <Button type="submit" variant="secondary">
                    Guardar mes
                </Button>
            </form>
        </section>
    );
}

/**
 * Removes every budget of the type, past months included: what a type needs
 * before it stops being an expense.
 */
function RemoveBudget({ typeId, name }: { typeId: string; name: string }): JSX.Element {
    const removeBudget = useTransactionTypes((s) => s.removeBudget);
    const [confirming, setConfirming] = useState(false);

    if (!confirming) {
        return (
            <Button
                variant="ghost"
                onClick={() => {
                    setConfirming(true);
                }}
            >
                Quitar presupuesto
            </Button>
        );
    }

    return (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <p>
                Deja <strong>{name}</strong> sin presupuesto en todos los meses, también los
                pasados. No se puede deshacer.
            </p>
            <div className="mt-3 flex gap-2">
                <Button
                    onClick={() =>
                        void removeBudget(typeId).then(() => {
                            setConfirming(false);
                        })
                    }
                >
                    Quitar presupuesto
                </Button>
                <Button
                    variant="secondary"
                    onClick={() => {
                        setConfirming(false);
                    }}
                >
                    Cancelar
                </Button>
            </div>
        </div>
    );
}
