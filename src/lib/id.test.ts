import { afterEach, describe, expect, it, vi } from "vitest";
import { newId, now } from "./id";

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
