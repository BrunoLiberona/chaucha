import { expect, test, type Page } from "@playwright/test";

/**
 * RF1, local path, in a real browser. This is the suite that replaces the
 * manual pass through the application: onboarding, the route guards, the
 * IndexedDB replica surviving a reload, and settings while offline.
 *
 * Every test starts from a fresh browser context, so the device is always one
 * that has never run onboarding.
 */

/**
 * Runs onboarding without an account and leaves the browser on the dashboard.
 */
async function startWithoutAccount(page: Page, name: string): Promise<void> {
    await page.goto("/");
    await page.getByRole("button", { name: /Usar sin cuenta/ }).click();
    await page.getByLabel("Nombre").fill(name);
    await page.getByLabel(/Moneda base/).selectOption("CLP");
    await page.getByLabel(/Zona horaria/).selectOption("America/Santiago");
    await page.getByRole("button", { name: "Empezar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
}

test("the first visit asks how to start", async ({ page }) => {
    await page.goto("/");

    await expect(page).toHaveURL(/\/bienvenida$/);
    await expect(page.getByRole("heading", { name: "Te damos la bienvenida" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Usar sin cuenta/ })).toBeEnabled();
});

test("with no credentials configured, only the account path is disabled", async ({ page }) => {
    await page.goto("/");

    await expect(page.getByRole("button", { name: /Crear una cuenta/ })).toBeDisabled();
    await expect(page.getByText(/Falta configurar las credenciales de Supabase/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Usar sin cuenta/ })).toBeEnabled();
});

test("a name is required before entering", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /Usar sin cuenta/ }).click();
    await page.getByRole("button", { name: "Empezar" }).click();

    await expect(page.getByText("Necesitamos un nombre para empezar")).toBeVisible();
    await expect(page).toHaveURL(/\/bienvenida$/);
});

test("onboarding without an account, and the device remembers it", async ({ page }) => {
    // The manual verification also checked that the console stays clean; this
    // collects anything the browser complains about during the whole flow.
    const noise: string[] = [];
    page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") {
            noise.push(`${message.type()}: ${message.text()}`);
        }
    });
    page.on("pageerror", (error) => noise.push(`pageerror: ${error.message}`));

    await startWithoutAccount(page, "Bruno");

    await expect(page.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
    await expect(page.getByText("Modo local — solo en este dispositivo")).toBeVisible();

    // The replica lives in IndexedDB, so a reload must not send anyone back to
    // onboarding.
    await page.reload();

    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();

    // The currency and zone chosen on the way in are kept.
    await page.getByRole("link", { name: "Ajustes" }).click();
    await expect(page.getByLabel(/Moneda base/)).toHaveValue("CLP");
    await expect(page.getByLabel(/Zona horaria/)).toHaveValue("America/Santiago");
    expect(noise).toEqual([]);
});

test("whoever already has a user does not go back to onboarding", async ({ page }) => {
    await startWithoutAccount(page, "Bruno");

    await page.goto("/bienvenida");

    await expect(page).toHaveURL(/\/dashboard$/);
});

test("an unknown path lands on the dashboard", async ({ page }) => {
    await startWithoutAccount(page, "Bruno");

    await page.goto("/no-existe");

    await expect(page).toHaveURL(/\/dashboard$/);
});

test("preferences survive a reload", async ({ page }) => {
    await startWithoutAccount(page, "Bruno");

    await page.getByRole("link", { name: "Ajustes" }).click();
    await page.getByLabel(/Moneda base/).selectOption("USD");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText("Preferencias guardadas.")).toBeVisible();

    await page.reload();

    await expect(page.getByLabel(/Moneda base/)).toHaveValue("USD");
});

test("everything keeps working with no connection (RF1, local mode)", async ({ page, context }) => {
    await startWithoutAccount(page, "Bruno");

    // No reload here on purpose: without a service worker, offline means the
    // documents cannot be fetched again. What RF1 promises is that the
    // application already loaded goes on working, which is what this checks.
    await context.setOffline(true);

    await page.getByRole("link", { name: "Ajustes" }).click();
    await page.getByLabel("Nombre").fill("Bruno sin red");
    await page.getByRole("button", { name: "Guardar" }).click();
    await expect(page.getByText("Preferencias guardadas.")).toBeVisible();

    await context.setOffline(false);
    await page.reload();

    await expect(page.getByLabel("Nombre")).toHaveValue("Bruno sin red");
});
