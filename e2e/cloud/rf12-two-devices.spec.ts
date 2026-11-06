import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createAccountInCloud, waitsForTheCloud } from "./stack";

/**
 * RF12 in real browsers against the local stack: two devices of the same
 * account, each an origin with its own replica and session. What one writes
 * reaches the other, also on a screen already open; deleting propagates; an
 * occurrence paid on one and skipped later on the other stays paid; an edit
 * a newer one replaced is told to the user; and a card statement, which both
 * devices materialize as the same row, takes the dates and the payment of
 * the other without telling of a loss (RF2).
 *
 * The clock is the real one: two devices stamping the same instant would tie,
 * and the server turns away what comes too far ahead of its own.
 */

/** A device: a browser context of its own, on one origin. */
interface Device {
    context: BrowserContext;
    page: Page;
}

/**
 * Opens a device on an origin.
 */
async function open(browser: Browser, origin: string): Promise<Device> {
    const context = await browser.newContext({ baseURL: origin });
    const page = await context.newPage();
    await waitsForTheCloud(page);
    return { context, page };
}

/**
 * Two devices signed into a fresh account. The first had been used without
 * an account and signs into it, taking its replica up; the second signs in
 * and pulls the account whole.
 */
async function twoDevices(browser: Browser): Promise<[Device, Device]> {
    const { email, password } = await createAccountInCloud();

    const first = await open(browser, "http://localhost:5176");
    await first.page.goto("/");
    await first.page.getByRole("button", { name: /Usar sin cuenta/ }).click();
    await first.page.getByLabel("Nombre").fill("Bruno");
    await first.page.getByLabel(/Moneda base/).selectOption("CLP");
    await first.page.getByLabel(/Zona horaria/).selectOption("America/Santiago");
    await first.page.getByRole("button", { name: "Empezar" }).click();
    await expect(first.page).toHaveURL(/\/dashboard$/);
    await signIn(first.page, email, password);
    await settled(first.page);

    const second = await open(browser, "http://127.0.0.1:5176");
    await signIn(second.page, email, password);
    await settled(second.page);
    return [first, second];
}

/**
 * Signs into the account, landing on the dashboard.
 */
async function signIn(page: Page, email: string, password: string): Promise<void> {
    await page.goto("/entrar");
    await page.getByLabel("Correo").fill(email);
    await page.getByLabel(/^Contraseña/).fill(password);
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
}

/**
 * Waits on the dashboard until the device says it is up to date, bringing
 * the app back to the focus, which runs a turn, while it does not.
 */
async function settled(page: Page): Promise<void> {
    await page.goto("/dashboard");
    await expect(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await expect(page.getByRole("link", { name: "Al día" })).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 30_000 });
}

/**
 * Waits until `check` passes on a device, giving it the focus each time so
 * it pulls, as a user coming back to the app would.
 */
async function eventually(page: Page, check: () => Promise<void>): Promise<void> {
    await expect(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await check();
    }).toPass({ timeout: 30_000 });
}

/**
 * Registers an account named "Cuenta RUT", landing on the list.
 */
async function createRut(page: Page): Promise<void> {
    await page.goto("/cuentas/nueva");
    await page.getByLabel("Nombre").fill("Cuenta RUT");
    await page.getByLabel("Banco o institución").fill("BancoEstado");
    await page.getByLabel(/Saldo hoy/).fill("100000");
    await page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(page).toHaveURL(/\/cuentas$/);
}

/**
 * Today in Santiago, as the app writes days.
 */
function today(): string {
    return new Intl.DateTimeFormat("es-CL", {
        timeZone: "America/Santiago",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
    })
        .format(new Date())
        .replaceAll("-", "/");
}

test("a change on one device reaches the other, the screen already open included, and so does deleting", async ({
    browser,
}) => {
    const [first, second] = await twoDevices(browser);
    await second.page.goto("/cuentas");

    await createRut(first.page);
    await eventually(second.page, async () => {
        await expect(second.page.getByRole("link", { name: /^Cuenta RUT/ })).toBeVisible({
            timeout: 1500,
        });
    });

    await first.page.getByRole("link", { name: /^Cuenta RUT/ }).click();
    await first.page.getByRole("button", { name: "Eliminar cuenta" }).click();
    await first.page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(first.page).toHaveURL(/\/cuentas$/);

    await eventually(second.page, async () => {
        await expect(second.page.getByRole("link", { name: /^Cuenta RUT/ })).toHaveCount(0, {
            timeout: 1500,
        });
    });
    await expect(second.page.locator("section").filter({ hasText: "Eliminadas" })).toContainText(
        "Cuenta RUT",
    );
});

