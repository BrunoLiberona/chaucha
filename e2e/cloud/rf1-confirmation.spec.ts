import { expect, test, type Browser, type Page } from "@playwright/test";
import { confirmationLink, emailsTo, signUpInCloud, waitsForTheCloud } from "./stack";

/**
 * RF1's sign-up confirmation in real browsers against the local stack, with
 * the emails read from Mailpit. An account created from onboarding locks the
 * app until its email is confirmed (decision 81); one created from local mode
 * does not; and nobody is left without a way to get the link again.
 */

const ORIGIN = "http://localhost:5176";

/**
 * A browser of its own: separate storage, as another browser on the same
 * machine, or the mail app's.
 */
async function newBrowser(browser: Browser): Promise<Page> {
    const context = await browser.newContext({ baseURL: ORIGIN });
    const page = await context.newPage();
    await waitsForTheCloud(page);
    return page;
}

/**
 * Goes through onboarding, creating an account or not.
 */
async function onboard(page: Page, account?: { email: string; password: string }): Promise<void> {
    await page.goto("/");
    await page
        .getByRole("button", { name: account ? /Crear una cuenta/ : /Usar sin cuenta/ })
        .click();
    await page.getByLabel("Nombre").fill("Bruno");
    await page.getByLabel(/Moneda base/).selectOption("CLP");
    await page.getByLabel(/Zona horaria/).selectOption("America/Santiago");
    if (account) {
        await page.getByLabel("Correo").fill(account.email);
        await page.getByLabel(/^Contraseña/).fill(account.password);
        await page.getByLabel("Repite la contraseña").fill(account.password);
    }
    await page.getByRole("button", { name: "Empezar" }).click();
}

/**
 * Lets GoTrue's interval between two emails to the same account go by: a
 * second on the local stack (`max_frequency`), a minute on the hosted one.
 * Sooner, it refuses, which the screens already say in their own words.
 */
async function letTheIntervalPass(page: Page): Promise<void> {
    await page.waitForTimeout(1_100);
}

/**
 * A fresh address and password, never seen by the stack.
 */
function newAccount(): { email: string; password: string } {
    return {
        email: `rf1-${crypto.randomUUID()}@example.test`,
        password: `Clave-${crypto.randomUUID()}`,
    };
}

test("an account created from onboarding locks the app until its link comes back", async ({
    browser,
}) => {
    const account = newAccount();
    const page = await newBrowser(browser);
    await onboard(page, account);

    // Locked, also after a reload and for any other screen.
    await expect(page).toHaveURL(/\/confirmar$/);
    await expect(page.getByText(account.email)).toBeVisible();
    await page.goto("/ajustes");
    await expect(page.getByRole("heading", { name: "Confirma tu correo" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Confirma tu correo" })).toBeVisible();

    // The link can be asked for again.
    await expect.poll(async () => (await emailsTo(account.email)).length).toBe(1);
    await letTheIntervalPass(page);
    await page.getByRole("button", { name: "Reenviar correo" }).click();
    await expect(page.getByRole("button", { name: /Reenviar en \d+ s/ })).toBeDisabled();
    await expect.poll(async () => (await emailsTo(account.email)).length).toBe(2);

    // The newest link unlocks it, with the user it started with.
    await page.goto(await confirmationLink(account.email, ORIGIN));
    await expect(page.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
    await page.goto("/ajustes");
    await expect(page.getByText(`Sesión iniciada como ${account.email}.`)).toBeVisible();
});

test("a link opened in another browser says so, and the first one gets in by signing in", async ({
    browser,
}) => {
    const account = newAccount();
    const first = await newBrowser(browser);
    await onboard(first, account);
    await expect(first).toHaveURL(/\/confirmar$/);
    await expect.poll(async () => (await emailsTo(account.email)).length).toBe(1);

    // The other browser has no user for the account, nor does the cloud yet.
    const other = await newBrowser(browser);
    await other.goto(await confirmationLink(account.email, ORIGIN));
    await expect(other.getByRole("heading", { name: "Tu cuenta quedó confirmada" })).toBeVisible();

    await first.getByRole("button", { name: "Ya lo confirmé" }).click();
    await first.getByLabel(/^Contraseña/).fill(account.password);
    await first.getByRole("button", { name: "Entrar" }).click();
    await expect(first.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();

    // Now the account has its user, and the other browser can sign in too.
    await other.getByRole("button", { name: "Entendido" }).click();
    await other.goto("/entrar");
    await other.getByLabel("Correo").fill(account.email);
    await other.getByLabel(/^Contraseña/).fill(account.password);
    await other.getByRole("button", { name: "Entrar" }).click();
    await expect(other.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
});

test("signing up from local mode keeps the app usable while it waits", async ({ browser }) => {
    const account = newAccount();
    const page = await newBrowser(browser);
    await onboard(page);
    await expect(page).toHaveURL(/\/dashboard$/);

    await page.goto("/ajustes");
    await page.getByLabel("Correo").fill(account.email);
    await page.getByLabel(/^Contraseña/).fill(account.password);
    await page.getByLabel("Repite la contraseña").fill(account.password);
    await page.getByRole("button", { name: "Crear cuenta" }).click();
    await expect(page.getByText(`Esperando la confirmación de ${account.email}.`)).toBeVisible();

    // Not locked, and still waiting after a reload.
    await page.goto("/dashboard");
    await expect(page.getByRole("heading", { name: "Hola, Bruno" })).toBeVisible();
    await page.goto("/ajustes");
    await expect(page.getByText(`Esperando la confirmación de ${account.email}.`)).toBeVisible();
    await expect.poll(async () => (await emailsTo(account.email)).length).toBe(1);
    await letTheIntervalPass(page);
    await page.getByRole("button", { name: "Reenviar correo" }).click();
    await expect.poll(async () => (await emailsTo(account.email)).length).toBe(2);
});

test("signing in with an unconfirmed email offers the link again", async ({ browser }) => {
    const account = await signUpInCloud();
    await expect.poll(async () => (await emailsTo(account.email)).length).toBe(1);
    const page = await newBrowser(browser);

    await page.goto("/entrar");
    await page.getByLabel("Correo").fill(account.email);
    await page.getByLabel(/^Contraseña/).fill(account.password);
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page.getByRole("alert")).toHaveText(/todavía no está confirmado/);

    await letTheIntervalPass(page);
    await page.getByRole("button", { name: "Reenviar correo" }).click();
    await expect.poll(async () => (await emailsTo(account.email)).length).toBe(2);
});

test("signing up again with an unconfirmed email sends the link again", async ({ browser }) => {
    const account = newAccount();
    const first = await newBrowser(browser);
    await onboard(first, account);
    await expect(first).toHaveURL(/\/confirmar$/);
    await expect.poll(async () => (await emailsTo(account.email)).length).toBe(1);

    // Another browser that knows nothing of the first sign-up.
    const other = await newBrowser(browser);
    await letTheIntervalPass(other);
    await onboard(other, account);
    await expect(other).toHaveURL(/\/confirmar$/);
    await expect.poll(async () => (await emailsTo(account.email)).length).toBe(2);
});
