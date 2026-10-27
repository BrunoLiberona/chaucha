import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { DateInput, Field, Input, Select } from "../components/form";
import { dayToText, parseDay } from "../lib/dates";
import {
    DEBT_DIRECTION_LABELS,
    DEBT_STATUS_LABELS,
    DEBT_STATUS_TONES,
    NO_CONTACT,
    contactName,
    debtDays,
    filterDebts,
    isMirror,
    outstanding,
    readDebtFilters,
    remaining,
    surplus,
    writeDebtFilters,
    type DebtFilters,
} from "../lib/debts";
import { useFilterSearch, useRememberSearch } from "../lib/listSearch";
import { formatMoney } from "../lib/money";
import { formatYearMonth, typeLabel } from "../lib/transactionTypes";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Contact, Debt } from "../types";
import { buttonClass } from "../lib/styles";
import { Badge, PageHeader } from "../components/ui";

/**
 * RF9: the debts with the people of the circle, what they owe the user and
 * what the user owes them, filtered through the URL so the month's summary
 * can open them already narrowed down, with the total of those shown.
 */
export default function Debts(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const status = useDebts((s) => s.status);
    const debts = useDebts((s) => s.debts);
    const load = useDebts((s) => s.load);
    const contactsStatus = useContacts((s) => s.status);
    const contacts = useContacts((s) => s.contacts);
    const loadContacts = useContacts((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);
    const [searchParams, replaceSearch] = useFilterSearch();
    useRememberSearch("/deudas", searchParams);
    const filters = readDebtFilters(searchParams);
    // The filters start folded unless one is already in use.
    const [filtersOpen, setFiltersOpen] = useState(searchParams.size > 0);

    // The range's days as typed, applied once they read as a day, so a
    // half-typed one does not empty the list.
    const [dayTexts, setDayTexts] = useState({
        from: filters.from === null ? "" : dayToText(filters.from),
        to: filters.to === null ? "" : dayToText(filters.to),
    });

    // The transactions say which month an adjudicated debt weighs on.
    useEffect(() => {
        void load();
        void loadContacts();
        void loadTypes();
        void loadTransactions();
    }, [load, loadContacts, loadTypes, loadTransactions]);

    if (!user) return null;

    const ready = [status, contactsStatus, typesStatus, transactionsStatus].every(
        (s) => s === "ready",
    );
    const shown = filterDebts(debts, filters, types, debtDays(debts, transactions, user.timezone));

    // What is left of the debts shown each way, in the base currency.
    const shownReceivable = outstanding(shown, "RECEIVABLE");
    const shownPayable = outstanding(shown, "PAYABLE");

    /**
     * Changes some filters, keeping the rest, in the URL.
     */
    function change(changes: Partial<DebtFilters>): void {
        replaceSearch((current) => writeDebtFilters({ ...readDebtFilters(current), ...changes }));
    }

    /**
     * Keeps an end of the range as typed and applies it when it reads as a
     * day: empty means no bound, and anything unreadable leaves it as it was.
     */
    function typeDay(field: "from" | "to", text: string): void {
        setDayTexts({ ...dayTexts, [field]: text });
        if (text.trim() === "") {
            change({ [field]: null });
            return;
        }
        const parsed = parseDay(text);
        if ("value" in parsed) change({ [field]: parsed.value });
    }

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4 lg:max-w-3xl">
                <PageHeader
                    title="Deudas"
                    actions={
                        <Link to="/deudas/nueva" className={buttonClass()}>
                            Nueva deuda
                        </Link>
                    }
                />

                {!ready ? (
                    <p className="text-sm text-muted">Cargando…</p>
                ) : (
                    <>
                        <section
                            aria-label="Saldo con tus personas"
                            className="grid grid-cols-2 gap-4 rounded-2xl border border-line bg-surface p-6"
                        >
                            <div>
                                <p className="text-sm text-muted">Te deben</p>
                                <p className="text-lg font-semibold text-ink tabular-nums">
                                    {formatMoney(
                                        outstanding(debts, "RECEIVABLE"),
                                        user.baseCurrency,
                                    )}
                                </p>
                            </div>
                            <div>
                                <p className="text-sm text-muted">Debes</p>
                                <p className="text-lg font-semibold text-ink tabular-nums">
                                    {formatMoney(outstanding(debts, "PAYABLE"), user.baseCurrency)}
                                </p>
                            </div>
                        </section>

                        <details
                            open={filtersOpen}
                            onToggle={(event) => {
                                setFiltersOpen(event.currentTarget.open);
                            }}
                            className="rounded-2xl border border-line bg-surface"
                        >
                            <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-ink-soft">
                                Filtros
                            </summary>
                            <section
                                aria-label="Filtros"
                                className="grid gap-3 px-4 pb-4 sm:grid-cols-2"
                            >
                                <Field label="Quién debe">
                                    <Select
                                        value={filters.direction ?? ""}
                                        onChange={(event) => {
                                            const value = event.target.value;
                                            change({
                                                direction:
                                                    value === "RECEIVABLE" || value === "PAYABLE"
                                                        ? value
                                                        : null,
                                            });
                                        }}
                                    >
                                        <option value="">Todas</option>
                                        <option value="RECEIVABLE">Te deben</option>
                                        <option value="PAYABLE">Debes</option>
                                    </Select>
                                </Field>
                                <Field label="Estado">
                                    <Select
                                        value={filters.state ?? ""}
                                        onChange={(event) => {
                                            const value = event.target.value;
                                            change({
                                                state:
                                                    value === "OPEN" || value === "SETTLED"
                                                        ? value
                                                        : null,
                                            });
                                        }}
                                    >
                                        <option value="OPEN">Pendientes</option>
                                        <option value="SETTLED">Saldadas</option>
                                        <option value="">Todas</option>
                                    </Select>
                                </Field>
                                <Field label="Persona">
                                    <Select
                                        value={filters.contactId ?? ""}
                                        onChange={(event) => {
                                            change({ contactId: event.target.value || null });
                                        }}
                                    >
                                        <option value="">Todas</option>
                                        {contacts.map((contact) => (
                                            <option key={contact.id} value={contact.id}>
                                                {contact.name}
                                                {contact.deletedAt ? " (eliminada)" : ""}
                                            </option>
                                        ))}
                                        <option value={NO_CONTACT}>Sin persona (purgada)</option>
                                    </Select>
                                </Field>
                                <Field label="Categoría">
                                    <Select
                                        value={filters.typeId ?? ""}
                                        onChange={(event) => {
                                            change({ typeId: event.target.value || null });
                                        }}
                                    >
                                        <option value="">Todas</option>
                                        {types
                                            .filter((type) => type.kind === "EXPENSE")
                                            .map((type) => (
                                                <option key={type.id} value={type.id}>
                                                    {type.icon} {typeLabel(type, types)}
                                                    {type.deletedAt ? " (eliminada)" : ""}
                                                </option>
                                            ))}
                                    </Select>
                                </Field>
                                {(
                                    [
                                        ["from", "Desde"],
                                        ["to", "Hasta"],
                                    ] as const
                                ).map(([field, label]) => (
                                    <Field key={field} label={label}>
                                        <DateInput
                                            value={dayTexts[field]}
                                            onChange={(event) => {
                                                typeDay(field, event.target.value);
                                            }}
                                            onPick={(text) => {
                                                typeDay(field, text);
                                            }}
                                        />
                                    </Field>
                                ))}
                                <div className="sm:col-span-2">
                                    <Field label="Nombre">
                                        <Input
                                            value={filters.name}
                                            onChange={(event) => {
                                                change({ name: event.target.value });
                                            }}
                                        />
                                    </Field>
                                </div>
                                {(filters.due ?? filters.origin) && (
                                    <p className="text-sm text-ink-soft sm:col-span-2">
                                        {filters.due &&
                                            `Vencen en ${formatYearMonth(filters.due)}. `}
                                        {filters.origin &&
                                            `Adjudicadas en ${formatYearMonth(filters.origin)}. `}
                                        <button
                                            type="button"
                                            className="font-medium underline underline-offset-2"
                                            onClick={() => {
                                                change({ due: null, origin: null });
                                            }}
                                        >
                                            Ver todos los meses
                                        </button>
                                    </p>
                                )}
                            </section>
                        </details>

                        {shown.length > 0 && (
                            <section
                                aria-label="Total de lo mostrado"
                                className="grid grid-cols-3 gap-4 px-1"
                            >
                                {(
                                    [
                                        ["Te deben", shownReceivable],
                                        ["Debes", shownPayable],
                                        ["Neto", shownReceivable - shownPayable],
                                    ] as const
                                ).map(([label, amount]) => (
                                    <div key={label}>
                                        <p className="text-xs text-muted">{label}</p>
                                        <p className="text-sm font-semibold text-ink tabular-nums">
                                            {formatMoney(amount, user.baseCurrency)}
                                        </p>
                                    </div>
                                ))}
                            </section>
                        )}

                        <section className="rounded-2xl border border-line bg-surface">
                            {shown.length === 0 ? (
                                <p className="p-6 text-sm text-ink-soft">
                                    No hay deudas que mostrar.
                                </p>
                            ) : (
                                <ul aria-label="Deudas" className="divide-y divide-line">
                                    {shown.map((debt) => (
                                        <DebtRow key={debt.id} debt={debt} contacts={contacts} />
                                    ))}
                                </ul>
                            )}
                        </section>
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * One debt: who, what, when it is due, and what is left of it.
 */
function DebtRow({ debt, contacts }: { debt: Debt; contacts: Contact[] }): JSX.Element {
    const extra = surplus(debt);

    return (
        <li>
            <Link
                to={`/deudas/${debt.id}`}
                className="flex items-start justify-between gap-4 p-4 transition hover:bg-subtle"
            >
                <div className="min-w-0">
                    <p className="truncate font-medium text-ink">{debt.name}</p>
                    <p className="text-sm text-ink-soft">
                        {DEBT_DIRECTION_LABELS[debt.direction]} ·{" "}
                        {contactName(debt.contactId, contacts)} ·{" "}
                        {debt.dueDate ? `vence ${dayToText(debt.dueDate)}` : "sin fecha límite"}
                    </p>
                    {debt.approvalStatus === "PENDING" && (
                        <p className="text-sm font-medium text-pending">
                            {isMirror(debt) || debt.sharedId === null
                                ? "Espera tu respuesta"
                                : "Espera su respuesta"}
                        </p>
                    )}
                    {debt.approvalStatus === "REJECTED" && (
                        <p className="text-sm text-muted">Rechazada</p>
                    )}
                </div>
                <div className="shrink-0 text-right">
                    <p className="font-medium text-ink tabular-nums">
                        {formatMoney(remaining(debt), debt.currency)}
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                        <Badge tone={DEBT_STATUS_TONES[debt.status]}>
                            {DEBT_STATUS_LABELS[debt.status]}
                        </Badge>
                        {debt.paidAmount > 0 &&
                            debt.status !== "PAID" &&
                            ` · de ${formatMoney(debt.amount, debt.currency)}`}
                        {extra > 0 && ` · ${formatMoney(extra, debt.currency)} de más`}
                    </p>
                </div>
            </Link>
        </li>
    );
}
