import { expect, test, type Locator, type Page } from "@playwright/test";

/**
 * RF8 in local mode, in a real browser: people of the circle are added with a
 * name, a recurrence is shared with them, and only the user's own part counts
 * as committed while they see what they will owe. Deleting a person keeps the
 * split in force; purging them gives the whole back to the user. The clock is
 * fixed on Tuesday 6 October 2026, so the calendar is the same every run.
 */

test.beforeEach(async ({ page }) => {
    // Noon in Santiago. Only the date is fixed; timers keep running.
    await page.clock.setFixedTime(new Date("2026-10-06T15:00:00.000Z"));
});

/**
 * Runs onboarding without an account and registers a checking account.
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
 * The month's committed figure on the summary.
 */
function committed(page: Page): Locator {
    return page.getByRole("region", { name: "Presupuesto del mes" });
}

test("shares a recurrence with the circle, committing only the user's own part", async ({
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

    // Two people, with just a name.
    await page.goto("/personas");
    await page.getByRole("button", { name: "Nueva persona" }).click();
    for (const name of ["Ana", "Beto"]) {
        await page.getByLabel("Nombre de la persona").fill(name);
        await page.getByRole("button", { name: "Agregar persona" }).click();
        await expect(page.getByRole("link", { name })).toBeVisible();
    }

    // The Isapre, half for Ana and 10.000 for Beto.
    await page.goto("/recurrentes/nueva");
    await page.getByLabel("Nombre").fill("Isapre");
    await choose(page.getByLabel("Categoría"), "Salud");
    await page.getByLabel(/Monto predeterminado/).fill("80000");
    await page.getByLabel("Fecha de inicio").fill("28/10/2026");
    await page.getByRole("button", { name: "Repartir con alguien" }).click();
    const first = page.getByRole("group", { name: "Parte 1" });
    await choose(first.getByLabel("Persona"), "Ana");
    await first.getByLabel("Porcentaje", { exact: true }).fill("50");
    await page.getByRole("button", { name: "Repartir con alguien" }).click();
    const second = page.getByRole("group", { name: "Parte 2" });
    await choose(second.getByLabel("Persona"), "Beto");
    await second.getByLabel("Cómo").selectOption("FIXED");
    await second.getByLabel("Monto (CLP)", { exact: true }).fill("10000");
    await expect(page.getByText(/Tu parte/)).toContainText("$30.000");
    await page.getByRole("button", { name: "Registrar pago recurrente" }).click();
    await expect(page).toHaveURL(/\/recurrentes\/todas$/);

    // Only the user's part is committed, and each person sees what they will owe.
    await page.goto("/dashboard");
    await expect(committed(page)).toContainText(/Comprometido\s*\$30\.000/);
    await page.goto("/recurrentes");
    await expect(page.getByRole("listitem").filter({ hasText: "28/10/2026" })).toContainText(
        "Tu parte $30.000 · Ana $40.000 · Beto $10.000",
    );
    await page.goto("/personas");
    await page.getByRole("link", { name: /Ana/ }).click();
    await expect(page.getByRole("list", { name: "Instancias compartidas" })).toContainText(
        "28/10/2026 · Isapre$40.000",
    );

    // Deleting Ana keeps her part in force.
    await page.getByRole("button", { name: "Eliminar persona" }).click();
    await expect(page.getByText(/Comparte 1 recurrencia contigo/)).toBeVisible();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(page).toHaveURL(/\/personas$/);
    await page.goto("/dashboard");
    await expect(committed(page)).toContainText(/Comprometido\s*\$30\.000/);

    // Purging her gives her part back to the user, after saying so.
    await page.goto("/personas");
    await page.getByRole("button", { name: "Purgar" }).click();
    await expect(page.getByText(/Se quita su parte de 1 recurrencia/)).toBeVisible();
    await page.getByRole("button", { name: "Purgar" }).last().click();
    await expect(page.getByRole("heading", { name: "Eliminadas" })).toHaveCount(0);
    await page.goto("/dashboard");
    await expect(committed(page)).toContainText(/Comprometido\s*\$70\.000/);

    // All of it survives a reload.
    await page.reload();
    await expect(committed(page)).toContainText(/Comprometido\s*\$70\.000/);
    expect(noise).toEqual([]);
});
