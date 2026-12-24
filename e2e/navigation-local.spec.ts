import { expect, test, type Page } from "@playwright/test";

/**
 * Where screens open in a real browser, which is where the page is laid out
 * and scrolls: a new one at the top, and one the user goes back to without
 * having done anything where it was left. And where "Volver" and the forms go
 * back to: the screen they were opened from (decision 168).
 */

/**
 * Runs onboarding without an account and opens the categories, a long list.
 */
async function startOnCategories(page: Page): Promise<void> {
    await page.goto("/");
    await page.getByRole("button", { name: /Usar sin cuenta/ }).click();
    await page.getByLabel("Nombre").fill("Bruno");
    await page.getByLabel(/Moneda base/).selectOption("CLP");
    await page.getByLabel(/Zona horaria/).selectOption("America/Santiago");
    await page.getByRole("button", { name: "Empezar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    // On a phone, the categories are under "Más" in the bottom bar.
    await page.getByRole("button", { name: "Más" }).click();
    await page.getByRole("link", { name: "Categorías" }).click();
    await expect(page).toHaveURL(/\/categorias$/);
}

/**
 * How far down the page is.
 */
async function scrollY(page: Page): Promise<number> {
    return page.evaluate(() => window.scrollY);
}

test("opens a new screen at the top and goes back to where the list was", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 600 });
    await startOnCategories(page);

    // Down the list, once it is all there, as far as one of the last categories.
    await expect(page.getByRole("region", { name: "Traspasos" }).getByRole("link")).toHaveCount(3);
    const saving = page.getByRole("link", { name: /^Ahorro/ });
    await saving.scrollIntoViewIfNeeded();
    const left = await scrollY(page);
    expect(left).toBeGreaterThan(0);

    await saving.click();
    await expect(page.getByLabel("Nombre")).toHaveValue("Ahorro");
    await expect.poll(() => scrollY(page)).toBe(0);

    // "Volver" without having done anything.
    await page.getByRole("link", { name: "Volver" }).click();
    await expect(page).toHaveURL(/\/categorias$/);
    await expect.poll(() => scrollY(page)).toBe(left);

    // The browser's back button, too.
    await saving.click();
    await expect(page.getByLabel("Nombre")).toHaveValue("Ahorro");
    await page.goBack();
    await expect(page).toHaveURL(/\/categorias$/);
    await expect.poll(() => scrollY(page)).toBe(left);
});

test("goes back to the screen a form was opened from, and never into a used form", async ({
    page,
}) => {
    // A phone to open the categories, then wide for the sidebar.
    await page.setViewportSize({ width: 390, height: 600 });
    await startOnCategories(page);
    await page.setViewportSize({ width: 1280, height: 720 });

    // An account asked for by the movement form goes back to that form.
    await page.getByRole("link", { name: "Registrar" }).click();
    await page.getByRole("link", { name: "Agregar una cuenta bancaria" }).click();
    await page.getByLabel("Nombre").fill("Cuenta RUT");
    await page.getByLabel("Banco o institución").fill("BancoEstado");
    await page.getByLabel(/Saldo hoy/).fill("100000");
    await page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(page).toHaveURL(/\/movimientos\/nueva$/);

    // The browser's back button goes to what was before, not to the used form.
    await page.goBack();
    await expect(page).toHaveURL(/\/categorias$/);

    // A person's debt goes back to the person, once registered and once seen.
    await page.goto("/personas?nueva");
    await page.getByLabel("Nombre").fill("Ana");
    await page.getByRole("button", { name: "Agregar persona" }).click();
    await page.getByRole("link", { name: "Ana" }).click();
    await expect(page.getByRole("heading", { name: "Ana", level: 1 })).toBeVisible();
    const person = page.url();
    await page.locator('a[href^="/deudas/nueva"]').click();
    // The person's page has a name field too: wait for the form's heading.
    await expect(page.getByRole("heading", { name: "Nueva deuda", level: 1 })).toBeVisible();
    await page.getByLabel("Nombre").fill("Dentista");
    const category = page.getByLabel("Categoría");
    const health = await category
        .getByRole("option", { name: "Salud" })
        .first()
        .getAttribute("value");
    await category.selectOption(health ?? "");
    await page.getByLabel("Monto (CLP)").fill("20000");
    await page.getByRole("button", { name: "Registrar deuda" }).click();
    await expect(page).toHaveURL(person);

    await page.getByRole("link", { name: /Dentista/ }).click();
    await expect(page.getByRole("heading", { name: "Dentista", level: 1 })).toBeVisible();
    await page.getByRole("link", { name: "Volver" }).click();
    await expect(page).toHaveURL(person);
    await page.goBack();
    await expect(page).toHaveURL(/\/personas(\?nueva=?)?$/);
});
