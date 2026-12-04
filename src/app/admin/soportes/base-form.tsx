"use client";

import { useActionState } from "react";
import { Status } from "@/components/admin/forms";
import type { MockupKind } from "@/lib/designs/kinds";
import { saveMockupBaseAction, saveSupportAction } from "./actions";

export type BaseOption = { value: string; label: string };

export type SupportValues = { price: string; sizes: string; colors: string };

const SUPPORT_FIELDS = [
  { name: "price", label: "Precio (pesos)", hint: "El mismo para todos los diseños.", placeholder: "30000" },
  { name: "sizes", label: "Talles", hint: "Separados por coma. Vacío si no lleva talle.", placeholder: "S, M, L, XL" },
  { name: "colors", label: "Colores", hint: "Separados por coma. Vacío si no se elige color.", placeholder: "Blanco, Negro" },
] as const;

/** What one support costs and which sizes and colors the customer can pick. */
export function SupportForm({ kind, current }: { kind: MockupKind; current: SupportValues }) {
  const [state, action, pending] = useActionState(saveSupportAction, {});
  return (
    <form action={action} className="quote-form soportes-form" noValidate>
      <Status state={state} />
      <input type="hidden" name="kind" value={kind} />
      {SUPPORT_FIELDS.map((field) => {
        const id = `${field.name}-${kind}`;
        const error = state.fields?.[field.name];
        return (
          <div key={field.name} className="field">
            <label htmlFor={id}>{field.label}</label>
            <input
              id={id}
              name={field.name}
              inputMode={field.name === "price" ? "decimal" : undefined}
              placeholder={field.placeholder}
              defaultValue={state.values?.[field.name] ?? current[field.name]}
              aria-invalid={Boolean(error)}
              aria-describedby={`${id}-hint`}
            />
            <p className={error ? "field__error" : "field__hint"} id={`${id}-hint`}>
              {error ?? field.hint}
            </p>
          </div>
        );
      })}
      <button type="submit" className="btn btn--coal" disabled={pending}>
        {pending ? "Guardando…" : "Guardar soporte"}
      </button>
    </form>
  );
}

/** One base kind: pick the product it sells through, or none. */
export function MockupBaseForm({ kind, label, current, options }: { kind: MockupKind; label: string; current: string; options: BaseOption[] }) {
  const [state, action, pending] = useActionState(saveMockupBaseAction, {});
  const selectId = `base-${kind}`;
  return (
    <form action={action} className="quote-form soportes-form">
      <Status state={state} />
      <input type="hidden" name="kind" value={kind} />
      <div className="field">
        <label htmlFor={selectId}>Producto base de {label.toLowerCase()}</label>
        <select id={selectId} name="productId" defaultValue={state.values?.productId ?? current}>
          <option value="">Sin producto base</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <button type="submit" className="btn btn--coal" disabled={pending}>
        {pending ? "Guardando…" : "Guardar"}
      </button>
    </form>
  );
}
