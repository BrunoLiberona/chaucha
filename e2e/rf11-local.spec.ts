import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * RF11 in local mode, in a real browser: a purchase in dollars on a peso
 * account moves its balance by what reached it; the rate typed there is the
 * one suggested next for dollars; and a debt in dollars is paid from the peso
 * account, settled in dollars. The clock is fixed on Friday 9 October 2026,
 * so the month is the same every run.
 */

test.beforeEach(async ({ page }) => {
    // Noon in Santiago. Only the date is fixed; timers keep running.
    await page.clock.setFixedTime(new Date("2026-10-09T15:00:00.000Z"));
});

/**
 * Runs onboarding without an account, registers a peso account and adds Ana
 * to the circle.
 */
async function startWithAna(page: Page): Promise<void> {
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
    await page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(page).toHaveURL(/\/cuentas$/);

    await page.goto("/personas");
    await page.getByRole("button", { name: "Nueva persona" }).click();
    await page.getByLabel("Nombre de la persona").fill("Ana");
    await page.getByRole("button", { name: "Agregar persona" }).click();
    await expect(page.getByRole("link", { name: "Ana" })).toBeVisible();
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
 * The Cuenta RUT's row in the list of accounts.
 */
async function rutRow(page: Page): Promise<Locator> {
    await page.goto("/cuentas");
    return page.getByRole("listitem").filter({ hasText: "Cuenta RUT" });
}

/**
 * Fails the test on anything the browser complains about during the flow.
 */
function listenForNoise(page: Page): string[] {
    const noise: string[] = [];
    page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") {
            noise.push(`${message.type()}: ${message.text()}`);
        }
    });
    page.on("pageerror", (error) => noise.push(`pageerror: ${error.message}`));
    return noise;
}

test("records dollars on a peso account by what reached it, suggests that rate, and pays a dollar debt from it", async ({
    page,
}) => {
    const noise = listenForNoise(page);
    await startWithAna(page);

    // A book for USD 20, charged to the Cuenta RUT as $19.000.
    await page.goto("/movimientos/nueva");
    await page.getByLabel("Nombre").fill("Libro");
    await choose(page.getByLabel("Categoría"), "Supermercado");
    await page.getByLabel(/Moneda/).selectOption("USD");
    await page.getByLabel("Monto (USD)").fill("20");
    await expect(page.getByLabel(/Tipo de cambio/)).toHaveCount(0);
    await page.getByLabel(/Cargado a la cuenta \(CLP\)/).fill("19000");
    await page.getByRole("button", { name: "Registrar transacción" }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=2026-10$/);
    await expect(await rutRow(page)).toContainText("19.000");

    // A debt in dollars starts from the rate just used for them.
    await page.goto("/deudas/nueva");
    await page.getByLabel("Nombre").fill("Pasaje");
    await choose(page.getByLabel("Persona"), "Ana");
    await choose(page.getByLabel("Categoría"), "Salud");
    await page.getByLabel(/Moneda/).selectOption("USD");
    await expect(page.getByLabel(/Tipo de cambio/)).toHaveValue("950");
    await page.getByLabel("Monto (USD)").fill("50");
    await page.getByRole("button", { name: "Registrar deuda" }).click();
    await expect(page).toHaveURL(/\/deudas$/);
    await page.getByRole("link", { name: /^Pasaje/ }).click();
    await expect(page).toHaveURL(/\/deudas\/[0-9a-f-]{36}$/);

    // Paid from the peso account, through the link, in dollars.
    await page.getByRole("link", { name: "Registrar pago" }).click();
    // The debt page has an amount field too, and the address changes before
    // the editor shows: wait for its heading before typing.
    await expect(page.getByRole("heading", { name: /^(Pagar|Cobrar) deuda$/ })).toBeVisible();
    await expect(page.getByLabel(/Moneda/)).toHaveValue("USD");
    await expect(page.getByLabel("Monto (USD)")).toHaveValue("50");
    await page.getByLabel(/Cargado a la cuenta \(CLP\)/).fill("48000");
    await page.getByRole("button", { name: "Registrar pago" }).click();
    await expect(page.getByText(/^Pagada · del \d\d\/\d\d\/\d{4} · saldada el/)).toBeVisible();

    // The account lost what was charged both times, also after reloading.
    await page.reload();
    await expect(page.getByText(/^Pagada · del \d\d\/\d\d\/\d{4} · saldada el/)).toBeVisible();
    await expect(await rutRow(page)).toContainText("67.000");

    expect(noise).toEqual([]);
});
