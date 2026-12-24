import type { JSX } from "react";
import { useEffect, useState } from "react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
    Alert,
    AmountInput,
    Button,
    Card,
    DateInput,
    Field,
    Input,
    SaveBar,
    Select,
} from "../components/form";
import { isSaving } from "../lib/submit";
import { COMMON_CURRENCIES } from "../lib/currencies";
import { dayToText } from "../lib/dates";
import {
    DEBT_STATUS_LABELS,
    DEBT_STATUS_TONES,
    contactName,
    debtDay,
    isMirror,
    paymentBlock,
    remaining,
    surplus,
} from "../lib/debts";
import { backTo } from "../lib/listSearch";
import { amountToText, formatMoney, parseAmount, parseRate } from "../lib/money";
import { debtSchema, type DebtFormValues, type DebtValues } from "../lib/schemas";
import { latestRate, timestampToDay } from "../lib/transactions";
import { formatYearMonth, selectableTypes, typeLabel } from "../lib/transactionTypes";
import type { TransactionWithItems } from "../repositories/transactions";
import { useAccounts } from "../stores/accounts";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useSession } from "../stores/session";
import { useTransactions } from "../stores/transactions";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { Account, Contact, Debt, DebtPaymentNotice, TransactionType, User } from "../types";
import { ContactSelect } from "../components/contactSelect";
import {
    BackLink,
    Badge,
    MoreLink,
    PageHeader,
    PencilIcon,
    PlusIcon,
    Segmented,
    TrashIcon,
} from "../components/ui";
import { buttonClass } from "../lib/styles";
import { useLeave } from "../lib/visits";

/**
 * RF9: registering a debt (`/deudas/nueva`), or seeing, editing, paying,
 * cancelling and deleting one (`/deudas/:id`). A new one may start for a
 * person (`?persona=`). A debt shared with a linked person says so (RF12b);
 * the other side's mirror is only read, answered, paid and moved to a
 * category of theirs.
 */
