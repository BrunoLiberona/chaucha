import type { JSX } from "react";
import { useState } from "react";
import { AmountInput, Button, Card, Field } from "./form";
import { MoreLink, Segmented } from "./ui";
import { amountToText, formatMoney, parseAmount } from "../lib/money";
import {
    currentYearMonth,
    formatYearMonth,
    joinYearMonth,
    leafBudget,
    plannedBudget,
    shiftYearMonth,
} from "../lib/transactionTypes";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Budget, BudgetRule, TransactionType, YearMonth } from "../types";

/**
 * RF3: the budget of an expense type. A leaf's is edited month by month on a
 * timeline that shows what each month ends up with and where it comes from,
 * the constant or a budget of its own (decision 149). A parent's is its
 * general one, kept on its hidden "Otros" and edited the same way, with how
 * it splits among the children in the month (decision 165). A parent without
 * one, as a device with the previous version leaves it, shows the sum of its
 * children's (decision 1) and links to each. `focus` is the month to open on,
 * such as the summary's.
 */
export function TypeBudget({
    type,
    subtypes,
    hidden,
    focus,
}: {
    type: TransactionType;
    subtypes: TransactionType[];
    hidden?: TransactionType;
    focus?: YearMonth;
}): JSX.Element | null {
    const user = useSession((s) => s.user);
    const rules = useTransactionTypes((s) => s.rules);
    const monthBudgets = useTransactionTypes((s) => s.monthBudgets);
    if (!user) return null;

    const today = currentYearMonth(user.timezone);
    const shown = focus ?? today;
    const currency = user.baseCurrency;

    // A parent with no hidden "Otros": the sum of its children in the month,
    // each one editable apart.
    if (subtypes.length > 0 && !hidden) {
        const amounts = subtypes.map((child) => ({
            child,
            amount: plannedBudget(child.id, shown, rules, monthBudgets),
        }));
        const total = amounts.reduce((sum, { amount }) => sum + (amount ?? 0), 0);
        return (
            <Card
                title="Presupuesto"
                description="Una categoría con subcategorías suma el presupuesto de ellas. Se cambia en cada una."
            >
                <div className="space-y-3">
                    <p className="text-sm text-ink-soft">
                        {formatYearMonth(shown)}: <strong>{formatMoney(total, currency)}</strong>
                    </p>
                    <ul aria-label="Subcategorías y su presupuesto" className="space-y-1">
                        {amounts.map(({ child, amount }) => (
                            <li
                                key={child.id}
                                className="flex items-center justify-between gap-3 text-sm"
                            >
                                <MoreLink to={`/categorias/${child.id}?mes=${shown}`}>
                                    {child.name}
                                </MoreLink>
                                <span className="text-ink-soft tabular-nums">
                                    {formatAmount(amount, currency)}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            </Card>
        );
    }

    // The budget edited here: a leaf's own, or a parent's general one.
    const budgeted = hidden ?? type;
    const ownRules = rules.filter((rule) => rule.typeId === budgeted.id && !rule.deletedAt);
    const ownMonths = monthBudgets.filter(
        (budget) => budget.typeId === budgeted.id && !budget.deletedAt,
    );
    const general = subtypes.length > 0;

    return (
        <Card
            title={general ? "Presupuesto general" : "Presupuesto"}
            description={
                general
                    ? `En ${currency}. Lo que tus subcategorías no usan queda para lo que anotas directo en ${type.name}; si suman más, ${type.name} toma esa suma. Elige un mes para cambiarlo.`
                    : `En ${currency}. El constante rige todos los meses; un mes con presupuesto propio lo reemplaza solo ahí. Elige un mes para cambiarlo.`
            }
        >
            <div className="space-y-6">
                {general && (
                    <Split
                        type={type}
                        subtypes={subtypes}
                        hidden={budgeted}
                        month={shown}
                        rules={rules}
                        monthBudgets={monthBudgets}
                        currency={currency}
                        timezone={user.timezone}
                    />
                )}
                <BudgetTimeline
                    key={budgeted.id}
                    typeId={budgeted.id}
                    today={today}
                    focus={shown}
                    currency={currency}
                    rules={ownRules}
                    months={ownMonths}
                />
                {ownRules.length > 0 && (
                    <section className="space-y-2">
                        <h3 className="text-sm font-medium text-ink">Historial del constante</h3>
                        <ul aria-label="Historial del presupuesto constante" className="space-y-1">
                            {ownRules.map((rule) => (
                                <li key={rule.id} className="flex justify-between text-sm">
                                    <span className="text-ink-soft">
                                        Desde {formatYearMonth(rule.validFrom)}
                                        {rule.validFrom > today ? " (programado)" : ""}
                                    </span>
                                    <span className="text-ink tabular-nums">
                                        {formatMoney(rule.amount, currency)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </section>
                )}
                {(ownRules.length > 0 || ownMonths.length > 0) && (
                    <RemoveBudget typeId={budgeted.id} name={type.name} />
                )}
            </div>
        </Card>
    );
}

/**
 * How a parent's budget splits in a month: what each subcategory has, and
 * what the general one leaves for what is recorded on the parent itself. The
 * parent's total is the general one, or the children's sum if it is larger.
 */
function Split({
    type,
    subtypes,
    hidden,
    month,
    rules,
    monthBudgets,
    currency,
    timezone,
}: {
    type: TransactionType;
    subtypes: TransactionType[];
    hidden: TransactionType;
    month: YearMonth;
    rules: BudgetRule[];
    monthBudgets: Budget[];
    currency: string;
    timezone: string;
}): JSX.Element {
    const family = [hidden, ...subtypes];
    const amounts = subtypes.map((child) => ({
        child,
        amount: leafBudget(child, month, family, rules, monthBudgets, timezone),
    }));
    const rest = leafBudget(hidden, month, family, rules, monthBudgets, timezone);
    const total = [...amounts.map(({ amount }) => amount), rest].every((value) => value === null)
        ? null
        : amounts.reduce((sum, { amount }) => sum + (amount ?? 0), rest ?? 0);

    return (
        <section aria-label={`Reparto de ${formatYearMonth(month)}`} className="space-y-2">
            <p className="text-sm text-ink-soft first-letter:uppercase">
                {formatYearMonth(month)}: <strong>{formatAmount(total, currency)}</strong>
            </p>
            <ul aria-label="Subcategorías y su presupuesto" className="space-y-1">
                {amounts.map(({ child, amount }) => (
                    <li key={child.id} className="flex items-center justify-between gap-3 text-sm">
                        <MoreLink to={`/categorias/${child.id}?mes=${month}`}>
                            {child.name}
                        </MoreLink>
                        <span className="text-ink-soft tabular-nums">
                            {formatAmount(amount, currency)}
                        </span>
                    </li>
                ))}
                <li className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-ink-soft">Directo en {type.name}</span>
                    <span className="text-ink-soft tabular-nums">
                        {formatAmount(rest, currency)}
                    </span>
                </li>
            </ul>
        </section>
    );
}

/**
 * An amount for display, or saying there is none.
 */
function formatAmount(amount: number | null, currency: string): string {
    return amount === null ? "sin presupuesto" : formatMoney(amount, currency);
}

/**
 * Ten months around the chosen one, each with the budget it ends up with and
 * where it comes from, and the editor of the one chosen below them.
 */
function BudgetTimeline({
    typeId,
    today,
    focus,
    currency,
    rules,
    months,
}: {
    typeId: string;
    today: YearMonth;
    focus: YearMonth;
    currency: string;
    rules: BudgetRule[];
    months: Budget[];
}): JSX.Element {
    const [first, setFirst] = useState(() => shiftYearMonth(focus, -3));
    const [selected, setSelected] = useState(focus);
    const shown = Array.from({ length: 10 }, (_, index) => shiftYearMonth(first, index));
    const ownMonths = new Set(months.map((budget) => joinYearMonth(budget.year, budget.month)));

    return (
        <div className="space-y-4">
            <ul aria-label="Presupuesto por mes" className="space-y-1">
                {shown.map((month) => {
                    const amount = plannedBudget(typeId, month, rules, months);
                    const isOwn = ownMonths.has(month);
                    const isSelected = month === selected;
                    return (
                        <li key={month}>
                            <button
                                type="button"
                                aria-pressed={isSelected}
                                onClick={() => {
                                    setSelected(month);
                                }}
                                className={`flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm transition focus-visible:outline-2 focus-visible:outline-primary ${
                                    isSelected
                                        ? "bg-sunken text-ink ring-1 ring-primary"
                                        : "text-ink-soft hover:bg-subtle"
                                }`}
                            >
                                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                                    <span
                                        className={`whitespace-nowrap ${month < today ? "text-muted" : ""}`}
                                    >
                                        {formatYearMonth(month)}
                                    </span>
                                    {month === today && (
                                        <span className="rounded-full bg-raised px-2 py-0.5 text-xs font-medium whitespace-nowrap text-ink-soft">
                                            este mes
                                        </span>
                                    )}
                                </span>
                                <span className="flex shrink-0 flex-col items-end">
                                    <span className="text-ink tabular-nums">
                                        {formatAmount(amount, currency)}
                                    </span>
                                    {amount !== null && (
                                        <span
                                            className={`text-xs ${
                                                isOwn ? "font-medium text-pending" : "text-muted"
                                            }`}
                                        >
                                            {isOwn ? "solo este mes" : "constante"}
                                        </span>
                                    )}
                                </span>
                            </button>
                        </li>
                    );
                })}
            </ul>
            <div className="flex justify-between">
                <Button
                    variant="ghost"
                    onClick={() => {
                        setFirst(shiftYearMonth(first, -6));
                    }}
                >
                    Meses anteriores
                </Button>
                <Button
                    variant="ghost"
                    onClick={() => {
                        setFirst(shiftYearMonth(first, 6));
                    }}
                >
                    Meses siguientes
                </Button>
            </div>

            {/* Keyed so that choosing another month starts from its amount. */}
            <MonthEditor
                key={selected}
                typeId={typeId}
                month={selected}
                today={today}
                currency={currency}
                rules={rules}
                months={months}
            />
        </div>
    );
}

/**
 * One month's budget, set either from that month on, as the constant, or only
 * for it. A past month only changes for itself, so closed months never move
 * with the constant (decision 11).
 */
function MonthEditor({
    typeId,
    month,
    today,
    currency,
    rules,
    months,
}: {
    typeId: string;
    month: YearMonth;
    today: YearMonth;
    currency: string;
    rules: BudgetRule[];
    months: Budget[];
}): JSX.Element {
    const setConstantBudget = useTransactionTypes((s) => s.setConstantBudget);
    const setMonthBudget = useTransactionTypes((s) => s.setMonthBudget);
    const clearMonthBudget = useTransactionTypes((s) => s.clearMonthBudget);

    const ownMonths = months.map((budget) => joinYearMonth(budget.year, budget.month));
    const isOwn = ownMonths.includes(month);
    const isPast = month < today;
    const planned = plannedBudget(typeId, month, rules, months);
    const constant = plannedBudget(typeId, month, rules, []);
    const name = formatYearMonth(month);
    const shortName = name.split(" de ")[0];

    const [text, setText] = useState(planned === null ? "" : amountToText(planned, currency));
    const [scope, setScope] = useState<"onward" | "only">(isOwn || isPast ? "only" : "onward");
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    // What setting it from this month on leaves untouched or replaces.
    const laterOwn = ownMonths.filter((other) => other > month).sort();
    const laterRules = rules.filter((rule) => rule.validFrom > month);

    /**
     * Reads the amount and stores it as the constant from this month on, or
     * as this month's own budget.
     */
    async function save(): Promise<void> {
        setError(null);
        const parsed = parseAmount(text, currency);
        if ("error" in parsed) {
            setError(parsed.error);
            return;
        }
        setSaving(true);
        try {
            if (scope === "onward" && !isPast) {
                await setConstantBudget(typeId, parsed.value, month);
            } else {
                await setMonthBudget(typeId, month, parsed.value);
            }
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "No se pudo guardar");
        } finally {
            setSaving(false);
        }
    }

    return (
        <section
            aria-label={`Cambiar ${name}`}
            className="space-y-3 rounded-xl border border-line p-4"
        >
            <div>
                <h3 className="text-sm font-medium text-ink first-letter:uppercase">{name}</h3>
                <p className="text-xs text-muted">
                    {isOwn
                        ? `Tiene presupuesto propio. Sin él usaría ${formatAmount(constant, currency)}.`
                        : planned === null
                          ? "Todavía no tiene presupuesto."
                          : "Usa el presupuesto constante."}
                </p>
            </div>

            <form
                className="space-y-3"
                onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                }}
            >
                <Field label={`Presupuesto de ${name}`} error={error ?? undefined}>
                    <AmountInput
                        currency={currency}
                        value={text}
                        onChange={(event) => {
                            setText(event.target.value);
                        }}
                        placeholder="0"
                    />
                </Field>

                {isPast ? (
                    <p className="text-xs text-muted">
                        Es un mes pasado: el cambio queda solo en él. Los demás meses no cambian.
                    </p>
                ) : (
                    <>
                        <Segmented
                            options={[
                                ["onward", `De ${shortName} en adelante`],
                                ["only", `Solo ${shortName}`],
                            ]}
                            selected={scope}
                            input={{
                                name: `scope-${month}`,
                                onChange: (event) => {
                                    setScope(event.target.value === "only" ? "only" : "onward");
                                },
                            }}
                        />
                        <div className="space-y-1 text-xs text-muted">
                            {scope === "onward" ? (
                                <>
                                    <p>
                                        Pasa a ser el constante desde {name}. Los meses anteriores
                                        conservan el que tenían.
                                    </p>
                                    {laterRules.length > 0 && (
                                        <p>
                                            Reemplaza el cambio que tenías programado desde{" "}
                                            {formatYearMonth(laterRules[0].validFrom)}.
                                        </p>
                                    )}
                                    {laterOwn.length > 0 && (
                                        <p className="text-pending">
                                            {laterOwn.map(formatYearMonth).join(", ")}{" "}
                                            {laterOwn.length === 1
                                                ? "tiene presupuesto propio y no cambia."
                                                : "tienen presupuesto propio y no cambian."}
                                        </p>
                                    )}
                                </>
                            ) : (
                                <p>
                                    Los demás meses siguen con el constante. Un 0 es no gastar nada
                                    aquí.
                                </p>
                            )}
                        </div>
                    </>
                )}

                <div className="flex flex-wrap gap-2">
                    <Button type="submit" variant="secondary" disabled={saving}>
                        Guardar
                    </Button>
                    {isOwn && (
                        <Button
                            type="button"
                            variant="ghost"
                            disabled={saving}
                            onClick={() => void clearMonthBudget(typeId, month)}
                        >
                            Quitar el presupuesto propio
                        </Button>
                    )}
                </div>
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
        <div className="rounded-lg border border-danger-line bg-danger-soft p-3 text-sm text-danger">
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
