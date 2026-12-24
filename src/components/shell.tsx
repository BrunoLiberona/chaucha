import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { inboxCount, inboxFor } from "../lib/inbox";
import { backTo } from "../lib/listSearch";
import { buttonClass } from "../lib/styles";
import { useAppVersion } from "../stores/appVersion";
import { useDebts } from "../stores/debts";
import { useNotifications } from "../stores/notifications";
import { useSession } from "../stores/session";
import { useTransactionTypes } from "../stores/transactionTypes";

/**
 * Where each part of the app is, grouped as the sidebar shows it. `tabs` are
 * the other paths of a section that is split in tabs, which are the section
 * as well and keep its bar.
 */
const SECTIONS: {
    group: string | null;
    items: { to: string; label: string; tabs?: string[] }[];
}[] = [
    {
        group: null,
        items: [
            { to: "/dashboard", label: "Inicio" },
            { to: "/movimientos", label: "Movimientos" },
            { to: "/recurrentes", label: "Pagos recurrentes", tabs: ["/recurrentes/todas"] },
            { to: "/cuentas", label: "Cuentas bancarias" },
            { to: "/facturaciones", label: "Facturaciones" },
        ],
    },
    {
        group: "Planificar",
        items: [
            { to: "/categorias", label: "Categorías" },
            { to: "/ahorros", label: "Ahorros" },
            { to: "/cuotas", label: "Cuotas" },
        ],
    },
    {
        group: "Con otras personas",
        items: [
            { to: "/deudas", label: "Deudas" },
            { to: "/personas", label: "Personas" },
            { to: "/avisos", label: "Avisos" },
        ],
    },
    {
        group: "Configuración",
        items: [
            { to: "/ajustes", label: "Ajustes" },
            { to: "/descargar", label: "Descargar la app" },
        ],
    },
];

/** The sections that get their own place in the phone's bottom bar. */
const PINNED = ["/dashboard", "/movimientos", "/deudas"];

/**
 * The frame around every screen of a user: a sidebar on wide screens, and on
 * a phone a bottom bar with the most used sections, the plus that registers
 * anything in the middle, and the rest under "Más". The phone's bar shows only on the
 * sections themselves: a form or a detail keeps the whole screen, and its
 * "Volver" is the way out.
 */
export function Shell(): JSX.Element {
    const { pathname } = useLocation();
    const onSection = SECTIONS.some((section) =>
        section.items.some((item) => isOn(item, pathname)),
    );
    const userId = useSession((s) => s.user?.id);
    const debts = useDebts((s) => s.debts);
    const notices = useDebts((s) => s.notices);
    const series = useDebts((s) => s.series);
    const loadDebts = useDebts((s) => s.load);
    const notifications = useNotifications((s) => s.notifications);
    const loadNotifications = useNotifications((s) => s.load);
    const types = useTransactionTypes((s) => s.types);
    const loadTypes = useTransactionTypes((s) => s.load);

    // What waits from the user's people shows from anywhere (decision 145),
    // with the categories that tell a debt still in the wildcard (decision
    // 161). Each pull reloads these stores once they are loaded.
    useEffect(() => {
        if (!userId) return;
        void loadDebts();
        void loadNotifications();
        void loadTypes();
    }, [userId, loadDebts, loadNotifications, loadTypes]);
    const waiting = inboxCount(inboxFor(debts, notices, series, notifications, types));

    return (
        <div className="lg:pl-60">
            <Sidebar waiting={waiting} />
            <main className={onSection ? "pb-24 lg:pb-0" : ""}>
                <Outlet />
            </main>
            {onSection && <BottomBar waiting={waiting} />}
        </div>
    );
}

/**
 * Whether a path is the section itself or one of its tabs.
 */
function isOn(item: { to: string; tabs?: string[] }, pathname: string): boolean {
    return item.to === pathname || (item.tabs ?? []).includes(pathname);
}

/**
 * The navigation of a wide screen, always in view, with how much waits in
 * the inbox.
 */
function Sidebar({ waiting }: { waiting: number }): JSX.Element {
    return (
        <aside className="fixed inset-y-0 left-0 hidden w-60 flex-col gap-6 overflow-y-auto border-r border-line bg-surface px-4 py-6 lg:flex">
            <Link
                to={backTo("/dashboard")}
                className="flex items-center gap-2.5 px-3 text-xl font-semibold tracking-tight text-ink"
            >
                <img src="/favicon.svg" alt="" className="size-7" />
                Chaucha
            </Link>
            <Link to="/movimientos/nueva" className={`mx-1 ${buttonClass()}`}>
                <Plus />
                Registrar
            </Link>
            <nav aria-label="Secciones" className="space-y-5">
                {SECTIONS.map((section) => (
                    <div key={section.group ?? "main"}>
                        {section.group && (
                            <p className="mb-1 px-3 text-xs font-medium text-muted">
                                {section.group}
                            </p>
                        )}
                        <ul className="space-y-0.5">
                            {section.items.map((item) => (
                                <li key={item.to}>
                                    <SectionLink
                                        to={item.to}
                                        label={item.label}
                                        count={item.to === "/avisos" ? waiting : 0}
                                    />
                                </li>
                            ))}
                        </ul>
                    </div>
                ))}
            </nav>
        </aside>
    );
}

