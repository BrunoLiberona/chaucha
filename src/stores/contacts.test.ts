import { beforeEach, describe, expect, it } from "vitest";
import { useContacts } from "./contacts";
import { useSession } from "./session";
import { createUser } from "../repositories/users";
import { db } from "../lib/db";
import type { User } from "../types";

/**
 * The contacts store over the real repository and replica: what the screens
 * see after each action has to match what is stored on the device.
 */

const initialContacts = useContacts.getState();
const initialSession = useSession.getState();

let user: User;

beforeEach(async () => {
    useContacts.setState(initialContacts, true);
    useSession.setState(initialSession, true);
    user = await createUser({ name: "Bruno", baseCurrency: "CLP", timezone: "America/Santiago" });
    useSession.setState({ status: "ready", user });
});

describe("load", () => {
    it("drops the previous user's list before reading, so it never flashes", async () => {
        await useContacts.getState().create({ name: "Ana" });
        useSession.setState({ user: { ...user, id: "someone-else" } });

        const loading = useContacts.getState().load();
        expect(useContacts.getState().contacts).toEqual([]);
        await loading;
        expect(useContacts.getState().contacts).toEqual([]);
    });

    it("keeps the list on screen when reloading for the same user, so an open form is not reset", async () => {
        const ana = await useContacts.getState().create({ name: "Ana" });
        await useContacts.getState().load();

        const reloading = useContacts.getState().load();
        expect(useContacts.getState()).toMatchObject({ status: "ready", contacts: [ana] });
        await reloading;
    });
});

describe("actions", () => {
    it("shows each change to a person as stored, in alphabetical order", async () => {
        const beto = await useContacts.getState().create({ name: "Beto" });
        const ana = await useContacts.getState().create({ name: "Ana" });
        expect(useContacts.getState().contacts.map((contact) => contact.name)).toEqual([
            "Ana",
            "Beto",
        ]);

        await useContacts.getState().update(beto.id, { name: "Alberto" });
        await useContacts.getState().remove(ana.id);
        expect(useContacts.getState().contacts).toEqual([
            expect.objectContaining({ name: "Alberto", deletedAt: null }),
            expect.objectContaining({ name: "Ana", deletedAt: expect.any(String) as string }),
        ]);

        await useContacts.getState().restore(ana.id);
        await useContacts.getState().remove(ana.id);
        await useContacts.getState().purge(ana.id);
        expect(useContacts.getState().contacts.map((contact) => contact.name)).toEqual(["Alberto"]);
        expect(await db.contacts.count()).toBe(1);
    });

    it("keeps the list as stored when an action is refused", async () => {
        const ana = await useContacts.getState().create({ name: "Ana" });

        await expect(useContacts.getState().purge(ana.id)).rejects.toThrow("ya eliminada");

        expect(useContacts.getState().contacts).toEqual([ana]);
    });
});
