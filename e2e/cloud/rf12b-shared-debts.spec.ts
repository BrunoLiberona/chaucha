import { expect, test } from "@playwright/test";
import { aUser, connect, eventually } from "./people";

/**
 * RF8, RF9 and RF12b in real browsers against the local stack: a debt Ana
 * registers with Beto, connected and reviewing what she adjudicates him,
 * reaches him to answer; raising it asks him again; and deleting it removes
 * it for both, telling him.
 */

test("a shared debt reaches the other side, waits for an answer, and goes for both", async ({
    browser,
}) => {
    const ana = await aUser(browser, "http://localhost:5176", "Ana");
    const beto = await aUser(browser, "http://127.0.0.1:5176", "Beto");
    await connect(ana, beto, { inviter: "Ana", invited: "Beto" }, /revises/);

    // Ana registers what Beto owes her.
    await ana.page.goto("/deudas/nueva");
    await ana.page.getByText("Me deben").click();
    await ana.page.getByLabel("Nombre").fill("Asado");
    await ana.page.getByLabel("Persona").selectOption({ label: "Beto" });
    await ana.page.getByLabel("Categoría").selectOption({ index: 1 });
    await ana.page.getByLabel(/^Monto/).fill("30.000");
    await ana.page.getByRole("button", { name: "Registrar deuda" }).click();
    await expect(ana.page).toHaveURL(/\/deudas$/);
    await ana.page.getByRole("link", { name: /Asado/ }).click();
    const anaSide = ana.page.url();
    await eventually(ana.page, async () => {
        await expect(ana.page.getByText("Espera que Beto la acepte", { exact: false })).toBeVisible(
            { timeout: 1500 },
        );
    });

    // It reaches Beto, the other way around, waiting for him.
    await beto.page.goto("/dashboard");
    await eventually(beto.page, async () => {
        await expect(
            beto.page.getByRole("link", { name: "1 deuda espera tu respuesta" }),
        ).toBeVisible({ timeout: 1500 });
    });
    await beto.page.getByRole("link", { name: "1 deuda espera tu respuesta" }).click();
    await beto.page.getByRole("link", { name: /Asado/ }).click();
    const betoSide = beto.page.url();
    await expect(beto.page.getByText(/La creó Ana/)).toBeVisible();
    await expect(beto.page.getByRole("heading", { name: "Le debes" })).toBeVisible();
    await expect(beto.page.getByRole("button", { name: "Guardar cambios" })).toHaveCount(0);
    await beto.page.getByRole("button", { name: "Aceptar" }).click();
    await expect(beto.page.getByText(/La aceptaste/)).toBeVisible();

    // Ana sees the answer, and raises the amount.
    await ana.page.goto(anaSide);
    await eventually(ana.page, async () => {
        await expect(ana.page.getByText("Beto la aceptó.")).toBeVisible({ timeout: 1500 });
    });
    await ana.page.getByLabel(/^Monto/).fill("40.000");
    await ana.page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(ana.page.getByText("Guardado")).toBeVisible();

    // Raising it asks Beto again (RF8).
    await beto.page.goto(betoSide);
    await eventually(beto.page, async () => {
        await expect(beto.page.getByText(/Espera tu respuesta/)).toBeVisible({ timeout: 1500 });
        await expect(beto.page.getByText("$40.000").first()).toBeVisible({ timeout: 1500 });
    });

    // Ana deletes it, and it goes for Beto too, who is told.
    await ana.page.goto(anaSide);
    await ana.page.getByRole("button", { name: "Eliminar deuda" }).click();
    await ana.page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(ana.page).toHaveURL(/\/deudas$/);

    await beto.page.goto("/dashboard");
    await eventually(beto.page, async () => {
        await expect(
            beto.page.getByRole("link", { name: "1 aviso de tus conexiones" }),
        ).toBeVisible({ timeout: 1500 });
    });
    await beto.page.goto(betoSide);
    await expect(beto.page.getByText(/no existe o fue eliminada/)).toBeVisible();

    await ana.context.close();
    await beto.context.close();
});
