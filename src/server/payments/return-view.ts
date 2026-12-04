import type { OrderStatus } from "../orders/repository.ts";

export type PaymentNotice = { ok: boolean; text: string };

/**
 * Mercado Pago's return (back_urls, ?status=). The URL is never proof of payment:
 * it only decides what the page says and whether paying again is offered. The
 * order is confirmed by the webhook.
 */
const UNDER_WAY: Record<string, string> = {
  approved: "Mercado Pago informa tu pago como aprobado. Estamos confirmando el pedido: no vuelvas a pagar y actualizá la página en unos segundos.",
  in_process: "Tu pago está en revisión en Mercado Pago. Esta página muestra la confirmación cuando se acredite: no vuelvas a pagar.",
  pending: "Tu pago quedó pendiente en Mercado Pago. Esta página muestra la confirmación cuando se acredite: no vuelvas a pagar.",
};
const NOT_PAID: Record<string, string> = {
  rejected: "Mercado Pago rechazó el pago. Podés intentarlo de nuevo con otro medio.",
  null: "No se completó el pago. Podés intentarlo de nuevo antes de que venza la reserva.",
};
export const PAYMENT_RECEIVED =
  "Ya recibimos un pago de este pedido y lo estamos revisando. No vuelvas a pagar: actualizá la página en unos minutos o escribinos.";

/** Results of the "Pagar con Mercado Pago" action (?pago=). */
const ACTION_NOTICES: Record<string, PaymentNotice> = {
  confirming: { ok: true, text: PAYMENT_RECEIVED },
  not_payable: { ok: false, text: "Este pedido ya no se puede pagar online (ya se pagó, venció o se paga por otro medio)." },
  not_connected: { ok: false, text: "El pago online no está disponible en este momento. Probá de nuevo más tarde o comunicate con la tienda antes de que venza la reserva." },
  unavailable: { ok: false, text: "No pudimos abrir Mercado Pago. Probá de nuevo en unos segundos." },
};

/** Statuses where a received payment may still be waiting to be applied or reviewed. */
const AWAITING: readonly OrderStatus[] = ["pending_payment", "expired", "needs_review"];

/**
 * The notice of the order page: the pay action's result (?pago=) or Mercado
 * Pago's return. "We are reviewing your payment" stays in the URL, so it is
 * dropped once the order moved on.
 */
export function paymentPageNotice(pago: string | undefined, orderStatus: OrderStatus, fallback: PaymentNotice | undefined): PaymentNotice | undefined {
  if (!pago || !Object.hasOwn(ACTION_NOTICES, pago) || (pago === "confirming" && !AWAITING.includes(orderStatus))) return fallback;
  return ACTION_NOTICES[pago];
}

export type PaymentReturnView = {
  /** Offer "Pagar con Mercado Pago". */
  showPay: boolean;
  /** A payment is being confirmed: say so instead of asking for one. */
  confirming: boolean;
  notice: PaymentNotice | undefined;
};

export function paymentReturnView(input: { orderStatus: OrderStatus; returnStatus?: string; hasPaid: boolean; payable: boolean }): PaymentReturnView {
  if (input.orderStatus !== "pending_payment") return { showPay: false, confirming: false, notice: undefined };
  if (input.hasPaid) return { showPay: false, confirming: true, notice: { ok: true, text: PAYMENT_RECEIVED } };
  const status = input.returnStatus ?? "";
  if (Object.hasOwn(UNDER_WAY, status)) return { showPay: false, confirming: true, notice: { ok: true, text: UNDER_WAY[status] } };
  return { showPay: input.payable, confirming: false, notice: Object.hasOwn(NOT_PAID, status) ? { ok: false, text: NOT_PAID[status] } : undefined };
}
