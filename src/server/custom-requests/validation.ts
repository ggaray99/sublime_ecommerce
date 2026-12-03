import { quoteProductTypes, validateQuote, type QuoteErrors } from "../../lib/quote.ts";
import { parsePesos } from "../admin/validation.ts";
import { parseAddress } from "../customers/validation.ts";
import { MANUAL_PAYMENT_METHODS, REFERENCE_MAX } from "../orders/manual-payment-fields.ts";
import { argentinaToday, PAYMENT_KINDS, type NewCustomRequest, type NewRequestPayment, type QuoteResponse, type RequestConversion } from "./repository.ts";

type Data = Record<string, unknown>;
const text = (data: Data, key: string) => (typeof data[key] === "string" ? (data[key] as string).trim() : "");

export type RequestForm = Omit<NewCustomRequest, "customerId" | "file">;

/**
 * Server-side validation of the public form: the same rules the browser shows
 * (src/lib/quote.ts), plus the idempotency key and a honeypot field ("website")
 * that people never see and simple bots fill in.
 */
export function parseRequestForm(data: Data): { ok: true; value: RequestForm } | { ok: false; errors: QuoteErrors & { form?: string }; bot?: boolean } {
  if (text(data, "website")) return { ok: false, errors: { form: "No pudimos procesar la solicitud." }, bot: true };
  const input = {
    name: text(data, "name"),
    email: text(data, "email").toLowerCase(),
    productType: text(data, "productType"),
    quantity: text(data, "quantity"),
    idea: text(data, "idea"),
    reference: text(data, "reference"),
    file: null,
  };
  const errors: QuoteErrors & { form?: string } = validateQuote(input);
  const idempotencyKey = text(data, "idempotencyKey");
  if (!/^[A-Za-z0-9-]{8,120}$/.test(idempotencyKey)) errors.form = "Recargá la página e intentá de nuevo.";
  const slug = text(data, "productSlug");
  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      idempotencyKey,
      contactName: input.name,
      contactEmail: input.email,
      productType: input.productType as (typeof quoteProductTypes)[number],
      quantity: Number(input.quantity),
      idea: input.idea,
      reference: input.reference,
      productSlug: /^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) ? slug : null,
    },
  };
}

/** The quote an admin sends: amount, optional deposit (needed to start production), message, validity and lead time. */
export function parseQuoteResponse(data: Data, today = argentinaToday()): { ok: true; value: QuoteResponse } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const quoteMinor = parsePesos(text(data, "amount"));
  if (quoteMinor === null || quoteMinor <= 0 || quoteMinor > 1_000_000_000) errors.amount = "Indicá el total en pesos (ej.: 45.000).";

  const depositText = text(data, "deposit");
  const depositMinor = depositText ? parsePesos(depositText) : null;
  if (depositText && (depositMinor === null || depositMinor <= 0)) errors.deposit = "Seña en pesos o vacío.";
  else if (depositMinor !== null && quoteMinor !== null && depositMinor > quoteMinor) errors.deposit = "La seña no puede superar el total.";

  const message = text(data, "message");
  if (message.length > 1500) errors.message = "Hasta 1500 caracteres.";

  const validUntil = text(data, "validUntil");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil) || Number.isNaN(Date.parse(validUntil))) errors.validUntil = "Elegí hasta cuándo vale el presupuesto.";
  else if (validUntil < today) errors.validUntil = "La fecha ya pasó.";

  const etaText = text(data, "etaDays");
  const etaDays = etaText ? Number(etaText) : null;
  if (etaText && (!Number.isInteger(etaDays) || (etaDays as number) < 1 || (etaDays as number) > 180)) errors.etaDays = "Días de producción entre 1 y 180, o vacío.";

  return Object.keys(errors).length
    ? { ok: false, errors }
    : { ok: true, value: { quoteMinor: quoteMinor as number, depositMinor, message, validUntil, etaDays } };
}

export const PAYMENT_NOTE_MAX = 500;

/** A deposit or balance payment an admin writes down. */
export function parsePaymentForm(data: Data): { ok: true; value: NewRequestPayment } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const kind = PAYMENT_KINDS.find((value) => value === text(data, "kind"));
  if (!kind) errors.kind = "Elegí si es seña o saldo.";
  const amountMinor = parsePesos(text(data, "amount"));
  if (amountMinor === null || amountMinor <= 0 || amountMinor > 1_000_000_000) errors.amount = "Indicá el importe en pesos (ej.: 15.000).";
  const method = MANUAL_PAYMENT_METHODS.find((option) => option.value === text(data, "paymentMethod"))?.value;
  if (!method) errors.paymentMethod = "Elegí cómo se pagó.";
  const reference = text(data, "reference");
  if (reference.length > REFERENCE_MAX) errors.reference = `Hasta ${REFERENCE_MAX} caracteres.`;
  const note = text(data, "note").replace(/\r\n/g, "\n");
  if (note.length > PAYMENT_NOTE_MAX) errors.note = `Hasta ${PAYMENT_NOTE_MAX} caracteres.`;
  const idempotencyKey = text(data, "idempotencyKey");
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(idempotencyKey)) errors.form = "Recargá la página e intentá de nuevo.";
  if (Object.keys(errors).length || !kind || !method || amountMinor === null) return { ok: false, errors };
  return { ok: true, value: { kind, amountMinor, method, reference, note, idempotencyKey } };
}

/**
 * "Convertir en pedido": the delivery staff agreed with the customer. The
 * shipping cost is the part of the accepted total that pays it; it is typed,
 * never assumed. The address notes arrive as "addressNotes", like at checkout.
 */
export function parseConversionForm(data: Data): { ok: true; value: RequestConversion } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const version = text(data, "quoteVersion");
  if (!/^[1-9]\d{0,5}$/.test(version)) errors.form = "Recargá la página e intentá de nuevo.";
  const method = text(data, "deliveryMethod");
  const cost = text(data, "shippingCost");
  let delivery: RequestConversion["delivery"] = { method: "pickup" };
  let shippingMinor = 0;
  if (method === "shipping") {
    const field = (name: string) => (name === "notes" ? "addressNotes" : name);
    const address = parseAddress({ get: (name: string) => text(data, field(name)) });
    if (!address.ok) {
      for (const [key, message] of Object.entries(address.errors as Record<string, string>)) errors[field(key)] = message;
    } else {
      const { recipient, street, streetNumber, apartment, city, province, postalCode, notes } = address.value;
      delivery = { method: "shipping", address: { recipient, street, streetNumber, apartment, city, province, postalCode, notes } };
    }
    const parsed = cost ? parsePesos(cost) : null;
    if (parsed === null) errors.shippingCost = "Indicá cuánto del total es el envío (0 si no se cobra aparte).";
    else shippingMinor = parsed;
  } else if (method !== "pickup") {
    errors.deliveryMethod = "Elegí cómo se entrega.";
  } else if (cost && parsePesos(cost) !== 0) {
    errors.shippingCost = "Un retiro no lleva costo de envío: dejalo vacío.";
  }
  if (data.confirm !== "on") errors.confirm = "Confirmá la conversión.";
  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: { quoteVersion: Number(version), delivery, shippingMinor } };
}
