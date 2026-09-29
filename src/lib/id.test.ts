import { afterEach, describe, expect, it, vi } from "vitest";
import { derivedId, newId, now, uuidV5 } from "./id";

describe("newId", () => {
    it("returns a UUID, so the device can create entities with no server to ask", () => {
        expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    });

    it("never repeats an id", () => {
        const ids = new Set(Array.from({ length: 1000 }, () => newId()));

        expect(ids.size).toBe(1000);
    });
});

describe("now", () => {
    afterEach(() => {
        vi.useRealTimers();
    });

    it("stamps the client clock in ISO 8601 UTC", () => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date("2026-08-30T14:05:00.000Z"));

        expect(now()).toBe("2026-08-30T14:05:00.000Z");
    });

    it("orders lexicographically, which is what conflict resolution relies on", () => {
        vi.useFakeTimers();

        vi.setSystemTime(new Date("2026-08-30T14:05:00.000Z"));
        const earlier = now();
        vi.setSystemTime(new Date("2026-08-30T14:05:00.001Z"));
        const later = now();

        expect([later, earlier].sort()).toEqual([earlier, later]);
    });
});

describe("uuidV5", () => {
    it("matches the RFC 9562 algorithm, so every device derives the same id", async () => {
        // Reference value from the RFC's DNS namespace example.
        const dns = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";

        expect(await uuidV5(dns, "www.example.com")).toBe("2ed6657d-e927-568b-95e1-2665a8aea6a2");
    });
});

describe("derivedId", () => {
    it("gives the same id for the same parts on any device, so seeds merge instead of duplicating", async () => {
        const first = await derivedId("user-1", "type", "otros");
        const second = await derivedId("user-1", "type", "otros");

        expect(first).toBe(second);
        expect(first).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
        );
    });

    it("tells different parts apart, including the same text split differently", async () => {
        const ids = new Set([
            await derivedId("user-1", "type", "otros"),
            await derivedId("user-2", "type", "otros"),
            await derivedId("user-1", "type", "comida"),
            await derivedId("user-1", "typeotros"),
        ]);

        expect(ids.size).toBe(4);
    });
});
