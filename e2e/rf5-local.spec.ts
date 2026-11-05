import { expect, test, type Page } from "@playwright/test";

/**
 * RF5 in local mode, in a real browser: a transfer between two accounts shows
 * as a single movement, moves both balances, is edited and deleted whole, and
 * survives deleting and purging one of its accounts, with the IndexedDB
 * replica surviving reloads in between. Every test starts on a device that
 * never ran onboarding.
 */

/**
 * Runs onboarding without an account and registers a checking account with
 * $100.000 and an empty savings one.
 */
async function startWithTwoAccounts(page: Page): Promise<void> {
    await page.goto("/");
    await page.getByRole("button", { name: /Usar sin cuenta/ }).click();
    await page.getByLabel("Nombre").fill("Bruno");
    await page.getByLabel(/Moneda base/).selectOption("CLP");
    await page.getByLabel(/Zona horaria/).selectOption("America/Santiago");
    await page.getByRole("button", { name: "Empezar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    for (const [name, initial] of [
        ["Cuenta RUT", "100000"],
        ["Cuenta de ahorro", "0"],
    ]) {
        await page.goto("/cuentas/nueva");
        await page.getByLabel("Nombre").fill(name);
        await page.getByLabel("Banco o institución").fill("BancoEstado");
        await page.getByLabel(/Saldo hoy/).fill(initial);
        await page.getByRole("button", { name: "Agregar cuenta" }).click();
        await expect(page).toHaveURL(/\/cuentas$/);
    }
}

/**
 * Registers a transfer from the RUT account to the savings one, landing back
 * on the list.
 */
async function transfer(page: Page, amount: string): Promise<void> {
    await page.goto("/movimientos");
    await page.getByRole("link", { name: "Nuevo movimiento" }).click();
    await page.getByText("Traspaso entre cuentas", { exact: true }).click();
    await expect(page.getByLabel("Desde")).toHaveValue(/.+/);
    await page.getByLabel("Nombre").fill("Al ahorro");
    await page.getByLabel("Monto (CLP)").fill(amount);
    await page.getByRole("button", { name: "Registrar traspaso" }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=\d{4}-\d{2}$/);
}

/**
 * Checks the balance the accounts list shows for each account.
 */
async function expectBalances(page: Page, rut: string, savings: string): Promise<void> {
    await page.goto("/cuentas");
    await expect(page.getByRole("link", { name: /^Cuenta RUT/ })).toContainText(rut);
    await expect(page.getByRole("link", { name: /^Cuenta de ahorro/ })).toContainText(savings);
}

test("registers a transfer that shows as one movement and moves both balances", async ({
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

    await startWithTwoAccounts(page);
    await transfer(page, "30000");

    const rows = page.getByRole("link", { name: /Al ahorro/ });
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText("Cuenta RUT → Cuenta de ahorro");
    await expect(rows).toContainText("$30.000");
    await expect(rows).not.toContainText("-$30.000");

    await page.reload();
    await expect(page.getByRole("link", { name: /Al ahorro/ })).toHaveCount(1);

    await expectBalances(page, "$70.000", "$30.000");
    expect(noise).toEqual([]);
});

test("edits and deletes a transfer whole, giving the money back", async ({ page }) => {
    await startWithTwoAccounts(page);
    await transfer(page, "30000");

    await page.getByRole("link", { name: /Al ahorro/ }).click();
    await expect(page.getByRole("heading", { name: "Editar traspaso" })).toBeVisible();
    await expect(page.getByLabel("Monto (CLP)")).toHaveValue("30.000");
    await page.getByLabel("Monto (CLP)").fill("45000");
    await page.getByRole("button", { name: "Guardar cambios" }).click();
    await expect(page).toHaveURL(/\/movimientos\?mes=\d{4}-\d{2}$/);
    await expectBalances(page, "$55.000", "$45.000");

    await page.goto("/movimientos");
    await page.getByRole("link", { name: /Al ahorro/ }).click();
    await page.getByRole("button", { name: "Eliminar traspaso" }).click();
    await expect(page.getByText(/No se puede deshacer/)).toBeVisible();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    await expect(page).toHaveURL(/\/movimientos$/);
    await expect(page.getByText("Todavía no registras transacciones.")).toBeVisible();

    await expectBalances(page, "$100.000", "$0");
});

test("survives deleting and purging one of its accounts", async ({ page }) => {
    await startWithTwoAccounts(page);
    await transfer(page, "30000");

    // Deleting the savings account: the transfer keeps its name.
    await page.goto("/cuentas");
    await page.getByRole("link", { name: /^Cuenta de ahorro/ }).click();
    await page.getByRole("button", { name: "Eliminar cuenta" }).click();
    await page.getByRole("button", { name: "Eliminar", exact: true }).click();
    // Back on the list means the deletion was stored; leaving earlier cuts the write.
    await expect(page).toHaveURL(/\/cuentas$/);
    await page.goto("/movimientos");
    await expect(page.getByRole("link", { name: /Al ahorro/ })).toContainText(
        "Cuenta RUT → Cuenta de ahorro (eliminada)",
    );

    // Purging it: the transfer stays, without that account.
    await page.goto("/cuentas");
    const deleted = page.locator("section").filter({ hasText: "Eliminadas" });
    await deleted.getByRole("button", { name: "Purgar" }).click();
    await deleted.getByRole("button", { name: "Purgar definitivamente" }).click();
    await expect(page.getByRole("heading", { name: "Eliminadas" })).toHaveCount(0);

    await page.goto("/movimientos");
    const row = page.getByRole("link", { name: /Al ahorro/ });
    await expect(row).toContainText("Cuenta RUT → Sin cuenta");
    await page.reload();
    await row.click();
    await expect(page.getByLabel("Hacia")).toHaveValue("");
    await page.goto("/cuentas");
    await expect(page.getByRole("link", { name: /^Cuenta RUT/ })).toContainText("$70.000");
});
