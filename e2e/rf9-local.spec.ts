import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * RF9 in local mode, in a real browser: a debt the user owes commits its
 * balance and is paid in parts; part of a purchase adjudicated to someone
 * leaves the budget and collecting it does not bring it back; an overpaid
 * debt turns into its inverse; and a person with open debts is not purged
 * until they are settled, which then stay without them. The clock is fixed on
 * Tuesday 6 October 2026, so the month is the same every run.
 */

test.beforeEach(async ({ page }) => {
    // Noon in Santiago. Only the date is fixed; timers keep running.
    await page.clock.setFixedTime(new Date("2026-10-06T15:00:00.000Z"));
});

/**
 * Runs onboarding without an account, registers a checking account and adds
 * Ana to the circle.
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
 * Registers a debt the user owes Ana in Salud, and opens it from the list.
 */
async function owe(page: Page, name: string, amount: string, due: string): Promise<void> {
    await page.goto("/deudas/nueva");
    await page.getByLabel("Nombre").fill(name);
    await choose(page.getByLabel("Persona"), "Ana");
    await choose(page.getByLabel("Categoría"), "Salud");
    await page.getByLabel("Monto (CLP)").fill(amount);
    await page.getByLabel(/Fecha límite/).fill(due);
    await page.getByRole("button", { name: "Registrar deuda" }).click();
    await expect(page).toHaveURL(/\/deudas$/);
    await page.getByRole("link", { name: new RegExp(`^${name}`) }).click();
    await expect(page).toHaveURL(/\/deudas\/[0-9a-f-]{36}$/);
}

/**
 * The month's summary on the dashboard.
 */
