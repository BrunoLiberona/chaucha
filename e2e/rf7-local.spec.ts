import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * RF7 in local mode, in a real browser: a recurrence projects its
 * occurrences, which fill what the month has committed and the income it
 * expects; paying one turns it into a transaction and skipping one leaves the
 * rest alone. Deleting its account pauses it until it gets another. The clock
 * is fixed on Tuesday 6 October 2026, so the calendar is the same every run.
 */

test.beforeEach(async ({ page }) => {
    // Noon in Santiago. Only the date is fixed; timers keep running.
    await page.clock.setFixedTime(new Date("2026-10-06T15:00:00.000Z"));
});

/**
 * Runs onboarding without an account and registers a checking account with
 * $2.000.000.
 */
async function startWithAccount(page: Page): Promise<void> {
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
    await page.getByLabel(/Saldo hoy/).fill("2000000");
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
 * Registers a monthly recurrence from a day, landing back on the list.
 */
async function recurring(
    page: Page,
    name: string,
    category: string,
    amount: string,
    startDate: string,
    repetitions: string | null,
): Promise<void> {
    await page.goto("/recurrentes/nueva");
    await page.getByLabel("Nombre").fill(name);
    await choose(page.getByLabel("Categoría"), category);
    await page.getByLabel(/Monto predeterminado/).fill(amount);
    await page.getByLabel("Fecha de inicio").fill(startDate);
    if (repetitions !== null) {
        await page.getByText("Tras N veces").click();
        await page.getByLabel(/Número de repeticiones/).fill(repetitions);
    }
    await page.getByRole("button", { name: "Registrar pago recurrente" }).click();
    await expect(page).toHaveURL(/\/recurrentes\/todas$/);
}

test("projects a recurrence into the month, pays one occurrence and skips another", async ({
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

    await startWithAccount(page);
    await recurring(page, "Arriendo", "Casa › Arriendo/Dividendo", "450000", "05/10/2026", "3");
    await recurring(page, "Sueldo", "Sueldo", "1500000", "30/10/2026", null);

    // The rent is overdue since yesterday, and next due in November.
    const rent = page.getByRole("listitem").filter({ hasText: "Arriendo" });
    await expect(rent).toContainText("Mensual · desde el 05/10/2026 · 3 veces");
    await expect(rent).toContainText("próximo el 05/11/2026");
    await expect(rent).toContainText("1 atrasado");

    // The month commits the rent and expects the salary.
    await page.goto("/dashboard");
    const summary = page.getByRole("region", { name: "Presupuesto del mes" });
    await expect(summary).toContainText(/Comprometido\s*\$450\.000/);
    await expect(summary).toContainText(/Ingreso esperado\s*\$1\.500\.000/);
    await expect(summary).toContainText(/Queda del ingreso\s*\$1\.050\.000/);
    await expect(page.getByRole("link", { name: "$450.000 comprometido" })).toBeVisible();

    // Paying October's rent, for a bit more than projected.
    await page.getByRole("link", { name: "Ver lo pendiente del mes" }).click();
    const october = page.getByRole("listitem").filter({ hasText: "05/10/2026" });
    await expect(october).toContainText("Atrasado");
    await october.getByRole("link", { name: "Pagar" }).click();
    await expect(page.getByLabel("Nombre")).toHaveValue("Arriendo");
    await expect(page.getByLabel("Fecha")).toHaveValue("05/10/2026");
    await page.getByLabel("Monto (CLP)").fill("452000");
    await page.getByRole("button", { name: "Registrar pago" }).click();
    // Back to the month's pending ones, as the summary's link opened them.
    await expect(page).toHaveURL(/\/recurrentes\?desde=2026-10-01&hasta=2026-10-31$/);
    await expect(page.getByRole("listitem").filter({ hasText: "05/10/2026" })).toHaveCount(0);

    // Skipping November's leaves December's as it was. Later months are folded.
    await page.goto("/recurrentes?mes=todos");
    await page.getByText(/^Próximos meses/).click();
    const november = page.getByRole("listitem").filter({ hasText: "05/11/2026" });
    await november.getByRole("button", { name: "Omitir" }).click();
    await expect(november).toHaveCount(0);
    await expect(page.getByRole("listitem").filter({ hasText: "05/12/2026" })).toContainText(
        "Pendiente",
    );

    // Both survive a reload, with the payment counted as spent.
    await page.goto("/recurrentes?estado=todas&mes=todos");
    await page.reload();
    await expect(page.getByRole("listitem").filter({ hasText: "05/10/2026" })).toContainText(
        "Pagado",
    );
    await page.getByText(/^Próximos meses/).click();
    await expect(page.getByRole("listitem").filter({ hasText: "05/11/2026" })).toContainText(
        "Omitido",
    );
    await page.goto("/dashboard");
    await expect(summary).toContainText(/Gastado\s*\$452\.000/);
    await expect(summary).toContainText(/Comprometido\s*\$0/);
    expect(noise).toEqual([]);
});

test("pauses a recurrence whose account is deleted, until it gets another", async ({ page }) => {
    await startWithAccount(page);
    await recurring(page, "Isapre", "Salud", "80000", "28/10/2026", null);

    // Deleting the account pauses it, and its future occurrences stop counting.
    await page.goto("/cuentas");
    await page.getByRole("link", { name: /Cuenta RUT/ }).click();
    await page.getByRole("button", { name: "Eliminar cuenta" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(page).toHaveURL(/\/cuentas$/);

    await page.goto("/recurrentes/todas");
    const isapre = page.getByRole("listitem").filter({ hasText: "Isapre" });
    await expect(isapre).toContainText("Pausado");
    await isapre.getByRole("button", { name: "Reanudar" }).click();
    await expect(isapre).toContainText("Elige una cuenta activa antes de reanudarla");

    await page.goto("/dashboard");
    await expect(page.getByRole("region", { name: "Presupuesto del mes" })).toContainText(
        /Comprometido\s*\$0/,
    );

    // With another account it resumes, projecting again.
    await page.goto("/cuentas/nueva");
    await page.getByLabel("Nombre").fill("Cuenta corriente");
    await page.getByLabel("Banco o institución").fill("Santander");
    await page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(page).toHaveURL(/\/cuentas$/);

    await page.goto("/recurrentes/todas");
    await page.getByRole("link", { name: /Isapre/ }).click();
    await choose(page.getByLabel("Cuenta predeterminada"), "Cuenta corriente");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page).toHaveURL(/\/recurrentes\/todas$/);
    await isapre.getByRole("button", { name: "Reanudar" }).click();
    await expect(isapre).toContainText("próximo el 28/10/2026");

    await page.goto("/dashboard");
    await expect(page.getByRole("region", { name: "Presupuesto del mes" })).toContainText(
        /Comprometido\s*\$80\.000/,
    );
});