/**
 * A section of the sidebar or of "Más", marked while the user is in it or in
 * anything that hangs from it, with how much waits in it, if anything.
 * Inicio comes back to the month it was left on. In the Android app, the link
 * to download it is the one to update it, marked when there is a newer one.
 */
function SectionLink({
    to,
    label,
    count,
}: {
    to: string;
    label: string;
    count: number;
}): JSX.Element {
    const newer = useAppVersion((s) => (s.latest ?? 0) > (s.installed ?? Infinity));
    if (to === "/descargar" && Capacitor.isNativePlatform()) {
        label = "Actualizar la app";
        if (newer) count = 1;
    }

    return (
        <NavLink
            to={to === "/dashboard" ? backTo(to) : to}
            aria-label={count > 0 ? `${label} ${pending(count)}` : undefined}
            className={({ isActive }) =>
                `flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-primary ${
                    isActive ? "bg-sunken text-ink" : "text-ink-soft hover:bg-subtle hover:text-ink"
                }`
            }
        >
            {label}
            {count > 0 && <Pending count={count} />}
        </NavLink>
    );
}

/**
 * How many things wait, as a small mark: the element it marks says it in
 * words.
 */
function Pending({ count }: { count: number }): JSX.Element {
    return (
        <span
            aria-hidden="true"
            className="rounded-full bg-primary px-1.5 text-xs font-semibold text-on-primary tabular-nums"
        >
            {String(count)}
        </span>
    );
}

/**
 * How many things wait, in words.
 */
function pending(count: number): string {
    return `${String(count)} ${count === 1 ? "pendiente" : "pendientes"}`;
}

/**
 * The phone's navigation, at the bottom where the thumb reaches. "Más" opens
 * the sections that do not fit, and the plus what can be registered from
 * anywhere (decision 157), a movement first. Either closes on choosing
 * something, on Escape, or on tapping outside.
 */
