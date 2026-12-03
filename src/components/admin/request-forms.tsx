"use client";

import { useActionState, useId, useState } from "react";
import { convertRequestAction, recordPaymentAction, requestAction, sendQuoteAction } from "@/app/admin/encargos/actions";
import type { AdminFormState } from "@/server/admin/guard";
import { PROVINCES } from "@/server/customers/validation";
import { MANUAL_PAYMENT_METHODS, REFERENCE_MAX } from "@/server/orders/manual-payment-fields";
import type { RequestStage } from "@/server/custom-requests/repository";
import { Field, Status } from "./forms";

type QuoteInitial = { amount: string; deposit: string; message: string; validUntil: string; etaDays: string };

/** `version`: the quote on screen; a newer one saved meanwhile is not overwritten. */
export function QuoteResponseForm({ requestId, version, initial, resend }: { requestId: string; version: number; initial: QuoteInitial; resend: boolean }) {
  const [state, action, pending] = useActionState<AdminFormState, FormData>(sendQuoteAction, {});
  const value = (key: keyof QuoteInitial) => state.values?.[key] ?? initial[key];
  return (
    <form action={action} className="quote-form" noValidate>
      <Status state={state} />
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="quoteVersion" value={version} />
      <div className="form-grid">
        <Field name="amount" label="Total (ARS)" state={state} defaultValue={value("amount")} inputMode="decimal" required />
        <Field
          name="deposit"
          label="Seña (ARS)"
          state={state}
          defaultValue={value("deposit")}
          hint="Opcional. No se cobra online: se registra a mano. Si hay seña, hace falta para pasar a producción."
          inputMode="decimal"
        />
        <div className="field">
          <label htmlFor={`valid-${requestId}`}>Válido hasta *</label>
          <input id={`valid-${requestId}`} name="validUntil" type="date" defaultValue={value("validUntil")} aria-invalid={Boolean(state.fields?.validUntil)} />
          {state.fields?.validUntil && <p className="field__error">{state.fields.validUntil}</p>}
        </div>
        <Field name="etaDays" label="Días de producción" state={state} defaultValue={value("etaDays")} hint="Hábiles, desde la aprobación." inputMode="numeric" />
      </div>
      <Field name="message" label="Mensaje para el cliente" state={state} defaultValue={value("message")} hint="Qué incluye, materiales, condiciones." multiline />
      <button type="submit" className="btn btn--acid" disabled={pending}>
        {pending ? "Guardando…" : resend ? "Actualizar presupuesto" : "Publicar presupuesto"}
      </button>
    </form>
  );
}

type Button = { intent: string; label: string; tone: string };

const CANCEL: Button = { intent: "cancel", label: "Cancelar encargo", tone: "btn--ghost" };

const BUTTONS: Partial<Record<RequestStage, Button[]>> = {
  received: [CANCEL],
  quoted: [
    { intent: "accept", label: "Registrar aceptación", tone: "btn--acid" },
    { intent: "decline", label: "Registrar rechazo", tone: "btn--ghost" },
    CANCEL,
  ],
  accepted: [{ intent: "produce", label: "Pasar a producción", tone: "btn--acid" }, CANCEL],
  in_production: [{ intent: "finish", label: "Marcar terminado", tone: "btn--acid" }, CANCEL],
  ready: [{ intent: "deliver", label: "Marcar entregado", tone: "btn--acid" }, CANCEL],
};

