import type { JSX } from "react";
import { useEffect, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Link, Navigate, useParams, useSearchParams } from "react-router-dom";
import { Alert, Button, Card, Field, Input, SaveBar, Select } from "../components/form";
import { isSaving } from "../lib/submit";
import { TypeIcon } from "../components/transactionType";
import { TypeBudget } from "../components/typeBudget";
import {
    TYPE_COLORS,
    TYPE_ICONS,
    TYPE_KIND_LABELS,
    isImplicit,
    visibleChildren,
} from "../lib/transactionTypes";
import {
    transactionTypeSchema,
    type TransactionTypeFormValues,
    type TransactionTypeValues,
} from "../lib/schemas";
import { useTransactionTypes } from "../stores/transactionTypes";
import type { TransactionType } from "../types";
import { buttonClass } from "../lib/styles";
import { useLeave } from "../lib/visits";
import { BackLink, PageHeader, PlusIcon, TrashIcon } from "../components/ui";

/**
 * RF3: registering a type (`/categorias/nueva`), or editing one with its budget
 * and deleting it (`/categorias/:id`).
 */
export default function TransactionTypeEditor(): JSX.Element {
    const { id } = useParams();
    const [params] = useSearchParams();
    const status = useTransactionTypes((s) => s.status);
    const types = useTransactionTypes((s) => s.types);
    const load = useTransactionTypes((s) => s.load);

    useEffect(() => {
        void load();
    }, [load]);

    // Deleted types are not editable: they are restored from the list first.
    const type = types.find((candidate) => candidate.id === id && !candidate.deletedAt);
    const children = types.filter((other) => other.parentId === id && !other.deletedAt);
    const subtypes = visibleChildren(id ?? "", children);
    const hidden = children.find((child) => child.isImplicit);

    // A new type opened from a category to hang from it, if it can have subcategories.
    const asParent = types.find((other) => other.id === params.get("padre"));
    const parent = !id && asParent && canHaveSubtypes(asParent) ? asParent : undefined;
    const backTo = parent ? `/categorias/${parent.id}` : "/categorias";
    const title = id ? "Editar categoría" : parent ? "Nueva subcategoría" : "Nueva categoría";

    // The month to open the budget on, as the summary links it.
    const asked = params.get("mes");
    const focus = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : undefined;
    const budget = useRef<HTMLDivElement>(null);
    const ready = status === "ready";
    // Opened for a month's budget, the budget is what is in view, with a
    // little room above. Already in full view, the page keeps its title.
    useEffect(() => {
        if (!focus || !ready) return;
        const box = budget.current?.getBoundingClientRect();
        if (box && (box.top < 0 || box.bottom > window.innerHeight)) {
            window.scrollTo(0, box.top + window.scrollY - 16);
        }
    }, [focus, ready]);

    // A hidden "Otros" is its parent itself, so it is edited there.
    if (type && isImplicit(type)) {
        return <Navigate to={`/categorias/${type.parentId ?? ""}`} replace />;
    }

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-lg space-y-4">
                <PageHeader
                    title={title}
                    back={<BackLink to={backTo} />}
                    actions={
                        type &&
                        canHaveSubtypes(type) && (
                            <Link
                                to={`/categorias/nueva?padre=${type.id}`}
                                className={buttonClass()}
                            >
                                <PlusIcon />
                                Nueva subcategoría
                            </Link>
                        )
                    }
                />

                {status !== "ready" && <p className="text-sm text-muted">Cargando…</p>}

                {status === "ready" && id && !type && (
                    <Alert tone="info">
                        Esa categoría no existe o está eliminada.{" "}
                        <Link to="/categorias" className="font-medium underline underline-offset-2">
                            Ver tus categorías
                        </Link>
                    </Alert>
                )}

                {status === "ready" && (!id || type) && (
                    <>
                        {/* Keyed so that moving between types starts a fresh form. */}
                        <TypeForm
                            key={type?.id ?? "new"}
                            type={type}
                            types={types}
                            subtypes={subtypes}
                            parent={parent}
                            backTo={backTo}
                        />
                        {type?.kind === "EXPENSE" && (
                            <div ref={budget}>
                                <TypeBudget
                                    type={type}
                                    subtypes={subtypes}
                                    hidden={hidden}
                                    focus={focus}
                                />
                            </div>
                        )}
                        {type && !type.isSystem && (
                            <DeleteType type={type} hasSubtypes={subtypes.length > 0} />
                        )}
                    </>
                )}
            </div>
        </div>
    );
}

/**
 * Whether a type can be a category principal: an active root that is not a
 * wildcard, which must stay a root leaf (decision 13).
 */
