import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * RF6 in local mode, in a real browser: the monthly summary weighs a budget
 * against what was spent and marks what went over, a category opens its
 * movements, and the list narrows by month and filters that survive a
 * reload. Every test starts on a device that never ran onboarding.
 */

/**
 * Runs onboarding without an account and registers a checking account with
 * $500.000.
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
    await page.getByLabel(/Saldo hoy/).fill("500000");
    await page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(page).toHaveURL(/\/cuentas$/);
}

/**
 * Picks an option by the text it shows, since its value is a generated id.
 */
async function choose(select: Locator, text: string): Promise<void> {
    const value = await select
        .getByRole("option", { name: text, exact: false })
        .first()
        .getAttribute("value");
    await select.selectOption(value ?? "");
}

/**
 * Registers a simple transaction today, landing back on the list.
 */
async function register(page: Page, name: string, category: string, amount: string): Promise<void> {
    await page.goto("/movimientos/nueva");
    await page.getByLabel("Nombre").fill(name);
    await choose(page.getByLabel("Categoría"), category);
    await page.getByLabel("Monto (CLP)").fill(amount);
    await page.getByRole("button", { name: "Registrar transacción" }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=/);
}

test("weighs the month's budget against its spending and marks what went over", async ({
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

    // Mascotas gets a constant budget of $30.000.
    await page.goto("/categorias");
    await page.getByRole("link", { name: /^Mascotas/ }).click();
    await page.getByLabel(/^Presupuesto de/).fill("30.000");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
        page
            .getByRole("list", { name: "Presupuesto por mes" })
            .getByRole("button", { pressed: true }),
    ).toContainText("$30.000");

    await register(page, "Veterinario", "Mascotas", "45000");
    await register(page, "Farmacia", "Salud", "12000");
    await register(page, "Sueldo", "Sueldo", "900000");

    await page.goto("/dashboard");
    const summary = page.getByRole("region", { name: "Presupuesto del mes" });
    await expect(summary).toContainText(/Presupuestado\s*\$30\.000/);
    await expect(summary).toContainText(/Gastado\s*\$57\.000/);
    await expect(summary).toContainText(/Disponible\s*-\$27\.000/);
    await expect(summary).toContainText(/Ingreso\s*\$900\.000/);
    await expect(summary).toContainText(/Queda del ingreso\s*\$843\.000/);

    await expect(page.getByRole("link", { name: /Mascotas/ })).toContainText(
        "Excedida por $15.000",
    );
    await expect(page.getByRole("link", { name: /Salud/ })).toContainText("sin presupuesto");

    // A category opens its movements of the month, already filtered.
    await page.getByRole("link", { name: /Mascotas/ }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=\d{4}-\d{2}&categoria=/);
    await expect(page.getByRole("link", { name: /Veterinario/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Farmacia/ })).toHaveCount(0);
    expect(noise).toEqual([]);
});

test("narrows the list by month and filters, which survive a reload", async ({ page }) => {
    await startWithAccount(page);
    await register(page, "Líder", "Mercadería › Supermercado", "25990");
    await register(page, "Farmacia", "Salud", "12000");

    // A purchase of last month stays in last month.
    await page.goto("/movimientos/nueva");
    await page.getByLabel("Nombre").fill("Ferretería");
    await page.getByLabel("Fecha").fill("15082026");
    // On Casa itself, which its hidden "Otros" takes (decision 165).
    await choose(page.getByLabel("Categoría"), "Casa");
    await page.getByLabel("Monto (CLP)").fill("8000");
    await page.getByRole("button", { name: "Registrar transacción" }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=2026-08$/);
    await expect(page.getByText("agosto de 2026")).toBeVisible();
    await expect(page.getByRole("link", { name: /Ferretería/ })).toBeVisible();

    await page.getByRole("button", { name: "Mes siguiente" }).click();
    await expect(page.getByRole("link", { name: /Ferretería/ })).toHaveCount(0);

    // Filters by name, accents aside, and by amount; the URL keeps them.
    await page.goto("/movimientos");
    await page.getByText("Filtros", { exact: true }).click();
    await page.getByLabel("Nombre").fill("lider");
    await expect(page.getByRole("link", { name: /Líder/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Farmacia/ })).toHaveCount(0);

    await page.reload();
    await expect(page.getByLabel("Nombre")).toHaveValue("lider");
    await expect(page.getByRole("link", { name: /Farmacia/ })).toHaveCount(0);

    // Clearing keeps the panel open, where the user still is.
    await page.getByRole("button", { name: "Limpiar filtros" }).click();
    await page.getByLabel("Monto máximo").fill("20000");
    await expect(page.getByRole("link", { name: /Farmacia/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Líder/ })).toHaveCount(0);
});