export default function DebtEditor(): JSX.Element | null {
    const { id } = useParams();
    const [searchParams] = useSearchParams();
    const user = useSession((s) => s.user);
    const status = useDebts((s) => s.status);
    const debts = useDebts((s) => s.debts);
    const allNotices = useDebts((s) => s.notices);
    const load = useDebts((s) => s.load);
    const contactsStatus = useContacts((s) => s.status);
    const contacts = useContacts((s) => s.contacts);
    const loadContacts = useContacts((s) => s.load);
    const typesStatus = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);
    const accountsStatus = useAccounts((s) => s.status);
    const accounts = useAccounts((s) => s.accounts);
    const loadAccounts = useAccounts((s) => s.load);
    const transactionsStatus = useTransactions((s) => s.status);
    const transactions = useTransactions((s) => s.transactions);
    const loadTransactions = useTransactions((s) => s.load);

    // The accounts offer their currencies; the transactions are the payments
    // and the item a debt was adjudicated from.
    useEffect(() => {
        void load();
        void loadContacts();
        void loadTypes();
        void loadAccounts();
        void loadTransactions();
    }, [load, loadContacts, loadTypes, loadAccounts, loadTransactions]);

    if (!user) return null;

    const ready = [status, contactsStatus, typesStatus, accountsStatus, transactionsStatus].every(
        (s) => s === "ready",
    );
    const debt = debts.find((candidate) => candidate.id === id && !candidate.deletedAt);
    const notices = allNotices.filter((notice) => notice.debtId === debt?.id);
    // A transaction that records a notice shows with it, not as a payment.
    const recorded = new Set(notices.map((notice) => notice.transactionId));
    const payments = transactions.filter(
        (transaction) => transaction.paidDebtId === debt?.id && !recorded.has(transaction.id),
    );
    const origin = transactions.find((transaction) =>
        transaction.items.some((item) => item.id === debt?.originId),
    );
    const hasPeople = contacts.some((contact) => !contact.deletedAt);
    const mirror = debt !== undefined && isMirror(debt);
    const person = contacts.find((contact) => contact.id === debt?.contactId);

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader
                    title={id ? (debt?.name ?? "Deuda") : "Nueva deuda"}
                    back={<BackLink to={backTo("/deudas")} />}
                />

                {!ready && <p className="text-sm text-muted">Cargando…</p>}

                {ready && id && !debt && (
                    <Alert tone="info">
                        Esa deuda no existe o fue eliminada.{" "}
                        <Link
                            to={backTo("/deudas")}
                            className="font-medium underline underline-offset-2"
                        >
                            Ver tus deudas
                        </Link>
                    </Alert>
                )}

                {ready && !id && !hasPeople && (
                    <Alert tone="info">
                        Una deuda es con alguien de tu círculo.{" "}
                        <Link to="/personas" className="font-medium underline underline-offset-2">
                            Agrega a alguien
                        </Link>
                    </Alert>
                )}

                {ready && debt && (
                    <DebtStatus
                        debt={debt}
                        debts={debts}
                        payments={payments}
                        origin={origin}
                        types={types}
                        user={user}
                    />
                )}

                {ready && debt && notices.length > 0 && (
                    <PaymentNotices
                        debt={debt}
                        notices={notices}
                        person={person}
                        accounts={accounts}
                        transactions={transactions}
                        user={user}
                    />
                )}

                {ready && debt && <SharedDebt debt={debt} person={person} user={user} />}

                {ready && debt && mirror && (
                    <MirrorCategory key={debt.id} debt={debt} types={types} />
                )}

                {ready && !mirror && (debt ?? (!id && hasPeople)) && (
                    <>
                        {/* Keyed so that moving between debts starts a fresh form. */}
                        <DebtForm
                            key={debt?.id ?? "new"}
                            debt={debt}
                            locked={
                                debt !== undefined &&
                                (debt.originId !== null || payments.length > 0)
                            }
                            contacts={contacts}
                            types={types}
                            lastRate={(currency) =>
                                latestRate(
                                    transactions.flatMap((transaction) => transaction.items),
                                    currency,
                                )
                            }
                            accounts={accounts}
                            user={user}
                            contactId={searchParams.get("persona")}
                        />
                        {debt && (
                            <CloseDebt debt={debt} origin={origin} types={types} user={user} />
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * Where a debt stands: what it was, what was paid and what is left, its
 * payments, where it came from, and the way to pay it. An overpaid one shows
 * the surplus and offers the inverse debt, which is the user's explicit
 * choice (decision 7).
 */
function DebtStatus({
    debt,
    debts,
    payments,
    origin,
    types,
    user,
}: {
    debt: Debt;
    debts: Debt[];
    payments: TransactionWithItems[];
    origin: TransactionWithItems | undefined;
    types: TransactionType[];
    user: User;
}): JSX.Element {
    const navigate = useNavigate();
    const createInverse = useDebts((s) => s.createInverse);
    const [failure, setFailure] = useState<string | null>(null);
    const extra = surplus(debt);
    const inverse = debts.find(
        (candidate) => candidate.originDebtId === debt.id && !candidate.deletedAt,
    );
    const reversed = debts.find((candidate) => candidate.id === debt.originDebtId);
    const open = debt.status === "OPEN" || debt.status === "PARTIALLY_PAID";
    // Nothing is paid of a debt the user has not accepted, or of a rejected one.
    const blocked = paymentBlock(debt);
    const money = (amount: number): string => formatMoney(amount, debt.currency);

    /**
     * Turns the surplus into a debt the other way, and opens it.
     */
    async function reverse(): Promise<void> {
        setFailure(null);
        try {
            const created = await createInverse(debt.id);
            await navigate(`/deudas/${created.id}`);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo generar");
        }
    }

    return (
        <Card title={debt.direction === "PAYABLE" ? "Le debes" : "Te debe"}>
            <div className="space-y-4">
                <dl className="grid grid-cols-3 gap-4">
                    <div>
                        <dt className="text-sm text-muted">Monto</dt>
                        <dd className="font-semibold text-ink tabular-nums">
                            {money(debt.amount)}
                        </dd>
                    </div>
                    <div>
                        <dt className="text-sm text-muted">
                            {debt.direction === "PAYABLE" ? "Pagado" : "Cobrado"}
                        </dt>
                        <dd className="font-semibold text-ink tabular-nums">
                            {money(debt.paidAmount)}
                        </dd>
                    </div>
                    <div>
                        <dt className="text-sm text-muted">Queda</dt>
                        <dd className="font-semibold text-ink tabular-nums">
                            {money(remaining(debt))}
                        </dd>
                    </div>
                </dl>
                <p className="text-sm text-ink-soft">
                    <Badge tone={DEBT_STATUS_TONES[debt.status]}>
                        {DEBT_STATUS_LABELS[debt.status]}
                    </Badge>
                    {` · del ${dayToText(debtDay(debt, user.timezone))}`}
                    {debt.dueDate && ` · vence el ${dayToText(debt.dueDate)}`}
                    {debt.paidAt &&
                        ` · saldada el ${dayToText(timestampToDay(debt.paidAt, user.timezone))}`}
                </p>

                {/* Paying is what a debt is opened for most often, so it comes first. */}
                {open &&
                    (debt.contactId === null ? (
                        <Alert tone="info">
                            Esta deuda no tiene persona: asígnale una para poder pagarla.
                        </Alert>
                    ) : blocked === "UNANSWERED" ? (
                        <p className="text-sm text-ink-soft">
                            {debt.direction === "PAYABLE"
                                ? "Acéptala para registrar pagos."
                                : "Acéptala para registrar cobros."}
                        </p>
                    ) : blocked === "REJECTED" ? null : (
                        <Link to={`/movimientos/nueva?deuda=${debt.id}`} className={buttonClass()}>
                            {debt.direction === "PAYABLE" ? "Registrar pago" : "Registrar cobro"}
                        </Link>
                    ))}

                {origin && (
                    <p className="text-sm text-ink-soft">
                        Adjudicada desde{" "}
                        <Link
                            to={`/movimientos/${origin.id}`}
                            className="font-medium underline underline-offset-2"
                        >
                            {origin.name}
                        </Link>{" "}
                        del {dayToText(timestampToDay(origin.timestamp, user.timezone))}: descuenta
                        su monto del gasto de {typeName(debt.typeId, types)} en{" "}
                        {formatYearMonth(
                            timestampToDay(origin.timestamp, user.timezone).slice(0, 7),
                        )}
                        .
                    </p>
                )}

                {reversed && (
                    <p className="text-sm text-ink-soft">
                        Es el excedente de{" "}
                        <Link
                            to={`/deudas/${reversed.id}`}
                            className="font-medium underline underline-offset-2"
                        >
                            {reversed.name}
                        </Link>
                        .
                    </p>
                )}

                {extra > 0 && (
                    <Alert tone="info">
                        Está pagada en exceso por <strong>{money(extra)}</strong>. Lo pagado de más
                        no suma presupuesto.{" "}
                        {inverse ? (
                            <Link
                                to={`/deudas/${inverse.id}`}
                                className="font-medium underline underline-offset-2"
                            >
                                Ver la deuda inversa
                            </Link>
                        ) : (
                            "Puedes convertirlo en una deuda en sentido contrario."
                        )}
                    </Alert>
                )}
                {extra > 0 && !inverse && (
                    <Button variant="secondary" onClick={() => void reverse()}>
                        Generar deuda inversa
                    </Button>
                )}
                {failure && <Alert>{failure}</Alert>}

                {payments.length > 0 && (
                    <ul
                        aria-label="Pagos"
                        className="divide-y divide-line border-t border-line text-sm"
                    >
                        {payments.map((payment) => (
                            <li key={payment.id}>
                                <Link
                                    to={`/movimientos/${payment.id}`}
                                    className="flex justify-between gap-3 py-2 text-ink-soft hover:text-ink"
                                >
                                    <span>
                                        {dayToText(
                                            timestampToDay(payment.timestamp, user.timezone),
                                        )}{" "}
                                        · {payment.name}
                                    </span>
                                    <span className="flex shrink-0 items-center gap-2 tabular-nums">
                                        {money(
                                            Math.abs(
                                                payment.items.reduce(
                                                    (sum, item) => sum + item.amount,
                                                    0,
                                                ),
                                            ),
                                        )}
                                        <PencilIcon />
                                    </span>
                                </Link>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </Card>
    );
}

/**
 * What the other side of a shared debt paid or collected (decision 118).
 * Each payment already counts in what was paid; recording it in an account
 * of the user's moves that account's balance too, without counting it twice.
 * One the other side deleted after it was recorded leaves the user's movement
 * without a payment behind, which the user may delete. One the user already
 * registered on their own is set aside instead (decision 145), and can still
 * be recorded later.
 */
function PaymentNotices({
    debt,
    notices,
    person,
    accounts,
    transactions,
    user,
}: {
    debt: Debt;
    notices: DebtPaymentNotice[];
    person: Contact | undefined;
    accounts: Account[];
    transactions: TransactionWithItems[];
    user: User;
}): JSX.Element {
    const recordNotice = useDebts((s) => s.recordNotice);
    const dismissNotice = useDebts((s) => s.dismissNotice);
    const loadTransactions = useTransactions((s) => s.load);
    const usable = accounts.filter(
        (account) => !account.deletedAt && account.currency === debt.currency,
    );
    const [accountId, setAccountId] = useState(usable[0]?.id ?? "");
    const [failure, setFailure] = useState<string | null>(null);
    const who = person?.name ?? "La otra persona";
    const verb = debt.direction === "RECEIVABLE" ? "pagó" : "cobró";
    const movement = (notice: DebtPaymentNotice): TransactionWithItems | undefined =>
        transactions.find((transaction) => transaction.id === notice.transactionId);
    const shown = notices.filter((notice) => !notice.deletedAt || movement(notice));

    /**
     * Records a notice in the account chosen.
     */
    async function record(notice: DebtPaymentNotice): Promise<void> {
        setFailure(null);
        try {
            await recordNotice(notice.id, accountId);
            await loadTransactions();
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo anotar");
        }
    }

    return (
        <Card
            title={`Lo que registró ${who}`}
            description={`Ya cuenta en lo ${debt.direction === "RECEIVABLE" ? "cobrado" : "pagado"}. Anótalo en una cuenta tuya para que también mueva su saldo.`}
        >
            <div className="space-y-3">
                {usable.length > 1 && (
                    <Field label="Cuenta donde anotarlo">
                        <Select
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
                    </Field>
                )}
                <ul
                    aria-label="Pagos registrados por la otra persona"
                    className="divide-y divide-line text-sm"
                >
                    {shown.map((notice) => {
                        const recordedIn = movement(notice);
                        return (
                            <li key={notice.id} className="space-y-1 py-2">
                                <p className="flex justify-between gap-3 text-ink-soft">
                                    <span>
                                        {dayToText(timestampToDay(notice.paidAt, user.timezone))} ·{" "}
                                        {who} {verb}
                                    </span>
                                    <span className="shrink-0 tabular-nums">
                                        {formatMoney(notice.amount, debt.currency)}
                                    </span>
                                </p>
                                {notice.deletedAt && recordedIn && (
                                    <p className="text-pending">
                                        {who} lo eliminó: tu{" "}
                                        <Link
                                            to={`/movimientos/${recordedIn.id}`}
                                            className="font-medium underline underline-offset-2"
                                        >
                                            movimiento
                                        </Link>{" "}
                                        quedó sin pago detrás.
                                    </p>
                                )}
                                {!notice.deletedAt && recordedIn && (
                                    <Link
                                        to={`/movimientos/${recordedIn.id}`}
                                        className="text-ink-soft underline underline-offset-2"
                                    >
                                        Anotado en tu cuenta
                                    </Link>
                                )}
                                {!notice.deletedAt && !recordedIn && notice.dismissedAt && (
                                    <p className="text-muted">Lo dejaste sin anotar.</p>
                                )}
                                {!notice.deletedAt && !recordedIn && (
                                    <div className="flex flex-wrap gap-2">
                                        {usable.length > 0 && (
                                            <Button
                                                variant="secondary"
                                                onClick={() => void record(notice)}
                                            >
                                                {usable.length === 1
                                                    ? `Anotar en ${usable[0].name}`
                                                    : "Anotar en la cuenta"}
                                            </Button>
                                        )}
                                        {!notice.dismissedAt && (
                                            <Button
                                                variant="ghost"
                                                onClick={() => void dismissNotice(notice.id)}
                                            >
                                                No anotar
                                            </Button>
                                        )}
                                    </div>
                                )}
                                {!notice.deletedAt && !recordedIn && usable.length === 0 && (
                                    <p className="text-muted">
                                        Para anotarlo necesitas una cuenta en {debt.currency}.
                                    </p>
                                )}
                            </li>
                        );
                    })}
                </ul>
                {failure && <Alert>{failure}</Alert>}
            </div>
        </Card>
    );
}

/**
 * How a debt stands with the account behind its person (RF9, RF12b). The
 * other side's mirror is answered here, with the user's rate when it is in
 * another currency than the user's base one; the creator sees the answer;
 * and an open debt from before the connection can be shared. Nothing at all
 * for a debt with nobody linked.
 */
function SharedDebt({
    debt,
    person,
    user,
}: {
    debt: Debt;
    person: Contact | undefined;
    user: User;
}): JSX.Element | null {
    const answer = useDebts((s) => s.answer);
    const share = useDebts((s) => s.share);
    const [rate, setRate] = useState(
        debt.currency === user.baseCurrency ? "" : formatRate(debt.exchangeRate),
    );
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
        null,
    );
    const who = person?.name ?? "la otra persona";
    const open = debt.status === "OPEN" || debt.status === "PARTIALLY_PAID";
    const answering =
        isMirror(debt) || (debt.sharedId === null && debt.approvalStatus === "PENDING");

    /**
     * Runs a step, saying why it failed.
     */
    async function run(step: () => Promise<void>): Promise<void> {
        setBusy(true);
        setMessage(null);
        try {
            await step();
        } catch (error) {
            setMessage({
                tone: "error",
                text: error instanceof Error ? error.message : "No se pudo completar",
            });
        } finally {
            setBusy(false);
        }
    }

    /**
     * Gives the user's answer, reading their rate when the debt needs one.
     */
    function reply(value: "ACCEPTED" | "REJECTED"): void {
        void run(async () => {
            let exchangeRate = 1;
            if (debt.currency !== user.baseCurrency) {
                const parsed = parseRate(rate);
                if ("error" in parsed) throw new Error(parsed.error);
                exchangeRate = parsed.value;
            }
            await answer(debt.id, value, exchangeRate);
        });
    }

    if (answering) {
        return (
            <Card
                title="Compartida contigo"
                description={
                    isMirror(debt)
                        ? `La creó ${who}: solo esa persona la cambia o la elimina. Tú puedes pagarla y elegir en qué categoría tuya cuenta.`
                        : `Ya no está compartida con ${who}, y nunca la respondiste.`
                }
            >
                <div className="space-y-3">
                    <p className="text-sm text-ink-soft">
                        {
                            {
                                PENDING:
                                    "Espera tu respuesta. Mientras tanto no cuenta en tu presupuesto.",
                                ACCEPTED: "La aceptaste: cuenta en tu presupuesto.",
                                REJECTED: "La rechazaste: no cuenta en tu presupuesto.",
                                AUTO: "Cuenta en tu presupuesto.",
                            }[debt.approvalStatus]
                        }
                    </p>
                    {debt.currency !== user.baseCurrency && debt.approvalStatus !== "ACCEPTED" && (
                        <Field
                            label="Tipo de cambio"
                            hint={`Cuántos ${user.baseCurrency} vale 1 ${debt.currency}, fijo desde que la aceptas.`}
                        >
                            <Input
                                value={rate}
                                inputMode="decimal"
                                autoComplete="off"
                                onChange={(event) => {
                                    setRate(event.target.value);
                                }}
                            />
                        </Field>
                    )}
                    {message && <Alert tone={message.tone}>{message.text}</Alert>}
                    {open && (
                        <div className="flex flex-wrap gap-2">
                            {debt.approvalStatus !== "ACCEPTED" && (
                                <Button
                                    disabled={busy}
                                    onClick={() => {
                                        reply("ACCEPTED");
                                    }}
                                >
                                    Aceptar
                                </Button>
                            )}
                            {debt.approvalStatus !== "REJECTED" && (
                                <Button
                                    variant="secondary"
                                    disabled={busy}
                                    onClick={() => {
                                        reply("REJECTED");
                                    }}
                                >
                                    Rechazar
                                </Button>
                            )}
                        </div>
                    )}
                </div>
            </Card>
        );
    }

    if (debt.sharedId !== null) {
        return (
            <Card
                title={`Compartida con ${who}`}
                description={`La ve en su App. Lo que cambies le llega, y si la eliminas se elimina también para ${who}.`}
            >
                <p className="text-sm text-ink-soft">
                    {
                        {
                            PENDING: `Espera que ${who} la acepte. Mientras tanto no cuenta en tu presupuesto.`,
                            ACCEPTED: `${who} la aceptó.`,
                            REJECTED: `${who} la rechazó: no cuenta en tu presupuesto.`,
                            AUTO: `${who} la ve.`,
                        }[debt.approvalStatus]
                    }
                </p>
            </Card>
        );
    }

    if (person?.status !== "ACCEPTED" || !open) return null;
    return (
        <Card
            title={`Compartir con ${who}`}
            description={`Es de antes de que se conectaran. Compártela para que ${who} también la vea.`}
        >
            <div className="space-y-3">
                {message && <Alert tone={message.tone}>{message.text}</Alert>}
                <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                        void run(async () => {
                            await share(debt.id);
                            setMessage({
                                tone: "success",
                                text: `Compartida: ${who} la verá al sincronizar.`,
                            });
                        })
                    }
                >
                    Compartir con {who}
                </Button>
            </div>
        </Card>
    );
}

/**
 * The category a mirror counts in, the one thing about it the user decides
 * besides the answer (decision 115). It arrives in the wildcard.
 */
function MirrorCategory({ debt, types }: { debt: Debt; types: TransactionType[] }): JSX.Element {
    const setType = useDebts((s) => s.setType);
    const [typeId, setChosen] = useState(debt.typeId);
    const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
        null,
    );
    const selectable = selectableTypes(types).filter((type) => type.kind === "EXPENSE");
    const categories = [
        ...selectable,
        ...types.filter((type) => type.id === debt.typeId && !selectable.includes(type)),
    ];

    /**
     * Stores the category chosen.
     */
    async function save(): Promise<void> {
        setMessage(null);
        try {
            await setType(debt.id, typeId);
            setMessage({ tone: "success", text: "Guardado" });
        } catch (error) {
            setMessage({
                tone: "error",
                text: error instanceof Error ? error.message : "No se pudo guardar",
            });
        }
    }

    return (
        <Card title="Tu categoría">
            <form
                className="space-y-3"
                onSubmit={(event) => {
                    event.preventDefault();
                    void save();
                }}
            >
                <Field label="Categoría">
                    <Select
                        value={typeId}
                        onChange={(event) => {
                            setChosen(event.target.value);
                        }}
                    >
                        {categories.map((type) => (
                            <option key={type.id} value={type.id}>
                                {type.icon} {typeLabel(type, types)}
                                {type.deletedAt ? " (eliminada)" : ""}
                            </option>
                        ))}
                    </Select>
                </Field>
                {message && <Alert tone={message.tone}>{message.text}</Alert>}
                <Button type="submit">Guardar categoría</Button>
            </form>
        </Card>
    );
}

/**
 * A category's name, with its parent's, as the pickers show it.
 */
function typeName(typeId: string, types: TransactionType[]): string {
    const type = types.find((candidate) => candidate.id === typeId);
    return type ? typeLabel(type, types) : "su categoría";
}

/**
 * What the user decides about a debt. One adjudicated from an item stays owed
 * to the user and in the item's currency; one with payments keeps its
 * currency. A cancelled debt is only read. Choosing another currency starts
 * its rate from the last one used for it (RF11).
 */
function DebtForm({
    debt,
    locked,
    contacts,
    types,
    lastRate,
    accounts,
    user,
    contactId,
}: {
    debt: Debt | undefined;
    locked: boolean;
    contacts: Contact[];
    types: TransactionType[];
    lastRate: (currency: string) => number | null;
    accounts: Account[];
    user: User;
    contactId: string | null;
}): JSX.Element {
    const leave = useLeave();
    const create = useDebts((s) => s.create);
    const update = useDebts((s) => s.update);
    const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
        null,
    );
    const initial = toFormValues(debt, contacts, user, contactId);
    const {
        register,
        handleSubmit,
        control,
        setValue,
        getValues,
        formState: { errors, isSubmitting, isSubmitSuccessful },
    } = useForm<DebtFormValues, unknown, DebtValues>({
        resolver: zodResolver(debtSchema),
        defaultValues: initial,
    });
    const busy = isSaving(isSubmitting, isSubmitSuccessful, message);
    const [direction, currency, chosenId, lines] = useWatch({
        control,
        name: ["direction", "currency", "contactId", "lines"],
    });
    const { fields, append, remove } = useFieldArray({ control, name: "lines" });

    // With a detail, the amount is its sum (decision 166); an adjudicated
    // debt has its detail in its transaction instead.
    const detailed = debt?.originId == null;
    const linesTotal = lines.reduce((sum, line) => {
        const parsed = parseAmount(line.amount, currency);
        return "value" in parsed ? sum + parsed.value : sum;
    }, 0);
    const cancelled = debt?.status === "CANCELLED";

    // Active people, plus the debt's own if they were deleted since.
    const people = contacts.filter(
        (contact) => !contact.deletedAt || contact.id === debt?.contactId,
    );

    // Expense leaves, plus the debt's own category if it no longer is one.
    const selectable = selectableTypes(types).filter((type) => type.kind === "EXPENSE");
    const categories = [
        ...selectable,
        ...types.filter((type) => type.id === debt?.typeId && !selectable.includes(type)),
    ];

    // The base currency, the accounts' and the common ones, each once.
    const currencies = [
        ...new Set([
            user.baseCurrency,
            ...(debt ? [debt.currency] : []),
            ...accounts.filter((account) => !account.deletedAt).map((account) => account.currency),
            ...COMMON_CURRENCIES.map((option) => option.code),
        ]),
    ];

    /**
     * Stores the debt: a new one goes to the list, or back to the person it
     * was opened from, and an edited one stays.
     */
    async function onSubmit(values: DebtValues): Promise<void> {
        setMessage(null);
        try {
            if (debt) {
                await update(debt.id, values);
                setMessage({ tone: "success", text: "Guardado" });
            } else {
                await create(values);
                if (contactId) await leave.back(backTo("/deudas"));
                else await leave.to(backTo("/deudas"));
            }
        } catch (error) {
            setMessage({
                tone: "error",
                text: error instanceof Error ? error.message : "No se pudo guardar",
            });
        }
    }

    return (
        <Card title="Datos de la deuda">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <fieldset disabled={cancelled} className="space-y-4">
                    <fieldset>
                        <legend className="mb-1.5 text-sm font-medium text-ink-soft">
                            Quién le debe a quién
                        </legend>
                        {debt?.originId != null ? (
                            <p className="text-sm text-ink-soft">
                                Te la deben: se adjudicó desde una transacción tuya.
                            </p>
                        ) : (
                            <Segmented
                                options={[
                                    ["RECEIVABLE", "Me deben"],
                                    ["PAYABLE", "Debo yo"],
                                ]}
                                selected={direction}
                                input={register("direction")}
                            />
                        )}
                    </fieldset>

                    <Field label="Nombre" error={errors.name?.message}>
                        <Input
                            {...register("name")}
                            maxLength={80}
                            placeholder="Almuerzo, préstamo…"
                        />
                    </Field>

                    <div className="grid gap-4 sm:grid-cols-2">
                        <ContactSelect
                            field={register("contactId")}
                            error={errors.contactId?.message}
                        >
                            {debt?.contactId === null ? (
                                <option value="">Sin persona (purgada)</option>
                            ) : (
                                <option value="">Elige una persona</option>
                            )}
                            {people.map((contact) => (
                                <option key={contact.id} value={contact.id}>
                                    {contactName(contact.id, contacts)}
                                </option>
                            ))}
                        </ContactSelect>
                        <Field label="Categoría" error={errors.typeId?.message}>
                            <Select {...register("typeId")}>
                                <option value="">Elige una categoría</option>
                                {categories.map((type) => (
                                    <option key={type.id} value={type.id}>
                                        {type.icon} {typeLabel(type, types)}
                                        {type.deletedAt ? " (eliminada)" : ""}
                                    </option>
                                ))}
                            </Select>
                        </Field>
                    </div>

                    {!debt && direction === "PAYABLE" && (
                        <PayableHint contact={people.find((contact) => contact.id === chosenId)} />
                    )}

                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label={`Monto (${currency})`}
                            error={errors.amount?.message}
                            hint={fields.length > 0 ? "La suma del detalle." : undefined}
                        >
                            {fields.length > 0 ? (
                                <Input value={amountToText(linesTotal, currency)} readOnly />
                            ) : (
                                <AmountInput
                                    {...register("amount")}
                                    currency={currency}
                                    placeholder="0"
                                />
                            )}
                        </Field>
                        <Field
                            label="Moneda"
                            hint={
                                locked
                                    ? "Va en la moneda de su transacción o de sus pagos."
                                    : undefined
                            }
                        >
                            {locked ? (
                                <Input value={currency} readOnly />
                            ) : (
                                <Select
                                    {...register("currency", {
                                        onChange: (event: { target: { value: string } }) => {
                                            const next = event.target.value;
                                            const rate =
                                                next === debt?.currency
                                                    ? debt.exchangeRate
                                                    : lastRate(next);
                                            setValue(
                                                "exchangeRate",
                                                rate === null ? "" : formatRate(rate),
                                            );
                                        },
                                    })}
                                >
                                    {currencies.map((code) => (
                                        <option key={code} value={code}>
                                            {code}
                                        </option>
                                    ))}
                                </Select>
                            )}
                        </Field>
                    </div>

                    {detailed && (
                        <fieldset className="space-y-3">
                            <legend className="mb-1.5 text-sm font-medium text-ink-soft">
                                Detalle
                            </legend>
                            {fields.length === 0 && (
                                <p className="text-sm text-muted">
                                    Opcional. Anota lo que incluye, como las cosas de una compra, y
                                    el monto pasa a ser la suma.
                                </p>
                            )}
                            {fields.map((field, index) => (
                                <div key={field.id} className="flex items-end gap-2">
                                    <div className="min-w-0 flex-1">
                                        <Field
                                            label={`Línea ${String(index + 1)}`}
                                            error={errors.lines?.[index]?.name?.message}
                                        >
                                            <Input
                                                {...register(
                                                    `lines.${String(index)}.name` as `lines.${number}.name`,
                                                )}
                                                maxLength={80}
                                                placeholder="Leche, pan…"
                                            />
                                        </Field>
                                    </div>
                                    <div className="w-32 shrink-0">
                                        <Field
                                            label={`Monto ${String(index + 1)}`}
                                            error={errors.lines?.[index]?.amount?.message}
                                        >
                                            <AmountInput
                                                {...register(
                                                    `lines.${String(index)}.amount` as `lines.${number}.amount`,
                                                )}
                                                currency={currency}
                                                placeholder="0"
                                            />
                                        </Field>
                                    </div>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        aria-label={`Quitar línea ${String(index + 1)}`}
                                        onClick={() => {
                                            // The last one leaves its sum as the amount.
                                            if (fields.length === 1) {
                                                setValue(
                                                    "amount",
                                                    amountToText(linesTotal, currency),
                                                );
                                            }
                                            remove(index);
                                        }}
                                    >
                                        <TrashIcon />
                                    </Button>
                                </div>
                            ))}
                            <Button
                                type="button"
                                variant="secondary"
                                onClick={() => {
                                    // The first line starts with the amount typed so far.
                                    append({
                                        name: "",
                                        amount: fields.length === 0 ? getValues("amount") : "",
                                    });
                                }}
                            >
                                <PlusIcon />
                                Agregar línea
                            </Button>
                        </fieldset>
                    )}

                    {currency !== user.baseCurrency && (
                        <Field
                            label="Tipo de cambio"
                            error={errors.exchangeRate?.message}
                            hint={`Cuántos ${user.baseCurrency} vale 1 ${currency}, fijo desde que se registra.`}
                        >
                            {/* Keyed apart: the first payment locks a debt on screen. */}
                            {locked ? (
                                <Input key="fixed" value={initial.exchangeRate} readOnly />
                            ) : (
                                <Input
                                    key="typed"
                                    {...register("exchangeRate")}
                                    inputMode="decimal"
                                    autoComplete="off"
                                />
                            )}
                        </Field>
                    )}

                    <div className="grid gap-4 sm:grid-cols-2">
                        <Field
                            label="Fecha"
                            error={errors.date?.message}
                            hint={
                                debt?.originId != null
                                    ? "La de la transacción de la que se adjudicó; cambia con ella."
                                    : "El día en que nació la deuda."
                            }
                        >
                            {debt?.originId != null ? (
                                <Input value={initial.date} readOnly />
                            ) : (
                                <DateInput
                                    {...register("date")}
                                    onPick={(text) => {
                                        setValue("date", text, { shouldValidate: true });
                                    }}
                                />
                            )}
                        </Field>
                        <Field
                            label="Fecha límite"
                            error={errors.dueDate?.message}
                            hint={
                                direction === "PAYABLE"
                                    ? "Lo que queda por pagar cuenta como comprometido en el mes de esta fecha. Sin fecha no afecta ningún mes."
                                    : "Opcional."
                            }
                        >
                            <DateInput
                                {...register("dueDate")}
                                onPick={(text) => {
                                    setValue("dueDate", text, { shouldValidate: true });
                                }}
                            />
                        </Field>
                    </div>
                </fieldset>

                {cancelled && <Alert tone="info">La deuda está anulada.</Alert>}
                {message && <Alert tone={message.tone}>{message.text}</Alert>}

                {!cancelled && (
                    <SaveBar>
                        <Button type="submit" disabled={busy}>
                            {busy ? "Guardando…" : debt ? "Guardar cambios" : "Registrar deuda"}
                        </Button>
                    </SaveBar>
                )}
            </form>
        </Card>
    );
}

/**
 * The form's starting text: the debt as stored, or a new one the user owes,
 * in the base currency, with the person it was opened for.
 */
function toFormValues(
    debt: Debt | undefined,
    contacts: Contact[],
    user: User,
    contactId: string | null,
): DebtFormValues {
    if (!debt) {
        const person = contacts.find((contact) => contact.id === contactId && !contact.deletedAt);
        return {
            direction: "PAYABLE",
            name: "",
            contactId: person?.id ?? "",
            typeId: "",
            currency: user.baseCurrency,
            baseCurrency: user.baseCurrency,
            exchangeRate: "",
            amount: "",
            date: dayToText(timestampToDay(new Date().toISOString(), user.timezone)),
            dueDate: "",
            lines: [],
        };
    }

    return {
        direction: debt.direction,
        name: debt.name,
        contactId: debt.contactId ?? "",
        typeId: debt.typeId,
        currency: debt.currency,
        baseCurrency: user.baseCurrency,
        exchangeRate: debt.currency === user.baseCurrency ? "" : formatRate(debt.exchangeRate),
        amount: amountToText(debt.amount, debt.currency),
        date: dayToText(debtDay(debt, user.timezone)),
        dueDate: debt.dueDate ? dayToText(debt.dueDate) : "",
        lines: debt.lines.map((line) => ({
            name: line.name,
            amount: amountToText(line.amount, debt.currency),
        })),
    };
}

/**
 * A rate as the form writes it: decimal comma, no grouping, up to six
 * decimals.
 */
function formatRate(rate: number): string {
    return new Intl.NumberFormat("es-CL", {
        maximumFractionDigits: 6,
        useGrouping: false,
    }).format(rate);
}

/**
 * What a new debt the user owes should say first (decision 160): the one who
 * lent is the one who should register it, from their own app, so it reaches
 * the user to accept and both see every payment. A connected person may have
 * done so already, and registering it again would count it twice; anyone
 * else can be invited from their page.
 */
function PayableHint({ contact }: { contact: Contact | undefined }): JSX.Element {
    if (contact?.status === "ACCEPTED") {
        return (
            <Alert tone="info">
                <strong>{contact.name}</strong> está conectada contigo: si ya la anotó, te llega a
                Avisos para aceptarla. No la anotes de nuevo, o quedaría dos veces.
            </Alert>
        );
    }

    return (
        <Alert tone="info">
            <p>
                Lo mejor es que {contact ? <strong>{contact.name}</strong> : "quien te prestó"} la
                anote desde su app: te llega a ti para aceptarla, y lo que pague cada uno lo ve el
                otro.
            </p>
            {contact && (
                <p className="mt-2">
                    <MoreLink to={`/personas/${contact.id}`}>
                        Invitar a {contact.name} a la App
                    </MoreLink>
                </p>
            )}
        </Alert>
    );
}

/**
 * Cancelling a debt still owed, which keeps it in the history, and deleting
 * one, which removes it; its payments stay either way. Both give back to the
 * category what was adjudicated and not collected (decision 50), which moves
 * the figures of a past month, and the confirmation warns about it.
 */
function CloseDebt({
    debt,
    origin,
    types,
    user,
}: {
    debt: Debt;
    origin: TransactionWithItems | undefined;
    types: TransactionType[];
    user: User;
}): JSX.Element {
    const leave = useLeave();
    const cancel = useDebts((s) => s.cancel);
    const remove = useDebts((s) => s.remove);
    const [confirming, setConfirming] = useState<"cancel" | "delete" | null>(null);
    const [failure, setFailure] = useState<string | null>(null);
    const open = debt.status === "OPEN" || debt.status === "PARTIALLY_PAID";

    // What goes back to the category, and in which month.
    const back = remaining(debt);
    const month = origin
        ? formatYearMonth(timestampToDay(origin.timestamp, user.timezone).slice(0, 7))
        : null;
    const warning =
        debt.direction === "RECEIVABLE" && month !== null && back > 0 && debt.status !== "CANCELLED"
            ? ` Los ${formatMoney(back, debt.currency)} que no se cobraron vuelven al gasto de ${typeName(debt.typeId, types)} en ${month}, y cambian las cifras de ese mes.`
            : "";

    /**
     * Cancels or deletes the debt, as confirmed.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            if (confirming === "cancel") {
                await cancel(debt.id);
                setConfirming(null);
            } else {
                await remove(debt.id);
                await leave.back(backTo("/deudas"));
            }
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo completar");
        }
    }

    return (
        <Card
            title="Anular o eliminar"
            description="Anularla la deja en tu historial; eliminarla la quita. Sus pagos se conservan en ambos casos y siguen contando en su mes."
        >
            {confirming ? (
                <div className="space-y-3">
                    <p className="text-sm text-ink-soft">
                        ¿{confirming === "cancel" ? "Anular" : "Eliminar"}{" "}
                        <strong>{debt.name}</strong>?{warning}
                        {confirming === "delete" && " No se puede deshacer."}
                    </p>
                    <div className="flex gap-2">
                        <Button variant="danger" onClick={() => void confirm()}>
                            {confirming === "delete" && <TrashIcon />}
                            {confirming === "cancel" ? "Anular" : "Eliminar"}
                        </Button>
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setConfirming(null);
                            }}
                        >
                            Volver atrás
                        </Button>
                    </div>
                </div>
            ) : (
                <div className="flex flex-wrap gap-2">
                    {open && (
                        <Button
                            variant="secondary"
                            onClick={() => {
                                setConfirming("cancel");
                            }}
                        >
                            Anular deuda
                        </Button>
                    )}
                    <Button
                        variant="danger"
                        onClick={() => {
                            setConfirming("delete");
                        }}
                    >
                        <TrashIcon />
                        Eliminar deuda
                    </Button>
                </div>
            )}
            {failure && (
                <div className="mt-3">
                    <Alert>{failure}</Alert>
                </div>
            )}
        </Card>
    );
}
