import { create } from "zustand";
import { newestRead } from "../lib/reads";
import * as repository from "../repositories/statements";
import type { StatementInput } from "../repositories/statements";
import type { CreditStatement, Transfer } from "../types";
import { useSession } from "./session";

/**
 * The statements of the user's cards (RF2), with the transfers that pay them
 * and those that set money aside for a card (decision 126), and the action
 * that changes their dates. Loading also materializes the
 * periods that are missing up to today, like the occurrences (decision 9).
 *
 * Their figures are derived on screen with `statementFigures`, from these and
 * the transactions, since nothing about them is stored.
 */
interface StatementsState {
    /** `loading` while the lists are being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Whose lists these are: a load for someone else empties them first. */
    userId: string | null;
    /** Live statements of every card, by card and date. */
    statements: CreditStatement[];
    /** Live transfers that pay a statement. */
    payments: Transfer[];
    /** Live transfers that set money aside for a card. */
    setAsides: Transfer[];

    load: () => Promise<void>;
    update: (id: string, input: StatementInput) => Promise<void>;
}

export const useStatements = create<StatementsState>((set, get) => {
    /**
     * The owner of every statement read or written: the device's user.
     */
    function currentUserId(): string {
        const user = useSession.getState().user;
        if (!user) throw new Error("No hay usuario activo");
        return user.id;
    }

    const newest = newestRead();

    /**
     * Rereads both lists after a write: moving one statement's dates moves
     * its neighbours'.
     */
    async function refresh(): Promise<void> {
        const userId = currentUserId();
        const lists = await newest(() =>
            Promise.all([
                repository.listStatements(userId),
                repository.listStatementPayments(userId),
                repository.listSetAsides(userId),
            ]),
        );
        if (!lists) return;
        const [statements, payments, setAsides] = lists;
        set({ statements, payments, setAsides, status: "ready" });
    }

    return {
        status: "idle",
        userId: null,
        statements: [],
        payments: [],
        setAsides: [],

        async load() {
            // Emptied only for another user: after signing out and in, the
            // previous user's list must not flash on screen.
            const userId = currentUserId();
            if (get().userId !== userId) {
                set({ status: "loading", userId, statements: [], payments: [], setAsides: [] });
            }
            await repository.ensureStatements(userId);
            await refresh();
        },

        async update(id, input) {
            await repository.updateStatement(id, input);
            await refresh();
        },
    };
});
