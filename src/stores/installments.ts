import { useMemo } from "react";
import { create } from "zustand";
import { newestRead } from "../lib/reads";
import type { Holdings } from "../lib/accounts";
import { now } from "../lib/id";
import { cuotaClosings, settledCuotas } from "../lib/installments";
import { forgivenRests, pendingCuotas } from "../lib/statements";
import { timestampToDay } from "../lib/transactions";
import * as repository from "../repositories/installments";
import type { InstallmentInput } from "../repositories/installments";
import { ensureStatements } from "../repositories/statements";
import type { TransactionInput, TransactionWithItems } from "../repositories/transactions";
import type {
    CreditStatement,
    InstallmentPurchase,
    RecurringSplit,
    ScheduledOccurrence,
} from "../types";
import { useAccounts } from "./accounts";
import { useRecurring } from "./recurring";
import { useSession } from "./session";
import { useStatements } from "./statements";
import { useTransactions } from "./transactions";

/**
 * The user's purchases in installments with their cuotas and splits (RF13),
 * and the actions that change them. Loading first materializes the cards'
 * statements, whose payment days the cuotas fall due on (decision 109), and
 * then moves the cuotas to them.
 */
interface InstallmentsState {
    /** `loading` while the lists are being read from the local replica. */
    status: "idle" | "loading" | "ready";
    /** Whose lists these are: a load for someone else empties them first. */
    userId: string | null;
    /** Live purchases, newest first. */
    purchases: InstallmentPurchase[];
    /** Live cuotas by date, the confirmed ones of deleted purchases included. */
    cuotas: ScheduledOccurrence[];
    /** Live splits of every purchase. */
    splits: RecurringSplit[];

    load: () => Promise<void>;
    create: (input: InstallmentInput) => Promise<InstallmentPurchase>;
    update: (id: string, input: InstallmentInput) => Promise<void>;
    setValues: (id: string, values: Map<number, number>) => Promise<void>;
    remove: (id: string) => Promise<void>;
    confirm: (cuotaId: string, input: TransactionInput) => Promise<TransactionWithItems>;
}

export const useInstallments = create<InstallmentsState>((set, get) => {
    /**
     * The owner of every purchase read or written: the device's user.
     */
    function currentUserId(): string {
        const user = useSession.getState().user;
        if (!user) throw new Error("No hay usuario activo");
        return user.id;
    }

    const newest = newestRead();

    /**
     * Rereads the lists after a write: changing one purchase can create,
     * drop or update several cuotas.
     */
    async function refresh(): Promise<void> {
        const userId = currentUserId();
        const lists = await newest(() =>
            Promise.all([
                repository.listInstallments(userId),
                repository.listCuotas(userId),
                repository.listInstallmentSplits(userId),
            ]),
        );
        if (!lists) return;
        const [purchases, cuotas, splits] = lists;
        set({ purchases, cuotas, splits, status: "ready" });
    }

    return {
        status: "idle",
        userId: null,
        purchases: [],
        cuotas: [],
        splits: [],

        async load() {
            // Emptied only for another user, as every list (RF4).
            const userId = currentUserId();
            if (get().userId !== userId) {
                set({ status: "loading", userId, purchases: [], cuotas: [], splits: [] });
            }
            await ensureStatements(userId);
            await repository.ensureCuotas(userId);
            await refresh();
        },

        async create(input) {
            const purchase = await repository.createInstallment(currentUserId(), input);
            await refresh();
            return purchase;
        },

        async update(id, input) {
            await repository.updateInstallment(id, input);
            await refresh();
        },

        async setValues(id, values) {
            await repository.setCuotaValues(id, values);
            await refresh();
        },

        async remove(id) {
            await repository.deleteInstallment(id);
            await refresh();
        },

        async confirm(cuotaId, input) {
            const transaction = await repository.confirmCuota(cuotaId, input);
            await refresh();
            return transaction;
        },
    };
});

/**
 * What the purchases in installments on the user's cards are (`Holdings`),
 * read from the stores that hold them: the purchases and their cuotas, the
 * recurrences marked as one before RF13, and the statements and transactions
 * that say which confirmed cuotas were paid. The screen loads those stores.
 */
export function useHoldings(): Holdings {
    const user = useSession((s) => s.user);
    const purchases = useInstallments((s) => s.purchases);
    const cuotas = useInstallments((s) => s.cuotas);
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const accounts = useAccounts((s) => s.accounts);
    const statements = useStatements((s) => s.statements);
    const payments = useStatements((s) => s.payments);
    const transactions = useTransactions((s) => s.transactions);

    return useMemo(() => {
        const timezone = user?.timezone ?? "UTC";
        const pendingOf = (statement: CreditStatement): ScheduledOccurrence[] =>
            pendingCuotas(statement, purchases, recurring, [...occurrences, ...cuotas]);
        const settled = settledCuotas(
            accounts,
            cuotas,
            statements,
            transactions,
            payments,
            pendingOf,
            timezone,
            timestampToDay(now(), timezone),
        );
        const closing = cuotaClosings(cuotas, statements, transactions, timezone);
        const forgiven = forgivenRests(
            accounts,
            statements,
            transactions,
            payments,
            pendingOf,
            timezone,
            timestampToDay(now(), timezone),
        );
        return {
            purchases,
            recurring,
            occurrences: [...occurrences, ...cuotas],
            settled,
            closing,
            forgiven,
        };
    }, [
        user,
        purchases,
        cuotas,
        recurring,
        occurrences,
        accounts,
        statements,
        payments,
        transactions,
    ]);
}
