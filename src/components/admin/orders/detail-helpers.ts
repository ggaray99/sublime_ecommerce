import type { Delivery, Order, OrderDetail, OrderEvent, OrderEventKind, OrderItem, OrderStatus } from "../../../server/orders/repository.ts";
import { DELIVERY_STATE, orderDeliveryState, orderPaymentState, PAYMENT_STATE, type PaymentState, type StateTone } from "../../../server/orders/status-view.ts";

/*
 * Pure rules of the admin order detail page (tested in
 * tests/admin-order-detail.test.mjs). Display only: no state or transition
 * lives here; the server action and the repository keep the rules.
 */

type DeliveryMethod = Delivery["method"];

const ACTORS: Record<string, string> = {
  checkout: "Checkout de la tienda",
  system: "Sistema (vencimiento automático)",
  mercadopago: "Mercado Pago",
};

/** Who made an order event, readable; admin emails stay as they are. */
export const actorLabel = (actor: string): string => ACTORS[actor] ?? actor;

const ORDER_STATUS_SET = new Set<string>(["pending_payment", "paid", "shipped", "fulfilled", "cancelled", "expired", "needs_review"]);

/** Tone of an event by its target status: delivery steps use the delivery view, the rest the payment view. */
export function eventTone(status: string, method: DeliveryMethod): StateTone {
  if (!ORDER_STATUS_SET.has(status)) return "neutral";
  const known = status as OrderStatus;
  if (known === "shipped" || known === "fulfilled") return DELIVERY_STATE[orderDeliveryState(known, method)].tone;
  return PAYMENT_STATE[orderPaymentState(known)].tone;
}

export type OrderTimelineEntry = {
  id: string;
  label: string;
  previousLabel: string | null;
  actor: string;
  note: string;
  time: Date;
  tone: StateTone;
};

/** History rows that keep the status: what happened instead of a status name. */
export const EVENT_KIND: Record<Exclude<OrderEventKind, "status">, { label: string; tone: StateTone }> = {
  preparing: { label: "En preparación", tone: "info" },
  ready_for_pickup: { label: "Listo para retirar", tone: "info" },
  tracking_updated: { label: "Seguimiento corregido", tone: "neutral" },
  refund_recorded: { label: "Reembolso registrado", tone: "warning" },
  restocked: { label: "Stock repuesto", tone: "neutral" },
};

/** The order events for the Timeline, newest first (the repository returns them oldest first). */
export function orderTimelineEntries(events: readonly OrderEvent[], method: DeliveryMethod, labels: Record<string, string>): OrderTimelineEntry[] {
  const name = (status: string) => labels[status] ?? status;
  return events
    .map((event, index) => {
      const step = event.kind && event.kind !== "status" ? EVENT_KIND[event.kind] : null;
      return {
        id: `${index}-${event.createdAt.getTime()}`,
        label: step ? step.label : name(event.toStatus),
        previousLabel: !step && event.fromStatus ? name(event.fromStatus) : null,
        actor: actorLabel(event.actor),
        note: event.note,
        time: event.createdAt,
        tone: step ? step.tone : eventTone(event.toStatus, method),
      };
    })
    .reverse();
}

/** What the customer chose at checkout. */
export const paymentPreferenceLabel = (preference: Order["paymentPreference"]): string =>
  preference === "transfer" ? "Transferencia" : preference === "cash" ? "Efectivo al retirar" : "Mercado Pago o transferencia";

// Checkout Pro (Orders API) and classic payment statuses, as stored in payments.status.
const MERCADOPAGO_STATUS: Record<string, string> = {
  approved: "Aprobado",
  processed: "Aprobado",
  pending: "Pendiente",
  created: "Iniciado",
  in_process: "En proceso",
  processing: "En proceso",
  action_required: "Requiere acción del cliente",
  rejected: "Rechazado",
  failed: "Rechazado",
  cancelled: "Cancelado",
  canceled: "Cancelado",
  expired: "Vencido",
  refunded: "Devuelto",
  charged_back: "Contracargo",
};

/** A Mercado Pago payment status in Spanish; unknown values are shown as stored. */
export const mercadoPagoStatusLabel = (status: string): string => MERCADOPAGO_STATUS[status] ?? status;

/** Tone of a Mercado Pago payment row. */
export function mercadoPagoStatusTone(status: string): StateTone {
  if (status === "approved" || status === "processed") return "success";
  if (status === "rejected" || status === "failed" || status === "charged_back") return "critical";
  if (status === "pending" || status === "in_process" || status === "processing" || status === "action_required" || status === "created") return "warning";
  return "neutral";
}

/** Argentina has no DST: UTC−3 all year. "dd/mm/aaaa HH:MM". */
export function argentinaDateTime(date: Date): string {
  const local = new Date(date.getTime() - 3 * 60 * 60 * 1000);
  const [day, time] = local.toISOString().split("T");
  return `${day.split("-").reverse().join("/")} ${time.slice(0, 5)}`;
}

/** Deadline of a pending order's stock reservation: "Reserva hasta dd/mm HH:MM". */
export function reservationText(expiresAt: Date): string {
  const [date, time] = argentinaDateTime(expiresAt).split(" ");
  return `Reserva hasta ${date.slice(0, 5)} ${time}`;
}

/** What each payment state means for the person handling the order (needs_review has its own callout). */
export const PAYMENT_EXPLANATION: Record<PaymentState, string> = {
  pending: "Todavía no se registró el pago. El stock queda reservado hasta que venza la reserva.",
  paid: "El pago está confirmado y el stock reservado pasó a venta.",
  review: "El pago llegó después de que venció la reserva y no alcanzó el stock.",
  expired: "La reserva venció sin pago y el stock se liberó. Si el pago llegó igual, podés confirmarlo como pago tardío.",
  cancelled: "El pedido está cancelado: no se espera ningún pago.",
};

