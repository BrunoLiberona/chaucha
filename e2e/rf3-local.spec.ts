import { expect, test, type Page } from "@playwright/test";

/**
 * RF3 in local mode, in a real browser: the default catalogue, nesting with
 * its budget handover, reclassifying a kind, and the two-step deletion, with
 * the IndexedDB replica surviving reloads in between. Every test starts on a
 * device that never ran onboarding.
 */

/**
 * Runs onboarding without an account and opens the categories.
 */
async function startOnCategories(page: Page): Promise<void> {
    await page.goto("/");
    await page.getByRole("button", { name: /Usar sin cuenta/ }).click();
    await page.getByLabel("Nombre").fill("Bruno");
    await page.getByLabel(/Moneda base/).selectOption("CLP");
    await page.getByLabel(/Zona horaria/).selectOption("America/Santiago");
    await page.getByRole("button", { name: "Empezar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.getByRole("link", { name: "Categorías" }).first().click();
    await expect(page).toHaveURL(/\/categorias$/);
}

/**
 * Opens a type's editor from the list.
 */
async function open(page: Page, name: string): Promise<void> {
    await page.getByRole("link", { name: new RegExp(`^${name}`) }).click();
    await expect(page.getByLabel("Nombre")).toHaveValue(name);
}

test("gives a new user the default catalogue, and the device remembers it", async ({ page }) => {
    // Anything the browser complains about during the whole flow fails the test.
    const noise: string[] = [];
    page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") {
            noise.push(`${message.type()}: ${message.text()}`);
        }
    });
    page.on("pageerror", (error) => noise.push(`pageerror: ${error.message}`));

    await startOnCategories(page);

    const expenses = page.getByRole("region", { name: "Gastos" });
    const income = page.getByRole("region", { name: "Ingresos" });
    const transfers = page.getByRole("region", { name: "Traspasos" });
    await expect(expenses.getByRole("link")).toHaveCount(23);
    await expect(income.getByRole("link")).toHaveCount(4);
    await expect(transfers.getByRole("link")).toHaveCount(3);
    await expect(transfers.getByRole("link", { name: /^Giro/ })).toBeVisible();
    await expect(transfers.getByRole("link", { name: /^Ahorro/ })).toBeVisible();
    await expect(income.getByRole("link", { name: /^Intereses y reajustes/ })).toBeVisible();

    // Subcategories show under their parent, without the hidden "Otros" of
    // decision 165; only the wildcard is a system type.
    const mercaderia = expenses.getByRole("listitem").filter({
        has: page.getByRole("link", { name: /^Mercadería/ }),
    });
    for (const name of ["Supermercado", "Negocio", "Feria"]) {
        await expect(mercaderia.getByRole("link", { name: new RegExp(`^${name}`) })).toBeVisible();
    }
    await expect(mercaderia.getByRole("link", { name: /^Otros/ })).toHaveCount(0);
    const system = expenses.getByRole("link").filter({ hasText: "Sistema" });
    await expect(system).toHaveCount(1);
    await expect(system).toContainText("Otros");

    await page.reload();

    await expect(page.getByRole("region", { name: "Gastos" }).getByRole("link")).toHaveCount(23);
    expect(noise).toEqual([]);
});

