/**
 * Builds a queued message at send time from the current records: the private link
 * (never stored) and the real state. A notice that the state has already overtaken
 * is skipped with its reason instead of telling the customer something untrue.
 */
import { createCustomRequestRepository, depositDueMinor, pendingMinor, requestNumber, type CustomRequestDetail } from "../custom-requests/repository.ts";
import type { QueryFn } from "../db/client.ts";
import { createMarketingRepository } from "../marketing/repository.ts";
import { REFUND_METHODS } from "../orders/lifecycle-fields.ts";
import { paymentGuidance } from "../orders/payment-guidance.ts";
import { createOrderRepository, orderNumber, orderTotalMinor, type OrderDetail } from "../orders/repository.ts";
import { createContactRepository } from "../settings/contact.ts";
import { createPaymentSettingsRepository } from "../settings/payments.ts";
import { createShippingRepository } from "../shipping/repository.ts";
import type { EmailConfig } from "./config.ts";
import type { EmailMessage } from "./log.ts";
import * as templates from "./templates.ts";
import type { Composed } from "./templates.ts";

export type Composition = (Composed & { from?: string; headers?: Record<string, string> }) | { skip: string };

const OVERTAKEN = "El estado cambió antes de enviarse: el aviso quedó desactualizado.";
const skip = (reason = OVERTAKEN): Composition => ({ skip: reason });

type Deps = { sql: QueryFn; config: EmailConfig };

const text = (data: Record<string, unknown>, key: string) => (typeof data[key] === "string" ? (data[key] as string) : "");
const amount = (data: Record<string, unknown>, key: string) => (Number.isSafeInteger(Number(data[key])) ? Number(data[key]) : 0);

const orderFacts = (config: EmailConfig, order: OrderDetail): templates.OrderFacts => ({
  number: orderNumber(order),
  name: order.contactName,
  url: `${config.baseUrl}/pedido/${order.id}?t=${order.accessToken}`,
  items: order.items.map((item) => `${item.quantity} × ${item.name}${item.designName ? ` · ${item.designName}` : ""}`),
  totalMinor: orderTotalMinor(order),
  pickup: order.delivery.method === "pickup",
  status: order.status,
  expiresAt: order.customRequestId ? null : order.expiresAt,
  transfer: order.paymentPreference === "transfer",
});

/** How to pay an order that chose transfer or cash, with the shop's current settings. */
async function offlinePayment(sql: QueryFn, order: OrderDetail): Promise<templates.OrderFacts["payment"]> {
  if (order.status !== "pending_payment" || order.paymentPreference === "any" || order.customRequestId) return undefined;
  const [settings, pickup, contact] = await Promise.all([
    createPaymentSettingsRepository(sql).get(),
    createShippingRepository(sql).getPickup(),
    createContactRepository(sql).get(),
  ]);
  return paymentGuidance({ preference: order.paymentPreference, online: false, settings, pickup, contact });
}

async function composeOrder({ sql, config }: Deps, message: EmailMessage): Promise<Composition> {
  const order = await createOrderRepository(sql)
    .getOrder(text(message.data, "orderId"))
    .catch((error: unknown) => {
      if ((error as { code?: string }).code === "not_found") return null;
      throw error;
    });
  if (!order) return skip("El pedido ya no existe.");
  const facts = orderFacts(config, order);
  const is = (...statuses: string[]) => statuses.includes(order.status);
  const paymentStatus = async () => {
    const rows = (await sql.query("SELECT status FROM payments WHERE provider = 'mercadopago' AND external_id = $1", [text(message.data, "paymentId")])) as {
      status: string;
    }[];
    return rows[0]?.status ?? "";
  };
  switch (message.kind) {
    case "order.received":
      return is("cancelled") ? skip() : templates.orderReceived({ ...facts, payment: await offlinePayment(sql, order) });
    case "order.paid":
      // An order made from a request is paid through the request, whose own payment email already says it.
      if (order.customRequestId) return skip("El pago ya se confirmó con el aviso del encargo.");
      return is("paid", "shipped", "fulfilled") ? templates.orderPaid(facts) : skip();
    case "order.review":
      return is("needs_review") ? templates.orderReview(facts) : skip();
    case "payment.pending":
      return is("pending_payment") && ["processing", "in_process"].includes(await paymentStatus()) ? templates.paymentPending(facts) : skip();
    case "payment.rejected":
      return is("pending_payment") && ["failed", "rejected"].includes(await paymentStatus()) ? templates.paymentRejected(facts) : skip();
    case "order.preparing":
      return is("paid") && !order.readyAt ? templates.orderPreparing(facts) : skip();
    case "order.ready":
      return is("paid") && order.readyAt ? templates.orderReady(facts) : skip();
    case "order.shipped":
      return is("shipped") ? templates.orderShipped(facts, order.tracking) : skip();
    case "order.tracking_updated":
      return is("shipped", "fulfilled") ? templates.orderTrackingUpdated(facts, order.tracking) : skip();
    case "order.fulfilled":
      return is("fulfilled") ? templates.orderFulfilled(facts) : skip();
    case "order.cancelled":
      return is("cancelled") ? templates.orderCancelled(facts, Math.max(0, order.paidMinor - order.refundedMinor)) : skip();
    case "order.refunded": {
      const method = REFUND_METHODS.find((option) => option.value === text(message.data, "method"));
      return templates.orderRefunded(facts, amount(message.data, "amountMinor"), method?.label ?? "Otro");
    }
    default:
      return skip("Tipo de aviso desconocido.");
  }
}

