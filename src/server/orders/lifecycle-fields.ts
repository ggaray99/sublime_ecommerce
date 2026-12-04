import { MANUAL_PAYMENT_METHODS, REFERENCE_MAX } from "./manual-payment-fields.ts";
import type { Tracking } from "./repository.ts";

/*
 * The fields of the logistic, cancel and refund forms, shared by the dialogs and
 * the server (order-commands.ts and repository.ts). No server-only imports.
 */

export const CARRIER_MAX = 60;
export const TRACKING_CODE_MAX = 80;
export const TRACKING_URL_MAX = 300;
/** Keeps the reason whole in order_events.note (500) next to the restock and money wording. */
export const CANCEL_REASON_MAX = 300;
export const REFUND_NOTE_MAX = 300;
export const REFUND_REFERENCE_MAX = REFERENCE_MAX;
export const REFUND_METHODS = MANUAL_PAYMENT_METHODS;
export type RefundMethod = (typeof REFUND_METHODS)[number]["value"];

export type Fields = Record<string, string | undefined>;
export type Parsed<T> = { ok: true; value: T } | { ok: false; fields: Fields };

/** One character per line break (a textarea submits CRLF), so lengths match what the browser counts. */
export const normalizeText = (value: string | undefined) => (value ?? "").replace(/\r\n?/g, "\n").trim();

const oneLine = (value: string | undefined) => (value ?? "").replace(/\s+/g, " ").trim();

/** An https link without credentials, exactly as typed. Links are never built or guessed. */
export function isTrackingUrl(value: string): boolean {
  if (value.length > TRACKING_URL_MAX || !/^https:\/\/\S+$/.test(value)) return false;
  try {
    const url = new URL(value);
    return Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function parseTracking(values: Record<string, string | undefined>): Parsed<Tracking> {
  const carrier = oneLine(values.carrier);
  const code = oneLine(values.trackingCode);
  const url = (values.trackingUrl ?? "").trim();
  const fields: Fields = {};
  if (!carrier) fields.carrier = "Indicá la empresa de envío.";
  else if (carrier.length > CARRIER_MAX) fields.carrier = `Hasta ${CARRIER_MAX} caracteres.`;
  if (code.length > TRACKING_CODE_MAX) fields.trackingCode = `Hasta ${TRACKING_CODE_MAX} caracteres.`;
  if (url && !isTrackingUrl(url)) fields.trackingUrl = "Enlace https:// válido o vacío.";
  return Object.keys(fields).length ? { ok: false, fields } : { ok: true, value: { carrier, code, url } };
}

export type PaidCancel = { reason: string; restock: boolean; goodsReturned: boolean };

/** `restock` is "restock" or "none": there is no default, a person chooses. */
export function parsePaidCancel(values: Record<string, string | undefined>, shipped: boolean): Parsed<PaidCancel> {
  const reason = normalizeText(values.note);
  const goodsReturned = values.goodsReturned === "on";
  const fields: Fields = {};
  if (!reason) fields.note = "Contá por qué se cancela.";
  else if (reason.length > CANCEL_REASON_MAX) fields.note = `Hasta ${CANCEL_REASON_MAX} caracteres.`;
  if (values.restock !== "restock" && values.restock !== "none") fields.restock = "Elegí qué pasa con el stock.";
  else if (values.restock === "restock" && shipped && !goodsReturned) fields.goodsReturned = "Solo se repone stock si la mercadería ya volvió.";
  return Object.keys(fields).length ? { ok: false, fields } : { ok: true, value: { reason, restock: values.restock === "restock", goodsReturned } };
}

export type NewRefund = { amountMinor: number; method: RefundMethod; reference: string; note: string; idempotencyKey: string };

/** Pesos as typed ("1500" or "1500,50"); thousands separators are refused rather than guessed. */
function pesosToMinor(value: string): number | null {
  const match = /^(\d{1,10})(?:[.,](\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const minor = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return minor > 0 ? minor : null;
}

export function parseRefund(values: Record<string, string | undefined>): Parsed<NewRefund> {
  const amountMinor = pesosToMinor(values.amount ?? "");
  const method = REFUND_METHODS.find((option) => option.value === values.method);
  const reference = oneLine(values.reference);
  const note = normalizeText(values.note);
  const idempotencyKey = (values.idempotencyKey ?? "").trim();
  const fields: Fields = {};
  if (amountMinor === null) fields.amount = "Importe en pesos, sin separador de miles (ej.: 1500 o 1500,50).";
  if (!method) fields.method = "Elegí cómo se devolvió.";
  if (reference.length > REFUND_REFERENCE_MAX) fields.reference = `Hasta ${REFUND_REFERENCE_MAX} caracteres.`;
  if (!note) fields.note = "Contá el motivo del reembolso.";
  else if (note.length > REFUND_NOTE_MAX) fields.note = `Hasta ${REFUND_NOTE_MAX} caracteres.`;
  if (idempotencyKey.length < 8 || idempotencyKey.length > 120) fields.idempotencyKey = "Cerrá el formulario y volvé a abrirlo.";
  if (amountMinor === null || !method || Object.keys(fields).length) return { ok: false, fields };
  return { ok: true, value: { amountMinor, method: method.value, reference, note, idempotencyKey } };
}
