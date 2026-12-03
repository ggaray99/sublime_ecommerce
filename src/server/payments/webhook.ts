import { createHmac, timingSafeEqual } from "node:crypto";
import type { QueryFn } from "../db/client.ts";
import { OrderError, orderTotalMinor, type Order, type OrderRepository, type OrderStatus } from "../orders/repository.ts";
import type { AnomalyKind } from "./anomalies.ts";
import type { MercadoPagoOrder } from "./mercadopago.ts";

/** Orders API: every transaction processed, i.e. the order is paid. */
const PAID = "processed";
/** Mercado Pago order states that never change into a payment. */
const FINAL = [PAID, "canceled", "expired", "refunded", "charged_back", "not_found"];
/** The history note of a confirmation made by a Mercado Pago payment: it says which one paid. */
const confirmationNote = (paymentId: string) => `Mercado Pago, pago ${paymentId}.`;

/**
 * Mercado Pago's x-signature ("ts=…,v1=…"): HMAC-SHA256 (hex) with the
 * application's webhook secret over "id:<data.id>;request-id:<x-request-id>;ts:<ts>;".
 * Alphanumeric ids (Orders API: "ORD…") go in lowercase per the docs; the id as
 * sent is accepted too, so a casing difference never rejects a genuine notice.
 * A missing value is left out of the template.
 */
export function verifyWebhookSignature(input: { signature: string | null; requestId: string | null; dataId: string | null; secret: string }): boolean {
  const parts = Object.fromEntries(
    (input.signature ?? "").split(",").map((part) => {
      const [name, ...value] = part.split("=");
      return [name.trim(), value.join("=").trim()];
    }),
  );
  const { ts, v1 } = parts as { ts?: string; v1?: string };
  if (!ts || !v1 || !/^[0-9a-f]{64}$/i.test(v1)) return false;

  const received = Buffer.from(v1, "hex");
  const matches = (id: string | null) => {
    const manifest = (id ? `id:${id};` : "") + (input.requestId ? `request-id:${input.requestId};` : "") + `ts:${ts};`;
    return timingSafeEqual(createHmac("sha256", input.secret).update(manifest).digest(), received);
  };
  return matches(input.dataId?.toLowerCase() ?? null) || (input.dataId !== null && input.dataId !== input.dataId.toLowerCase() && matches(input.dataId));
}