async function composeRequest({ sql, config }: Deps, message: EmailMessage): Promise<Composition> {
  const request: CustomRequestDetail | null = await createCustomRequestRepository(sql)
    .get(text(message.data, "requestId"))
    .catch((error: unknown) => {
      if ((error as { code?: string }).code === "not_found") return null;
      throw error;
    });
  if (!request) return skip("El encargo ya no existe.");
  const facts = { number: requestNumber(request), name: request.contactName, url: `${config.baseUrl}/encargo/${request.id}?t=${request.accessToken}` };
  const is = (...statuses: string[]) => statuses.includes(request.status);
  switch (message.kind) {
    case "request.received":
      return is("cancelled") ? skip() : templates.requestReceived(facts);
    case "request.quoted":
      return is("quoted") && request.quoteMinor !== null && request.quoteVersion === amount(message.data, "quoteVersion")
        ? templates.requestQuoted(facts, { quoteMinor: request.quoteMinor, depositMinor: request.depositMinor, validUntil: request.quoteValidUntil, etaDays: request.quoteEtaDays })
        : skip();
    case "request.accepted":
      return is("accepted", "in_production", "delivered") ? templates.requestAccepted(facts, request.status === "accepted" ? depositDueMinor(request) : 0) : skip();
    case "request.declined":
      return is("declined") ? templates.requestDeclined(facts) : skip();
    case "request.payment":
      // The amounts of that payment, as recorded with it.
      return templates.requestPayment(facts, text(message.data, "paymentKind"), amount(message.data, "amountMinor"), amount(message.data, "pendingMinor"));
    case "request.production":
      return is("in_production") && !request.finishedAt ? templates.requestProduction(facts) : skip();
    case "request.finished":
      return is("in_production") && request.finishedAt ? templates.requestFinished(facts, pendingMinor(request)) : skip();
    case "request.delivered":
      return is("delivered") ? templates.requestDelivered(facts, pendingMinor(request)) : skip();
    case "request.converted": {
      const order = await createOrderRepository(sql).getOrder(text(message.data, "orderId"));
      return order.status === "cancelled" ? skip() : templates.requestConverted(facts, orderNumber(order), orderFacts(config, order).url);
    }
    case "request.cancelled":
      return is("cancelled") ? templates.requestCancelled(facts, request.paidMinor) : skip();
    default:
      return skip("Tipo de aviso desconocido.");
  }
}

async function composeAnnouncement({ sql, config }: Deps, message: EmailMessage): Promise<Composition> {
  // Consent is checked again now: someone may have left since it was queued.
  const found = await createMarketingRepository(sql).announcementFor(text(message.data, "announcementId"), text(message.data, "authUserId"), message.recipient);
  if (!found) return skip("La persona ya no tiene consentimiento para recibir novedades.");
  const query = `t=${found.unsubscribeToken}`;
  return {
    ...templates.announcement({ ...found, unsubscribeUrl: `${config.baseUrl}/baja?${query}` }),
    from: config.marketingFrom,
    headers: { "List-Unsubscribe": `<${config.baseUrl}/baja/un-clic?${query}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  };
}

export async function composeQueued(deps: Deps, message: EmailMessage): Promise<Composition> {
  if (message.category === "marketing") return composeAnnouncement(deps, message);
  if (message.kind === "account.welcome") return templates.accountWelcome(message.recipientName, `${deps.config.baseUrl}/cuenta`);
  if (message.kind === "account.password_changed") return templates.accountPasswordChanged(message.recipientName, `${deps.config.baseUrl}/recuperar`);
  if (message.kind.startsWith("request.")) return composeRequest(deps, message);
  if (message.kind.startsWith("order.") || message.kind.startsWith("payment.")) return composeOrder(deps, message);
  return skip("Tipo de aviso desconocido.");
}
