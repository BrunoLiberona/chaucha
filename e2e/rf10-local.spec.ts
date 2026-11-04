import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * RF10 in local mode, in a real browser: a fixed saving and one that takes
 * what the month before left of its budget, resolved in order within the
 * month; executing one moves the money as a transfer between the accounts and
 * fixes what it moved, the month's summary shows the savings apart from the
 * budget, and deleting the transfer gives the occurrence back. The budget is
 * set up on Tuesday 6 October 2026 and the savings run on Friday 6 November,
 * so the months are the same every run.
 */

test.beforeEach(async ({ page }) => {
    // Noon in Santiago. Only the date is fixed; timers keep running.
    await page.clock.setFixedTime(new Date("2026-10-06T15:00:00.000Z"));
});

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
 * Runs onboarding without an account, registers a checking and a savings
 * account, and gives Salud a budget of 300.000 with 120.000 spent.
 */
async function startWithBudget(page: Page): Promise<void> {
    await page.goto("/");
    await page.getByRole("button", { name: /Usar sin cuenta/ }).click();
    await page.getByLabel("Nombre").fill("Bruno");
    await page.getByLabel(/Moneda base/).selectOption("CLP");
    await page.getByLabel(/Zona horaria/).selectOption("America/Santiago");
    await page.getByRole("button", { name: "Empezar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    for (const [name, type] of [
        ["Cuenta RUT", "SIGHT"],
        ["Cuenta de ahorro", "SAVINGS"],
    ] as const) {
        await page.goto("/cuentas/nueva");
        await page.getByLabel("Nombre").fill(name);
        await page.getByLabel("Banco o institución").fill("BancoEstado");
        await page.getByLabel("Tipo").selectOption(type);
        await page.getByRole("button", { name: "Agregar cuenta" }).click();
        await expect(page).toHaveURL(/\/cuentas$/);
    }

    await page.goto("/categorias");
    await page.getByRole("link", { name: /^Salud/ }).click();
    await page.getByLabel(/^Presupuesto de/).fill("300.000");
    await page.getByRole("button", { name: "Guardar", exact: true }).click();
    await expect(
        page
            .getByRole("list", { name: "Presupuesto por mes" })
            .getByRole("button", { pressed: true }),
    ).toContainText("$300.000");

    await page.goto("/movimientos/nueva");
    await page.getByLabel("Nombre").fill("Farmacia");
    // The account picker is the select offering the accounts; its label also
    // holds their names.
    await choose(
        page.locator("select").filter({ has: page.locator("option", { hasText: "Cuenta RUT" }) }),
        "Cuenta RUT",
    );
    await choose(page.getByLabel("Categoría"), "Salud");
    await page.getByLabel("Monto (CLP)", { exact: true }).fill("120000");
    await page.getByRole("button", { name: "Registrar transacción" }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=2026-10$/);
}

/**
 * Registers a monthly saving from the checking account into the savings one.
 */
async function save(
    page: Page,
    name: string,
    start: string,
    amount: { fixed: string } | { top: string },
): Promise<void> {
    await page.goto("/ahorros/nuevo");
    await page.getByLabel("Nombre").fill(name);
    if ("fixed" in amount) {
        await page.getByLabel("Monto (CLP)").fill(amount.fixed);
    } else {
        await page.getByLabel("Cuánto").selectOption("REMAINING_BUDGET");
        await page.getByLabel(/Tope \(CLP\)/).fill(amount.top);
    }
    await page.getByLabel("Fecha de inicio").fill(start);
    await page.getByRole("button", { name: "Registrar ahorro" }).click();
    await expect(page).toHaveURL(/\/ahorros$/);
}

test("resolves the month's savings in order, executes one as a transfer, and undoes it", async ({
    page,
}) => {
    // The longest flow of the suite: it sets up accounts, a budget and a
    // purchase before the savings, and runs alongside every other spec.
    test.slow();
    const noise: string[] = [];
    page.on("console", (message) => {
        if (message.type() === "error" || message.type() === "warning") {
            noise.push(`${message.type()}: ${message.text()}`);
        }
    });
    page.on("pageerror", (error) => noise.push(`pageerror: ${error.message}`));

    await startWithBudget(page);
    await page.clock.setFixedTime(new Date("2026-11-06T15:00:00.000Z"));

    // 100.000 fixed on the 25th, then what October left of the budget,
    // 180.000, capped at 50.000.
    await save(page, "Fondo", "25/11/2026", { fixed: "100000" });
    await save(page, "Sobrante", "28/11/2026", { top: "50000" });
    const month = page.getByRole("region", { name: "Ahorro de este mes" });
    await expect(month).toContainText("Este mes$150.000");
    await expect(page.getByRole("link", { name: /Sobrante/ })).toContainText(
        "Próximo 28/11/2026 · $50.000",
    );

    // The summary shows the savings apart, without touching what is available.
    await page.goto("/dashboard");
    const budget = page.getByRole("region", { name: "Presupuesto del mes" });
    await expect(budget).toContainText(/Disponible\s*\$300\.000/);
    const savings = page.getByRole("region", { name: "Ahorros del mes" });
    await expect(savings).toContainText(/Ahorro del mes\s*\$150\.000/);
    // No income registered, so nothing is left of it to save from.
    await expect(savings).toContainText(/Del ingreso\s*—/);

    // Executing the computed one moves what October left for it, 50.000.
    // Opened by its address: arriving through the link can reset the form
    // (the bug noted under RF4).
    await page.goto("/ahorros");
    await page.getByRole("link", { name: /Sobrante/ }).click();
    const ahorrar = page.getByRole("link", { name: "Ahorrar" }).first();
    await page.goto((await ahorrar.getAttribute("href")) ?? "");
    await expect(page.getByLabel("Monto (CLP)")).toHaveValue("50.000");
    await expect(page.getByLabel("Categoría").locator("option:checked")).toHaveText(/Ahorro/);
    await page.getByRole("button", { name: "Ahorrar" }).click();
    await expect(page).toHaveURL(/\/ahorros\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("list", { name: "Instancias del ahorro" })).toContainText(
        "28/11/2026 · $50.000Pagada (ahorrada)",
    );
    await page.goto("/cuentas");
    await expect(page.getByRole("link", { name: /Cuenta de ahorro/ })).toContainText("$50.000");

    // It counts as saved, and still leaves the budget alone.
    await page.goto("/dashboard");
    await expect(savings).toContainText("$50.000 ahorrado, $100.000 por ahorrar");
    await expect(budget).toContainText(/Disponible\s*\$300\.000/);

    // Deleting its transfer gives the occurrence back, computed again.
    await page.goto("/movimientos?mes=2026-11");
    await page
        .getByRole("link", { name: /Sobrante/ })
        .first()
        .click();
    await page.getByRole("button", { name: "Eliminar traspaso" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    // Back to the list as it was, on its month.
    await expect(page).toHaveURL(/\/movimientos\?mes=2026-11$/);
    await page.goto("/ahorros");
    await page.reload();
    await expect(page.getByRole("region", { name: "Ahorro de este mes" })).toContainText(
        "Ahorrado$0",
    );
    await expect(page.getByRole("link", { name: /Sobrante/ })).toContainText(
        "Próximo 28/11/2026 · $50.000",
    );
    expect(noise).toEqual([]);
});
