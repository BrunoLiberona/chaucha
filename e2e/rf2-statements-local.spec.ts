import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * RF2, RF5 and RF6 for credit card statements, in local mode and a real
 * browser: a card's periods appear from its closing day, a purchase on the
 * closing day belongs to the period it closes and can be moved to the next,
 * paying is a transfer from the card's paying account, the bank's shifted
 * closing is fixed by hand, purging the card takes its statements while its
 * purchases stay, and a purchase in installments holds the card's credit from
 * day one. The clock is fixed on Saturday 10 October 2026.
 */

test.beforeEach(async ({ page }) => {
    // Noon in Santiago. Only the date is fixed; timers keep running.
    await page.clock.setFixedTime(new Date("2026-10-10T15:00:00.000Z"));
});

/**
 * Runs onboarding without an account, and registers a sight account with
 * $500.000 and a Visa closing on the 22nd, paid on the 5th from it.
 */
async function startWithCard(page: Page): Promise<void> {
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
    await page.getByRole("button", { name: "Crear cuenta" }).click();
    await expect(page).toHaveURL(/\/cuentas$/);

    await page.goto("/cuentas/nueva");
    await page.getByLabel("Nombre").fill("Visa");
    await page.getByLabel("Banco o institución").fill("Banco de Chile");
    await page.getByLabel("Tipo").selectOption("CREDIT_CARD");
    await page.getByLabel("Cupo", { exact: true }).fill("1.000.000");
    await page.getByLabel(/Disponible hoy/).fill("1.000.000");
    await page.getByLabel("Día de facturación").fill("22");
    await page.getByLabel("Día de pago").fill("5");
    await page.getByLabel(/Cuenta de pago/).selectOption({ label: "Cuenta RUT" });
    await page.getByRole("button", { name: "Crear cuenta" }).click();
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
 * Registers a purchase on the Visa on a day, optionally moved to the
 * statement whose period is given as the picker shows it.
 */
async function purchase(
    page: Page,
    name: string,
    day: string,
    amount: string,
    statement: string | null = null,
): Promise<void> {
    await page.goto("/movimientos/nueva");
    await page.getByLabel("Nombre").fill(name);
    await page.getByRole("textbox", { name: /^Fecha/ }).fill(day);
    await page.getByRole("combobox", { name: /^Cuenta/ }).selectOption({ label: "Visa" });
    if (statement !== null) await choose(page.getByLabel(/Facturación/), statement);
    await choose(page.getByLabel("Categoría"), "Ropa");
    await page.getByLabel("Monto (CLP)").fill(amount);
    await page.getByRole("button", { name: "Registrar transacción" }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=\d{4}-\d{2}$/);
}

/**
 * A figure of the statement on screen, by its label.
 */
function figure(page: Page, label: string): Locator {
    return page.locator("dl > div").filter({ hasText: label });
}

test("bills each period, moves a purchase, pays part and fixes a shifted closing", async ({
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

    await startWithCard(page);

    // A purchase from September makes the card's periods start there. The
    // closing day belongs to the period it closes, unless moved by hand.
    await purchase(page, "Zapatos", "01/09/2026", "80.000");
    await purchase(page, "Libro", "22/09/2026", "20.000");
    await purchase(page, "Polera", "22/09/2026", "10.000", "23/09/2026 al 22/10/2026");

    // The accounts list says what the card owes next, and leads to it.
    await page.goto("/cuentas");
    const line = page.getByRole("link", { name: /Por pagar/ });
    await expect(line).toHaveText("Por pagar $100.000, vence el 05/10/2026 ›");
    await line.click();
    await expect(page.getByRole("link", { name: /al/ })).toHaveCount(2);
    await page.getByRole("link", { name: /23\/08\/2026 al 22\/09\/2026/ }).click();

    await expect(figure(page, "Facturado")).toContainText("$100.000");
    const movements = page.locator("section").filter({ hasText: "Ver en movimientos" });
    await expect(movements).toContainText("Zapatos");
    await expect(movements).toContainText("Libro");
    await expect(movements).not.toContainText("Polera");

    // Paying part of it, from the card's paying account.
    await page.getByRole("link", { name: "Pagar" }).click();
    await expect(page.getByLabel("Desde")).toHaveValue(/.+/);
    await expect(page.getByLabel("Monto (CLP)")).toHaveValue("100.000");
    await page.getByLabel("Monto (CLP)").fill("60.000");
    await page.getByRole("button", { name: "Pagar" }).click();
    await expect(page).toHaveURL(/\/facturaciones\/.+$/);
    await expect(figure(page, "Pagado")).toContainText("$60.000");
    await expect(figure(page, "Falta pagar")).toContainText("$40.000");
    await expect(page.getByText("Pagada en parte")).toBeVisible();

    // The bank closed a day early: the Libro moves to the next period.
    await page.getByLabel("Cierre").fill("21/09/2026");
    await page.getByRole("button", { name: "Guardar fechas" }).click();
    await expect(page.getByText("Fechas guardadas.")).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "23/08/2026 al 21/09/2026" })).toBeVisible();
    await expect(figure(page, "Facturado")).toContainText("$80.000");
    await expect(figure(page, "Falta pagar")).toContainText("$20.000");

    // The shortcut to the movements list shows exactly the statement's.
    await page.getByRole("link", { name: "Ver en movimientos" }).click();
    await expect(
        page.getByText(/Facturación del 23\/08\/2026 al 21\/09\/2026 de Visa/),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: /Zapatos/ })).toBeVisible();
    await expect(page.getByRole("link", { name: /Libro/ })).toHaveCount(0);

    // The payment is a transfer, outside every budget, as any other.
    await page.goto("/movimientos?mes=2026-10");
    await expect(page.getByRole("link", { name: /Pago Visa/ })).toBeVisible();

    expect(noise).toEqual([]);
});

