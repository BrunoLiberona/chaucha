import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Button, Card, Select } from "../components/form";
import { dayToText } from "../lib/dates";
import { contactName, remaining } from "../lib/debts";
import { inboxCount, inboxFor } from "../lib/inbox";
import { formatMoney } from "../lib/money";
import { timestampToDay } from "../lib/transactions";
import { selectableTypes, typeLabel } from "../lib/transactionTypes";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useNotifications } from "../stores/notifications";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import type {
    Account,
    Contact,
    Debt,
    DebtPaymentNotice,
    Notification,
    SharedSeries,
    TransactionType,
    User,
} from "../types";
import { MoreLink, PageHeader } from "../components/ui";

/**
 * RF12b: everything that waits for the user from the people they are
 * connected with (`/avisos`, decision 145), so nothing gets lost and nothing
 * has to be looked for: the debts and shares to answer, answered right here
 * when no rate is needed; the debts the other side shared that still sit in
 * the wildcard, until the user gives them a category (decision 161); the
 * payments of the other side to record in an account or set aside; the
 * user's debts the other side rejected; and what happened, until read.
 */
export default function Notifications(): JSX.Element | null {
    const user = useSession((s) => s.user);
    const status = useNotifications((s) => s.status);
    const notifications = useNotifications((s) => s.notifications);
    const load = useNotifications((s) => s.load);
    const debtsStatus = useDebts((s) => s.status);
    const debts = useDebts((s) => s.debts);
    const notices = useDebts((s) => s.notices);
    const series = useDebts((s) => s.series);
    const loadDebts = useDebts((s) => s.load);
    const contactsStatus = useContacts((s) => s.status);
    const contacts = useContacts((s) => s.contacts);
    const loadContacts = useContacts((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);

    useEffect(() => {
        void load();
        void loadDebts();
        void loadContacts();
        void loadAccounts();
        void loadTypes();
    }, [load, loadDebts, loadContacts, loadAccounts, loadTypes]);

    if (!user) return null;

    const ready = [status, debtsStatus, contactsStatus, accountsStatus, typesStatus].every(
        (s) => s === "ready",
    );
    const inbox = inboxFor(debts, notices, series, notifications, types);
    const debtOf = (id: string | null | undefined): Debt | undefined =>
        debts.find((debt) => debt.id === id && !debt.deletedAt);

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4 lg:max-w-3xl">
                <PageHeader title="Avisos" />

                {!ready && <p className="text-sm text-muted">Cargando…</p>}

                {ready && inboxCount(inbox) === 0 && (
                    <Card title="Todo al día">
                        <p className="text-sm text-ink-soft">
                            No hay nada pendiente con tus personas.
                        </p>
                    </Card>
                )}

                {ready && (inbox.toAnswer.length > 0 || inbox.seriesToAnswer.length > 0) && (
                    <Card
                        title="Esperan tu respuesta"
                        description="No cuentan en tu presupuesto hasta que las aceptes."
                    >
                        <ul aria-label="Por responder" className="divide-y divide-line">
                            {inbox.toAnswer.map((debt) => (
                                <ToAnswer
                                    key={debt.id}
                                    debt={debt}
                                    who={contactName(debt.contactId, contacts)}
                                    types={types}
                                    user={user}
                                />
                            ))}
                            {inbox.seriesToAnswer.map((one) => (
                                <SeriesToAnswer key={one.id} series={one} contacts={contacts} />
                            ))}
                        </ul>
                    </Card>
                )}

                {ready && inbox.toClassify.length > 0 && (
                    <Card
                        title="Sin categoría"
                        description="Te llegaron en Otros. Elige en qué categoría tuya cuentan, y sus pagos irán ahí también."
                    >
                        <ul aria-label="Sin categoría" className="divide-y divide-line">
                            {inbox.toClassify.map((debt) => (
                                <ToClassify
                                    key={debt.id}
                                    debt={debt}
                                    who={contactName(debt.contactId, contacts)}
                                    types={types}
                                />
                            ))}
                        </ul>
                    </Card>
                )}

                {ready && (inbox.toRecord.length > 0 || inbox.orphaned.length > 0) && (
                    <Card
                        title="Pagos por anotar"
                        description="Ya cuentan en lo pagado de cada deuda. Anótalos en una cuenta tuya para que también muevan su saldo, o déjalos sin anotar si ya los registraste por tu cuenta."
                    >
                        <ul aria-label="Pagos por anotar" className="divide-y divide-line">
                            {inbox.toRecord.map((notice) => (
                                <ToRecord
                                    key={notice.id}
                                    notice={notice}
                                    debt={debtOf(notice.debtId)}
                                    contacts={contacts}
                                    accounts={accounts}
                                    user={user}
                                />
                            ))}
                            {inbox.orphaned.map((notice) => (
                                <Orphaned
                                    key={notice.id}
                                    notice={notice}
                                    debt={debts.find((debt) => debt.id === notice.debtId)}
                                    contacts={contacts}
                                />
                            ))}
                        </ul>
                    </Card>
                )}

                {ready && inbox.rejected.length > 0 && (
                    <Card
                        title="Rechazadas"
                        description="Vuelven enteras a ti hasta que las anules o elimines desde la deuda."
                    >
                        <ul aria-label="Rechazadas" className="divide-y divide-line text-sm">
                            {inbox.rejected.map((debt) => (
                                <li key={debt.id} className="space-y-1 py-3">
                                    <p className="text-ink">
                                        {contactName(debt.contactId, contacts)} rechazó «{debt.name}
                                        ». {rejectedEffect(debt)}
                                    </p>
                                    <MoreLink to={`/deudas/${debt.id}`}>Ver la deuda</MoreLink>
                                </li>
                            ))}
                        </ul>
                    </Card>
                )}

                {ready && inbox.news.length > 0 && (
                    <News notifications={inbox.news} debtOf={debtOf} user={user} />
                )}
            </div>
        </div>
    );
}

