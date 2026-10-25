import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { createAccountInCloud } from "./stack";

/**
 * RF8 and RF12b in real browsers against the local stack: two users of the
 * App, each on an origin of their own with their own replica and session.
 * One invites the other with a link, the other accepts it, the inviter is
 * told, and unlinking reaches both sides.
 */

/** A user's device: a browser context of its own, on one origin. */
interface Device {
    context: BrowserContext;
    page: Page;
}

/**
 * A user with a fresh account, who started without one on this device and
 * signed in, taking the replica up.
 */
async function aUser(browser: Browser, origin: string, name: string): Promise<Device> {
    const { email, password } = await createAccountInCloud();
    const context = await browser.newContext({ baseURL: origin });
    const page = await context.newPage();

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
    await expect(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await expect(page.getByRole("link", { name: "Al día" })).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 30_000 });
    return { context, page };
}

/**
 * Waits until `check` passes, giving the app the focus each time so it
 * pulls, as a user coming back to it would.
 */
async function eventually(page: Page, check: () => Promise<void>): Promise<void> {
    await expect(async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("focus")));
        await check();
    }).toPass({ timeout: 30_000 });
}

test("a user invites another with a link, who accepts, and unlinking reaches both", async ({
    browser,
}) => {
    const ana = await aUser(browser, "http://localhost:5176", "Ana");
    const beto = await aUser(browser, "http://127.0.0.1:5176", "Beto");

    // Ana adds Beto to her circle and invites him, letting him adjudicate
    // debts she reviews.
    await ana.page.goto("/personas");
    await ana.page.getByLabel("Nombre de la persona").fill("Beto");
    await ana.page.getByRole("button", { name: "Agregar persona" }).click();
    await ana.page.getByRole("link", { name: /Beto/ }).click();
    await expect(ana.page.getByRole("heading", { name: "Cuenta en la App" })).toBeVisible();
    await ana.page.getByRole("button", { name: "Invitar a la App" }).click();
    const link = await ana.page.getByText(/\/conectar#/).textContent();
    const token = link?.split("#")[1];
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    await eventually(ana.page, async () => {
        await expect(ana.page.getByText(/esperando que la acepte/)).toBeVisible({
            timeout: 1500,
        });
    });

    // Beto opens it, sees who invites him, and accepts as a new person.
    await beto.page.goto(`/conectar#${token ?? ""}`);
    await expect(
        beto.page.getByRole("heading", { name: "Ana te invita a conectarte" }),
    ).toBeVisible();
    await expect(beto.page.getByLabel("Nombre")).toHaveValue("Ana");
    await beto.page.getByRole("button", { name: "Aceptar" }).click();
    await expect(beto.page).toHaveURL(/\/personas\/[0-9a-f-]+$/);
    await eventually(beto.page, async () => {
        await expect(beto.page.getByText(/Conectada con su cuenta de la App/)).toBeVisible({
            timeout: 1500,
        });
    });

    const betoSide = beto.page.url();

    // The link worked once.
    await beto.page.goto(`/conectar#${token ?? ""}`);
    await expect(beto.page.getByText(/ya se usó o se canceló/)).toBeVisible();

    // Ana sees him connected and is told.
    await ana.page.goto("/dashboard");
    await eventually(ana.page, async () => {
        await expect(ana.page.getByRole("link", { name: "1 aviso de tus conexiones" })).toBeVisible(
            {
                timeout: 1500,
            },
        );
    });
    await ana.page.getByRole("link", { name: "1 aviso de tus conexiones" }).click();
    await expect(
        ana.page.getByText("Beto aceptó tu invitación: ya están conectados."),
    ).toBeVisible();
    await ana.page.getByRole("button", { name: "Entendido" }).click();
    await expect(ana.page.getByText("No tienes avisos sin leer.")).toBeVisible();

    // Beto unlinks Ana, and she is told on her side.
    await beto.page.goto(betoSide);
    await beto.page.getByRole("button", { name: "Desvincular" }).click();
    await beto.page.getByRole("button", { name: "Desvincular" }).click();
    await eventually(beto.page, async () => {
        await expect(beto.page.getByRole("button", { name: "Invitar a la App" })).toBeVisible({
            timeout: 1500,
        });
    });

    await ana.page.goto("/dashboard");
    await eventually(ana.page, async () => {
        await expect(ana.page.getByRole("link", { name: "1 aviso de tus conexiones" })).toBeVisible(
            {
                timeout: 1500,
            },
        );
    });
    await ana.page.getByRole("link", { name: "1 aviso de tus conexiones" }).click();
    await expect(ana.page.getByText(/Beto se desconectó de ti/)).toBeVisible();

    await ana.context.close();
    await beto.context.close();
});
