import type { JSX } from "react";
import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { backTo } from "../lib/listSearch";
import { buttonClass } from "../lib/styles";

/** Where each part of the app is, grouped as the sidebar shows it. */
const SECTIONS: { group: string | null; items: { to: string; label: string }[] }[] = [
    {
        group: null,
        items: [
            { to: "/dashboard", label: "Inicio" },
            { to: "/movimientos", label: "Movimientos" },
            { to: "/recurrentes", label: "Recurrentes" },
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
        ],
    },
    {
        group: "Configuración",
        items: [{ to: "/ajustes", label: "Ajustes" }],
    },
];

/** The sections that get their own place in the phone's bottom bar. */
const PINNED = ["/dashboard", "/movimientos", "/deudas"];

/**
 * The frame around every screen of a user: a sidebar on wide screens, and on
 * a phone a bottom bar with the most used sections, registering a movement in
 * the middle, and the rest under "Más". The phone's bar shows only on the
 * sections themselves: a form or a detail keeps the whole screen, and its
 * "Volver" is the way out.
 */
export function Shell(): JSX.Element {
    const { pathname } = useLocation();
    const onSection = SECTIONS.some((section) =>
        section.items.some((item) => item.to === pathname),
    );

    return (
        <div className="lg:pl-60">
            <Sidebar />
            <main className={onSection ? "pb-24 lg:pb-0" : ""}>
                <Outlet />
            </main>
            {onSection && <BottomBar />}
        </div>
    );
}

/**
 * The navigation of a wide screen, always in view.
 */
function Sidebar(): JSX.Element {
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
                                    <SectionLink to={item.to} label={item.label} />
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
 * anything that hangs from it. Inicio comes back to the month it was left on.
 */
function SectionLink({ to, label }: { to: string; label: string }): JSX.Element {
    return (
        <NavLink
            to={to === "/dashboard" ? backTo(to) : to}
            className={({ isActive }) =>
                `flex items-center rounded-lg px-3 py-2 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-primary ${
                    isActive ? "bg-sunken text-ink" : "text-ink-soft hover:bg-subtle hover:text-ink"
                }`
            }
        >
            {label}
        </NavLink>
    );
}

/**
 * The phone's navigation, at the bottom where the thumb reaches. "Más" opens
 * the sections that do not fit, and closes on choosing one, on Escape, or on
 * tapping outside.
 */
function BottomBar(): JSX.Element {
    // Open on the screen it was opened from. Leaving that screen forgets it,
    // so coming back finds it closed.
    const { pathname } = useLocation();
    const [openOn, setOpenOn] = useState<string | null>(null);
    if (openOn !== null && openOn !== pathname) setOpenOn(null);
    const open = openOn === pathname;
    const pinned = SECTIONS.flatMap((section) => section.items).filter((item) =>
        PINNED.includes(item.to),
    );
    const others = SECTIONS.map((section) => ({
        ...section,
        items: section.items.filter((item) => !PINNED.includes(item.to)),
    })).filter((section) => section.items.length > 0);
    const inOthers = others.some((section) => section.items.some((item) => item.to === pathname));

    // While it is open the page behind holds still: only the menu scrolls.
    useEffect(() => {
        if (!open) return;
        document.body.style.overflow = "hidden";
        return () => {
            document.body.style.overflow = "";
        };
    }, [open]);

    // Escape closes it as well.
    useEffect(() => {
        if (!open) return;
        const close = (event: KeyboardEvent): void => {
            if (event.key === "Escape") setOpenOn(null);
        };
        window.addEventListener("keydown", close);
        return () => {
            window.removeEventListener("keydown", close);
        };
    }, [open]);

    return (
        <>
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
                                            <SectionLink to={item.to} label={item.label} />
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
                        <Link
                            to="/movimientos/nueva"
                            aria-label="Registrar"
                            className="flex size-12 items-center justify-center rounded-full bg-primary text-on-primary shadow-md transition hover:bg-primary-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                        >
                            <Plus />
                        </Link>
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
                            className={`flex w-full flex-col items-center py-3 text-xs font-medium transition ${
                                open || inOthers ? "text-ink" : "text-muted hover:text-ink"
                            }`}
                            onClick={() => {
                                setOpenOn(open ? null : pathname);
                            }}
                        >
                            <span
                                aria-hidden="true"
                                className={`mb-1 h-1 w-5 rounded-full ${open || inOthers ? "bg-primary" : "bg-transparent"}`}
                            />
                            Más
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