/**
 * What a rejected debt of the user's does now: what they paid for the other
 * person weighs on their own spending again (decision 124), and it no longer
 * counts in what is owed either way.
 */
function rejectedEffect(debt: Debt): string {
    const money = formatMoney(remaining(debt), debt.currency);
    if (debt.direction === "PAYABLE") return `${money} ya no cuentan en lo que debes.`;
    return debt.originId
        ? `${money} vuelven a tu gasto.`
        : `${money} ya no cuentan en lo que te deben.`;
}

/**
 * A debt the other side shared and the user has not answered, answered right
 * here unless it needs the user's rate, which its page asks for. Accepting
 * it takes the category chosen with it, so it does not stay in the wildcard
 * it arrived in (decision 161).
 */
function ToAnswer({
    debt,
    who,
    types,
    user,
}: {
    debt: Debt;
    who: string;
    types: TransactionType[];
    user: User;
}): JSX.Element {
    const answer = useDebts((s) => s.answer);
    const [typeId, setTypeId] = useState("");
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const needsRate = debt.currency !== user.baseCurrency;

    /**
     * Gives the user's answer, saying why it failed.
     */
    async function reply(value: "ACCEPTED" | "REJECTED"): Promise<void> {
        setBusy(true);
        setFailure(null);
        try {
            await answer(debt.id, value, 1, value === "ACCEPTED" && typeId ? typeId : undefined);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo responder");
        } finally {
            setBusy(false);
        }
    }

    return (
        <li className="space-y-2 py-3 text-sm">
            <div className="flex items-start justify-between gap-3">
                <p className="text-ink">
                    <Link to={`/deudas/${debt.id}`} className="font-medium hover:underline">
                        {debt.name}
                    </Link>
                    <span className="block text-ink-soft">
                        {debt.direction === "PAYABLE"
                            ? `${who} dice que le debes`
                            : `${who} dice que te debe`}
                        {debt.dueDate ? ` · vence el ${dayToText(debt.dueDate)}` : ""}
                    </span>
                </p>
                <p className="shrink-0 font-medium text-ink tabular-nums">
                    {formatMoney(remaining(debt), debt.currency)}
                </p>
            </div>
            {needsRate ? (
                <MoreLink to={`/deudas/${debt.id}`}>Responder con tu tipo de cambio</MoreLink>
            ) : (
                <>
                    <CategorySelect
                        debt={debt}
                        types={types}
                        value={typeId}
                        onChange={setTypeId}
                        empty="Sin categoría (queda en Otros)"
                    />
                    <div className="flex flex-wrap gap-2">
                        <Button size="sm" disabled={busy} onClick={() => void reply("ACCEPTED")}>
                            Aceptar
                        </Button>
                        <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => void reply("REJECTED")}
                        >
                            Rechazar
                        </Button>
                    </div>
                </>
            )}
            {failure && <Alert>{failure}</Alert>}
        </li>
    );
}

