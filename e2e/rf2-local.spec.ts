import { expect, test, type Page } from "@playwright/test";

/**
 * RF2 in local mode, in a real browser: registering accounts, editing them,
 * and the two-step deletion, with the IndexedDB replica surviving reloads in
 * between. Every test starts on a device that never ran onboarding.
 */

/**
 * Runs onboarding without an account and leaves the browser on the dashboard.
 */
async function startWithoutAccount(page: Page): Promise<void> {
    await page.goto("/");
    await page.getByRole("button", { name: /Usar sin cuenta/ }).click();
    await page.getByLabel("Nombre").fill("Bruno");
    await page.getByLabel(/Moneda base/).selectOption("CLP");
    await page.getByLabel(/Zona horaria/).selectOption("America/Santiago");
    await page.getByRole("button", { name: "Empezar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
}

/**
 * Registers the two accounts every test works with: a debit account, and a
 * card that pays from it.
 */
async function createRutAndVisa(page: Page): Promise<void> {
    await page.getByRole("link", { name: "Cuentas bancarias" }).first().click();
    await expect(page).toHaveURL(/\/cuentas$/);

    await page.getByRole("link", { name: "Nueva cuenta" }).click();
    await page.getByLabel("Nombre").fill("Cuenta RUT");
    await page.getByLabel("Banco o institución").fill("BancoEstado");
    await page.getByLabel("Tipo").selectOption("SIGHT");
    await page.getByLabel(/Saldo hoy/).fill("250.000");
    await page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(page).toHaveURL(/\/cuentas$/);

    await page.getByRole("link", { name: "Nueva cuenta" }).click();
    await page.getByLabel("Nombre").fill("Visa");
    await page.getByLabel("Banco o institución").fill("Banco de Chile");
    await page.getByLabel("Tipo").selectOption("CREDIT_CARD");
    await page.getByLabel("Cupo", { exact: true }).fill("1.500.000");
    await page.getByLabel(/Disponible hoy/).fill("1.200.000");
    await page.getByLabel("Día de facturación").fill("25");
    await page.getByLabel("Día de pago").fill("5");
    await page.getByLabel(/Cuenta de pago/).selectOption({ label: "Cuenta RUT" });
    await page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(page).toHaveURL(/\/cuentas$/);
}

test("registers a debit account and a card, and the device remembers them", async ({ page }) => {
    // Anything the browser complains about during the whole flow fails the test.
    const noise: string[] = [];
    page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") {
            noise.push(`${message.type()}: ${message.text()}`);
        }
    });
    page.on("pageerror", (error) => noise.push(`pageerror: ${error.message}`));

    await startWithoutAccount(page);
    await createRutAndVisa(page);

    const rut = page.getByRole("link", { name: /^Cuenta RUT/ });
    const visa = page.getByRole("link", { name: /^Visa/ });
    await expect(rut).toContainText("$250.000");
    await expect(visa).toContainText("$1.200.000");
    await expect(visa).toContainText("disponible de $1.500.000");
    await expect(visa).toContainText("Factura el día 25 · paga el día 5 · desde Cuenta RUT");

    await page.reload();

    await expect(page.getByRole("link", { name: /^Cuenta RUT/ })).toContainText("$250.000");
    await expect(page.getByRole("link", { name: /^Visa/ })).toContainText("$1.200.000");
    expect(noise).toEqual([]);
});

test("edits an account, starting from what was stored", async ({ page }) => {
    await startWithoutAccount(page);
    await createRutAndVisa(page);

    await page.getByRole("link", { name: /^Visa/ }).click();
    await expect(page.getByLabel(/Disponible hoy/)).toHaveValue("1.200.000");
    await page.getByLabel(/Disponible hoy/).fill("1.000.000");
    await page.getByRole("button", { name: "Guardar cambios" }).click();

    await expect(page).toHaveURL(/\/cuentas$/);
    await expect(page.getByRole("link", { name: /^Visa/ })).toContainText("$1.000.000");

    await page.reload();
    await expect(page.getByRole("link", { name: /^Visa/ })).toContainText("$1.000.000");
});

test("formats amounts as they are typed, keeping the caret in place", async ({ page }) => {
    await startWithoutAccount(page);
    await page.goto("/cuentas/nueva");
    const balance = page.getByLabel(/Saldo hoy/);

    // Blank to start with, so there is no zero to erase.
    await expect(balance).toHaveValue("");

    // Only numbers get in, grouped as they arrive.
    await balance.pressSequentially("2a500");
    await expect(balance).toHaveValue("2.500");

    // Typing in the middle regroups without throwing the caret to the end.
    await balance.press("Home");
    await balance.press("ArrowRight");
    await balance.pressSequentially("1");
    await balance.pressSequentially("9");
    await expect(balance).toHaveValue("219.500");

    // Decimals only where the currency has them.
    await page.getByLabel("Moneda").selectOption("USD");
    await balance.press("End");
    await balance.pressSequentially(",75");
    await expect(balance).toHaveValue("219.500,75");
    await page.getByLabel("Moneda").selectOption("CLP");
    await expect(balance).toHaveValue("219.500");
});

test("deletes logically, restores, and purges only after confirming", async ({ page }) => {
    await startWithoutAccount(page);
    await createRutAndVisa(page);

    // Logical deletion: out of the balances, but the card still names it.
    await page.getByRole("link", { name: /^Cuenta RUT/ }).click();
    await page.getByRole("button", { name: "Eliminar cuenta" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(page).toHaveURL(/\/cuentas$/);

    const deleted = page.locator("section").filter({ hasText: "Eliminadas" });
    await expect(page.getByRole("link", { name: /^Cuenta RUT/ })).toHaveCount(0);
    await expect(deleted).toContainText("Cuenta RUT");
    await expect(page.getByRole("link", { name: /^Visa/ })).toContainText(
        "desde Cuenta RUT (eliminada)",
    );

    // Restoring brings it back as it was.
    await deleted.getByRole("button", { name: "Restaurar" }).click();
    await expect(page.getByRole("link", { name: /^Cuenta RUT/ })).toContainText("$250.000");

    // Delete again, then purge: the card survives without a paying account.
    await page.getByRole("link", { name: /^Cuenta RUT/ }).click();
    await page.getByRole("button", { name: "Eliminar cuenta" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await deleted.getByRole("button", { name: "Purgar" }).click();
    await expect(deleted).toContainText("No se puede deshacer");
    await deleted.getByRole("button", { name: "Purgar definitivamente" }).click();

    await expect(page.getByRole("heading", { name: "Eliminadas" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /^Visa/ })).not.toContainText("desde");

    await page.reload();
    await expect(page.getByRole("link", { name: /^Visa/ })).toContainText(
        "Factura el día 25 · paga el día 5",
    );
    await expect(page.getByText("Cuenta RUT")).toHaveCount(0);
});