function canHaveSubtypes(type: TransactionType): boolean {
    return !type.deletedAt && type.parentId === null && !type.isSystem;
}

/**
 * The type's properties. Where it hangs decides its kind: a child always has
 * its parent's, so the kind is only chosen on roots.
 */
function TypeForm({
    type,
    types,
    subtypes,
    parent: opener,
    backTo,
}: {
    type: TransactionType | undefined;
    types: TransactionType[];
    subtypes: TransactionType[];
    parent: TransactionType | undefined;
    backTo: string;
}): JSX.Element {
    const leave = useLeave();
    const create = useTransactionTypes((s) => s.create);
    const update = useTransactionTypes((s) => s.update);
    const [failure, setFailure] = useState<string | null>(null);

    const {
        register,
        handleSubmit,
        control,
        setValue,
        formState: { errors, isSubmitting, isSubmitSuccessful },
    } = useForm<TransactionTypeFormValues, unknown, TransactionTypeValues>({
        resolver: zodResolver(transactionTypeSchema),
        defaultValues: {
            name: type?.name ?? "",
            icon: type?.icon ?? TYPE_ICONS[0],
            color: type?.color ?? TYPE_COLORS[0].value,
            kind: type?.kind ?? opener?.kind ?? "EXPENSE",
            parentId: type?.parentId ?? opener?.id ?? "",
        },
    });
    const busy = isSaving(isSubmitting, isSubmitSuccessful, failure);
    const [kind, parentId, icon, color] = useWatch({
        control,
        name: ["kind", "parentId", "icon", "color"],
    });

    // Possible parents: active roots that are not wildcards, nor this type.
    const parents = types.filter((other) => canHaveSubtypes(other) && other.id !== type?.id);
    const parent = parents.find((other) => other.id === parentId);

    // Why the tree position or the kind cannot be chosen, when they cannot.
    let parentLock: string | null = null;
    if (type?.isSystem) {
        parentLock =
            "Es un tipo de sistema: recibe lo que se reasigna al purgar otros tipos, así que no puede ser subcategoría ni cambiar de naturaleza.";
    } else if (subtypes.length > 0) {
        parentLock = "Tiene subcategorías, así que no puede ser subcategoría de otra.";
    }
    const kindLocked = Boolean(type?.isSystem) || parent !== undefined;

    // Changing the kind reclassifies every transaction of the type, past ones too.
    const reclassifies = type !== undefined && kind !== type.kind;

    // How many that is, counted once: nothing else on this screen adds any.
    const countReclassified = useTransactionTypes((s) => s.countReclassified);
    const [reclassified, setReclassified] = useState<number | null>(null);
    useEffect(() => {
        if (!type) return;
        let current = true;
        void countReclassified(type.id).then((count) => {
            if (current) setReclassified(count);
        });
        return () => {
            current = false;
        };
    }, [type, countReclassified]);

    /**
     * Stores the type and goes back to where it was opened from.
     */
    async function onSubmit(values: TransactionTypeValues): Promise<void> {
        setFailure(null);
        try {
            if (type) await update(type.id, values);
            else await create(values);
            await leave.back(backTo);
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo guardar");
        }
    }

    return (
        <Card title="Datos de la categoría">
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <div className="flex items-end gap-3">
                    <TypeIcon type={{ icon, color }} />
                    <div className="flex-1">
                        <Field label="Nombre" error={errors.name?.message}>
                            <Input
                                {...register("name")}
                                maxLength={40}
                                placeholder="Supermercado, Arriendo…"
                            />
                        </Field>
                    </div>
                </div>

                {parentLock ? (
                    <p className="text-sm text-ink-soft">{parentLock}</p>
                ) : (
                    <Field
                        label="Subcategoría de"
                        error={errors.parentId?.message}
                        hint="Una subcategoría toma la naturaleza de su categoría principal, que suma sus presupuestos."
                    >
                        <Select
                            {...register("parentId", {
                                onChange: (event: { target: { value: string } }) => {
                                    const chosen = parents.find((p) => p.id === event.target.value);
                                    if (chosen) setValue("kind", chosen.kind);
                                },
                            })}
                        >
                            <option value="">Ninguna, es una categoría principal</option>
                            {parents.map((option) => (
                                <option key={option.id} value={option.id}>
                                    {option.icon} {option.name}
                                </option>
                            ))}
                        </Select>
                    </Field>
                )}

                {kindLocked ? (
                    <p className="text-sm text-ink-soft">
                        Naturaleza: <strong>{TYPE_KIND_LABELS[kind]}</strong>
                        {parent && ", la de su categoría principal"}.
                    </p>
                ) : (
                    <Field
                        label="Naturaleza"
                        error={errors.kind?.message}
                        hint="Solo los gastos tienen presupuesto."
                    >
                        <Select {...register("kind")}>
                            {Object.entries(TYPE_KIND_LABELS).map(([value, label]) => (
                                <option key={value} value={value}>
                                    {label}
                                </option>
                            ))}
                        </Select>
                    </Field>
                )}

                <fieldset>
                    <legend className="mb-1.5 text-sm font-medium text-ink-soft">Ícono</legend>
                    <div className="grid grid-cols-9 gap-1">
                        {TYPE_ICONS.map((emoji) => (
                            <button
                                key={emoji}
                                type="button"
                                aria-label={emoji}
                                aria-pressed={icon === emoji}
                                onClick={() => {
                                    setValue("icon", emoji, { shouldValidate: true });
                                }}
                                className={`flex aspect-square items-center justify-center rounded-lg text-lg transition hover:bg-sunken ${icon === emoji ? "bg-pressed ring-2 ring-primary" : ""}`}
                            >
                                {emoji}
                            </button>
                        ))}
                    </div>
                    <div className="mt-2">
                        <Field label="U otro emoji" error={errors.icon?.message}>
                            <Input {...register("icon")} maxLength={16} autoComplete="off" />
                        </Field>
                    </div>
                </fieldset>

                <fieldset>
                    <legend className="mb-1.5 text-sm font-medium text-ink-soft">Color</legend>
                    <div className="flex flex-wrap gap-2">
                        {TYPE_COLORS.map((option) => (
                            <input
                                key={option.value}
                                type="radio"
                                {...register("color")}
                                value={option.value}
                                aria-label={option.label}
                                className="size-8 cursor-pointer appearance-none rounded-full ring-primary ring-offset-2 transition checked:ring-2"
                                style={{ backgroundColor: option.value }}
                            />
                        ))}
                    </div>
                </fieldset>

                {reclassifies && (
                    <Alert tone="info">
                        Cambiar la naturaleza reclasifica{" "}
                        {reclassified === null
                            ? "todas las transacciones"
                            : reclassified === 1
                              ? "1 transacción"
                              : `${String(reclassified)} transacciones`}{" "}
                        de <strong>{type.name}</strong>
                        {subtypes.length > 0 && " y de sus subcategorías"}, también las de meses
                        pasados: las cifras de esos meses van a cambiar.
                    </Alert>
                )}

                {failure && <Alert>{failure}</Alert>}

                <SaveBar>
                    <Button type="submit" disabled={busy}>
                        {busy
                            ? "Guardando…"
                            : reclassifies
                              ? "Guardar y reclasificar"
                              : type
                                ? "Guardar cambios"
                                : "Crear categoría"}
                    </Button>
                </SaveBar>
            </form>
        </Card>
    );
}

