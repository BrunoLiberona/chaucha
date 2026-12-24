import { describe, expect, it } from "vitest";
import html from "../index.html?raw";
import vercel from "../vercel.json";

describe("Content-Security-Policy", () => {
    it("permite el script en línea de index.html, o el sitio abriría siempre sin el tema elegido", async () => {
        const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
        const policy = vercel.headers[0].headers.find(
            (header) => header.key === "Content-Security-Policy",
        )?.value;

        // The browser hashes the text with its line endings already normalized.
        const bytes = new TextEncoder().encode(script.replaceAll("\r\n", "\n"));
        const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
        const hash = btoa(String.fromCharCode(...digest));

        expect(script).not.toBe("");
        expect(policy).toContain(`'sha256-${hash}'`);
    });
});
