import { create } from "zustand";
import { newestRead } from "../lib/reads";
import * as budgets from "../repositories/budgets";
import * as repository from "../repositories/transactionTypes";
import type { PurgePreview, TransactionTypeInput } from "../repositories/transactionTypes";
import { currentYearMonth } from "../lib/transactionTypes";
import type { Budget, BudgetRule, TransactionType, YearMonth } from "../types";
import { useSession } from "./session";

/**
 * The user's transaction types and their budgets (RF3), and the actions that
 * change them.
 *
 * They live only on this device until RF12 brings the sync queue: the tables
 * and their RLS already exist in Supabase, but nothing uploads to them yet.
 */
interface TransactionTypesState {
    /** `loading` while the list is being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Whose lists these are: a load for someone else empties them first. */
    userId: string | null;
    /** Deleted types included; the screens filter on `deletedAt`. */
    types: TransactionType[];
    /** Constant budgets of every type, oldest first within each. */
    rules: BudgetRule[];
    /** Budgets of specific months of every type. */
    monthBudgets: Budget[];

    load: () => Promise<void>;
    create: (input: TransactionTypeInput) => Promise<TransactionType>;
    update: (id: string, input: TransactionTypeInput) => Promise<void>;
    remove: (id: string) => Promise<void>;
    restore: (id: string) => Promise<void>;
    purgePreview: (id: string) => Promise<PurgePreview>;
    /** Transactions that changing the type's kind would reclassify. */
    countReclassified: (id: string) => Promise<number>;
    purge: (id: string) => Promise<void>;
    /** From `from` on, the current month when left out; never a past one. */
    setConstantBudget: (typeId: string, amount: number, from?: YearMonth) => Promise<void>;
    setMonthBudget: (typeId: string, yearMonth: YearMonth, amount: number) => Promise<void>;
    clearMonthBudget: (typeId: string, yearMonth: YearMonth) => Promise<void>;
    removeBudget: (typeId: string) => Promise<void>;
}

export const useTransactionTypes = create<TransactionTypesState>((set, get) => {
    /**
     * The device's user, owner of every type read or written.
     */
    function currentUser(): NonNullable<ReturnType<typeof useSession.getState>["user"]> {
        const user = useSession.getState().user;
        if (!user) throw new Error("No hay usuario activo");
        return user;
    }

    const newest = newestRead();

    /**
     * Rereads everything after a write. Several writes touch more than the row
     * that changed (children promoted, kinds cascaded, budgets moved), so
     * patching one row would miss the rest.
     */
    async function refresh(): Promise<void> {
        const userId = currentUser().id;
        const read = await newest(async () => {
            const types = await repository.listTypes(userId);
            const [rules, monthBudgets] = await Promise.all([
                Promise.all(types.map((type) => budgets.listBudgetRules(type.id))),
                Promise.all(types.map((type) => budgets.listMonthBudgets(type.id))),
            ]);
            return { types, rules, monthBudgets };
        });
        if (!read) return;
        const { types, rules, monthBudgets } = read;
        set({ types, rules: rules.flat(), monthBudgets: monthBudgets.flat(), status: "ready" });
    }

    return {
        status: "idle",
        userId: null,
        types: [],
        rules: [],
        monthBudgets: [],

        async load() {
            // Emptied only for another user: after signing out and in, the
            // previous user's list must not flash on screen. For the same user
            // it reloads in place, since unmounting the screen would reset a
            // form being typed into.
            const userId = currentUser().id;
            if (get().userId !== userId) {
                set({ status: "loading", userId, types: [], rules: [], monthBudgets: [] });
            }

            // The defaults are seeded here rather than at sign-up, so users who
            // existed before RF3, or whose replica was just replaced, get them too.
            await repository.ensureDefaultTypes(currentUser().id);
            await repository.ensureImplicitTypes(currentUser().id, currentUser().timezone);
            await refresh();
        },

        async create(input) {
            const type = await repository.createType(currentUser().id, input);
            await refresh();
            return type;
        },

        async update(id, input) {
            await repository.updateType(id, input);
            await refresh();
        },

        async remove(id) {
            await repository.deleteType(id);
            await refresh();
        },

        async restore(id) {
            await repository.restoreType(id);
            await refresh();
        },

        purgePreview(id) {
            return repository.purgePreview(id);
        },

        countReclassified(id) {
            return repository.countReclassified(id);
        },

        async purge(id) {
            await repository.purgeType(id);
            await refresh();
        },

        async setConstantBudget(typeId, amount, from) {
            // Never before the current month where the user lives (decision 11):
            // past months keep the constant they had.
            const month = currentYearMonth(currentUser().timezone);
            if (from && from < month) {
                throw new Error("Un mes pasado solo cambia para ese mes");
            }
            await budgets.setConstantBudget(typeId, from ?? month, amount);
            await refresh();
        },

        async setMonthBudget(typeId, yearMonth, amount) {
            await budgets.setMonthBudget(typeId, yearMonth, amount);
            await refresh();
        },

        async clearMonthBudget(typeId, yearMonth) {
            await budgets.clearMonthBudget(typeId, yearMonth);
            await refresh();
        },

        async removeBudget(typeId) {
            await budgets.removeBudget(typeId);
            await refresh();
        },
    };
});
