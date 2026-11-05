import type { JSX } from "react";
import { useNavigate } from "react-router-dom";
import { Segmented } from "./ui";

/**
 * The choice at the top of a new movement (decision 150): spending or income
 * goes through the transaction form, money moved between two of the user's
 * own accounts through the transfer form. Picking the other one opens its
 * form in place, and the line below says what a transfer is, since the word
 * alone does not.
 */
export function MovementKind({ selected }: { selected: "transaction" | "transfer" }): JSX.Element {
    const navigate = useNavigate();

    return (
        <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-ink-soft">
                ¿Qué quieres registrar?
            </legend>
            <Segmented
                options={[
                    ["transaction", "Gasto o ingreso"],
                    ["transfer", "Traspaso entre cuentas"],
                ]}
                selected={selected}
                input={{
                    name: "movementKind",
                    onChange: (event) => {
                        void navigate(
                            event.target.value === "transfer"
                                ? "/movimientos/traspasos/nuevo"
                                : "/movimientos/nueva",
                            { replace: true },
                        );
                    },
                }}
            />
            <p className="mt-2 text-sm text-ink-soft">
                {selected === "transfer"
                    ? "Dinero que mueves de una cuenta tuya a otra tuya, como pagar la tarjeta desde la cuenta corriente o pasar a la cuenta de ahorro. No es un gasto ni un ingreso: lo que tienes en total no cambia."
                    : "Una compra, una cuenta pagada o un sueldo: dinero que sale de una cuenta tuya o entra a ella. Si lo mueves entre dos cuentas tuyas, elige Traspaso entre cuentas."}
            </p>
        </fieldset>
    );
}
