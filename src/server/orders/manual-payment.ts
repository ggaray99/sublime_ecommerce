import type { OrderRepository, OrderStatus } from "./repository.ts";
import { MERCADOPAGO_ACTOR } from "../payments/webhook.ts";
import { JUSTIFICATION_MAX, MANUAL_PAYMENT_METHODS, REFERENCE_MAX } from "./manual-payment-fields.ts";

/**
 * "Confirmar pago" by a person: always with the payment method and why, kept in
 * the order history. Mercado Pago confirms through payments/webhook.ts instead.
 */
export type ManualPaymentValues = { paymentMethod?: string; reference?: string; justification?: string };
export type ManualPaymentFields = { paymentMethod?: string; reference?: string; justification?: string };
export type ParsedManualPayment = { ok: true; note: string } | { ok: false; fields: ManualPaymentFields };

export function parseManualPayment(values: ManualPaymentValues): ParsedManualPayment {
  const method = MANUAL_PAYMENT_METHODS.find((option) => option.value === values.paymentMethod);
  const reference = (values.reference ?? "").replace(/\s+/g, " ").trim();
  const justification = (values.justification ?? "").replace(/\s+/g, " ").trim();
  const fields: ManualPaymentFields = {};
  if (!method) fields.paymentMethod = "Elegí cómo se pagó.";
  if (reference.length > REFERENCE_MAX) fields.reference = `Hasta ${REFERENCE_MAX} caracteres.`;
  if (!justification) fields.justification = "Contá cómo verificaste el pago.";
  else if (justification.length > JUSTIFICATION_MAX) fields.justification = `Hasta ${JUSTIFICATION_MAX} caracteres.`;
  if (!method || Object.keys(fields).length) return { ok: false, fields };
  const note = ["Pago manual.", `Medio: ${method.label}.`, reference && `Referencia: ${reference}.`, `Justificación: ${justification}`];
  return { ok: true, note: note.filter(Boolean).join(" ") };
}

export type ManualPaymentResult = { ok: true; status: OrderStatus } | { ok: false; fields: ManualPaymentFields };

/** Validates and applies the same transition as any confirmed payment (confirmPayment). */
export async function confirmManualPayment(
  orders: Pick<OrderRepository, "confirmPayment">,
  actor: string,
  orderId: string,
  values: ManualPaymentValues,
): Promise<ManualPaymentResult> {
  if (actor === MERCADOPAGO_ACTOR) throw new Error("A manual payment needs a person as actor.");
  const parsed = parseManualPayment(values);
  if (!parsed.ok) return parsed;
  return { ok: true, status: await orders.confirmPayment(actor, orderId, parsed.note) };
}