export function RequestActions({
  requestId,
  stage,
  version,
  quoteOpen,
  depositDue,
  paid,
  converted,
}: {
  requestId: string;
  stage: RequestStage;
  version: number;
  /** A quoted request still within its validity date. */
  quoteOpen: boolean;
  /** Formatted deposit still missing to start production, if any. */
  depositDue: string | null;
  /** Formatted amount already paid, if any. */
  paid: string | null;
  /** Already an order: only production is tracked here. */
  converted: boolean;
}) {
  const [state, action, pending] = useActionState<AdminFormState, FormData>(requestAction, {});
  const hintId = useId();
  const buttons = (BUTTONS[stage] ?? []).filter(
    (button) => (quoteOpen || (button.intent !== "accept" && button.intent !== "decline")) && !(converted && (button.intent === "cancel" || button.intent === "deliver")),
  );
  const blocked = stage === "accepted" && depositDue !== null;
  if (!buttons.length) {
    return (
      <>
        <Status state={state} />
        <p className="muted">{converted ? "La entrega y la cancelación se hacen en el pedido." : "No hay acciones para este estado."}</p>
      </>
    );
  }
  return (
    <form action={action} className="quote-form">
      <Status state={state} />
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="quoteVersion" value={version} />
      {blocked && (
        <p className="panel panel--muted" id={hintId}>
          Para pasar a producción falta registrar {depositDue} de la seña.
        </p>
      )}
      {stage === "quoted" && (
        <p className="muted">
          {quoteOpen
            ? "Registrá la respuesta solo si el cliente te la dio por otro medio, e indicá cómo en la nota."
            : "El presupuesto venció: actualizalo para que pueda aceptarse."}
        </p>
      )}
      {converted && <p className="muted">El encargo ya es un pedido: acá solo se registra la producción. La entrega y la cancelación se hacen en el pedido.</p>}
      {paid && !converted && <p className="form-alert">Hay {paid} registrados: si cancelás, la devolución se hace por fuera del sitio.</p>}
      <Field
        name="note"
        label="Nota"
        state={state}
        defaultValue={state.values?.note ?? ""}
        hint={converted ? "Opcional. El cliente la ve en el historial." : "Obligatoria al cancelar y al registrar una respuesta. El cliente la ve en el historial."}
      />
      <div className="actions">
        {buttons.map((button) => (
          <button
            key={button.intent}
            type="submit"
            name="intent"
            value={button.intent}
            className={`btn ${button.tone}`}
            disabled={pending || (blocked && button.intent === "produce")}
            aria-describedby={blocked && button.intent === "produce" ? hintId : undefined}
          >
            {button.label}
          </button>
        ))}
      </div>
    </form>
  );
}

type PaymentInitial = { kind: string; amount: string };

/**
 * Writes down a deposit or balance received outside the site. `formKey` changes
 * once a payment is saved: until then, submitting again records nothing new.
 */
export function PaymentForm({ requestId, formKey, initial, open }: { requestId: string; formKey: string; initial: PaymentInitial; open: boolean }) {
  const [state, action, pending] = useActionState<AdminFormState, FormData>(recordPaymentAction, {});
  return (
    <>
      <Status state={state} />
      {open ? (
        <form action={action} className="quote-form" noValidate>
          <input type="hidden" name="requestId" value={requestId} />
          <input type="hidden" name="idempotencyKey" value={formKey} />
          <PaymentFields key={formKey} state={state} initial={initial} />
          <button type="submit" className="btn btn--acid" disabled={pending}>
            {pending ? "Registrando…" : "Registrar pago"}
          </button>
        </form>
      ) : (
        <p className="muted">El presupuesto está pagado por completo.</p>
      )}
    </>
  );
}

/** Controlled, so a rejected submit keeps what was typed. */
function PaymentFields({ state, initial }: { state: AdminFormState; initial: PaymentInitial }) {
  const id = useId();
  const [values, setValues] = useState({ kind: initial.kind, amount: initial.amount, paymentMethod: "", reference: "", note: "" });
  const field = (name: keyof typeof values) => ({
    id: `${id}-${name}`,
    name,
    value: values[name],
    onChange: (event: { target: { value: string } }) => setValues((current) => ({ ...current, [name]: event.target.value })),
    "aria-invalid": Boolean(state.fields?.[name]),
    "aria-describedby": state.fields?.[name] ? `${id}-${name}-error` : undefined,
  });
  const error = (name: keyof typeof values) =>
    state.fields?.[name] && (
      <p className="field__error" id={`${id}-${name}-error`}>
        {state.fields[name]}
      </p>
    );
  return (
    <>
      <div className="form-grid">
        <div className="field">
          <label htmlFor={`${id}-kind`}>Concepto *</label>
          <select {...field("kind")}>
            <option value="deposit">Seña</option>
            <option value="balance">Saldo</option>
          </select>
          {error("kind")}
        </div>
        <div className="field">
          <label htmlFor={`${id}-amount`}>Importe (ARS) *</label>
          <input {...field("amount")} inputMode="decimal" />
          {error("amount")}
        </div>
        <div className="field">
          <label htmlFor={`${id}-paymentMethod`}>Medio de pago *</label>
          <select {...field("paymentMethod")}>
            <option value="">Elegí cómo se pagó</option>
            {MANUAL_PAYMENT_METHODS.map((method) => (
              <option key={method.value} value={method.value}>
                {method.label}
              </option>
            ))}
          </select>
          {error("paymentMethod")}
        </div>
        <div className="field">
          <label htmlFor={`${id}-reference`}>Referencia</label>
          <input {...field("reference")} maxLength={REFERENCE_MAX} placeholder="N.º de operación o comprobante" />
          {error("reference")}
        </div>
      </div>
      <div className="field">
        <label htmlFor={`${id}-note`}>Nota interna</label>
        <textarea {...field("note")} rows={3} maxLength={500} />
        {error("note")}
      </div>
    </>
  );
}

