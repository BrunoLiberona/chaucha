import type { JSX } from "react";
import { useNavigate } from "react-router-dom";
import { Segmented } from "./ui";

/**
 * The choice at the top of a new movement (decision 150): spending or income
 * goes through the transaction form, money moved between two of the user's
 * own accounts through the transfer form, and one that will happen on a later
 * day is scheduled (decision 156). Picking another one opens its form in
 * place, and the line below says what each is, since the word alone does not.
 */
export function MovementKind({
    selected,
}: {
    selected: "transaction" | "transfer" | "scheduled";
}): JSX.Element {
    const navigate = useNavigate();
    const routes = {
        transaction: "/movimientos/nueva",
        transfer: "/movimientos/traspasos/nuevo",
        scheduled: "/movimientos/programar",
    };

    return (
        <fieldset>
            <legend className="mb-1.5 text-sm font-medium text-ink-soft">
                ¿Qué quieres registrar?
            </legend>
            <Segmented
                options={[
                    ["transaction", "Gasto o ingreso"],
                    ["transfer", "Traspaso entre cuentas"],
                    ["scheduled", "Para más adelante"],
                ]}
                selected={selected}
                input={{
                    name: "movementKind",
                    onChange: (event) => {
                        void navigate(routes[event.target.value as keyof typeof routes], {
                            replace: true,
                        });
                    },
                }}
            />
            <p className="mt-2 text-sm text-ink-soft">
                {
                    {
                        transfer:
                            "Dinero que mueves de una cuenta tuya a otra tuya, como pagar la tarjeta desde la cuenta corriente o pasar a la cuenta de ahorro. No es un gasto ni un ingreso: lo que tienes en total no cambia.",
                        transaction:
                            "Una compra, una cuenta pagada o un sueldo: dinero que sale de una cuenta tuya o entra a ella. Si lo mueves entre dos cuentas tuyas, elige Traspaso entre cuentas.",
                        scheduled:
                            "Un gasto o un ingreso que va a ocurrir un día que ya sabes, como la matrícula o un bono. Cuenta desde ya en el presupuesto de su mes, y ese día lo registras con un toque desde Próximos pagos.",
                    }[selected]
                }
            </p>
        </fieldset>
    );
}