/**
 * A debt the other side shared that the user counts and that still sits in
 * the wildcard it arrived in, given a category of the user's right here
 * (decision 161). It waits here until it has one, since its payments take
 * its category and in the wildcard nobody finds them later.
 */
function ToClassify({
    debt,
    who,
    types,
}: {
    debt: Debt;
    who: string;
    types: TransactionType[];
}): JSX.Element {
    const setType = useDebts((s) => s.setType);
    const [typeId, setTypeId] = useState("");
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Stores the category chosen, saying why it failed.
     */
    async function save(): Promise<void> {
        setBusy(true);
        setFailure(null);
        try {
            await setType(debt.id, typeId);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        } finally {
            setBusy(false);
        }
    }

    return (
        <li className="space-y-2 py-3 text-sm">
            <div className="flex items-start justify-between gap-3">
                <p className="text-ink">
                    <Link to={`/deudas/${debt.id}`} className="font-medium hover:underline">
                        {debt.name}
                    </Link>
                    <span className="block text-ink-soft">
                        {debt.direction === "PAYABLE" ? `Le debes a ${who}` : `${who} te debe`}
                    </span>
                </p>
                <p className="shrink-0 font-medium text-ink tabular-nums">
                    {formatMoney(remaining(debt), debt.currency)}
                </p>
            </div>
            <CategorySelect
                debt={debt}
                types={types}
                value={typeId}
                onChange={setTypeId}
                empty="Elige una categoría"
            />
            <Button size="sm" disabled={busy || !typeId} onClick={() => void save()}>
                Guardar categoría
            </Button>
            {failure && <Alert>{failure}</Alert>}
        </li>
    );
}

/**
 * The categories a shared debt can go to from the inbox: the user's expense
 * leaves, without the wildcard it already sits in, since choosing that one
 * leaves it where it was.
 */
function CategorySelect({
    debt,
    types,
    value,
    onChange,
    empty,
}: {
    debt: Debt;
    types: TransactionType[];
    value: string;
    onChange: (typeId: string) => void;
    empty: string;
}): JSX.Element {
    const categories = selectableTypes(types).filter(
        (type) => type.kind === "EXPENSE" && !type.isSystem,
    );

    return (
        <Select
            aria-label={`Categoría de ${debt.name}`}
            value={value}
            onChange={(event) => {
                onChange(event.target.value);
            }}
        >
            <option value="">{empty}</option>
            {categories.map((type) => (
                <option key={type.id} value={type.id}>
                    {type.icon} {typeLabel(type, types)}
                </option>
            ))}
        </Select>
    );
}

/**
 * Something another user splits with this one, answered with its person,
 * where the user also picks its category.
 */
function SeriesToAnswer({
    series,
    contacts,
}: {
    series: SharedSeries;
    contacts: Contact[];
}): JSX.Element {
    return (
        <li className="space-y-2 py-3 text-sm">
            <p className="text-ink">
                <span className="font-medium">{series.name}</span>
                <span className="block text-ink-soft">
                    {contactName(series.contactId, contacts)} lo reparte contigo cada mes
                </span>
            </p>
            <MoreLink to={series.contactId ? `/personas/${series.contactId}` : "/personas"}>
                Responder
            </MoreLink>
        </li>
    );
}