/**
 * Logical deletion, behind a confirmation that says what it keeps and what
 * happens to the subcategories.
 */
function DeleteType({
    type,
    hasSubtypes,
}: {
    type: TransactionType;
    hasSubtypes: boolean;
}): JSX.Element {
    const leave = useLeave();
    const remove = useTransactionTypes((s) => s.remove);
    const [confirming, setConfirming] = useState(false);
    const [failure, setFailure] = useState<string | null>(null);

    /**
     * Deletes the type and goes back to where it was opened from.
     */
    async function confirm(): Promise<void> {
        setFailure(null);
        try {
            await remove(type.id);
            await leave.back("/categorias");
        } catch (error) {
            setFailure(error instanceof Error ? error.message : "No se pudo eliminar");
        }
    }

    return (
        <Card
            title="Eliminar categoría"
            description={
                "Deja de aparecer al elegir una categoría. Sus transacciones conservan su clasificación y los presupuestos de meses pasados no cambian." +
                (hasSubtypes
                    ? " Sus subcategorías pasan a ser categorías principales, con sus presupuestos."
                    : "")
            }
        >
            {confirming ? (
                <div className="space-y-3">
                    <p className="text-sm text-ink-soft">
                        ¿Eliminar <strong>{type.name}</strong>? Podrás restaurarla desde la lista de
                        categorías.
                    </p>
                    <div className="flex gap-2">
                        <Button variant="danger" onClick={() => void confirm()}>
                            <TrashIcon />
                            Eliminar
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
            ) : (
                <Button
                    variant="danger"
                    onClick={() => {
                        setConfirming(true);
                    }}
                >
                    <TrashIcon />
                    Eliminar categoría
                </Button>
            )}
            {failure && (
                <div className="mt-3">
                    <Alert>{failure}</Alert>
                </div>
            )}
        </Card>
    );
}
