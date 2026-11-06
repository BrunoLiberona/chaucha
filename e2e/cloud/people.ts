import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createAccountInCloud, waitsForTheCloud } from "./stack";

/**
 * RF12b. Two users of the App in real browsers against the local stack, each
 * on an origin of their own with their own replica and session.
 */

/** A user's device: a browser context of its own, on one origin. */
export interface Device {
    context: BrowserContext;
    page: Page;
    email: string;
    password: string;
}

/**
 * A user with a fresh account, who started without one on this device and
 * signed in, taking the replica up.
 */
export async function aUser(browser: Browser, origin: string, name: string): Promise<Device> {
    const { email, password } = await createAccountInCloud();
    const context = await browser.newContext({ baseURL: origin });
    const page = await context.newPage();
    await waitsForTheCloud(page);

    await page.goto("/");
    await page.getByRole("button", { name: /Usar sin cuenta/ }).click();
    await page.getByLabel("Nombre").fill(name);
    await page.getByLabel(/Moneda base/).selectOption("CLP");
    await page.getByLabel(/Zona horaria/).selectOption("America/Santiago");
    await page.getByRole("button", { name: "Empezar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.goto("/entrar");
    await page.getByLabel("Correo").fill(email);
    await page.getByLabel(/^Contraseña/).fill(password);
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await eventually(page, async () => {
        await expect(page.getByRole("link", { name: "Al día" })).toBeVisible({ timeout: 1500 });
    });
    return { context, page, email, password };
}

/**
 * Waits until `check` passes, giving the app the focus each time so it
 * pulls, as a user coming back to it would.
 */
export async function eventually(page: Page, check: () => Promise<void>): Promise<void> {
    await expect(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await check();
    }).toPass({ timeout: 30_000 });
}

/**
 * Adds a sight account in pesos.
 */
export async function addAccount(page: Page, name: string): Promise<void> {
    await page.goto("/cuentas/nueva");
    await page.getByLabel("Nombre").fill(name);
    await page.getByLabel("Banco o institución").fill("BancoEstado");
    await page.getByRole("button", { name: "Agregar cuenta" }).click();
    await expect(page).toHaveURL(/\/cuentas$/);
}

/**
 * Adds a person to the user's circle and opens them.
 */
export async function addPerson(page: Page, name: string): Promise<void> {
    await page.goto("/personas");
    await page.getByRole("button", { name: "Nueva persona" }).click();
    await page.getByLabel("Nombre de la persona").fill(name);
    await page.getByRole("button", { name: "Agregar persona" }).click();
    await page.getByRole("link", { name: new RegExp(name) }).click();
    await expect(page.getByRole("heading", { name: "Cuenta en la App" })).toBeVisible();
}

/**
 * Invites the person open on screen and returns the link's token.
 */
export async function invite(page: Page): Promise<string> {
    await page.getByRole("button", { name: "Invitar a la App" }).click();
    const link = await page.getByText(/\/conectar#/).textContent();
    const token = link?.split("#")[1] ?? "";
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    return token;
}

/**
 * Connects two users: the inviter adds the other by name and invites them,
 * and they accept as a new person with the permission given. Leaves both
 * pages on that person.
 */
export async function connect(
    inviter: Device,
    invited: Device,
    names: { inviter: string; invited: string },
    permission: RegExp,
): Promise<void> {
    await addPerson(inviter.page, names.invited);
    const token = await invite(inviter.page);

    await invited.page.goto(`/conectar#${token}`);
    await expect(
        invited.page.getByRole("heading", { name: `${names.inviter} te invita a conectarte` }),
    ).toBeVisible();
    const option = await invited.page
        .getByLabel(/Lo que puede hacerte/)
        .locator("option", { hasText: permission })
        .getAttribute("value");
    await invited.page.getByLabel(/Lo que puede hacerte/).selectOption(option ?? "");
    await invited.page.getByRole("button", { name: "Aceptar" }).click();
    await expect(invited.page).toHaveURL(/\/personas\/[0-9a-f-]+$/);
    await eventually(invited.page, async () => {
        await expect(invited.page.getByText(/Conectada con su cuenta de la App/)).toBeVisible({
            timeout: 1500,
        });
    });
    await eventually(inviter.page, async () => {
        await expect(inviter.page.getByText(/Conectada con su cuenta de la App/)).toBeVisible({
            timeout: 1500,
        });
    });
}
