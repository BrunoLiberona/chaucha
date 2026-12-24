import { expect, test } from "@playwright/test";

/**
 * `/descargar` (decision 171): the page shared with people who do not use the
 * app yet, so it has to open on a device with no user.
 */

test("offers the app to someone who never used it, without asking for a user", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Descarga la app" }).click();
    await expect(page.getByRole("heading", { name: "Chaucha para Android" })).toBeVisible();
    await expect(page).toHaveURL(/\/descargar$/);

    // The same address for every version: old links keep giving the latest.
    await expect(page.getByRole("link", { name: "Descargar la app" })).toHaveAttribute(
        "href",
        /\/releases\/latest\/download\/chaucha\.apk$/,
    );

    await page.getByRole("link", { name: "Ir al inicio" }).click();
    await expect(page).toHaveURL(/\/bienvenida$/);
});