function summary(page: Page): Locator {
    return page.getByRole("region", { name: "Presupuesto del mes" });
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

test("commits what is owed, pays it in parts, and keeps what was adjudicated out of the budget", async ({
    page,
}) => {
    const noise = listenForNoise(page);
    await startWithAna(page);

    // The dentist, owed to Ana by the 20th: committed in October.
    await owe(page, "Dentista", "20000", "20/10/2026");
    await page.goto("/dashboard");
    await expect(summary(page)).toContainText(/Comprometido\s*\$20\.000/);
    await page.getByRole("link", { name: "$20.000 en deudas por pagar" }).click();
    await expect(page.getByRole("list", { name: "Deudas" })).toContainText("Dentista");

    // A first payment of 5.000: spent now, and 15.000 left committed.
    await page.getByRole("link", { name: /Dentista/ }).click();
    await page.getByRole("link", { name: "Registrar pago" }).click();
    // The debt page has an amount field too, and the address changes before
    // the editor shows: wait for its heading before typing.
    await expect(page.getByRole("heading", { name: /^(Pagar|Cobrar) deuda$/ })).toBeVisible();
    await expect(page.getByLabel("Monto (CLP)")).toHaveValue("20.000");
    await page.getByLabel("Monto (CLP)").fill("5000");
    await page.getByRole("button", { name: "Registrar pago" }).click();
    await expect(
        page.getByText(/^Pagada en parte · del \d\d\/\d\d\/\d{4} · vence el 20\/10\/2026$/),
    ).toBeVisible();
    await expect(page.getByText("Queda", { exact: true }).locator("xpath=..")).toContainText(
        "$15.000",
    );
    await page.goto("/dashboard");
    await expect(summary(page)).toContainText(/Gastado\s*\$5\.000/);
    await expect(summary(page)).toContainText(/Comprometido\s*\$15\.000/);

    // The pharmacy, a third of it Ana's: only the user's part is spent.
    await page.goto("/movimientos/nueva");
    await page.getByLabel("Nombre").fill("Farmacia");
    await choose(page.getByLabel("Categoría"), "Salud");
    await page.getByLabel("Monto (CLP)", { exact: true }).fill("30000");
    await page.getByRole("button", { name: "Adjudicar a alguien" }).click();
    const part = page.getByRole("group", { name: "Parte 1" });
    await choose(part.getByLabel("Persona"), "Ana");
    await part.getByLabel("Monto (CLP)", { exact: true }).fill("10000");
    await expect(page.getByText(/Tu parte/)).toContainText("$20.000");
    await page.getByRole("button", { name: "Registrar transacción" }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=2026-10$/);
    await page.goto("/dashboard");
    await expect(summary(page)).toContainText(/Gastado\s*\$25\.000/);
    await expect(summary(page)).toContainText("Además pagaste $10.000 por otros");

    // Ana pays her part back: the account gets it, the budget does not change.
    await page.getByRole("link", { name: "$10.000 adjudicado a otros" }).click();
    await page.getByRole("link", { name: /Farmacia/ }).click();
    await expect(page.getByText(/Adjudicada desde/)).toContainText("octubre de 2026");
    await page.getByRole("link", { name: "Registrar cobro" }).click();
    // The debt page has an amount field too, and the address changes before
    // the editor shows: wait for its heading before typing.
    await expect(page.getByRole("heading", { name: /^(Pagar|Cobrar) deuda$/ })).toBeVisible();
    await page.getByRole("button", { name: "Registrar cobro" }).click();
    await expect(page.getByText(/^Pagada · del \d\d\/\d\d\/\d{4} · saldada el/)).toBeVisible();
    await page.goto("/dashboard");
    await expect(summary(page)).toContainText(/Gastado\s*\$25\.000/);
    await page.goto("/cuentas");
    await expect(page.getByRole("link", { name: /Cuenta RUT/ })).toContainText("$-25.000");

    // All of it survives a reload.
    await page.goto("/dashboard");
    await page.reload();
    await expect(summary(page)).toContainText(/Gastado\s*\$25\.000/);
    await expect(summary(page)).toContainText(/Comprometido\s*\$15\.000/);
    expect(noise).toEqual([]);
});

test("turns an overpayment into its inverse, and purges a person only once settled", async ({
    page,
}) => {
    const noise = listenForNoise(page);
    await startWithAna(page);

    // A lunch of 10.000 paid with 12.000: 2.000 overpaid, turned into what Ana owes.
    await owe(page, "Almuerzo", "10000", "15/10/2026");
    await page.getByRole("link", { name: "Registrar pago" }).click();
    // The debt page has an amount field too, and the address changes before
    // the editor shows: wait for its heading before typing.
    await expect(page.getByRole("heading", { name: /^(Pagar|Cobrar) deuda$/ })).toBeVisible();
    await page.getByLabel("Monto (CLP)").fill("12000");
    await page.getByRole("button", { name: "Registrar pago" }).click();
    await expect(page.getByText(/Está pagada en exceso por/)).toContainText("$2.000");
    await page.getByRole("button", { name: "Generar deuda inversa" }).click();
    await expect(page.getByRole("heading", { name: "Almuerzo (excedente)" })).toBeVisible();
    await expect(page.getByText("Te debe", { exact: true })).toBeVisible();
    await expect(page.getByText("Queda", { exact: true }).locator("xpath=..")).toContainText(
        "$2.000",
    );

    // Ana cannot be purged while she still owes that.
    await page.goto("/personas");
    await page.getByRole("link", { name: "Ana" }).click();
    await page.getByRole("button", { name: "Eliminar persona" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(page).toHaveURL(/\/personas$/);
    await page.getByRole("button", { name: "Purgar" }).click();
    await expect(page.getByText(/tiene una deuda abierta/)).toBeVisible();

    // Once it is cancelled she can, and her debts stay without her.
    await page.getByRole("link", { name: "Ver sus deudas" }).click();
    await page.getByRole("link", { name: /Almuerzo \(excedente\)/ }).click();
    await page.getByRole("button", { name: "Anular deuda" }).click();
    await page.getByRole("button", { name: "Anular", exact: true }).click();
    await expect(page.getByText("La deuda está anulada.")).toBeVisible();
    await page.goto("/personas");
    await page.getByRole("button", { name: "Purgar" }).click();
    await expect(page.getByText(/Sus 2 deudas saldadas se conservan sin persona/)).toBeVisible();
    await page.getByRole("button", { name: "Purgar" }).last().click();
    await expect(page.getByRole("heading", { name: "Eliminadas" })).toHaveCount(0);

    await page.goto("/deudas?estado=todas");
    await page.reload();
    const debts = page.getByRole("list", { name: "Deudas" });
    await expect(debts.getByRole("link")).toHaveCount(2);
    await expect(debts.getByRole("link", { name: /^Almuerzo/ }).first()).toContainText(
        "Sin persona (purgada)",
    );
    expect(noise).toEqual([]);
});
