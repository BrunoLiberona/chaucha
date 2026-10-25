import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Button, Card } from "../components/form";
import { TypeIcon } from "../components/transactionType";
import { formatMoney } from "../lib/money";
import { backTo } from "../lib/listSearch";
import { BACK } from "../lib/scroll";
import { currentYearMonth, plannedBudget } from "../lib/transactionTypes";
import type { PurgePreview } from "../repositories/transactionTypes";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { TransactionType, TypeKind } from "../types";

/**
 * RF3: the user's transaction types as a tree grouped by kind, with this
 * month's budget of each expense, and the deleted ones apart, where they can be
 * restored or purged.
 */
export default function TransactionTypes(): JSX.Element {
    const status = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const load = useTransactionTypes((s) => s.load);

    useEffect(() => {
        void load();
    }, [load]);

    const active = types.filter((type) => !type.deletedAt);
    const deleted = types.filter((type) => type.deletedAt);
    const headings: Record<TypeKind, string> = {
        EXPENSE: "Gastos",
        INCOME: "Ingresos",
        TRANSFER: "Traspasos",
    };

    return (
        <div className="min-h-dvh bg-slate-100 p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <header className="flex items-center justify-between">
                    <h1 className="text-xl font-semibold text-slate-900">Categorías</h1>
                    <Link
                        to={backTo("/dashboard")}
                        state={BACK}
                        className="rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-200 hover:text-slate-900"
                    >
                        Volver
                    </Link>
                </header>

                {status !== "ready" ? (
                    <p className="text-sm text-slate-500">Cargando…</p>
                ) : (
                    <>
                        {(Object.keys(headings) as TypeKind[]).map((kind) => (
                            <KindGroup
                                key={kind}
                                heading={headings[kind]}
                                types={active.filter((type) => type.kind === kind)}
                            />
                        ))}

                        <Link
                            to="/categorias/nueva"
                            className="inline-flex items-center justify-center rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white transition hover:bg-slate-800"
                        >
                            Nueva categoría
                        </Link>

                        {deleted.length > 0 && <DeletedTypes deleted={deleted} />}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * The active types of one kind: each root followed by its children.
 */
function KindGroup({
    heading,
    types,
}: {
    heading: string;
    types: TransactionType[];
}): JSX.Element | null {
    if (types.length === 0) return null;
    const roots = types.filter((type) => type.parentId === null);

    return (
        <section aria-labelledby={`kind-${heading}`} className="rounded-2xl bg-white shadow-sm">
            <h2 id={`kind-${heading}`} className="px-4 pt-4 text-sm font-medium text-slate-500">
                {heading}
            </h2>
            <ul className="divide-y divide-slate-100">
                {roots.map((root) => {
                    const children = types.filter((type) => type.parentId === root.id);
                    return (
                        <li key={root.id}>
                            <TypeRow type={root} subtypes={children} />
                            {children.length > 0 && (
                                <ul className="border-t border-slate-100">
                                    {children.map((child) => (
                                        <li key={child.id} className="pl-8">
                                            <TypeRow type={child} subtypes={[]} />
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}

/**
 * One type: its icon and name, and on expenses this month's budget. A parent's
 * is the sum of its children's (decision 1).
 */
function TypeRow({
    type,
    subtypes,
}: {
    type: TransactionType;
    subtypes: TransactionType[];
}): JSX.Element {
    const user = useSession((s) => s.user);
    const rules = useTransactionTypes((s) => s.rules);
    const monthBudgets = useTransactionTypes((s) => s.monthBudgets);

    // This month's budget, summed over the leaves; null when none has one.
    let budget: number | null = null;
    if (type.kind === "EXPENSE" && user) {
        const month = currentYearMonth(user.timezone);
        const leaves = subtypes.length > 0 ? subtypes : [type];
        for (const leaf of leaves) {
            const amount = plannedBudget(leaf.id, month, rules, monthBudgets);
            if (amount !== null) budget = (budget ?? 0) + amount;
        }
    }

    return (
        <Link
            to={`/categorias/${type.id}`}
            className="flex items-center justify-between gap-4 p-4 transition hover:bg-slate-50"
        >
            <div className="flex min-w-0 items-center gap-3">
                <TypeIcon type={type} />
                <p className="truncate font-medium text-slate-900">{type.name}</p>
                {type.isSystem && (
                    <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">
                        Sistema
                    </span>
                )}
            </div>
            {budget !== null && user && (
                <div className="shrink-0 text-right">
                    <p className="font-medium text-slate-900 tabular-nums">
                        {formatMoney(budget, user.baseCurrency)}
                    </p>
                    <p className="text-xs text-slate-500">este mes</p>
                </div>
            )}
        </Link>
    );
}

/**
 * Deleted types no longer show in pickers, but can still be restored, or
 * purged for good after seeing where their references go.
 */
function DeletedTypes({ deleted }: { deleted: TransactionType[] }): JSX.Element {
    const restore = useTransactionTypes((s) => s.restore);
    const purge = useTransactionTypes((s) => s.purge);
    const purgePreview = useTransactionTypes((s) => s.purgePreview);
    const [confirming, setConfirming] = useState<{ id: string; preview: PurgePreview } | null>(
        null,
    );
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Runs an action on a deleted type, showing whatever the repository refuses.
     */
    async function run(action: () => Promise<void>): Promise<void> {
        setFailure(null);
        try {
            await action();
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo completar");
        }
    }

    return (
        <Card
            title="Eliminadas"
            description="No aparecen al elegir una categoría, pero las transacciones que las usan conservan su clasificación."
        >
            <ul className="space-y-3">
                {deleted.map((type) => (
                    <li key={type.id} className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-3">
                                <TypeIcon type={type} />
                                <p className="truncate text-slate-900">{type.name}</p>
                            </div>
                            <div className="flex shrink-0 gap-1">
                                <Button
                                    variant="ghost"
                                    onClick={() => void run(() => restore(type.id))}
                                >
                                    Restaurar
                                </Button>
                                <Button
                                    variant="ghost"
                                    onClick={() =>
                                        void run(async () => {
                                            const preview = await purgePreview(type.id);
                                            setConfirming({ id: type.id, preview });
                                        })
                                    }
                                >
                                    Purgar
                                </Button>
                            </div>
                        </div>

                        {confirming?.id === type.id && (
                            <PurgeWarning
                                type={type}
                                preview={confirming.preview}
                                onConfirm={() =>
                                    void run(async () => {
                                        await purge(type.id);
                                        setConfirming(null);
                                    })
                                }
                                onCancel={() => {
                                    setConfirming(null);
                                }}
                            />
                        )}
                    </li>
                ))}
            </ul>
            {failure && (
                <div className="mt-3">
                    <Alert>{failure}</Alert>
                </div>
            )}
        </Card>
    );
}

/**
 * What purging will do, stated before doing it (RF3): how many references move
 * to which wildcard, that the budget goes, and that none of it can be undone.
 */
function PurgeWarning({
    type,
    preview,
    onConfirm,
    onCancel,
}: {
    type: TransactionType;
    preview: PurgePreview;
    onConfirm: () => void;
    onCancel: () => void;
}): JSX.Element {
    const wildcard = preview.wildcard.name;
    const count = (n: number, one: string, many: string): string =>
        `${String(n)} ${n === 1 ? one : many}`;

    return (
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">
            <p>
                Purgar <strong>{type.name}</strong> la borra definitivamente.{" "}
                {count(preview.transactions, "transacción", "transacciones")},{" "}
                {count(preview.debts, "deuda", "deudas")},{" "}
                {count(preview.recurring, "transacción recurrente", "transacciones recurrentes")} y{" "}
                {count(preview.installments, "compra en cuotas", "compras en cuotas")} pasan a{" "}
                <strong>{wildcard}</strong>, y quedan mezcladas con las suyas sin forma de
                separarlas después. Su presupuesto se elimina. No se puede deshacer.
            </p>
            <div className="mt-3 flex gap-2">
                <Button onClick={onConfirm}>Purgar definitivamente</Button>
                <Button variant="secondary" onClick={onCancel}>
                    Cancelar
                </Button>
            </div>
        </div>
    );
}