test("keeps a leaf's budget as its general one when it gets a subcategory, so the month keeps its total", async ({
    page,
}) => {
    await startOnCategories(page);

    // Mascotas gets a constant budget.
    await open(page, "Mascotas");
    await page.getByLabel(/^Presupuesto de/).fill("30.000");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
        page.getByRole("list", { name: "Historial del presupuesto constante" }),
    ).toContainText("$30.000");
    await page.getByRole("link", { name: "Volver" }).click();
    await expect(page.getByRole("link", { name: /^Mascotas/ })).toContainText("$30.000");

    // A subcategory under it starts empty; the budget stays Mascotas' general one.
    await page.getByRole("link", { name: "Nueva categoría" }).click();
    await page.getByLabel("Nombre").fill("Veterinario");
    await page.getByLabel(/Subcategoría de/).selectOption({ label: "🐾 Mascotas" });
    await expect(page.getByText(/la de su categoría principal/)).toBeVisible();
    await page.getByRole("button", { name: "Crear categoría" }).click();
    await expect(page).toHaveURL(/\/categorias$/);

    await expect(page.getByRole("link", { name: /^Mascotas/ })).toContainText("$30.000");
    await expect(page.getByRole("link", { name: /^Veterinario/ })).not.toContainText("$");

    // The parent's budget is now its general one, split with the subcategory.
    await open(page, "Mascotas");
    await expect(page.getByRole("heading", { name: "Presupuesto general" })).toBeVisible();
    await expect(
        page.getByText("Directo en Mascotas", { exact: true }).locator(".."),
    ).toContainText("$30.000");
    await expect(page.getByLabel(/^Presupuesto de/)).toHaveValue("30.000");
});

test("sets a month of its own, zero included, which beats the constant", async ({ page }) => {
    await startOnCategories(page);

    // The current month is chosen from the start; saving it sets the constant
    // from there on, so the next month follows.
    await open(page, "Salidas");
    const months = page.getByRole("list", { name: "Presupuesto por mes" });
    const thisMonth = months.getByRole("button", { pressed: true });
    const nextMonth = months.getByRole("button").nth(4);
    await expect(thisMonth).toContainText("este mes");
    await page.getByLabel(/^Presupuesto de/).fill("50.000");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(thisMonth).toContainText(/\$50\.000\s*constante/);
    await expect(nextMonth).toContainText(/\$50\.000\s*constante/);

    // Only this month, at zero.
    await page
        .locator("label")
        .filter({ hasText: /^Solo / })
        .click();
    await expect(page.getByRole("radio", { name: /^Solo / })).toBeChecked();
    await page.getByLabel(/^Presupuesto de/).fill("0");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(thisMonth).toContainText(/\$0\s*solo este mes/);
    await expect(nextMonth).toContainText(/\$50\.000\s*constante/);

    await page.getByRole("button", { name: "Quitar el presupuesto propio" }).click();
    await expect(thisMonth).toContainText(/\$50\.000\s*constante/);
});

test("reclassifies a kind after warning about past months", async ({ page }) => {
    await startOnCategories(page);

    await open(page, "Giro");
    await page.getByLabel(/^Naturaleza/).selectOption("EXPENSE");
    await expect(page.getByText(/reclasifica 0 transacciones de Giro/)).toBeVisible();
    await page.getByRole("button", { name: "Guardar y reclasificar" }).click();

    await expect(page).toHaveURL(/\/categorias$/);
    await expect(
        page.getByRole("region", { name: "Gastos" }).getByRole("link", { name: /^Giro/ }),
    ).toBeVisible();
});

test("deletes a parent, promoting its subcategories, then purges it after the warning", async ({
    page,
}) => {
    await startOnCategories(page);

    // Deleting keeps the row, and the subcategories stay as roots.
    await open(page, "Movilización");
    await page.getByRole("button", { name: "Eliminar categoría" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(page).toHaveURL(/\/categorias$/);
    await expect(page.getByRole("link", { name: /^Movilización/ })).toHaveCount(0);
    const expenses = page.getByRole("region", { name: "Gastos" });
    await expect(expenses.getByRole("link")).toHaveCount(22);
    await expect(page.getByRole("link", { name: /^Metro/ })).toBeVisible();

    // Purging says where the references go before doing it.
    await page.getByRole("button", { name: "Purgar", exact: true }).click();
    await expect(page.getByText(/la borra definitivamente/)).toContainText("pasan a Otros");
    await page.getByRole("button", { name: "Purgar definitivamente" }).click();
    await expect(page.getByText("Eliminadas")).toHaveCount(0);

    await page.reload();

    await expect(page.getByRole("link", { name: /^Metro/ })).toBeVisible();
    await expect(page.getByText("Movilización")).toHaveCount(0);
});