const ADDRESS_FIELDS = [
  { name: "recipient", label: "Quién recibe", max: 120, required: true },
  { name: "street", label: "Calle", max: 120, required: true },
  { name: "streetNumber", label: "Altura", max: 10, required: true },
  { name: "apartment", label: "Piso/depto", max: 20, required: false },
  { name: "city", label: "Localidad", max: 80, required: true },
  { name: "postalCode", label: "Código postal", max: 8, required: true },
  { name: "addressNotes", label: "Indicaciones", max: 200, required: false },
];

/**
 * Turns an accepted request into an order. Requests do not collect delivery
 * data, so staff enter what they agreed with the customer; nothing is assumed.
 */
export function ConvertForm({ requestId, version, total, recipient }: { requestId: string; version: number; total: string; recipient: string }) {
  const [state, action, pending] = useActionState<AdminFormState, FormData>(convertRequestAction, {});
  const id = useId();
  // Controlled, so a rejected submit keeps what was chosen and typed.
  const [values, setValues] = useState<Record<string, string>>({ deliveryMethod: "", shippingCost: "", province: "", recipient });
  const [confirmed, setConfirmed] = useState(false);
  const field = (name: string) => ({
    id: `${id}-${name}`,
    name,
    value: values[name] ?? "",
    onChange: (event: { target: { value: string } }) => setValues((current) => ({ ...current, [name]: event.target.value })),
    "aria-invalid": Boolean(state.fields?.[name]),
    "aria-describedby": state.fields?.[name] ? `${id}-${name}-error` : undefined,
  });
  const error = (name: string) =>
    state.fields?.[name] && (
      <p className="field__error" id={`${id}-${name}-error`}>
        {state.fields[name]}
      </p>
    );
  return (
    <form action={action} className="quote-form" noValidate>
      <Status state={state} />
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="quoteVersion" value={version} />
      <p className="muted">
        El pedido toma el total aceptado ({total}), los datos de contacto y los pagos ya registrados. No usa stock ni vence. Se convierte una sola vez; después la entrega y
        la cancelación se hacen en el pedido, y los pagos se siguen registrando acá.
      </p>
      <div className="field">
        <label htmlFor={`${id}-deliveryMethod`}>Entrega acordada *</label>
        <select {...field("deliveryMethod")}>
          <option value="">Elegí cómo se entrega</option>
          <option value="pickup">Retiro en el taller</option>
          <option value="shipping">Envío a domicilio</option>
        </select>
        {error("deliveryMethod")}
      </div>
      {values.deliveryMethod === "shipping" && (
        <div className="form-grid">
          {ADDRESS_FIELDS.map((item) => (
            <div className="field" key={item.name}>
              <label htmlFor={`${id}-${item.name}`}>
                {item.label}
                {item.required && " *"}
              </label>
              <input {...field(item.name)} maxLength={item.max} />
              {error(item.name)}
            </div>
          ))}
          <div className="field">
            <label htmlFor={`${id}-province`}>Provincia *</label>
            <select {...field("province")}>
              <option value="">Elegí una provincia</option>
              {PROVINCES.map((province) => (
                <option key={province}>{province}</option>
              ))}
            </select>
            {error("province")}
          </div>
          <div className="field">
            <label htmlFor={`${id}-shippingCost`}>Envío incluido en el total (ARS) *</label>
            <input {...field("shippingCost")} inputMode="decimal" />
            <p className="field__hint">La parte de {total} que corresponde al envío acordado; 0 si no se cobra aparte. No se suma al total.</p>
            {error("shippingCost")}
          </div>
        </div>
      )}
      <div className="field field--check">
        <input id={`${id}-confirm`} name="confirm" type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        <label htmlFor={`${id}-confirm`}>Confirmo la conversión: no se puede deshacer.</label>
        {error("confirm")}
      </div>
      <button type="submit" className="btn btn--acid" disabled={pending}>
        {pending ? "Convirtiendo…" : "Convertir en pedido"}
      </button>
    </form>
  );
}
