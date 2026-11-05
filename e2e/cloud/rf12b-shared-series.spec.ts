import { expect, test, type Locator } from "@playwright/test";
import { addAccount, aUser, connect, eventually } from "./people";

/**
 * RF7, RF9 and RF12b in real browsers against the local stack, the case that
 * motivated decision 119: Pauly pays Spotify and splits it half with Bruno,
 * who already kept his share as a recurrence of his own. Her split reaches
 * him month by month before she pays; he accepts it and removes his own
 * lookalike; and when she pays, the debt arrives accepted, though he reviews
 * what she adjudicates him.
 */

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

test("what another user splits with you weighs on your month before they pay it", async ({
    browser,
}) => {
    const pauly = await aUser(browser, "http://localhost:5176", "Pauly");
    const bruno = await aUser(browser, "http://127.0.0.1:5176", "Bruno");
    await addAccount(pauly.page, "Cuenta de Pauly");
    await addAccount(bruno.page, "Cuenta de Bruno");
    await connect(pauly, bruno, { inviter: "Pauly", invited: "Bruno" }, /revises/);
    const paulyOnBruno = bruno.page.url();
    const today = new Intl.DateTimeFormat("es-CL", {
        timeZone: "America/Santiago",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
    })
        .format(new Date())
        .replaceAll("-", "/");

    // Bruno already keeps his share of Spotify as his own recurrence.
    await bruno.page.goto("/recurrentes/nueva");
    await bruno.page.getByLabel("Nombre").fill("Mi Spotify");
    await choose(bruno.page.getByLabel("Categoría"), "Otros");
    await bruno.page.getByLabel(/Monto predeterminado/).fill("3000");
    await bruno.page.getByLabel("Fecha de inicio").fill(today);
    await bruno.page.getByRole("button", { name: "Registrar pago recurrente" }).click();
    await expect(bruno.page).toHaveURL(/\/recurrentes\/todas$/);

    // Pauly pays Spotify and splits it half with him.
    await pauly.page.goto("/recurrentes/nueva");
    await pauly.page.getByLabel("Nombre").fill("Spotify");
    await choose(pauly.page.getByLabel("Categoría"), "Otros");
    await pauly.page.getByLabel(/Monto predeterminado/).fill("6000");
    await pauly.page.getByLabel("Fecha de inicio").fill(today);
    await pauly.page.getByRole("button", { name: "Repartir con alguien" }).click();
    const part = pauly.page.getByRole("group", { name: "Parte 1" });
    await choose(part.getByLabel("Persona"), "Bruno");
    await part.getByLabel("Porcentaje", { exact: true }).fill("50");
    await pauly.page.getByRole("button", { name: "Registrar pago recurrente" }).click();
    await expect(pauly.page).toHaveURL(/\/recurrentes\/todas$/);

    // It reaches Bruno before she pays anything, waiting for his answer.
    await bruno.page.goto("/dashboard");
    await eventually(bruno.page, async () => {
        await expect(
            bruno.page.getByRole("link", { name: "Con tus personas: 1 por responder" }),
        ).toBeVisible({ timeout: 1500 });
    });
    await bruno.page.getByRole("link", { name: "Con tus personas: 1 por responder" }).click();
    await bruno.page
        .getByRole("list", { name: "Por responder" })
        .getByRole("link", { name: /Responder/ })
        .click();
    await expect(bruno.page).toHaveURL(paulyOnBruno);
    await expect(bruno.page.getByRole("heading", { name: "Te comparte «Spotify»" })).toBeVisible();
    await expect(bruno.page.getByRole("list", { name: "Tus partes" })).toContainText(today);
    await expect(bruno.page.getByRole("list", { name: "Tus partes" })).toContainText("$3.000");

    // His own recurrence looks like it: he accepts hers and removes his.
    await expect(bruno.page.getByText(/tu recurrencia «Mi Spotify»/)).toBeVisible();
    await bruno.page.getByRole("button", { name: "Aceptar" }).click();
    await expect(bruno.page.getByText(/La aceptaste/)).toBeVisible();
    await bruno.page.getByRole("button", { name: "Quitar mi recurrencia" }).click();
    await expect(bruno.page.getByText(/Quitaste «Mi Spotify»/)).toBeVisible();
    await bruno.page.goto("/dashboard");
    await expect(bruno.page.getByRole("link", { name: "$3.000 que te comparten" })).toBeVisible();

    // Pauly pays this month's: the debt reaches Bruno accepted, in its month.
    await pauly.page.goto("/recurrentes");
    await pauly.page
        .getByRole("listitem")
        .filter({ hasText: today })
        .getByRole("link", { name: "Pagar" })
        .click();
    await expect(pauly.page.getByLabel("Nombre")).toHaveValue("Spotify");
    await pauly.page.getByRole("button", { name: "Registrar pago" }).click();
    await expect(pauly.page).not.toHaveURL(/\/movimientos\/nueva/);

    await bruno.page.goto("/deudas");
    await eventually(bruno.page, async () => {
        await expect(bruno.page.getByRole("link", { name: /Spotify/ })).toBeVisible({
            timeout: 1500,
        });
    });
    await expect(bruno.page.getByRole("link", { name: /Spotify/ })).not.toContainText(
        "Espera tu respuesta",
    );
    await bruno.page.goto("/dashboard");
    await expect(
        bruno.page.getByRole("link", { name: "$3.000 en deudas por pagar" }),
    ).toBeVisible();
    await expect(bruno.page.getByRole("link", { name: /que te comparten/ })).toHaveCount(0);

    await pauly.context.close();
    await bruno.context.close();
});