test("purging the card takes its statements, and its purchases stay without it", async ({
    page,
}) => {
    await startWithCard(page);
    await purchase(page, "Zapatos", "01/09/2026", "80.000");
    await page.goto("/cuentas");
    await page.getByRole("link", { name: /Por pagar/ }).click();
    await expect(page.getByRole("link", { name: /al/ })).toHaveCount(2);

    // Deleted, its statements are only hidden: restoring brings them back.
    await page.goto("/cuentas");
    await page.getByRole("link", { name: /^Visa/ }).click();
    await page.getByRole("button", { name: "Eliminar cuenta" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    const deleted = page.locator("section").filter({ hasText: "Eliminadas" });
    await deleted.getByRole("button", { name: "Restaurar" }).click();
    await expect(page.getByRole("link", { name: /Por pagar \$80\.000/ })).toBeVisible();

    // Purged, they go for good.
    await page.getByRole("link", { name: /^Visa/ }).click();
    await page.getByRole("button", { name: "Eliminar cuenta" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await deleted.getByRole("button", { name: "Purgar" }).click();
    await expect(deleted).toContainText("Sus facturaciones se borran.");
    await deleted.getByRole("button", { name: "Purgar definitivamente" }).click();
    await expect(page.getByRole("heading", { name: "Eliminadas" })).toHaveCount(0);

    await page.goto("/movimientos?mes=2026-09");
    await expect(page.getByRole("link", { name: /Zapatos/ })).toContainText("Sin cuenta");
});

test("a purchase in installments holds the card's credit, and its cuota waits in its statement", async ({
    page,
}) => {
    await startWithCard(page);

    // Twelve cuotas of $50.000 from 15 September: the first is already due.
    await page.goto("/recurrentes/nueva");
    await page.getByLabel("Nombre").fill("Televisor");
    await choose(page.getByLabel("Categoría"), "Compra a Cuotas");
    await page.getByLabel("Cuenta predeterminada").selectOption({ label: "Visa" });
    await page.getByLabel(/Monto predeterminado/).fill("50000");
    await page.getByLabel("Fecha de inicio").fill("15/09/2026");
    await page.getByLabel(/Compra en cuotas/).check();
    await page.getByLabel(/Número de repeticiones/).fill("12");
    await page.getByRole("button", { name: "Registrar recurrencia" }).click();
    await expect(page).toHaveURL(/\/recurrentes\/todas$/);

    // The whole purchase is held, though nothing was charged yet.
    await page.goto("/cuentas");
    const visa = page.getByRole("link", { name: /^Visa/ });
    await expect(visa).toContainText("$400.000");
    await expect(visa).toContainText("deuda total $600.000");

    // September's statement shows the cuota the bank billed, to confirm.
    await page.goto("/cuentas");
    await page.getByRole("link", { name: /Facturación abierta|Facturaciones/ }).click();
    await page.getByRole("link", { name: /23\/08\/2026 al 22\/09\/2026/ }).click();
    const cuotas = page.locator("section").filter({ hasText: "Cuotas por confirmar" });
    await expect(cuotas).toContainText("Televisor");
    await expect(cuotas).toContainText("15/09/2026");
    await cuotas.getByRole("link", { name: "Confirmar" }).click();
    await page.getByRole("button", { name: "Registrar pago" }).click();
    await expect(page).toHaveURL(/\/recurrentes/);

    // Confirmed, it moves from held to owed: the credit stays the same.
    await page.goto("/cuentas");
    await expect(visa).toContainText("$400.000");
    await expect(visa).toContainText("deuda total $600.000");
    await page.getByRole("link", { name: /Por pagar \$50\.000/ }).click();
    await page.getByRole("link", { name: /23\/08\/2026 al 22\/09\/2026/ }).click();
    await expect(page.locator("section").filter({ hasText: "Cuotas por confirmar" })).toHaveCount(
        0,
    );
});

test("a card registered by what the bank shows works out its debt, billed in its first statement", async ({
    page,
}) => {
    await startWithCard(page);

    // What the user registered: a purchase the bank already shows, one from
    // yesterday it does not show yet, a trip dated next week, and a TV in six
    // cuotas of $50.000.
    await purchase(page, "Zapatos", "01/10/2026", "80.000");
    await purchase(page, "Polera", "09/10/2026", "20.000");
    await purchase(page, "Viaje", "20/10/2026", "100.000");
    await page.goto("/recurrentes/nueva");
    await page.getByLabel("Nombre").fill("Televisor");
    await choose(page.getByLabel("Categoría"), "Compra a Cuotas");
    await page.getByLabel("Cuenta predeterminada").selectOption({ label: "Visa" });
    await page.getByLabel(/Monto predeterminado/).fill("50000");
    await page.getByLabel("Fecha de inicio").fill("01/10/2026");
    await page.getByLabel(/Compra en cuotas/).check();
    await page.getByLabel(/Número de repeticiones/).fill("6");
    await page.getByRole("button", { name: "Registrar recurrencia" }).click();
    await expect(page).toHaveURL(/\/recurrentes\/todas$/);

    // The form starts from what the card has available today, the trip apart.
    await page.goto("/cuentas");
    await page.getByRole("link", { name: /^Visa/ }).click();
    await expect(page.getByLabel(/Disponible hoy/)).toHaveValue("600.000");

    // The bank shows $400.000 as of the 8th: the debt from before comes out.
    await page.getByLabel(/Disponible hoy/).fill("400.000");
    await page.getByLabel(/Según el banco al/).fill("08/10/2026");
    await expect(page.getByText(/Deuda inicial calculada/)).toHaveText(
        "Deuda inicial calculada: $220.000. Descuenta 1 movimiento hasta el 08/10/2026 y $300.000 en cuotas por cobrar. La lista mostrará $280.000, con 2 movimientos posteriores.",
    );
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page).toHaveURL(/\/cuentas$/);
    const visa = page.getByRole("link", { name: /^Visa/ });
    await expect(visa).toContainText("$280.000");

    // The debt is billed in the period the card was registered in, and paid
    // as any statement.
    await page.getByRole("link", { name: /Facturación abierta/ }).click();
    await page.getByRole("link", { name: /23\/09\/2026 al 22\/10\/2026/ }).click();
    await expect(figure(page, "Incluye la deuda inicial")).toContainText("$220.000");
    await expect(figure(page, "Facturado")).toContainText("$420.000");
    await page.getByRole("link", { name: "Pagar" }).click();
    await expect(page.getByLabel("Monto (CLP)")).toHaveValue("420.000");
    await page.getByRole("button", { name: "Pagar" }).click();
    await expect(page).toHaveURL(/\/facturaciones\/.+$/);
    await expect(figure(page, "Pagado")).toContainText("$420.000");
    await expect(figure(page, "Falta pagar")).toHaveCount(0);

    // What was typed survives a reload.
    await page.reload();
    await page.goto("/cuentas");
    await expect(visa).toContainText("$700.000");
});
