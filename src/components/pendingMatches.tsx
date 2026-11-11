import type { JSX } from "react";
import { Alert } from "./form";
import { MoreLink } from "./ui";
import { dayToText } from "../lib/dates";
import { formatMoney } from "../lib/money";
import { pendingMatches, type MovementDraft, type PendingMatch } from "../lib/pendingMatches";
import { useContacts } from "../stores/contacts";
import { useDebts } from "../stores/debts";
import { useInstallments } from "../stores/installments";
import { useRecurring } from "../stores/recurring";
import { useTransactionTypes } from "../stores/transactionTypes";

/**
 * While a new movement is typed, what already waits to be registered from
 * another part of the App and looks like it, by name and amount (decisions 158
 * and 162): registered from
 * there it stays linked, and the occurrence, cuota or debt does not count a
 * second time. It only suggests; the movement can still be saved as it is.
 */
export function PendingMatches({ draft }: { draft: MovementDraft }): JSX.Element | null {
    const recurring = useRecurring((s) => s.recurring);
    const occurrences = useRecurring((s) => s.occurrences);
    const purchases = useInstallments((s) => s.purchases);
    const cuotas = useInstallments((s) => s.cuotas);
    const debts = useDebts((s) => s.debts);
    const notices = useDebts((s) => s.notices);
    const types = useTransactionTypes((s) => s.types);
    const contacts = useContacts((s) => s.contacts);

    const matches = pendingMatches(draft, {
        recurring,
        occurrences,
        purchases,
        cuotas,
        debts,
        notices,
        types,
        contacts,
    });
    if (matches.length === 0) return null;

    /**
     * What the pending thing is, in words.
     */
    function describe(match: PendingMatch): string {
        const on = match.day === null ? "" : ` del ${dayToText(match.day)}`;
        return {
            OCCURRENCE: `Próximo pago${on}`,
            CUOTA: `Cuota${on}`,
            DEBT: match.direction === "OUT" ? "Deuda que debes" : "Deuda que te deben",
            NOTICE: `Pago avisado${on}`,
        }[match.kind];
    }

    return (
        <section aria-label="¿Ya estaba anotado?">
            <Alert tone="pending">
                <p className="font-medium">¿Es alguno de estos?</p>
                <p className="mt-1">
                    Ya esperan ser registrados. Si lo registras desde ahí queda enlazado y no se
                    cuenta dos veces.
                </p>
                <ul className="mt-3 space-y-2">
                    {matches.map((match) => (
                        <li
                            key={match.key}
                            className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1"
                        >
                            <span className="text-ink">
                                <strong>{match.name}</strong> · {describe(match)} ·{" "}
                                <span className="tabular-nums">
                                    {formatMoney(match.amount, match.currency)}
                                </span>
                            </span>
                            <MoreLink to={match.to}>
                                {match.kind === "NOTICE" ? "Anotarlo en Avisos" : "Registrarlo así"}
                            </MoreLink>
                        </li>
                    ))}
                </ul>
            </Alert>
        </section>
    );
}