/** Last known state of each Mercado Pago order (repeated or out-of-order webhooks just overwrite it). */
export function createPaymentRepository(sql: QueryFn) {
  return {
    async record(payment: MercadoPagoOrder, orderId: string): Promise<void> {
      await sql.query(
        `INSERT INTO payments (provider, external_id, order_id, status, status_detail, amount_minor, currency)
         VALUES ('mercadopago', $1, $2, $3, $4, $5, $6)
         ON CONFLICT (provider, external_id) DO UPDATE SET
           status = EXCLUDED.status, status_detail = EXCLUDED.status_detail, amount_minor = EXCLUDED.amount_minor,
           currency = EXCLUDED.currency, updated_at = now()`,
        [payment.id, orderId, payment.status.slice(0, 40), payment.statusDetail.slice(0, 120), payment.paidAmountMinor, payment.currency.slice(0, 3)],
      );
    },

    /** A checkout just started (status "created"): never overwrites what a notice already reported. */
    async recordStarted(externalId: string, orderId: string): Promise<void> {
      await sql.query(
        `INSERT INTO payments (provider, external_id, order_id, status, amount_minor, currency)
         VALUES ('mercadopago', $1, $2, 'created', 0, '')
         ON CONFLICT (provider, external_id) DO NOTHING`,
        [externalId, orderId],
      );
    },

    /**
     * Payments to ask Mercado Pago about, quiet for a few minutes (a notice normally
     * arrives in seconds):
     * - unfinished checkouts started in the last day, for an order still awaiting
     *   payment (an expired one may pay late);
     * - paid ones of the last 30 days that neither confirmed their order nor were
     *   flagged as an anomaly: the confirmation failed and must not be lost.
     */
    async awaitingCheck(limit: number): Promise<string[]> {
      const rows = await sql.query(
        `SELECT p.external_id FROM payments p JOIN orders o ON o.id = p.order_id
         WHERE p.provider = 'mercadopago'
           AND p.updated_at < now() - interval '2 minutes'
           AND (
             (p.status NOT IN (${FINAL.map((_, index) => `$${index + 2}`).join(", ")})
               AND o.status IN ('pending_payment', 'expired')
               AND p.created_at > now() - interval '24 hours')
             OR
             (p.status = $2
               AND p.created_at > now() - interval '30 days'
               AND NOT EXISTS (SELECT 1 FROM payment_anomalies a WHERE a.provider = p.provider AND a.external_id = p.external_id)
               AND NOT EXISTS (SELECT 1 FROM order_events e WHERE e.order_id = p.order_id AND e.actor = 'mercadopago'
                                 AND e.to_status = 'paid' AND strpos(e.note, 'Mercado Pago, pago ' || p.external_id || '.') > 0))
           )
         ORDER BY p.updated_at
         LIMIT $1`,
        [limit, ...FINAL],
      );
      return (rows as { external_id: string }[]).map((row) => row.external_id);
    },

    /** A check that failed: waits for the next quiet window; "not_found" stops the checks, but never erases a paid state. */
    async markChecked(externalId: string, status?: "not_found"): Promise<void> {
      await sql.query(
        "UPDATE payments SET status = CASE WHEN status = $3 THEN status ELSE coalesce($2, status) END, updated_at = now() WHERE provider = 'mercadopago' AND external_id = $1",
        [externalId, status ?? null, PAID],
      );
    },

    /** Whether this payment is the one that moved the order (to paid, or to review for lack of stock). */
    async movedOrder(orderId: string, paymentId: string): Promise<boolean> {
      const rows = await sql.query(
        "SELECT 1 FROM order_events WHERE order_id = $1 AND actor = $2 AND to_status IN ('paid', 'needs_review') AND strpos(note, $3) > 0 LIMIT 1",
        [orderId, MERCADOPAGO_ACTOR, confirmationNote(paymentId)],
      );
      return rows.length > 0;
    },

    /** Money received for this order that no one gave back, whatever happened to the order. */
    async hasPaid(orderId: string): Promise<boolean> {
      const rows = await sql.query("SELECT 1 FROM payments WHERE provider = 'mercadopago' AND order_id = $1 AND status = $2 LIMIT 1", [orderId, PAID]);
      return rows.length > 0;
    },

    /** Keeps a problem for a person to resolve. A repeated notice only refreshes it: a resolved one stays resolved. */
    async flag(payment: MercadoPagoOrder, orderId: string, kind: AnomalyKind): Promise<void> {
      await sql.query(
        `INSERT INTO payment_anomalies (order_id, provider, external_id, kind, amount_minor, currency)
         VALUES ($1, 'mercadopago', $2, $3, $4, $5)
         ON CONFLICT (provider, external_id, kind) DO UPDATE SET last_seen_at = now()`,
        [orderId, payment.id, kind, payment.paidAmountMinor, payment.currency.slice(0, 3)],
      );
    },
  };
}

export type PaymentRepository = ReturnType<typeof createPaymentRepository>;

/**
 * - paid / needs_review: the order moved (needs_review = late payment without stock).
 * - duplicate: this same payment already confirmed the order (repeated webhook or two at once).
 * - recorded: not paid yet (created, action required, failed, expired…): the order waits.
 * - mismatch: paid but the amount or currency differs from the order. Never applied.
 * - conflict: money that needs a person: paid for a cancelled or under-review order, a
 *   payment for an order something else already paid (double charge) or converted from
 *   a custom request, or a refund or chargeback of a paid order.
 * - ignored: the reference is not one of our orders.
 *
 * mismatch, conflict and needs_review leave a payment anomaly (anomalies.ts).
 */
export type ReconcileOutcome = "paid" | "needs_review" | "duplicate" | "recorded" | "mismatch" | "conflict" | "ignored";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MERCADOPAGO_ACTOR = "mercadopago";
/** Orders that had money: a refund or chargeback of them is a problem to look at. */
const HAD_PAYMENT: readonly OrderStatus[] = ["paid", "shipped", "fulfilled", "needs_review"];
/** Cancelled by a person after its payment was applied (with the stock decision). */
const cancelledAfterPayment = (order: Order) => order.status === "cancelled" && (order.cancelledFrom === "paid" || order.cancelledFrom === "shipped");
const awaitsPayment = (status: OrderStatus) => status === "pending_payment" || status === "expired";

