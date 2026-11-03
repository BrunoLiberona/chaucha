import type { JSX } from "react";
import { useState } from "react";
import type { ReactNode } from "react";
import { Alert, Button, Field, Input } from "../components/form";
import { buttonClass } from "../lib/styles";
import {
    Amount,
    Badge,
    Bar,
    EmptyState,
    ListRow,
    MoreLink,
    PencilIcon,
    PlusIcon,
    Segmented,
    Tabs,
    TrashIcon,
} from "../components/ui";

/**
 * Every shared component in its variants, on one page, to review the design
 * system in light and dark mode. Only mounted in development (`App.tsx`).
 */
export default function Design(): JSX.Element {
    const [direction, setDirection] = useState("OUT");
    const tokens = [
        "canvas",
        "surface",
        "sunken",
        "line-strong",
        "ink",
        "muted",
        "primary",
        "pending-bar",
        "danger-bar",
    ];

    return (
        <div className="p-4 sm:p-8">
            <div className="mx-auto w-full max-w-2xl space-y-10">
                <header>
                    <h1 className="text-2xl font-semibold tracking-tight text-ink">
                        Sistema de diseño
                    </h1>
                    <p className="text-sm text-muted">
                        Chaucha, en modo claro u oscuro según el equipo
                    </p>
                </header>

                <Specimen title="Colores">
                    <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
                        {tokens.map((token) => (
                            <div key={token}>
                                <div
                                    className="h-12 rounded-lg border border-line"
                                    style={{ backgroundColor: `var(--color-${token})` }}
                                />
                                <p className="mt-1 text-xs text-muted">{token}</p>
                            </div>
                        ))}
                    </div>
                </Specimen>

                <Specimen title="Tipografía">
                    <p className="text-3xl font-semibold tracking-tight text-ink tabular-nums">
                        $1.190.000
                    </p>
                    <p className="text-2xl font-semibold tracking-tight text-ink">
                        Título de pantalla
                    </p>
                    <p className="text-lg font-semibold text-ink">Título de sección</p>
                    <p className="text-ink">Texto corriente, como el nombre de un movimiento.</p>
                    <p className="text-sm text-ink-soft">Texto secundario, como una explicación.</p>
                    <p className="text-sm text-muted">Detalle: Cuenta corriente · Mercadería</p>
                </Specimen>

                <Specimen title="Botones">
                    <p className="text-sm text-ink-soft">
                        Un botón siempre hace algo. Crear, editar y eliminar llevan su ícono, que
                        las pestañas nunca tienen; ir a otra pantalla es un enlace con flecha.
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <Button>
                            <PlusIcon />
                            Nueva transacción
                        </Button>
                        <Button variant="secondary">
                            <PlusIcon />
                            Nuevo traspaso
                        </Button>
                        <Button variant="ghost">Limpiar filtros</Button>
                        <Button variant="danger">
                            <TrashIcon />
                            Eliminar
                        </Button>
                        <Button disabled>Guardando…</Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Button size="sm">Pagar</Button>
                        <Button size="sm" variant="ghost">
                            Omitir
                        </Button>
                        <Button size="sm" variant="ghost">
                            <PencilIcon />
                            Editar
                        </Button>
                        <a href="#botones" className={buttonClass("secondary", "sm")}>
                            Enlace que hace algo
                        </a>
                    </div>
                    <MoreLink to="/diseno">Ver lo pendiente del mes</MoreLink>
                </Specimen>

                <Specimen title="Opciones y pestañas">
                    <Segmented
                        options={[
                            ["OUT", "Sale de la cuenta"],
                            ["IN", "Entra a la cuenta"],
                        ]}
                        selected={direction}
                        input={{
                            name: "direction",
                            onChange: (event) => {
                                setDirection(event.target.value);
                            },
                        }}
                    />
                    <Tabs
                        label="Vista"
                        items={[
                            { to: "/diseno", label: "Instancias", current: true },
                            { to: "/diseno", label: "Todas las recurrencias", current: false },
                        ]}
                    />
                </Specimen>

                <Specimen title="La barra">
                    <div className="space-y-1">
                        <Bar
                            total={1190000}
                            label="Gastado 72 %, comprometido 7 %, libre 21 %"
                            segments={[
                                { value: 860000, tone: "positive" },
                                { value: 78990, tone: "pending" },
                            ]}
                        />
                        <p className="text-xs text-muted">Presupuesto dentro del mes</p>
                    </div>
                    <div className="space-y-1">
                        <Bar
                            total={640000}
                            segments={[
                                { value: 610120, tone: "danger" },
                                { value: 72000, tone: "danger-soft" },
                            ]}
                        />
                        <p className="text-xs text-muted">
                            Categoría excedida: la marca es su presupuesto
                        </p>
                    </div>
                    <div className="space-y-1">
                        <Bar
                            total={1500000}
                            segments={[
                                { value: 545410, tone: "positive" },
                                { value: 900000, tone: "pending" },
                            ]}
                        />
                        <p className="text-xs text-muted">
                            Tarjeta: usado, reservado en cuotas, disponible
                        </p>
                    </div>
                </Specimen>

                <Specimen title="Estados y avisos">
                    <div className="flex flex-wrap gap-2">
                        <Badge>Omitida</Badge>
                        <Badge tone="pending">Pendiente</Badge>
                        <Badge tone="positive">Pagada</Badge>
                        <Badge tone="danger">Vencida</Badge>
                    </div>
                    <Alert tone="pending">1 deuda espera tu respuesta.</Alert>
                    <Alert>No se pudo guardar: revisa la conexión.</Alert>
                    <Alert tone="success">Cambios guardados.</Alert>
                    <Alert tone="info">Se sincroniza al recuperar la conexión.</Alert>
                </Specimen>

                <Specimen title="Lista">
                    <div className="divide-y divide-line overflow-hidden rounded-2xl bg-surface">
                        <ListRow
                            to="/diseno"
                            leading={<Disc>🛒</Disc>}
                            title="Lider"
                            meta="CMR · Mercadería › Supermercado"
                            trailing={<Amount amount={-64210} currency="CLP" signed />}
                        />
                        <ListRow
                            to="/diseno"
                            leading={<Disc>💼</Disc>}
                            title="Sueldo octubre"
                            meta="Cuenta corriente · Sueldo"
                            trailing={<Amount amount={1850000} currency="CLP" signed />}
                        />
                        <ListRow
                            title="Entradas concierto"
                            meta="Te deben · Pauly"
                            trailing={<Amount amount={45000} currency="CLP" />}
                            trailingMeta={<Badge tone="pending">Pendiente</Badge>}
                        />
                    </div>
                    <EmptyState
                        title="Todavía no hay deudas"
                        action={<Button size="sm">Nueva deuda</Button>}
                    >
                        Registra lo que te deben o lo que debes para no perderle la pista.
                    </EmptyState>
                </Specimen>

                <Specimen title="Formulario">
                    <Field label="Nombre" hint="Como aparece en tu cartola">
                        <Input placeholder="Supermercado, sueldo…" />
                    </Field>
                    <Field label="Monto (CLP)" error="El monto tiene que ser mayor que cero">
                        <Input defaultValue="0" />
                    </Field>
                </Specimen>
            </div>
        </div>
    );
}

/**
 * A titled block of the specimen page.
 */
function Specimen({ title, children }: { title: string; children: ReactNode }): JSX.Element {
    return (
        <section className="space-y-4">
            <h2 className="text-lg font-semibold text-ink">{title}</h2>
            {children}
        </section>
    );
}

/**
 * A neutral disc for an emoji, standing in for a category's icon.
 */
function Disc({ children }: { children: ReactNode }): JSX.Element {
    return (
        <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sunken text-lg"
        >
            {children}
        </span>
    );
}
