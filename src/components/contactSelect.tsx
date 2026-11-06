import type { JSX, ReactNode } from "react";
import { useState } from "react";
import type { UseFormRegisterReturn } from "react-hook-form";
import { Button, Field, Input, Select } from "./form";
import { PlusIcon } from "./ui";
import { useContacts } from "../stores/contacts";

/**
 * The picker of a person wherever a form asks for one (RF8), with a last
 * option that adds a new person right there instead of leaving the form for
 * Personas, and picks them. `field` is
 * what the form registers for the select, and `children` are the form's own
 * options, its empty one included.
 */
export function ContactSelect({
    field,
    error,
    children,
}: {
    field: UseFormRegisterReturn;
    error?: string;
    children: ReactNode;
}): JSX.Element {
    const create = useContacts((s) => s.create);
    const [adding, setAdding] = useState(false);
    const [name, setName] = useState("");
    const [failure, setFailure] = useState<string | null>(null);
    const newOption = "__new__";

    /**
     * Stores the person typed and leaves the picker on them.
     */
    async function add(): Promise<void> {
        setFailure(null);
        try {
            const contact = await create({ name });

            // The form holds them first, so the select shows them as it comes
            // back with their option.
            await field.onChange({ target: { name: field.name, value: contact.id } });
            setAdding(false);
            setName("");
        } catch (failed) {
            setFailure(failed instanceof Error ? failed.message : "No se pudo agregar");
        }
    }

    /**
     * Goes back to the list without adding anyone.
     */
    function cancel(): void {
        setAdding(false);
        setName("");
        setFailure(null);
    }

    if (adding) {
        return (
            <div className="space-y-2">
                <Field label="Nueva persona" error={failure ?? undefined}>
                    <Input
                        value={name}
                        maxLength={60}
                        autoFocus
                        autoComplete="off"
                        placeholder="Su nombre"
                        onChange={(event) => {
                            setName(event.target.value);
                        }}
                        onKeyDown={(event) => {
                            // Enter adds the person instead of sending the form around it.
                            if (event.key === "Enter") {
                                event.preventDefault();
                                void add();
                            }
                            if (event.key === "Escape") cancel();
                        }}
                    />
                </Field>
                <div className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" onClick={() => void add()}>
                        <PlusIcon />
                        Agregar
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={cancel}>
                        Cancelar
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <Field label="Persona" error={error}>
            <Select
                {...field}
                onChange={(event) => {
                    // The last option opens the new person's name instead of
                    // being a value; the form holds none meanwhile.
                    if (event.target.value === newOption) {
                        void field.onChange({ target: { name: field.name, value: "" } });
                        setAdding(true);
                        return;
                    }
                    void field.onChange(event);
                }}
            >
                {children}
                <option value={newOption}>+ Nueva persona…</option>
            </Select>
        </Field>
    );
}