type ReconcileDeps = { getOrder: (id: string) => Promise<MercadoPagoOrder>; orders: OrderRepository; payments: PaymentRepository };

async function flag(deps: ReconcileDeps, payment: MercadoPagoOrder, orderId: string, kind: AnomalyKind): Promise<void> {
  console.error(`[mercadopago] Mercado Pago order ${payment.id}, store order ${orderId}: anomaly ${kind}`);
  await deps.payments.flag(payment, orderId, kind);
}

/** A paid payment for an order that no longer awaits payment. */
async function settledOrder(deps: ReconcileDeps, payment: MercadoPagoOrder, order: Order): Promise<ReconcileOutcome> {
  const own = await deps.payments.movedOrder(order.id, payment.id);
  // A repeated notice of the payment that had confirmed it is not new money.
  if (own && cancelledAfterPayment(order)) return "duplicate";
  if (order.status === "cancelled") {
    await flag(deps, payment, order.id, "paid_cancelled");
    return "conflict";
  }
  if (own && order.status !== "needs_review") return "duplicate";
  await flag(deps, payment, order.id, own ? "paid_without_stock" : "double_charge");
  return "conflict";
}

/** Applies one Mercado Pago order, always fetched from the API (the notification body is never trusted). */
export async function reconcilePayment(deps: ReconcileDeps, mercadoPagoOrderId: string): Promise<ReconcileOutcome> {
  const payment = await deps.getOrder(mercadoPagoOrderId);
  if (!UUID.test(payment.externalReference)) return "ignored";
  // Only a missing order is ignored: a database failure must be retried, never swallowed.
  const order = await deps.orders.getOrder(payment.externalReference).catch((error: unknown) => {
    if (error instanceof OrderError && error.code === "not_found") return null;
    throw error;
  });
  if (!order) return "ignored";

  // Anomalies are saved before the payment state: if saving fails, the notice is retried.
  // A refund of a cancelled order is the expected outcome; a chargeback never is.
  if (
    (payment.status === "refunded" || payment.status === "charged_back") &&
    (HAD_PAYMENT.includes(order.status) || (payment.status === "charged_back" && cancelledAfterPayment(order)))
  ) {
    await flag(deps, payment, order.id, payment.status);
    await deps.payments.record(payment, order.id);
    return "conflict";
  }
  if (payment.status === PAID && (payment.currency !== "ARS" || payment.paidAmountMinor !== orderTotalMinor(order))) {
    await flag(deps, payment, order.id, "amount_mismatch");
    await deps.payments.record(payment, order.id);
    return "mismatch";
  }
  // An order converted from a request is charged by hand and never offers a checkout:
  // a payment for it is money a person has to look at, never applied.
  if (payment.status === PAID && order.customRequestId) {
    await flag(deps, payment, order.id, order.status === "cancelled" ? "paid_cancelled" : "double_charge");
    await deps.payments.record(payment, order.id);
    return "conflict";
  }
  // Saved before confirming: if the confirmation fails, the periodic check finds it.
  await deps.payments.record(payment, order.id);
  if (payment.status !== PAID) return "recorded";
  if (!awaitsPayment(order.status)) return settledOrder(deps, payment, order);

  let status: OrderStatus;
  try {
    status = await deps.orders.confirmPayment(MERCADOPAGO_ACTOR, order.id, confirmationNote(payment.id));
  } catch (error) {
    if (!(error instanceof OrderError) || error.code !== "invalid_transition") throw error;
    // The order changed meanwhile (this notice twice, another payment, a cancel): look again.
    const current = await deps.orders.getOrder(order.id);
    if (awaitsPayment(current.status)) throw error;
    return settledOrder(deps, payment, current);
  }
  if (status === "paid") return "paid";
  await flag(deps, payment, order.id, "paid_without_stock");
  return "needs_review";
}