/**
 * A payment the other side registered, to record in an account of the
 * user's in the debt's currency, or to set aside.
 */
function ToRecord({
    notice,
    debt,
    contacts,
    accounts,
    user,
}: {
    notice: DebtPaymentNotice;
    debt: Debt | undefined;
    contacts: Contact[];
    accounts: Account[];
    user: User;
}): JSX.Element {
    const recordNotice = useDebts((s) => s.recordNotice);
    const dismissNotice = useDebts((s) => s.dismissNotice);
    const usable = accounts.filter(
        (account) => !account.deletedAt && account.currency === debt?.currency,
    );
    const [accountId, setAccountId] = useState(usable[0]?.id ?? "");
    const [busy, setBusy] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);
    const who = contactName(debt?.contactId ?? null, contacts);
    const chosen = usable.find((account) => account.id === accountId);

    /**
     * Runs a step, saying why it failed.
     */
    async function run(step: () => Promise<void>): Promise<void> {
        setBusy(true);
        setFailure(null);
        try {
            await step();
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo completar");
        } finally {
            setBusy(false);
        }
    }

    return (
        <li className="space-y-2 py-3 text-sm">
            <div className="flex items-start justify-between gap-3">
                <p className="text-ink">
                    {who} {debt?.direction === "PAYABLE" ? "cobró" : "pagó"}{" "}
                    {debt ? (
                        <Link to={`/deudas/${debt.id}`} className="font-medium hover:underline">
                            «{debt.name}»
                        </Link>
                    ) : (
                        "una deuda"
                    )}
                    <span className="block text-xs text-muted">
                        {dayToText(timestampToDay(notice.paidAt, user.timezone))}
                        {debt?.status === "PAID" ? " · quedó saldada" : ""}
                    </span>
                </p>
                <p className="shrink-0 font-medium text-ink tabular-nums">
                    {formatMoney(notice.amount, debt?.currency ?? user.baseCurrency)}
                </p>
            </div>
            {usable.length > 1 && (
                <Select
                    aria-label={`Cuenta donde anotar el pago de ${debt?.name ?? "la deuda"}`}
                    value={accountId}
                    onChange={(event) => {
                        setAccountId(event.target.value);
                    }}
                >
                    {usable.map((account) => (
                        <option key={account.id} value={account.id}>
                            {account.name}
                        </option>
                    ))}
                </Select>
            )}
            {usable.length === 0 && debt && (
                <p className="text-muted">Para anotarlo necesitas una cuenta en {debt.currency}.</p>
            )}
            <div className="flex flex-wrap gap-2">
                {chosen && (
                    <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void run(() => recordNotice(notice.id, chosen.id))}
                    >
                        Anotar en {chosen.name}
                    </Button>
                )}
                <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => void run(() => dismissNotice(notice.id))}
                >
                    No anotar
                </Button>
            </div>
            {failure && <Alert>{failure}</Alert>}
        </li>
    );
}

/**
 * A payment the user recorded that the other side deleted afterwards: the
 * user's movement is left without a payment behind, which they may delete.
 */
function Orphaned({
    notice,
    debt,
    contacts,
}: {
    notice: DebtPaymentNotice;
    debt: Debt | undefined;
    contacts: Contact[];
}): JSX.Element {
    const dismissNotice = useDebts((s) => s.dismissNotice);

    return (
        <li className="space-y-2 py-3 text-sm">
            <p className="text-pending">
                {contactName(debt?.contactId ?? null, contacts)} eliminó un pago de{" "}
                {formatMoney(notice.amount, debt?.currency ?? "CLP")}
                {debt ? ` de «${debt.name}»` : ""} que anotaste: tu movimiento quedó sin pago
                detrás.
            </p>
            <div className="flex flex-wrap items-center gap-3">
                <MoreLink to={`/movimientos/${notice.transactionId ?? ""}`}>
                    Ver tu movimiento
                </MoreLink>
                <Button size="sm" variant="secondary" onClick={() => void dismissNotice(notice.id)}>
                    Entendido
                </Button>
            </div>
        </li>
    );
}

