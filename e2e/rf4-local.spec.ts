import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * RF4 in local mode, in a real browser: a simple transaction and a breakdown,
 * what they do to the account's balance, editing and deleting, and what
 * deleting or purging their account and category does to them, with the
 * IndexedDB replica surviving reloads in between. Every test starts on a
 * device that never ran onboarding.
 */

/**
 * Runs onboarding without an account and registers a checking account with
 * $100.000, which every transaction below goes through.
 */
async function startWithAccount(page: Page): Promise<void> {
    await page.goto("/");
    await page.getByRole("button", { name: /Usar sin cuenta/ }).click();
    await page.getByLabel("Nombre").fill("Bruno");
    await page.getByLabel(/Moneda base/).selectOption("CLP");
    await page.getByLabel(/Zona horaria/).selectOption("America/Santiago");
    await page.getByRole("button", { name: "Empezar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.goto("/cuentas/nueva");
    await page.getByLabel("Nombre").fill("Cuenta RUT");
    await page.getByLabel("Banco o institución").fill("BancoEstado");
    await page.getByLabel(/Saldo inicial/).fill("100000");
    await page.getByRole("button", { name: "Crear cuenta" }).click();
    await expect(page).toHaveURL(/\/cuentas$/);
}

/**
 * Picks an option by the text it shows, since its value is a generated id.
 */
async function choose(select: Locator, text: string): Promise<void> {
    const value = await select
        .getByRole("option", { name: text, exact: false })
        .getAttribute("value");
    await select.selectOption(value ?? "");
}

/**
 * Registers a simple transaction through the form, landing back on the list.
 */
async function register(page: Page, name: string, category: string, amount: string): Promise<void> {
    await page.goto("/movimientos/nueva");
    await page.getByLabel("Nombre").fill(name);
    await choose(page.getByLabel("Categoría"), category);
    await page.getByLabel("Monto (CLP)").fill(amount);
    await page.getByRole("button", { name: "Registrar transacción" }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=\d{4}-\d{2}$/);
}

/**
 * The balance the accounts list shows for the Cuenta RUT.
 */
function balance(page: Page): Locator {
    return page.getByRole("link", { name: /Cuenta RUT/ });
}

test("registers an expense and an income, which move the balance and survive a reload", async ({
    page,
}) => {
    // Anything the browser complains about during the whole flow fails the test.
    const noise: string[] = [];
    page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") {
            noise.push(`${message.type()}: ${message.text()}`);
        }
    });
    page.on("pageerror", (error) => noise.push(`pageerror: ${error.message}`));

    await startWithAccount(page);
    await register(page, "Líder", "Mercadería › Supermercado", "25990");

    // An income category turns the direction around on its own.
    await page.goto("/movimientos/nueva");
    await page.getByLabel("Nombre").fill("Sueldo septiembre");
    await choose(page.getByLabel("Categoría"), "Sueldo");
    await expect(page.getByRole("radio", { name: "Entra a la cuenta" })).toBeChecked();
    await page.getByLabel("Monto (CLP)").fill("900000");
    await page.getByRole("button", { name: "Registrar transacción" }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=\d{4}-\d{2}$/);

    const lider = page.getByRole("link", { name: /Líder/ });
    await expect(lider).toContainText("Cuenta RUT · Mercadería › Supermercado");
    await expect(lider).toContainText("-$25.990");
    await expect(page.getByRole("link", { name: /Sueldo septiembre/ })).toContainText("+$900.000");

    await page.reload();
    await expect(page.getByRole("link", { name: /Líder/ })).toBeVisible();

    await page.goto("/cuentas");
    await expect(balance(page)).toContainText("$974.010");
    expect(noise).toEqual([]);
});

