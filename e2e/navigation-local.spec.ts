import { expect, test, type Page } from "@playwright/test";

/**
 * Where screens open in a real browser, which is where the page is laid out
 * and scrolls: a new one at the top, and one the user goes back to without
 * having done anything where it was left.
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
