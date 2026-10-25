import { expect, test } from "@playwright/test";
import { addPerson, aUser, eventually, invite } from "./people";

/**
 * RF8 and RF12b in real browsers against the local stack: two users of the
 * App, each on an origin of their own with their own replica and session.
 * One invites the other with a link, the other accepts it, the inviter is
 * told, and unlinking reaches both sides.
 */

test("a user invites another with a link, who accepts, and unlinking reaches both", async ({
    browser,
}) => {
    const ana = await aUser(browser, "http://localhost:5176", "Ana");
    const beto = await aUser(browser, "http://127.0.0.1:5176", "Beto");

    // Ana adds Beto to her circle and invites him.
    await addPerson(ana.page, "Beto");
    const token = await invite(ana.page);
    await eventually(ana.page, async () => {
        await expect(ana.page.getByText(/esperando que la acepte/)).toBeVisible({
            timeout: 1500,
        });
    });

    // Beto opens it, sees who invites him, and accepts as a new person.
    await beto.page.goto(`/conectar#${token}`);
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
    await beto.page.goto(`/conectar#${token}`);
    await expect(beto.page.getByText(/ya se usó o se canceló/)).toBeVisible();

    // Ana sees him connected and is told.
    await ana.page.goto("/dashboard");
    await eventually(ana.page, async () => {
        await expect(ana.page.getByRole("link", { name: "1 aviso de tus conexiones" })).toBeVisible(
            { timeout: 1500 },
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
            { timeout: 1500 },
        );
    });
    await ana.page.getByRole("link", { name: "1 aviso de tus conexiones" }).click();
    await expect(ana.page.getByText(/Beto se desconectó de ti/)).toBeVisible();

    await ana.context.close();
    await beto.context.close();
});
