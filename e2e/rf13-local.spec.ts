import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * RF13 in local mode and a real browser: a purchase in installments takes the
 * card's credit from day one, each cuota waits in its statement to be
 * confirmed, the values still unknown are asked before paying the first
 * statement with one, paying it frees what the cuota paid off of the
 * purchase, a purchase already being billed keeps the credit the card was
 * registered with, and deleting it gives the credit back. The clock is fixed
 * on Saturday 10 October 2026, with October's statement open.
 */

test.beforeEach(async ({ page }) => {
    // Noon in Santiago. Only the date is fixed; timers keep running.
    await page.clock.setFixedTime(new Date("2026-10-10T15:00:00.000Z"));
});

/**
 * Runs onboarding without an account, and registers a sight account with
 * $500.000 and a Visa of $1.000.000 closing on the 22nd, paid on the 5th from
 * it, with what the bank shows available today.
 */
async function startWithCard(page: Page, available: string): Promise<void> {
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
    await page.getByLabel("Tipo").selectOption("SIGHT");
    await page.getByLabel(/Saldo hoy/).fill("500.000");
    await page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(page).toHaveURL(/\/cuentas$/);

    await page.goto("/cuentas/nueva");
    await page.getByLabel("Nombre").fill("Visa");
    await page.getByLabel("Banco o institución").fill("Banco de Chile");
    await page.getByLabel("Tipo").selectOption("CREDIT_CARD");
    await page.getByLabel("Cupo", { exact: true }).fill("1.000.000");
    await page.getByLabel(/Disponible hoy/).fill(available);
    await page.getByLabel("Día de facturación").fill("22");
    await page.getByLabel("Día de pago").fill("5");
    await page.getByLabel(/Cuenta de pago/).selectOption({ label: "Cuenta RUT" });
    await expect(page.getByLabel(/Compras en cuotas/)).toHaveValue("GRADUAL");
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
 * Opens the Visa's statement of October, from the accounts list.
 */
async function openOctober(page: Page): Promise<void> {
    await page.goto("/cuentas");
    await page.getByRole("link", { name: /Facturación abierta|Por pagar/ }).click();
    await page.getByRole("link", { name: /23\/09\/2026 al 22\/10\/2026/ }).click();
}

test("holds the purchase, confirms a cuota in its statement and frees what it paid off", async ({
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

    await startWithCard(page, "1.000.000");

    // A televisor of $300.000 in 3 cuotas, the first in October's statement,
    // their value not known yet.
    await page.goto("/cuotas");
    await expect(page.getByText(/es la facturación, no la cuota/)).toBeVisible();
    await page.getByRole("link", { name: "Nueva compra" }).click();
    await page.getByLabel("Nombre").fill("Televisor");
    await choose(page.getByLabel("Categoría"), "Tecnología");
    await page.getByLabel(/Monto de la compra/).fill("300.000");
    await page.getByLabel("Número de cuotas").fill("3");
    await choose(page.getByLabel("Primera cuota se cobra en"), "22/10/2026");
    await page.getByRole("button", { name: "Registrar compra" }).click();
    await expect(page).toHaveURL(/\/cuotas$/);
    const row = page.getByRole("link", { name: /Televisor/ });
    await expect(row).toContainText("falta $300.000 (estimado)");
    await expect(row).toContainText("$300.000del cupo");

    // The whole purchase is held from day one, nothing billed yet.
    await page.goto("/cuentas");
    const visa = page.getByRole("link", { name: /^Visa/ });
    await expect(visa).toContainText("$700.000");

    // October's statement shows the cuota the bank bills, to confirm. The
    // bank charged $110.000, interest included.
    await openOctober(page);
    const cuotas = page.locator("section").filter({ hasText: "Cuotas por confirmar" });
    await expect(cuotas).toContainText("Televisorcuota 1 de 3");
    await expect(cuotas).toContainText("$100.000estimado");
    await cuotas.getByRole("link", { name: "Confirmar" }).click();
    await expect(page.getByRole("heading", { name: "Confirmar cuota" })).toBeVisible();
    await expect(page.getByLabel("Nombre")).toHaveValue("Televisor, cuota 1 de 3");
    // Dated when October is paid, so it weighs on November (decision 109).
    await expect(page.getByRole("textbox", { name: /^Fecha/ })).toHaveValue("05/11/2026");
    await page.getByLabel("Monto (CLP)").fill("110.000");
    await page.getByRole("button", { name: "Registrar pago" }).click();
    // Back to the statement it was confirmed from.
    await expect(page).toHaveURL(/\/facturaciones\/.+$/);
    await page.goto("/cuotas");
    await page.getByRole("link", { name: /Televisor/ }).click();
    await expect(page).toHaveURL(/\/cuotas\/.+$/);
    await expect(page.getByRole("main").getByRole("listitem").first()).toContainText("Confirmada");

    // Paying October asks first for what the other cuotas are worth.
    await openOctober(page);
    await page.getByRole("link", { name: "Pagar" }).click();
    await expect(page.getByText("Valores de las cuotas de Televisor")).toBeVisible();
    await expect(page.getByRole("button", { name: "Pagar" })).toHaveCount(0);
    await page.getByLabel("Cuota 2").fill("110.000");
    await page.getByLabel("Cuota 3").fill("110.000");
    await page.getByRole("button", { name: "Guardar valores" }).click();
    await expect(page.getByLabel("Monto (CLP)")).toHaveValue("110.000");
    await page.getByRole("button", { name: "Pagar" }).click();
    await expect(page).toHaveURL(/\/facturaciones\/.+$/);

    // Paid before October closes, the bank has not billed the cuota yet: the
    // purchase still holds all it owes, and the payment is credit (decision
    // 131).
    await page.goto("/cuentas");
    await expect(visa).toContainText("$810.000");

    // Once October closes, the card frees what the cuota paid off of the
    // purchase, not its value: $95.236 of the $110.000, the rest being
    // interest.
    await page.clock.setFixedTime(new Date("2026-10-23T15:00:00.000Z"));
    await page.goto("/cuentas");
    await expect(visa).toContainText("$795.236");
    await page.goto("/cuotas");
    await expect(row).toContainText("1 de 3 cuotas cobradas");
    await expect(row).toContainText("$204.764del cupo");

    // Deleting it gives the credit back; the confirmed cuota stays.
    await row.click();
    await page.getByRole("button", { name: "Eliminar compra" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(page).toHaveURL(/\/cuotas$/);
    await expect(page.getByText("Todavía no registras ninguna compra en cuotas.")).toBeVisible();
    await page.goto("/cuentas");
    await expect(visa).toContainText("$1.000.000");
    await page.goto("/movimientos?mes=2026-11");
    await expect(page.getByRole("link", { name: /Televisor, cuota 1 de 3/ })).toBeVisible();

    expect(noise).toEqual([]);
});

test("registers a purchase already being billed, keeping the credit the card was registered with", async ({
    page,
}) => {
    // The bank shows $100.000 available: a refrigerator of $1.200.000 in 12
    // cuotas of $100.000 from July holds $900.000, three cuotas being billed.
    await startWithCard(page, "100.000");

    await page.goto("/cuotas/nueva");
    await page.getByLabel("Nombre").fill("Refrigerador");
    await choose(page.getByLabel("Categoría"), "Tecnología");
    await page.getByLabel(/Fecha de compra/).fill("20/06/2026");
    await page.getByLabel(/Monto de la compra/).fill("1.200.000");
    await page.getByLabel("Número de cuotas").fill("12");
    await page.getByLabel(/Cuotas ya cobradas/).fill("3");
    await expect(page.getByLabel("Cuota 4 se cobra en")).toHaveValue("2026-10");
    await page.getByLabel(/Valor de la cuota/).fill("100.000");
    await expect(page.getByLabel(/Ya estaba descontada del disponible/)).not.toBeChecked();
    await page.getByLabel(/Ya estaba descontada del disponible/).check();
    await page.getByRole("button", { name: "Registrar compra" }).click();
    await expect(page).toHaveURL(/\/cuotas$/);

    const row = page.getByRole("link", { name: /Refrigerador/ });
    await expect(row).toContainText("3 de 12 cuotas cobradas");
    await expect(row).toContainText("$900.000del cupo");

    // What the card has available did not move, and it owes nothing from
    // before: what the bank had taken was the purchase.
    await page.goto("/cuentas");
    await expect(page.getByRole("link", { name: /^Visa/ })).toContainText("$100.000");

    // October bills the fourth cuota, and it counts in the month's budget.
    await openOctober(page);
    const cuotas = page.locator("section").filter({ hasText: "Cuotas por confirmar" });
    await expect(cuotas).toContainText("Refrigeradorcuota 4 de 12");

    // Its cuotas are listed one by one, the first three billed before.
    await page.goto("/cuotas");
    await row.click();
    const list = page.getByRole("main").getByRole("listitem");
    await expect(list.nth(0)).toContainText("Cobrada antes de registrarla");
    await expect(list.nth(3)).toContainText("Por confirmar");
    await expect(list.nth(4)).toContainText("Por cobrar");
});

test("a purchase split with someone shows on their page what each cuota will owe them", async ({
    page,
}) => {
    await startWithCard(page, "1.000.000");
    await page.goto("/personas");
    await page.getByRole("button", { name: "Nueva persona" }).click();
    await page.getByLabel("Nombre de la persona").fill("Ana");
    await page.getByRole("button", { name: "Agregar persona" }).click();
    await expect(page.getByRole("link", { name: "Ana" })).toBeVisible();

    // A televisor in 3 cuotas from October, half for Ana, its value not known yet.
    await page.goto("/cuotas/nueva");
    await page.getByLabel("Nombre").fill("Televisor");
    await choose(page.getByLabel("Categoría"), "Tecnología");
    await page.getByLabel(/Monto de la compra/).fill("300.000");
    await page.getByLabel("Número de cuotas").fill("3");
    await choose(page.getByLabel("Primera cuota se cobra en"), "22/10/2026");
    await page.getByRole("button", { name: "Repartir con alguien" }).click();
    const part = page.getByRole("group", { name: "Parte 1" });
    await choose(part.getByLabel("Persona"), "Ana");
    await part.getByLabel("Porcentaje", { exact: true }).fill("50");
    await page.getByRole("button", { name: "Registrar compra" }).click();
    await expect(page).toHaveURL(/\/cuotas$/);

    // Her page lists each cuota by the day it is paid, at its estimate
    // (decision 137), and the circle adds them up.
    await page.goto("/personas");
    await expect(page.getByRole("link", { name: /Ana/ })).toContainText("Te deberá $150.000");
    await page.getByRole("link", { name: /Ana/ }).click();
    const list = page.getByRole("list", { name: "Instancias compartidas" });
    await expect(list.getByRole("listitem")).toHaveText([
        /Televisor, cuota 1 de 3\$50\.000estimado/,
        /Televisor, cuota 2 de 3\$50\.000estimado/,
        /Televisor, cuota 3 de 3\$50\.000estimado/,
    ]);

    // Confirmed at $110.000, the first cuota leaves the projection: what she
    // owes for it is now a debt.
    await openOctober(page);
    await page
        .locator("section")
        .filter({ hasText: "Cuotas por confirmar" })
        .getByRole("link", { name: "Confirmar" })
        .click();
    await page.getByLabel("Monto (CLP)").fill("110.000");
    await page.getByRole("button", { name: "Registrar pago" }).click();
    // Back to the statement it was confirmed from.
    await expect(page).toHaveURL(/\/facturaciones\/.+$/);
    await page.goto("/personas");
    await page.getByRole("link", { name: /Ana/ }).click();
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list).not.toContainText("cuota 1 de 3");
    await expect(page.getByText(/En total/)).toContainText("$100.000");
});
