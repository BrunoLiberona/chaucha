import { expect, test } from "@playwright/test";
import { addAccount, aUser, connect, eventually } from "./people";

/**
 * RF8, RF9 and RF12b in real browsers against the local stack: a debt Ana
 * registers with Beto, connected and reviewing what she adjudicates him,
 * reaches him to answer; raising it asks him again; and deleting it removes
 * it for both, telling him. A payment Beto registers counts on Ana's side
 * too, and she records it in her account without counting it twice.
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
            beto.page.getByRole("link", { name: "Con tus personas: 1 por responder" }),
        ).toBeVisible({ timeout: 1500 });
    });
    await beto.page.getByRole("link", { name: "Con tus personas: 1 por responder" }).click();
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
            beto.page.getByRole("link", { name: "Con tus personas: 1 novedad" }),
        ).toBeVisible({ timeout: 1500 });
    });
    await beto.page.goto(betoSide);
    await expect(beto.page.getByText(/no existe o fue eliminada/)).toBeVisible();

    await ana.context.close();
    await beto.context.close();
});

test("a payment one side registers counts on both, and the other records it once", async ({
    browser,
}) => {
    const ana = await aUser(browser, "http://localhost:5176", "Ana");
    const beto = await aUser(browser, "http://127.0.0.1:5176", "Beto");
    await addAccount(ana.page, "Cuenta RUT");
    await addAccount(beto.page, "Cuenta de Beto");
    await connect(ana, beto, { inviter: "Ana", invited: "Beto" }, /sin revisarlas/);

    // Ana registers what Beto owes her, which counts for him right away.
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

    // Beto pays 10.000 of it.
    await beto.page.goto("/deudas");
    await eventually(beto.page, async () => {
        await expect(beto.page.getByRole("link", { name: /Asado/ })).toBeVisible({
            timeout: 1500,
        });
    });
    await beto.page.getByRole("link", { name: /Asado/ }).click();
    await expect(beto.page.getByText(/La aceptaste|Cuenta en tu presupuesto/)).toBeVisible();
    await beto.page.getByRole("link", { name: "Registrar pago" }).click();
    await expect(beto.page.getByRole("heading", { name: /^Pagar deuda$/ })).toBeVisible();
    await beto.page.getByLabel("Monto (CLP)").fill("10000");
    await beto.page.getByRole("button", { name: "Registrar pago" }).click();
    await expect(beto.page.getByText("Queda", { exact: true }).locator("xpath=..")).toContainText(
        "$20.000",
    );

    // It counts on Ana's side, who is told it waits to be recorded, and she
    // records it in her account once, from the inbox.
    await ana.page.goto("/dashboard");
    await eventually(ana.page, async () => {
        await expect(
            ana.page.getByRole("link", { name: /^Con tus personas: .*1 pago por anotar/ }),
        ).toBeVisible({ timeout: 1500 });
    });
    await ana.page.getByRole("link", { name: /^Con tus personas: .*1 pago por anotar/ }).click();
    const toRecord = ana.page.getByRole("list", { name: "Pagos por anotar" });
    await expect(toRecord).toContainText("Beto pagó «Asado»");
    await toRecord.getByRole("button", { name: "Anotar en Cuenta RUT" }).click();
    await expect(toRecord).toHaveCount(0);

    await ana.page.goto(anaSide);
    await expect(ana.page.getByText("Queda", { exact: true }).locator("xpath=..")).toContainText(
        "$20.000",
    );
    await expect(
        ana.page.getByRole("list", { name: "Pagos registrados por la otra persona" }),
    ).toContainText("Beto pagó");
    await expect(ana.page.getByRole("link", { name: "Anotado en tu cuenta" })).toBeVisible();
    await expect(ana.page.getByText("Queda", { exact: true }).locator("xpath=..")).toContainText(
        "$20.000",
    );

    // Recording it is not told back to Beto as another payment.
    await ana.page.goto("/dashboard");
    await eventually(ana.page, async () => {
        await expect(ana.page.getByRole("link", { name: "Al día" })).toBeVisible({ timeout: 1500 });
    });
    const betoSide = beto.page.url();
    await beto.page.goto("/dashboard");
    await eventually(beto.page, async () => {
        await expect(beto.page.getByRole("link", { name: "Al día" })).toBeVisible({
            timeout: 1500,
        });
    });
    await beto.page.goto(betoSide);
    await expect(beto.page.getByText("Queda", { exact: true }).locator("xpath=..")).toContainText(
        "$20.000",
    );
    await expect(
        beto.page.getByRole("list", { name: "Pagos registrados por la otra persona" }),
    ).toHaveCount(0);

    await ana.context.close();
    await beto.context.close();
});