test("splits a purchase into items, and edits the breakdown later", async ({ page }) => {
    await startWithAccount(page);

    await page.goto("/movimientos/nueva");
    await page.getByLabel("Nombre").fill("Compra de la semana");

    // Day first even in an English-speaking browser, which this one is.
    const day = page.getByLabel("Fecha");
    await expect(day).toHaveValue(/^\d{2}\/\d{2}\/\d{4}$/);
    await day.fill("01092026");
    await expect(day).toHaveValue("01/09/2026");

    await choose(page.getByLabel("Categoría"), "Mercadería › Supermercado");
    await page.getByLabel("Monto (CLP)").fill("18000");
    await page.getByRole("button", { name: "Dividir en ítems" }).click();

    const first = page.getByRole("group", { name: "Ítem 1" });
    await expect(first.getByLabel("Nombre del ítem")).toHaveValue("Compra de la semana");
    await first.getByLabel("Nombre del ítem").fill("Abarrotes");

    await page.getByRole("button", { name: "Agregar ítem" }).click();
    const second = page.getByRole("group", { name: "Ítem 2" });
    await second.getByLabel("Nombre del ítem").fill("Fruta");
    await choose(second.getByLabel("Categoría"), "Mercadería › Feria");
    await second.getByLabel("Cantidad").fill("3");
    await second.getByLabel("Monto (CLP)").fill("6000");
    await expect(page.getByText(/^Total/)).toContainText("$24.000");
    await page.getByRole("button", { name: "Registrar transacción" }).click();

    const row = page
        .getByRole("region", { name: /martes 1 de septiembre/ })
        .getByRole("link", { name: /Compra de la semana/ });
    await expect(row).toContainText("2 categorías");
    const lines = page.getByRole("list", { name: "Ítems de Compra de la semana" });
    await expect(lines.getByRole("listitem")).toHaveText([
        /^Abarrotes · Mercadería › Supermercado-\$18\.000$/,
        /^Fruta ×3 · Mercadería › Feria-\$6\.000$/,
    ]);
    await expect(row).toContainText("-$24.000");

    // Dropping the fruit leaves a single line, still shown as a breakdown.
    await row.click();
    await expect(page.getByRole("group", { name: "Ítem 2" })).toBeVisible();
    await page
        .getByRole("group", { name: "Ítem 2" })
        .getByRole("button", { name: "Quitar ítem" })
        .click();
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=\d{4}-\d{2}$/);

    await page.reload();
    await expect(page.getByRole("link", { name: /Compra de la semana/ })).toContainText(
        "Cuenta RUT · Mercadería › Supermercado",
    );
    await page.goto("/cuentas");
    await expect(balance(page)).toContainText("$82.000");
});

test("deletes a transaction only after confirming, giving its amount back", async ({ page }) => {
    await startWithAccount(page);
    await register(page, "Farmacia", "Salud", "12000");

    await page.getByRole("link", { name: /Farmacia/ }).click();
    await page.getByRole("button", { name: "Eliminar transacción" }).click();
    await expect(page.getByText(/No se puede deshacer/)).toBeVisible();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();

    await expect(page).toHaveURL(/\/movimientos\?mes=\d{4}-\d{2}$/);
    await expect(page.getByText("Todavía no registras transacciones.")).toBeVisible();
    await page.goto("/cuentas");
    await expect(balance(page)).toContainText("$100.000");
});

test("keeps the history of a deleted account and a purged category", async ({ page }) => {
    await startWithAccount(page);
    await register(page, "Veterinario", "Mascotas", "30000");

    // Deleting the account: the transaction keeps its name.
    await page.goto("/cuentas");
    await balance(page).click();
    await page.getByRole("button", { name: "Eliminar cuenta" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    // Back on the list means the deletion was stored; leaving earlier cuts the write.
    await expect(page).toHaveURL(/\/cuentas$/);
    await page.goto("/movimientos");
    await expect(page.getByRole("link", { name: /Veterinario/ })).toContainText(
        "Cuenta RUT (eliminada) · Mascotas",
    );

    // Purging the category: the warning counts the transaction, which moves
    // to the expense wildcard.
    await page.goto("/categorias");
    await page.getByRole("link", { name: /^Mascotas/ }).click();
    await page.getByRole("button", { name: "Eliminar categoría" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(page).toHaveURL(/\/categorias$/);
    await page.getByRole("button", { name: "Purgar" }).click();
    await expect(page.getByText(/1 transacción, 0 deudas/)).toBeVisible();
    await page.getByRole("button", { name: "Purgar definitivamente" }).click();
    await expect(page.getByRole("button", { name: "Purgar" })).toHaveCount(0);

    await page.goto("/movimientos");
    await expect(page.getByRole("link", { name: /Veterinario/ })).toContainText(
        "Cuenta RUT (eliminada) · Otros",
    );
});
