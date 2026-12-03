/**
 * Turns events already recorded by the app into queued emails: order history,
 * Mercado Pago payment states and the custom request notices of the outbox
 * (read only: the webhook channel keeps its own status there). Only events
 * recorded after the system was installed (email_settings.enabled_at) and younger
 * than the maximum age; the event's dedup key makes every run idempotent.
 */
import type { QueryFn } from "../db/client.ts";

/** $1 = maximum age in hours. */
const WINDOW = `window_start AS (
  SELECT greatest(enabled_at, now() - make_interval(secs => $1)) AS since, make_interval(secs => $1) AS max_age FROM email_settings
)`;

const insert = (source: string) => `WITH ${WINDOW},
  found AS (${source}),
  queued AS (
    INSERT INTO email_messages (dedup_key, category, kind, recipient, recipient_name, data, expires_at)
    SELECT dedup_key, 'transactional', kind, recipient, left(recipient_name, 120), data, event_at + max_age
    FROM found ORDER BY event_at, dedup_key
    ON CONFLICT (dedup_key) DO NOTHING RETURNING 1
  )
  SELECT count(*)::int AS n FROM queued`;

/** One row per order event worth telling the buyer. */
const ORDER_EVENTS = insert(`
  SELECT CASE
           WHEN m.kind IN ('order.tracking_updated', 'order.refunded') THEN 'order-event:' || e.id
           ELSE 'order:' || o.id || ':' || m.kind
         END AS dedup_key,
         m.kind, o.contact_email AS recipient, o.contact_name AS recipient_name,
         jsonb_strip_nulls(jsonb_build_object('orderId', o.id, 'amountMinor', e.data -> 'amountMinor', 'method', e.data -> 'method')) AS data,
         e.created_at AS event_at, w.max_age
  FROM window_start w
  JOIN order_events e ON e.created_at > w.since
  JOIN orders o ON o.id = e.order_id
  CROSS JOIN LATERAL (SELECT CASE
    -- Only a checkout purchase is confirmed as received; other ways of creating an order are not.
    WHEN e.kind = 'status' AND e.from_status IS NULL AND e.to_status = 'pending_payment' AND e.actor = 'checkout' THEN 'order.received'
    -- Money confirmed by the backend (Mercado Pago's notice, or a person with justification).
    WHEN e.kind = 'status' AND e.from_status IN ('pending_payment', 'expired') AND e.to_status = 'paid' THEN 'order.paid'
    WHEN e.kind = 'status' AND e.from_status IN ('pending_payment', 'expired') AND e.to_status = 'needs_review' THEN 'order.review'
    WHEN e.kind = 'status' AND e.to_status = 'shipped' AND e.from_status IS DISTINCT FROM 'shipped' THEN 'order.shipped'
    WHEN e.kind = 'status' AND e.to_status = 'fulfilled' AND e.from_status IS DISTINCT FROM 'fulfilled' THEN 'order.fulfilled'
    WHEN e.kind = 'status' AND e.to_status = 'cancelled' AND e.from_status IS DISTINCT FROM 'cancelled' THEN 'order.cancelled'
    WHEN e.kind = 'preparing' THEN 'order.preparing'
    WHEN e.kind = 'ready_for_pickup' THEN 'order.ready'
    WHEN e.kind = 'tracking_updated' THEN 'order.tracking_updated'
    WHEN e.kind = 'refund_recorded' THEN 'order.refunded'
  END AS kind) m
  WHERE m.kind IS NOT NULL`);

/** A Mercado Pago attempt under review or rejected (an approval is only the order's own confirmation). */
const PAYMENT_STATES = insert(`
  SELECT 'payment:' || p.external_id || ':' || m.kind AS dedup_key, m.kind, o.contact_email AS recipient, o.contact_name AS recipient_name,
         jsonb_build_object('orderId', o.id, 'paymentId', p.external_id) AS data, p.updated_at AS event_at, w.max_age
  FROM window_start w
  JOIN payments p ON p.created_at > w.since
  JOIN orders o ON o.id = p.order_id AND o.status = 'pending_payment'
  CROSS JOIN LATERAL (SELECT CASE
    WHEN p.status IN ('processing', 'in_process') THEN 'payment.pending'
    WHEN p.status IN ('failed', 'rejected') THEN 'payment.rejected'
  END AS kind) m
  WHERE m.kind IS NOT NULL`);

const REQUEST_NOTICES = insert(`
  SELECT 'outbox:' || n.id AS dedup_key, m.kind, r.contact_email AS recipient, r.contact_name AS recipient_name,
         n.payload AS data, n.created_at AS event_at, w.max_age
  FROM window_start w
  JOIN notification_outbox n ON n.created_at > w.since AND n.kind LIKE 'request.%'
  JOIN custom_requests r ON r.id::text = n.payload ->> 'requestId'
  CROSS JOIN LATERAL (SELECT CASE n.kind
    WHEN 'request.created' THEN 'request.received'
    WHEN 'request.quoted' THEN 'request.quoted'
    WHEN 'request.accepted' THEN 'request.accepted'
    WHEN 'request.declined' THEN 'request.declined'
    WHEN 'request.payment_recorded' THEN 'request.payment'
    WHEN 'request.production_started' THEN 'request.production'
    WHEN 'request.finished' THEN 'request.finished'
    WHEN 'request.delivered' THEN 'request.delivered'
    WHEN 'request.cancelled' THEN 'request.cancelled'
    WHEN 'request.converted' THEN 'request.converted'
  END AS kind) m
  WHERE m.kind IS NOT NULL`);

export async function queueEventEmails(sql: QueryFn, maxAgeHours: number): Promise<number> {
  const seconds = Math.round(maxAgeHours * 3600);
  let queued = 0;
  for (const query of [ORDER_EVENTS, PAYMENT_STATES, REQUEST_NOTICES]) {
    const [row] = (await sql.query(query, [seconds])) as { n: number }[];
    queued += row?.n ?? 0;
  }
  return queued;
}