/**
 * What happened on the other side, in words, until read: one by one or all
 * at once.
 */
function News({
    notifications,
    debtOf,
    user,
}: {
    notifications: Notification[];
    debtOf: (id: string | null | undefined) => Debt | undefined;
    user: User;
}): JSX.Element {
    const dismiss = useNotifications((s) => s.dismiss);
    const dismissAll = useNotifications((s) => s.dismissAll);

    return (
        <Card title="Novedades">
            <ul aria-label="Novedades" className="divide-y divide-line text-sm">
                {notifications.map((notification) => {
                    const debt = debtOf(notification.debtId);
                    const to = debt
                        ? `/deudas/${debt.id}`
                        : notification.contactId
                          ? `/personas/${notification.contactId}`
                          : null;
                    return (
                        <li
                            key={notification.id}
                            className="flex items-start justify-between gap-3 py-2"
                        >
                            <div>
                                <p className="text-ink">
                                    {to ? (
                                        <Link to={to} className="hover:underline">
                                            {newsText(notification, debt)}
                                        </Link>
                                    ) : (
                                        newsText(notification, debt)
                                    )}
                                </p>
                                <p className="text-xs text-muted">
                                    {dayToText(
                                        timestampToDay(notification.createdAt, user.timezone),
                                    )}
                                </p>
                            </div>
                            <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => void dismiss(notification.id)}
                            >
                                Entendido
                            </Button>
                        </li>
                    );
                })}
            </ul>
            {notifications.length > 1 && (
                <div className="mt-3 border-t border-line pt-3">
                    <Button variant="ghost" size="sm" onClick={() => void dismissAll()}>
                        Marcar todo como leído
                    </Button>
                </div>
            )}
        </Card>
    );
}

/**
 * What a notice says, in words, with what the user's row of the debt shows
 * now when it is still there.
 */
function newsText(notification: Notification, debt: Debt | undefined): string {
    const who = notification.name;
    const subject = `«${notification.subject ?? debt?.name ?? "una deuda"}»`;
    const owed = debt
        ? `${debt.direction === "PAYABLE" ? "le debes" : "te debe"} ${formatMoney(debt.amount, debt.currency)}`
        : null;
    switch (notification.kind) {
        case "CONNECTION_ACCEPTED":
            return `${who} aceptó tu invitación: ya están conectados.`;
        case "CONNECTION_REJECTED":
            return `${who} rechazó tu invitación.`;
        case "CONNECTION_BROKEN":
            return `${who} se desconectó de ti. Las deudas que tenían se quedan, cada uno con la suya.`;
        case "DEBT_RECEIVED":
            return owed
                ? `${who} registró ${subject}: ${owed}. Ya cuenta en tu presupuesto.`
                : `${who} registró ${subject} contigo.`;
        case "DEBT_ACCEPTED":
            return `${who} aceptó ${subject}.`;
        case "DEBT_REJECTED":
            return debt
                ? `${who} rechazó ${subject}. ${rejectedEffect(debt)}`
                : `${who} rechazó ${subject}.`;
        case "DEBT_CHANGED":
            return owed
                ? `${who} cambió ${subject}: ahora ${owed}${debt?.dueDate ? `, vence el ${dayToText(debt.dueDate)}` : ""}.`
                : `${who} cambió ${subject}.`;
        case "DEBT_CANCELLED":
            return `${who} anuló ${subject}: ya no cuenta en tu presupuesto.`;
        case "DEBT_SETTLED":
            return `${subject} quedó saldada con lo que registró ${who}.`;
        case "DEBT_DELETED":
            return `${who} eliminó ${subject}.`;
    }
}
