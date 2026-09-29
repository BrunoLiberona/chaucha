import type { JSX } from "react";
import type { TransactionType } from "../types";

/**
 * A type's emoji on a disc of its color.
 */
export function TypeIcon({ type }: { type: Pick<TransactionType, "icon" | "color"> }): JSX.Element {
    return (
        <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-full text-lg"
            style={{ backgroundColor: `${type.color}33` }}
        >
            {type.icon}
        </span>
    );
}
