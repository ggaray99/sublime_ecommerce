"use client";

import { useActionState, useState } from "react";
import { requestWithdrawalAction, type WithdrawalState } from "@/app/arrepentimiento/actions";
import { Field } from "@/components/form-field";

export function WithdrawalForm() {
  const [state, action, pending] = useActionState<WithdrawalState, FormData>(requestWithdrawalAction, {});
  // One key per page: a double click or a retry keeps the same code.
  const [idempotencyKey] = useState(() => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `k-${Date.now()}-${Math.random().toString(36).slice(2)}`));
  const value = (key: string) => state.values?.[key] ?? "";
  if (state.code) {
    return (
      <p className="panel panel--muted" role="status">
        Registramos tu solicitud con el código <strong>{state.code}</strong>. Guardalo: la tienda lo usa para seguir tu caso y se va a comunicar con los datos que dejaste.
      </p>
    );
  }
  return (
    <form action={action} className="quote-form account-form" noValidate>
      {(state.error || state.fields) && (
        <p className="form-alert" role="alert">
          {state.error ?? "Revisá los campos marcados."}
        </p>
      )}
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} suppressHydrationWarning />
      {/* Honeypot: people never see or fill it. */}
      <input type="text" name="website" tabIndex={-1} autoComplete="off" className="visually-hidden" aria-hidden="true" />
      <Field name="name" label="Nombre y apellido" state={state} defaultValue={value("name")} required />
      <Field name="email" label="Email" state={state} defaultValue={value("email")} hint="El mismo que usaste en la compra" required />
      <Field name="phone" label="Teléfono" state={state} defaultValue={value("phone")} hint="Opcional. Con código de área" />
      <Field name="orderReference" label="Número de pedido" state={state} defaultValue={value("orderReference")} hint="Opcional. Ej.: SUB-1001" />
      <Field name="message" label="Comentarios" state={state} defaultValue={value("message")} hint="Opcional (hasta 1000 caracteres)" multiline />
      <button type="submit" className="btn btn--coal" disabled={pending}>
        {pending ? "Enviando…" : "Enviar solicitud"}
      </button>
    </form>
  );
}
