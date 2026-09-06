import { describe, expect, it } from "vitest";
import { credentialsSchema, onboardingSchema, profileSchema } from "./schemas";

describe("profileSchema", () => {
    it("normalises what the user typed instead of rejecting it", () => {
        const parsed = profileSchema.parse({
            name: "  Bruno  ",
            baseCurrency: " clp ",
            timezone: "America/Santiago",
        });

        expect(parsed).toEqual({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });
    });

    it("requires a name, because RF1 does not let anyone in without one", () => {
        const result = profileSchema.safeParse({
            name: "   ",
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Necesitamos un nombre para empezar");
    });

    it("caps the name at 60 characters", () => {
        const result = profileSchema.safeParse({
            name: "a".repeat(61),
            baseCurrency: "CLP",
            timezone: "America/Santiago",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Máximo 60 caracteres");
    });

    it("accepts any three-letter code, since the currency catalogue is open", () => {
        const parsed = profileSchema.parse({
            name: "Bruno",
            baseCurrency: "NOK",
            timezone: "America/Santiago",
        });

        expect(parsed.baseCurrency).toBe("NOK");
    });

    it("rejects a currency that is not three letters", () => {
        const result = profileSchema.safeParse({
            name: "Bruno",
            baseCurrency: "PESOS",
            timezone: "America/Santiago",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Usa el código ISO de 3 letras, como CLP");
    });

    it("requires a time zone, which is what decides the month of a transaction", () => {
        const result = profileSchema.safeParse({
            name: "Bruno",
            baseCurrency: "CLP",
            timezone: "",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Elige una zona horaria");
    });
});

describe("credentialsSchema", () => {
    it("accepts a well-formed pair", () => {
        const parsed = credentialsSchema.parse({ email: "bruno@correo.com", password: "12345678" });

        expect(parsed.email).toBe("bruno@correo.com");
    });

    it("rejects a malformed email", () => {
        const result = credentialsSchema.safeParse({ email: "bruno@", password: "12345678" });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Correo inválido");
    });

    it("rejects a password shorter than eight characters", () => {
        const result = credentialsSchema.safeParse({
            email: "bruno@correo.com",
            password: "1234567",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].message).toBe("Mínimo 8 caracteres");
    });
});

describe("onboardingSchema", () => {
    const profile = { name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" };

    it("ignores credentials on the local path", () => {
        const result = onboardingSchema(false).safeParse({ ...profile, email: "", password: "" });

        expect(result.success).toBe(true);
    });

    it("demands credentials on the account path, one issue per field", () => {
        const result = onboardingSchema(true).safeParse({ ...profile, email: "", password: "" });

        expect(result.success).toBe(false);
        expect(result.error?.issues.map((issue) => issue.path[0])).toEqual(["email", "password"]);
        expect(result.error?.issues.map((issue) => issue.message)).toEqual([
            "Correo inválido",
            "Mínimo 8 caracteres",
        ]);
    });

    it("still validates the profile on the account path", () => {
        const result = onboardingSchema(true).safeParse({
            ...profile,
            name: "",
            email: "bruno@correo.com",
            password: "12345678",
        });

        expect(result.success).toBe(false);
        expect(result.error?.issues[0].path[0]).toBe("name");
    });
});