test("an occurrence paid on one device and skipped later on the other stays paid", async ({
    browser,
}) => {
    // Keeping the newer skip would leave the payment counting in the budget
    // with no occurrence behind it (MODEL.md § Sincronización, exception 3).
    const [first, second] = await twoDevices(browser);
    await createRut(first.page);
    await first.page.goto("/recurrentes/nueva");
    await first.page.getByLabel("Nombre").fill("Arriendo");
    const category = first.page.getByLabel("Categoría");
    const value = await category
        .getByRole("option", { name: "Casa › Arriendo/Dividendo" })
        .first()
        .getAttribute("value");
    await category.selectOption(value ?? "");
    await first.page.getByLabel(/Monto predeterminado/).fill("450000");
    await first.page.getByLabel("Fecha de inicio").fill(today());
    await first.page.getByRole("button", { name: "Registrar pago recurrente" }).click();
    await expect(first.page).toHaveURL(/\/recurrentes\/todas$/);
    await settled(first.page);

    // Both see this month's occurrence, then lose the connection.
    for (const device of [first, second]) {
        await device.page.goto("/recurrentes");
        await eventually(device.page, async () => {
            await expect(
                device.page.getByRole("listitem").filter({ hasText: today() }),
            ).toBeVisible({ timeout: 1500 });
        });
        await device.context.setOffline(true);
    }

    // One pays it; the other, a little later, skips it.
    const paying = first.page.getByRole("listitem").filter({ hasText: today() });
    await paying.getByRole("link", { name: "Pagar" }).click();
    await first.page.getByRole("button", { name: "Registrar pago" }).click();
    await expect(first.page).toHaveURL(/\/recurrentes$/);
    const skipping = second.page.getByRole("listitem").filter({ hasText: today() });
    await skipping.getByRole("button", { name: "Omitir" }).click();
    await expect(skipping).toHaveCount(0);

    // The payer comes back first, then the one that skipped.
    for (const device of [first, second]) {
        await device.context.setOffline(false);
        await settled(device.page);
    }

    for (const device of [first, second]) {
        await device.page.goto("/recurrentes?estado=todas");
        await eventually(device.page, async () => {
            await expect(
                device.page.getByRole("listitem").filter({ hasText: today() }),
            ).toContainText("Pagado", { timeout: 1500 });
        });
    }
});

test("tells the user about an edit a newer one from another device replaced", async ({
    browser,
}) => {
    const [first, second] = await twoDevices(browser);
    await createRut(first.page);
    await settled(first.page);
    for (const device of [first, second]) {
        await device.page.goto("/cuentas");
        await eventually(device.page, async () => {
            await expect(device.page.getByRole("link", { name: /^Cuenta RUT/ })).toBeVisible({
                timeout: 1500,
            });
        });
        await device.context.setOffline(true);
    }

    /** Renames the account on a device, offline. */
    async function rename(device: Device, name: string): Promise<void> {
        await device.page.getByRole("link", { name: /^Cuenta RUT/ }).click();
        await device.page.getByLabel("Nombre").fill(name);
        await device.page.getByRole("button", { name: "Guardar cambios" }).click();
        await expect(device.page).toHaveURL(/\/cuentas$/);
    }

    // The second renames it first; the first, later, wins.
    await rename(second, "Cuenta RUT (segundo)");
    await second.page.waitForTimeout(50);
    await rename(first, "Cuenta RUT (primero)");
    await first.context.setOffline(false);
    await settled(first.page);

    // The second hears it lost its edit, and can read what it was.
    await second.context.setOffline(false);
    await second.page.goto("/dashboard");
    const notice = second.page.getByRole("link", { name: "1 cambio tuyo se reemplazó" });
    await eventually(second.page, async () => {
        await expect(notice).toBeVisible({ timeout: 1500 });
    });
    await notice.click();
    await expect(second.page).toHaveURL(/\/sincronizacion$/);
    await expect(second.page.getByText("La cuenta «Cuenta RUT (segundo)»")).toBeVisible();
    await expect(
        second.page.getByText(/Otro dispositivo guardó una versión más nueva/),
    ).toBeVisible();

    await second.page.getByRole("button", { name: "Entendido" }).click();
    await expect(second.page.getByText("Al día")).toBeVisible();
    await second.page.goto("/cuentas");
    await expect(second.page.getByRole("link", { name: /^Cuenta RUT \(primero\)/ })).toBeVisible();
});