/** The payment badge of one order: a conversion partly covered by its request's payments says so. */
export function paymentBadge(order: Pick<OrderDetail, "status" | "customRequestId" | "paidMinor">): { label: string; tone: StateTone } {
  if (order.customRequestId && order.status === "pending_payment" && order.paidMinor > 0) return { label: "Pago parcial", tone: "warning" };
  return PAYMENT_STATE[orderPaymentState(order.status)];
}

/** PAYMENT_EXPLANATION, except for an order converted from a request: no reservation, and its money lives there. */
export function paymentExplanation(order: Pick<Order, "status" | "customRequestId">): string {
  const state = orderPaymentState(order.status);
  if (!order.customRequestId || state === "cancelled") return PAYMENT_EXPLANATION[state];
  return state === "pending"
    ? "Los pagos se registran en el encargo y el pedido queda pagado cuando cubren el total. No reserva stock ni vence."
    : "Los pagos registrados en el encargo cubren el total. El pedido no usa stock.";
}

/** Options of a line, as the order summary shows them: design lines ("Design · Kind") list them apart; named combos do not. */
export function lineOptionsText(item: Pick<OrderItem, "name" | "designId" | "options">): string | null {
  const entries = Object.entries(item.options);
  if (!entries.length || (!item.designId && item.name.includes("·"))) return null;
  return entries.map(([name, value]) => `${name} ${value}`).join(" · ");
}

/** Shipping row wording of the order summary; null means "show the amount". */
export function shippingCostLabel(order: { shippingMinor: number | null; delivery: Pick<Delivery, "method">; shipping: Pick<NonNullable<Order["shipping"]>, "free"> | null }): string | null {
  if (order.shippingMinor === null) return order.delivery.method === "shipping" ? "A confirmar" : "Sin cargo";
  if (order.shippingMinor === 0) return order.shipping?.free ? "Gratis" : "Sin cargo";
  return null;
}

export type OrderIntent = "cancel" | "cancel_paid" | "prepare" | "ready" | "ship" | "tracking" | "fulfill" | "restock";
export type OrderActionOption = { intent: OrderIntent; label: string };

const CANCEL: OrderActionOption = { intent: "cancel", label: "Cancelar pedido" };
const CANCEL_PAID: OrderActionOption = { intent: "cancel_paid", label: "Cancelar pedido" };
const PREPARE: OrderActionOption = { intent: "prepare", label: "Marcar en preparación" };
const READY: OrderActionOption = { intent: "ready", label: "Marcar listo para retirar" };
const SHIP: OrderActionOption = { intent: "ship", label: "Marcar enviado" };
const TRACKING: OrderActionOption = { intent: "tracking", label: "Corregir seguimiento" };
const FULFILL: OrderActionOption = { intent: "fulfill", label: "Marcar entregado" };
const RESTOCK: OrderActionOption = { intent: "restock", label: "Reponer stock" };

/** "Confirmar pago" by hand has its own dialog (manual-payment-action.tsx); null when the status does not allow it. */
export function manualPaymentCopy(status: OrderStatus, code: string): { label: string; title: string; description: string } | null {
  if (status === "pending_payment") {
    return {
      label: "Confirmar pago",
      title: `¿Confirmar el pago de ${code}?`,
      description: "La reserva de stock pasa a ser una venta y el pedido queda pagado, listo para enviar o retirar.",
    };
  }
  if (status === "expired") {
    return {
      label: "Confirmar pago tardío",
      title: `¿Confirmar el pago tardío de ${code}?`,
      description: "La reserva ya venció. Si todavía hay stock, se toma y el pedido queda pagado; si no alcanza, el pedido queda en revisión para resolverlo con el cliente.",
    };
  }
  return null;
}

/**
 * The other actions each order allows (same as the repository's transitions), the
 * next logistic step first. Shipping orders go out with tracking before being
 * delivered. Refunds have their own action (refund-action.tsx).
 */
export function orderActionsFor(
  status: OrderStatus,
  method: DeliveryMethod,
  progress: Partial<Pick<Order, "preparingAt" | "readyAt" | "cancelledFrom" | "restockedAt" | "customRequestId">> = {},
): OrderActionOption[] {
  switch (status) {
    case "pending_payment":
    case "expired":
    case "needs_review":
      return [CANCEL];
    case "paid": {
      const prepare = progress.preparingAt ? [] : [PREPARE];
      if (method === "shipping") return [...prepare, SHIP, CANCEL_PAID];
      return progress.readyAt ? [FULFILL, CANCEL_PAID] : [...prepare, READY, FULFILL, CANCEL_PAID];
    }
    case "shipped":
      return [FULFILL, TRACKING, CANCEL_PAID];
    case "fulfilled":
      return method === "shipping" ? [TRACKING] : [];
    case "cancelled":
      // An order from a request never held stock.
      if (progress.customRequestId) return [];
      return (progress.cancelledFrom === "paid" || progress.cancelledFrom === "shipped") && !progress.restockedAt ? [RESTOCK] : [];
  }
}

/** The amount a refund form starts with: pesos as the form reads them ("1500" or "1500,50"). */
export const refundAmountInput = (minor: number): string =>
  minor % 100 ? `${Math.floor(minor / 100)},${String(minor % 100).padStart(2, "0")}` : String(minor / 100);
