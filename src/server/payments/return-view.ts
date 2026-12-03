import type { OrderStatus } from "../orders/repository.ts";

export type PaymentNotice = { ok: boolean; text: string };

/**
 * Mercado Pago's return (back_urls, ?status=). The URL is never proof of payment:
 * it only decides what the page says and whether paying again is offered. The
 * order is confirmed by the webhook.
 */
const UNDER_WAY: Record<string, string> = {
  approved: "Mercado Pago informa tu pago como aprobado. Estamos confirmando el pedido: no vuelvas a pagar y actualizá la página en unos segundos.",
  in_process: "Tu pago está en revisión en Mercado Pago. Te avisamos apenas se acredite: no vuelvas a pagar.",
  pending: "Tu pago quedó pendiente en Mercado Pago. Te avisamos apenas se acredite: no vuelvas a pagar.",
};
const NOT_PAID: Record<string, string> = {
  rejected: "Mercado Pago rechazó el pago. Podés intentarlo de nuevo con otro medio.",
  null: "No se completó el pago. Podés intentarlo de nuevo antes de que venza la reserva.",
};
export const PAYMENT_RECEIVED =
  "Ya recibimos un pago de este pedido y lo estamos revisando. No vuelvas a pagar: actualizá la página en unos minutos o escribinos.";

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