function BottomBar({ waiting }: { waiting: number }): JSX.Element {
    // Open on the screen it was opened from. Leaving that screen forgets it,
    // so coming back finds it closed.
    const { pathname } = useLocation();
    const [openOn, setOpenOn] = useState<{ menu: "more" | "create"; path: string } | null>(null);
    if (openOn !== null && openOn.path !== pathname) setOpenOn(null);
    const open = openOn?.menu === "more";
    const creating = openOn?.menu === "create";
    const creatable = [
        { to: "/movimientos/nueva", label: "Movimiento", hint: "Gasto, ingreso o traspaso" },
        { to: "/deudas/nueva", label: "Deuda", hint: "Lo que te deben o debes" },
        { to: "/personas?nueva", label: "Persona", hint: "Alguien de tu círculo" },
        { to: "/recurrentes/nueva", label: "Pago recurrente", hint: "Arriendo, sueldo…" },
        { to: "/cuotas/nueva", label: "Compra en cuotas", hint: "Con tarjeta de crédito" },
        { to: "/ahorros/nuevo", label: "Ahorro", hint: "Lo que apartas cada mes" },
    ];
    const pinned = SECTIONS.flatMap((section) => section.items).filter((item) =>
        PINNED.includes(item.to),
    );
    const others = SECTIONS.map((section) => ({
        ...section,
        items: section.items.filter((item) => !PINNED.includes(item.to)),
    })).filter((section) => section.items.length > 0);
    const inOthers = others.some((section) => section.items.some((item) => isOn(item, pathname)));

    // While one is open the page behind holds still: only the menu scrolls.
    const anyOpen = openOn !== null;
    useEffect(() => {
        if (!anyOpen) return;
        document.body.style.overflow = "hidden";
        return () => {
            document.body.style.overflow = "";
        };
    }, [anyOpen]);

    // Escape closes it as well.
    useEffect(() => {
        if (!anyOpen) return;
        const close = (event: KeyboardEvent): void => {
            if (event.key === "Escape") setOpenOn(null);
        };
        window.addEventListener("keydown", close);
        return () => {
            window.removeEventListener("keydown", close);
        };
    }, [anyOpen]);

    return (
        <>
            {creating && (
                <div
                    className="fixed inset-0 z-20 bg-ink/30 lg:hidden"
                    onClick={() => {
                        setOpenOn(null);
                    }}
                >
                    <nav
                        id="create-menu"
                        aria-label="Registrar"
                        className="absolute inset-x-3 bottom-20 max-h-[calc(100dvh-7rem)] overflow-y-auto overscroll-contain rounded-2xl bg-surface p-3 shadow-lg"
                        onClick={(event) => {
                            event.stopPropagation();
                        }}
                    >
                        <ul className="grid grid-cols-2 gap-2">
                            {creatable.map((item, index) => (
                                <li key={item.to} className={index === 0 ? "col-span-2" : ""}>
                                    <Link
                                        to={item.to}
                                        className={`block rounded-xl px-3 py-2.5 transition focus-visible:outline-2 focus-visible:outline-primary ${
                                            index === 0
                                                ? "bg-primary text-on-primary hover:bg-primary-hover"
                                                : "bg-subtle text-ink hover:bg-sunken"
                                        }`}
                                        onClick={() => {
                                            // The same screen does not close it on its own.
                                            setOpenOn(null);
                                        }}
                                    >
                                        <span className="block text-sm font-medium">
                                            {item.label}
                                        </span>
                                        <span
                                            className={`block text-xs ${index === 0 ? "text-on-primary/80" : "text-muted"}`}
                                        >
                                            {item.hint}
                                        </span>
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    </nav>
                </div>
            )}
            {open && (
                <div
                    className="fixed inset-0 z-20 bg-ink/30 lg:hidden"
                    onClick={() => {
                        setOpenOn(null);
                    }}
                >
                    <nav
                        id="more-sections"
                        aria-label="Más secciones"
                        className="absolute inset-x-3 bottom-20 max-h-[calc(100dvh-7rem)] space-y-4 overflow-y-auto overscroll-contain rounded-2xl bg-surface p-4 shadow-lg"
                        onClick={(event) => {
                            event.stopPropagation();
                        }}
                    >
                        {others.map((section) => (
                            <div key={section.group ?? "main"}>
                                {section.group && (
                                    <p className="mb-1 px-3 text-xs font-medium text-muted">
                                        {section.group}
                                    </p>
                                )}
                                <ul className="space-y-0.5">
                                    {section.items.map((item) => (
                                        <li key={item.to}>
                                            <SectionLink
                                                to={item.to}
                                                label={item.label}
                                                count={item.to === "/avisos" ? waiting : 0}
                                            />
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ))}
                    </nav>
                </div>
            )}
            <nav
                aria-label="Secciones"
                className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
            >
                <ul className="mx-auto grid max-w-lg grid-cols-5 items-center">
                    {pinned.slice(0, 2).map((item) => (
                        <li key={item.to}>
                            <TabLink to={item.to} label={item.label} />
                        </li>
                    ))}
                    <li className="flex justify-center">
                        <button
                            type="button"
                            aria-label="Registrar"
                            aria-expanded={creating}
                            aria-controls="create-menu"
                            className="flex size-12 items-center justify-center rounded-full bg-primary text-on-primary shadow-md transition hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                            onClick={() => {
                                setOpenOn(creating ? null : { menu: "create", path: pathname });
                            }}
                        >
                            <span className={`transition ${creating ? "rotate-45" : ""}`}>
                                <Plus />
                            </span>
                        </button>
                    </li>
                    {pinned.slice(2).map((item) => (
                        <li key={item.to}>
                            <TabLink to={item.to} label={item.label} />
                        </li>
                    ))}
                    <li>
                        <button
                            type="button"
                            aria-expanded={open}
                            aria-controls="more-sections"
                            aria-label={waiting > 0 ? `Más ${pending(waiting)}` : undefined}
                            className={`flex w-full flex-col items-center py-3 text-xs font-medium transition ${
                                open || inOthers ? "text-ink" : "text-muted hover:text-ink"
                            }`}
                            onClick={() => {
                                setOpenOn(open ? null : { menu: "more", path: pathname });
                            }}
                        >
                            <span
                                aria-hidden="true"
                                className={`mb-1 h-1 w-5 rounded-full ${open || inOthers ? "bg-primary" : "bg-transparent"}`}
                            />
                            <span className="flex items-center gap-1">
                                Más
                                {waiting > 0 && <Pending count={waiting} />}
                            </span>
                        </button>
                    </li>
                </ul>
            </nav>
        </>
    );
}

/**
 * A section in the phone's bottom bar, with a short mark over the current one.
 */
function TabLink({ to, label }: { to: string; label: string }): JSX.Element {
    return (
        <NavLink
            to={to === "/dashboard" ? backTo(to) : to}
            className={({ isActive }) =>
                `flex flex-col items-center py-3 text-xs font-medium transition focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                    isActive ? "text-ink" : "text-muted hover:text-ink"
                }`
            }
        >
            {({ isActive }) => (
                <>
                    <span
                        aria-hidden="true"
                        className={`mb-1 h-1 w-5 rounded-full ${isActive ? "bg-primary" : "bg-transparent"}`}
                    />
                    {label}
                </>
            )}
        </NavLink>
    );
}

/**
 * The plus of "Registrar".
 */
function Plus(): JSX.Element {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 20 20"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="size-5"
        >
            <path d="M10 4v12M4 10h12" strokeLinecap="round" />
        </svg>
    );
}