test("a card statement edited and paid on one device reaches the other, with nothing lost to tell", async ({
    browser,
}) => {
    const [first, second] = await twoDevices(browser);
    await createRut(first.page);
    await first.page.goto("/cuentas/nueva");
    await first.page.getByLabel("Nombre").fill("Visa");
    await first.page.getByLabel("Banco o institución").fill("Banco de Chile");
    await first.page.getByLabel("Tipo").selectOption("CREDIT_CARD");
    await first.page.getByLabel("Cupo", { exact: true }).fill("1000000");
    await first.page.getByLabel(/Disponible hoy/).fill("1000000");
    await first.page.getByLabel("Día de facturación").fill("28");
    await first.page.getByLabel("Día de pago").fill("5");
    await first.page.getByLabel(/Cuenta de pago/).selectOption({ label: "Cuenta RUT" });
    await first.page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(first.page).toHaveURL(/\/cuentas$/);

    // A purchase on the card today, in its open period.
    await first.page.goto("/movimientos/nueva");
    await first.page.getByLabel("Nombre").fill("Zapatos");
    await first.page.getByRole("combobox", { name: /^Cuenta/ }).selectOption({ label: "Visa" });
    const category = first.page.getByLabel("Categoría");
    const value = await category
        .getByRole("option", { name: "Ropa/Accesorios" })
        .first()
        .getAttribute("value");
    await category.selectOption(value ?? "");
    await first.page.getByLabel("Monto (CLP)").fill("30000");
    await first.page.getByRole("button", { name: "Registrar transacción" }).click();
    await expect(first.page).toHaveURL(/\/movimientos\?mes=/);
    await settled(first.page);

    // The second materializes the same period on its own before hearing more.
    await second.page.goto("/cuentas");
    await eventually(second.page, async () => {
        await expect(second.page.getByRole("link", { name: /Facturación abierta/ })).toBeVisible({
            timeout: 1500,
        });
    });

    // The first sets its due date by hand and pays it.
    await first.page.goto("/cuentas");
    await first.page.getByRole("link", { name: /Facturación abierta/ }).click();
    await first.page.getByRole("link", { name: /al/ }).first().click();
    const closing = await first.page.getByLabel("Cierre").inputValue();
    await first.page.getByLabel("Vencimiento").fill(closing);
    await first.page.getByRole("button", { name: "Guardar fechas" }).click();
    await expect(first.page.getByText("Fechas guardadas.")).toBeVisible();
    await first.page.getByRole("link", { name: "Pagar" }).click();
    await first.page.getByRole("button", { name: "Pagar" }).click();
    await expect(first.page).toHaveURL(/\/facturaciones\//);
    const statement = new URL(first.page.url()).pathname;
    await settled(first.page);

    // The second sees both, and has nothing of its own it lost.
    await second.page.goto(statement);
    await eventually(second.page, async () => {
        await expect(second.page.getByText(`vence el ${closing}`)).toBeVisible({ timeout: 1500 });
        await expect(second.page.locator("dl > div").filter({ hasText: "Pagado" })).toContainText(
            "$30.000",
            { timeout: 1500 },
        );
    });
    await settled(second.page);
});

test("a card's set-aside account and a week set aside on one device reach the other", async ({
    browser,
}) => {
    const [first, second] = await twoDevices(browser);
    await createRut(first.page);
    await first.page.goto("/cuentas/nueva");
    await first.page.getByLabel("Nombre").fill("MercadoPago");
    await first.page.getByLabel("Banco o institución").fill("Mercado Pago");
    await first.page.getByLabel(/Saldo hoy/).fill("0");
    await first.page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(first.page).toHaveURL(/\/cuentas$/);
    await first.page.goto("/cuentas/nueva");
    await first.page.getByLabel("Nombre").fill("Visa");
    await first.page.getByLabel("Banco o institución").fill("Banco de Chile");
    await first.page.getByLabel("Tipo").selectOption("CREDIT_CARD");
    await first.page.getByLabel("Cupo", { exact: true }).fill("1000000");
    await first.page.getByLabel(/Disponible hoy/).fill("1000000");
    await first.page.getByLabel("Día de facturación").fill("28");
    await first.page.getByLabel("Día de pago").fill("5");
    await first.page.getByLabel(/Cuenta de pago/).selectOption({ label: "Cuenta RUT" });
    await first.page.getByLabel(/Cuenta de apartado/).selectOption({ label: "MercadoPago" });
    await first.page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(first.page).toHaveURL(/\/cuentas$/);

    // A purchase on the card today, set aside in its week (decision 126).
    await first.page.goto("/movimientos/nueva");
    await first.page.getByLabel("Nombre").fill("Zapatos");
    await first.page.getByRole("combobox", { name: /^Cuenta/ }).selectOption({ label: "Visa" });
    const category = first.page.getByLabel("Categoría");
    const value = await category
        .getByRole("option", { name: "Ropa/Accesorios" })
        .first()
        .getAttribute("value");
    await category.selectOption(value ?? "");
    await first.page.getByLabel("Monto (CLP)").fill("30000");
    await first.page.getByRole("button", { name: "Registrar transacción" }).click();
    await expect(first.page).toHaveURL(/\/movimientos\?mes=/);
    await first.page.goto("/facturaciones");
    await first.page
        .getByRole("region", { name: "Visa" })
        .getByRole("link", { name: /Abierta/ })
        .click();
    await first.page
        .locator("li")
        .filter({ hasText: "Falta abonar $30.000" })
        .getByRole("link", { name: "Abonar" })
        .click();
    await first.page.getByRole("button", { name: "Abonar" }).click();
    await expect(first.page).toHaveURL(/\/facturaciones\//);
    const statement = new URL(first.page.url()).pathname;
    await settled(first.page);

    // The second sees the week set aside, and the card's set-aside account,
    // once the card has arrived: a statement it does not have yet sends it
    // back to the accounts.
    await second.page.goto("/facturaciones");
    await eventually(second.page, async () => {
        await expect(second.page.getByRole("region", { name: "Visa" })).toBeVisible({
            timeout: 1500,
        });
    });
    await second.page.goto(statement);
    await eventually(second.page, async () => {
        const week = second.page.locator("li").filter({ hasText: "Abonado $30.000" });
        await expect(week).toContainText("Al día", { timeout: 1500 });
    });
    await second.page.goto("/cuentas");
    await second.page.getByRole("link", { name: /^Visa/ }).click();
    await expect(second.page.getByLabel(/Cuenta de apartado/).locator("option:checked")).toHaveText(
        "MercadoPago",
    );
    await settled(second.page);
});

test("an account marked as surplus on one device counts as surplus on the other", async ({
    browser,
}) => {
    const [first, second] = await twoDevices(browser);
    await first.page.goto("/cuentas/nueva");
    await first.page.getByLabel("Nombre").fill("MercadoPago");
    await first.page.getByLabel("Banco o institución").fill("Mercado Pago");
    await first.page.getByLabel(/Saldo hoy/).fill("150000");
    await first.page.getByRole("checkbox", { name: /Cuenta para excedentes/ }).check();
    await first.page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(first.page).toHaveURL(/\/cuentas$/);
    await settled(first.page);

    // With nothing moved since, it closed last month with what it has today
    // (decision 127).
    await second.page.goto("/dashboard");
    await eventually(second.page, async () => {
        const savings = second.page.getByRole("region", { name: "Ahorros del mes" });
        await expect(savings).toContainText("Excedentes", { timeout: 1500 });
        await expect(savings).toContainText("$150.000");
    });
    await second.page.goto("/cuentas");
    await second.page.getByRole("link", { name: /^MercadoPago/ }).click();
    await expect(
        second.page.getByRole("checkbox", { name: /Cuenta para excedentes/ }),
    ).toBeChecked();
    await settled(second.page);
});
