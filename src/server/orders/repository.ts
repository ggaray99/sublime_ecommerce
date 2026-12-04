import { randomBytes } from "node:crypto";
import { formatPrice } from "../../lib/format.ts";
import { newestFirst } from "../db/list-filter.ts";
import type { QueryFn } from "../customers/repository.ts";
import type { PlacedDesign } from "../cart/quote.ts";
import { MOCKUP_KINDS } from "../../lib/designs/kinds.ts";
import { parseGarmentPlacement } from "../../lib/designs/mockups.ts";
import { CANCEL_REASON_MAX, normalizeText, REFUND_METHODS, type NewRefund, type RefundMethod } from "./lifecycle-fields.ts";
import type { OrderSearch, OrderSort } from "./order-search.ts";
import { deliveryFilterOf, paymentFilterOf, type StatusFilter } from "./status-view.ts";
import { durationLabel } from "../settings/payments.ts";

/** Minutes a checkout holds stock when the payment settings do not say otherwise. */
export const RESERVATION_MINUTES = 15;

/** What the customer chose at checkout; "any" = Mercado Pago, or arranged with the shop. */
export type OrderPaymentPreference = "any" | "transfer" | "cash";

export const ORDER_STATUSES = ["pending_payment", "paid", "shipped", "fulfilled", "cancelled", "expired", "needs_review"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export type Delivery =
  | { method: "pickup" }
  | {
      method: "shipping";
      address: { recipient: string; street: string; streetNumber: string; apartment: string; city: string; province: string; postalCode: string; notes: string };
    };

/** Shipping quote frozen at checkout. */
export type ShippingSnapshot = {
  method: "pickup" | "shipping";
  costMinor: number;
  label: string;
  ruleId: string | null;
  free: boolean;
  etaMinDays: number | null;
  etaMaxDays: number | null;
};

/** One promotion applied to an order (name and amount as they were). */
export type OrderPromotion = { promotionId: string; name: string; kind: string; amountMinor: number; coupon: string | null; freeShipping?: boolean };

export type Tracking = { carrier: string; code: string; url: string };

export type OrderItem = {
  sku: string;
  productId: string;
  name: string;
  options: Record<string, string>;
  quantity: number;
  unitPriceMinor: number;
  lineTotalMinor: number;
  /** Design printed on the base product (null for plain products) and its name as sold. */
  designId: string | null;
  designName: string | null;
  /** Where the customer placed the design (side, width and position in cm, with the base kind); null = the design's standard spot. */
  designPlacement: PlacedDesign | null;
};
/**
 * 'status' is a status change; the others record a step that keeps the status
 * (from = to). Every row is a point where a customer notification can hook.
 */
export type OrderEventKind = "status" | "preparing" | "ready_for_pickup" | "tracking_updated" | "refund_recorded" | "restocked";
export type OrderEvent = { kind?: OrderEventKind; fromStatus: string | null; toStatus: string; actor: string; note: string; createdAt: Date };

/** A refund made outside the panel, as a person recorded it. */
export type OrderRefund = { id: string; amountMinor: number; method: RefundMethod; reference: string; note: string; actor: string; createdAt: Date };

export type CancelledFrom = "pending_payment" | "expired" | "needs_review" | "paid" | "shipped";

export type Order = {
  id: string;
  number: number;
  accessToken: string;
  customerId: string | null;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  delivery: Delivery;
  status: OrderStatus;
  subtotalMinor: number;
  /** Promotions and coupon, frozen at checkout. */
  discountMinor: number;
  promotions: OrderPromotion[];
  couponCode: string | null;
  paymentPreference: OrderPaymentPreference;
  shippingMinor: number | null;
  shipping: ShippingSnapshot | null;
  tracking: Tracking | null;
  shippedAt: Date | null;
  /** Steps of a paid order; the status stays 'paid' meanwhile. */
  preparingAt: Date | null;
  readyAt: Date | null;
  /** Status it was cancelled from (null when not cancelled, or cancelled before 0032). */
  cancelledFrom: CancelledFrom | null;
  restockedAt: Date | null;
  /** Sum of the recorded refunds. */
  refundedMinor: number;
  /**
   * The custom request this order was converted from (null = a catalog order).
   * Such an order holds no stock, never expires, and its money is recorded on
   * the request (docs/admin-requests-operations.md).
   */
  customRequestId: string | null;
  /** Version of the accepted quote it was made from. */
  customQuoteVersion: number | null;
  notes: string;
  expiresAt: Date;
  createdAt: Date;
};

/** `paidMinor` is the money the store received for the order: the ceiling of its refunds. */
export type OrderDetail = Order & { items: OrderItem[]; events: OrderEvent[]; paidMinor: number; refunds: OrderRefund[] };

export type NewOrder = {
  idempotencyKey: string;
  customerId: string | null;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  delivery: Delivery;
  notes: string;
  /** Shipping quoted by the server (rules in 0009). */
  shipping: ShippingSnapshot;
  /** Lines already priced by the server quote (never by the browser). */
  lines: { sku: string; productId: string; name: string; quantity: number; unitPriceMinor: number; designId?: string | null; designName?: string | null; designPlacement?: PlacedDesign | null }[];
  /** Discount the server computed (src/lib/promotions.ts); 0 without promotions. */
  discountMinor?: number;
  promotions?: OrderPromotion[];
  couponCode?: string | null;
  paymentPreference?: OrderPaymentPreference;
  /** How long the stock is held (the payment settings); RESERVATION_MINUTES without it. */
  reservationMinutes?: number;
};

type OrderErrorCode = "not_found" | "invalid_transition" | "insufficient_stock" | "duplicate" | "coupon_exhausted" | "invalid_input" | "refund_exceeds_paid";

/** `changed: false` = the order was already like that (a repeated submit): nothing was written. */
export type StepResult = { changed: boolean };
export type RestockResult = StepResult & { restockedUnits: number };
export type RefundResult = StepResult & { remainingMinor: number };

export class OrderError extends Error {
  readonly code: OrderErrorCode;

  constructor(code: OrderErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

type OrderRow = {
  id: string;
  number: string | number;
  access_token: string;
  customer_id: string | null;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  delivery: Delivery;
  status: OrderStatus;
  subtotal_minor: string | number;
  discount_minor?: string | number;
  promotions?: OrderPromotion[];
  coupon_code?: string | null;
  payment_preference?: OrderPaymentPreference;
  shipping_minor: string | number | null;
  shipping: ShippingSnapshot | null;
  tracking: Tracking | null;
  shipped_at: Date | null;
  preparing_at?: Date | null;
  ready_at?: Date | null;
  cancelled_from?: CancelledFrom | null;
  restocked_at?: Date | null;
  refunded_minor?: string | number;
  custom_request_id?: string | null;
  custom_quote_version?: number | null;
  notes: string;
  expires_at: Date;
  created_at: Date;
};

const toOrder = (row: OrderRow): Order => ({
  id: row.id,
  number: Number(row.number),
  accessToken: row.access_token,
  customerId: row.customer_id,
  contactName: row.contact_name,
  contactEmail: row.contact_email,
  contactPhone: row.contact_phone,
  delivery: row.delivery,
  status: row.status,
  subtotalMinor: Number(row.subtotal_minor),
  discountMinor: Number(row.discount_minor ?? 0),
  promotions: row.promotions ?? [],
  couponCode: row.coupon_code ?? null,
  paymentPreference: row.payment_preference ?? "any",
  shippingMinor: row.shipping_minor === null ? null : Number(row.shipping_minor),
  shipping: row.shipping,
  tracking: row.tracking,
  shippedAt: row.shipped_at ? new Date(row.shipped_at) : null,
  preparingAt: row.preparing_at ? new Date(row.preparing_at) : null,
  readyAt: row.ready_at ? new Date(row.ready_at) : null,
  cancelledFrom: row.cancelled_from ?? null,
  restockedAt: row.restocked_at ? new Date(row.restocked_at) : null,
  refundedMinor: Number(row.refunded_minor ?? 0),
  customRequestId: row.custom_request_id ?? null,
  customQuoteVersion: row.custom_quote_version ?? null,
  notes: row.notes,
  expiresAt: new Date(row.expires_at),
  createdAt: new Date(row.created_at),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pgCode = (error: unknown) => (error as { code?: string } | null)?.code;
const pgConstraint = (error: unknown) => (error as { constraint?: string } | null)?.constraint ?? "";

/** order_events.note holds 500 characters: a longer note is cut, never an error. */
const HISTORY_NOTE_MAX = 500;
const historyNote = (note: string) => Array.from(note).slice(0, HISTORY_NOTE_MAX).join("");

/** What the customer pays: products − discounts + shipping. */
export const orderTotalMinor = (order: Pick<Order, "subtotalMinor" | "discountMinor" | "shippingMinor">) =>
  order.subtotalMinor - order.discountMinor + (order.shippingMinor ?? 0);

/** A stored placement read back defensively: anything malformed reads as no placement. */
export function readDesignPlacement(value: unknown): PlacedDesign | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const { kind, ...rest } = value as Record<string, unknown>;
  if (!(MOCKUP_KINDS as readonly unknown[]).includes(kind)) return null;
  const placement = parseGarmentPlacement(rest);
  return placement ? { kind: kind as PlacedDesign["kind"], ...placement } : null;
}

/** Image of the designs of an order's lines, to draw their mockups (missing when the design is gone). */
export type OrderDesignArt = { id: string; slug: string; imageUrl: string; width: number; height: number };

/** Rows per page of the admin order list. */
export const ORDER_PAGE_SIZE = 50;

export type OrderSearchResult = { items: Order[]; total: number; page: number; pageSize: number; pages: number };

const TOTAL_SQL = "(subtotal_minor - discount_minor + coalesce(shipping_minor, 0))";

/**
 * Money received for an order (FROM orders): its total once a payment was
 * confirmed (by Mercado Pago or a person, in time or late), plus each Mercado
 * Pago payment that arrived apart from it (second charge, cancelled order, other
 * amount), counted once. When a person confirmed the order as paid with Mercado
 * Pago outside the checkout, the first such second charge or other amount is
 * that same money. An order converted from a custom request counts what was
 * recorded on the request instead of its total. Refunds never exceed it.
 */
/** An anomaly (alias a) about the very payment that had moved the order: that money is already in its total. */
const OWN_PAYMENT = `EXISTS (SELECT 1 FROM order_events own WHERE own.order_id = orders.id AND own.actor = 'mercadopago'
           AND own.to_status IN ('paid', 'needs_review') AND strpos(own.note, 'Mercado Pago, pago ' || a.external_id || '.') > 0)`;
const SAME_MONEY = `EXISTS (SELECT 1 FROM order_events mp WHERE mp.order_id = orders.id AND mp.to_status IN ('paid', 'needs_review')
           AND strpos(mp.note, 'Medio: Mercado Pago (fuera del checkout).') > 0)`;
const PAID_SQL = `(
  CASE WHEN orders.custom_request_id IS NOT NULL
       THEN coalesce((SELECT cr.paid_minor FROM custom_requests cr WHERE cr.id = orders.custom_request_id), 0)
       WHEN orders.status IN ('paid', 'shipped', 'fulfilled', 'needs_review')
         OR EXISTS (SELECT 1 FROM order_events pe WHERE pe.order_id = orders.id AND pe.to_status IN ('paid', 'needs_review'))
       THEN ${TOTAL_SQL} ELSE 0 END
  + coalesce((SELECT sum(extra.amount_minor) FROM (
      SELECT DISTINCT ON (a.external_id) a.amount_minor FROM payment_anomalies a
      WHERE a.order_id = orders.id AND a.currency = 'ARS' AND a.kind IN ('double_charge', 'paid_cancelled', 'amount_mismatch')
        AND NOT ${OWN_PAYMENT}
      ORDER BY a.external_id, a.id) AS extra), 0)
  - CASE WHEN ${SAME_MONEY} THEN coalesce((
      SELECT a.amount_minor FROM payment_anomalies a
      WHERE a.order_id = orders.id AND a.currency = 'ARS' AND a.kind IN ('double_charge', 'paid_cancelled', 'amount_mismatch')
        AND NOT ${OWN_PAYMENT}
      ORDER BY a.id LIMIT 1), 0) ELSE 0 END
)::bigint`;

/** The coupon uses of the cancelled order go back (docs/admin-orders-rules.md, 1): shared by both cancels. */
const FREE_COUPON_USES = `freed_uses AS (DELETE FROM promotion_redemptions WHERE order_id IN (SELECT id FROM cancelled) RETURNING promotion_id),
         unused AS (
           UPDATE promotions p SET uses_count = greatest(0, p.uses_count - f.n)
           FROM (SELECT promotion_id, count(*)::int AS n FROM freed_uses GROUP BY promotion_id) f WHERE p.id = f.promotion_id
         )`;

/**
 * Cancelling a converted order takes the request's row lock first, the same
 * order a payment recorded on the request uses (request, then order), so the
 * two never deadlock. Empty for catalog orders.
 */
const LOCK_REQUEST = `request_lock AS (
           SELECT r.id FROM custom_requests r JOIN orders o ON o.custom_request_id = r.id WHERE o.id = $1 FOR UPDATE OF r
         )`;

/**
 * The request of a converted order ends with it (delivered or cancelled), in the
 * same statement. `source` is a CTE returning the order id only when it moved.
 * No outbox notice: the order's own history is the notification point.
 */
const closeRequest = (source: string, to: "delivered" | "cancelled", actor: string, label: string) => `request_before AS (
           SELECT r.id, o.number, CASE WHEN r.status = 'in_production' AND r.finished_at IS NOT NULL THEN 'ready' ELSE r.status END AS stage
           FROM custom_requests r JOIN orders o ON o.custom_request_id = r.id
           WHERE o.id IN (SELECT id FROM ${source})
         ),
         request_closed AS (
           UPDATE custom_requests r SET status = '${to}', updated_at = now() FROM request_before b WHERE r.id = b.id
           RETURNING r.id, b.stage, b.number
         ),
         request_history AS (
           INSERT INTO custom_request_events (request_id, from_status, to_status, actor, note)
           SELECT id, stage, '${to}', ${actor}, '${label} SUB-' || number || '.' FROM request_closed
         )`;

const NO_STOCK = "El pedido viene de un encargo: no tiene stock que reponer.";

/**
 * Puts back into stock what an order actually sold: its converted reservations,
 * or the movements of its late-payment sale (docs/inventory-stabilization.md, 1).
 * `source` is a CTE returning (id, number) only when the restock applies now.
 */
const restockSql = (source: string, actor: string, label: string) => `units AS (
           SELECT r.variant_id, r.quantity, r.id AS reservation_id, t.number
           FROM stock_reservations r JOIN ${source} t ON r.order_id = t.id WHERE r.status = 'converted'
           UNION ALL
           SELECT m.variant_id, -m.delta_on_hand, NULL::uuid, t.number
           FROM inventory_movements m JOIN ${source} t ON m.note = 'Venta con pago tardío · Pedido SUB-' || t.number
           WHERE m.reason = 'sale' AND m.reservation_id IS NULL AND m.delta_on_hand < 0
         ),
         per_unit AS (SELECT variant_id, sum(quantity)::int AS quantity FROM units GROUP BY variant_id),
         returned AS (
           UPDATE inventory i SET on_hand = i.on_hand + pu.quantity, updated_at = now()
           FROM per_unit pu WHERE i.variant_id = pu.variant_id RETURNING i.variant_id
         ),
         returned_moves AS (
           INSERT INTO inventory_movements (variant_id, delta_on_hand, reason, reservation_id, actor, note)
           SELECT variant_id, quantity, 'restock', reservation_id, ${actor}, '${label} · Pedido SUB-' || number FROM units
         )`;
const RESTOCKED_UNITS = "(SELECT coalesce(sum(quantity), 0) FROM units)::int AS units";

/** ORDER BY per list sort; the number breaks ties so pages never overlap. */
const ORDER_SORT_SQL: Record<OrderSort, string> = {
  recientes: "created_at DESC, number DESC",
  antiguos: "created_at ASC, number ASC",
  "total-desc": `${TOTAL_SQL} DESC, created_at DESC, number DESC`,
  "total-asc": `${TOTAL_SQL} ASC, created_at DESC, number DESC`,
};

/** Display number: SUB-1001. */
export const orderNumber = (order: Pick<Order, "number">) => `SUB-${order.number}`;

const event = (actor: string, from: string, to: string, note: string) =>
  `INSERT INTO order_events (order_id, from_status, to_status, actor, note) SELECT id, '${from}', '${to}', ${actor}, ${note}`;

/**
 * Orders and their stock reservations. Every transition is one SQL statement,
 * so reservations, inventory, movements, order status and history change
 * together or not at all.
 */
export function createOrderRepository(sql: QueryFn) {
  async function getOrder(id: string): Promise<OrderDetail> {
    if (!UUID.test(id)) throw new OrderError("not_found", "El pedido no existe.");
    const [row] = (await sql.query(`SELECT *, ${PAID_SQL} AS paid_minor FROM orders WHERE id = $1`, [id])) as (OrderRow & { paid_minor: string | number })[];
    if (!row) throw new OrderError("not_found", "El pedido no existe.");
    const [items, events, refunds] = await Promise.all([
      sql.query(
        `SELECT sku, product_legacy_id, name, options, quantity, unit_price_minor, line_total_minor, design_id, design_name, design_placement
         FROM order_items WHERE order_id = $1 ORDER BY id`,
        [id],
      ) as Promise<
        {
          sku: string;
          product_legacy_id: string;
          name: string;
          options: Record<string, string>;
          quantity: number;
          unit_price_minor: string | number;
          line_total_minor: string | number;
          design_id: string | null;
          design_name: string | null;
          design_placement: unknown;
        }[]
      >,
      sql.query("SELECT kind, from_status, to_status, actor, note, created_at FROM order_events WHERE order_id = $1 ORDER BY created_at, id", [id]) as Promise<
        { kind: OrderEventKind; from_status: string | null; to_status: string; actor: string; note: string; created_at: Date }[]
      >,
      sql.query("SELECT id, amount_minor, method, reference, note, actor, created_at FROM order_refunds WHERE order_id = $1 ORDER BY id", [id]) as Promise<
        { id: string | number; amount_minor: string | number; method: RefundMethod; reference: string; note: string; actor: string; created_at: Date }[]
      >,
    ]);
    return {
      ...toOrder(row),
      items: items.map((item) => ({
        sku: item.sku,
        productId: item.product_legacy_id,
        name: item.name,
        options: item.options,
        quantity: item.quantity,
        unitPriceMinor: Number(item.unit_price_minor),
        lineTotalMinor: Number(item.line_total_minor),
        designId: item.design_id ?? null,
        designName: item.design_name ?? null,
        designPlacement: item.design_id ? readDesignPlacement(item.design_placement) : null,
      })),
      paidMinor: Number(row.paid_minor),
      refunds: refunds.map((refund) => ({
        id: String(refund.id),
        amountMinor: Number(refund.amount_minor),
        method: refund.method,
        reference: refund.reference,
        note: refund.note,
        actor: refund.actor,
        createdAt: new Date(refund.created_at),
      })),
      events: events.map((entry) => ({
        kind: entry.kind,
        fromStatus: entry.from_status,
        toStatus: entry.to_status,
        actor: entry.actor,
        note: entry.note,
        createdAt: new Date(entry.created_at),
      })),
    };
  }

  async function findByIdempotencyKey(key: string): Promise<Order | null> {
    const [row] = (await sql.query("SELECT * FROM orders WHERE idempotency_key = $1", [key])) as OrderRow[];
    return row ? toOrder(row) : null;
  }

  async function transition(id: string, query: string, params: unknown[], invalid: string) {
    const [row] = (await sql.query(query, params)) as { id: string }[];
    if (!row) {
      await getOrder(id); // not_found when it does not exist
      throw new OrderError("invalid_transition", invalid);
    }
  }

  return {
    getOrder,
    findByIdempotencyKey,

    /** The guest confirmation page needs the order id and its secret token. */
    async getOrderByToken(id: string, token: string): Promise<OrderDetail | null> {
      const order = await getOrder(id).catch(() => null);
      return order && token && order.accessToken === token ? order : null;
    },

    /** The images of these designs (any status: an order keeps showing an archived design). */
    async findDesignArt(designIds: readonly string[]): Promise<Map<string, OrderDesignArt>> {
      const ids = [...new Set(designIds)].filter((id) => UUID.test(id));
      if (!ids.length) return new Map();
      const rows = (await sql.query(
        "SELECT id, slug, image_url, image_width, image_height FROM designs WHERE id = ANY($1::uuid[]) AND image_url <> ''",
        [ids],
      )) as { id: string; slug: string; image_url: string; image_width: number | null; image_height: number | null }[];
      return new Map(rows.map((row) => [row.id, { id: row.id, slug: row.slug, imageUrl: row.image_url, width: row.image_width ?? 0, height: row.image_height ?? 0 }]));
    },

    async listOrders(filter: { status?: OrderStatus; customerId?: string; limit?: number } = {}): Promise<Order[]> {
      const { text, params } = newestFirst("orders", filter);
      const rows = (await sql.query(text, params)) as OrderRow[];
      return rows.map(toOrder);
    },

    /**
     * One page of the admin list: search, filters and order combined with AND.
     * Read-only; listOrders stays as it is for its other callers.
     */
    async searchOrders(search: OrderSearch): Promise<OrderSearchResult> {
      const where: string[] = [];
      const params: unknown[] = [];
      const param = (value: unknown) => {
        params.push(value);
        return `$${params.length}`;
      };
      if (search.query) {
        // LIKE wildcards in the search are literal characters.
        const pattern = param(`%${search.query.replace(/[\\%_]/g, (char) => `\\${char}`)}%`);
        const text = `contact_name ILIKE ${pattern} ESCAPE '\\' OR contact_email ILIKE ${pattern} ESCAPE '\\'`;
        const number = /^(?:sub-?)?(\d{1,15})$/i.exec(search.query)?.[1];
        where.push(number ? `(number = ${param(number)}::bigint OR ${text})` : `(${text})`);
      }
      const statusFilters: StatusFilter[] = [];
      if (search.status) statusFilters.push({ statuses: [search.status] });
      const payment = paymentFilterOf(search.payment);
      if (payment) statusFilters.push(payment);
      const delivery = deliveryFilterOf(search.delivery);
      if (delivery) statusFilters.push(delivery);
      for (const filter of statusFilters) {
        where.push(`status = ANY(${param(filter.statuses)}::text[])`);
        if (filter.method) where.push(`delivery ->> 'method' = ${param(filter.method)}`);
        if (filter.progress === "preparing") where.push("preparing_at IS NOT NULL AND ready_at IS NULL");
        if (filter.progress === "ready") where.push("ready_at IS NOT NULL");
      }
      if (search.refund === "registrado") where.push("refunded_minor > 0");
      if (search.refund === "pendiente") where.push(`status = 'cancelled' AND refunded_minor < ${PAID_SQL}`);
      // Dates are Argentina days (UTC−3, no daylight saving); "hasta" includes its whole day.
      if (search.from) where.push(`created_at >= ${param(new Date(`${search.from}T00:00:00-03:00`))}::timestamptz`);
      if (search.to) where.push(`created_at < ${param(new Date(Date.parse(`${search.to}T00:00:00-03:00`) + 24 * 60 * 60 * 1000))}::timestamptz`);

      const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const [{ n: total }] = (await sql.query(`SELECT count(*)::int AS n FROM orders ${clause}`, params)) as { n: number }[];
      const pageSize = ORDER_PAGE_SIZE;
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(search.page, pages);
      const rows = (await sql.query(`SELECT * FROM orders ${clause} ORDER BY ${ORDER_SORT_SQL[search.sort]} LIMIT $${params.length + 1}::int OFFSET $${params.length + 2}::int`, [
        ...params,
        pageSize,
        (page - 1) * pageSize,
      ])) as OrderRow[];
      return { items: rows.map(toOrder), total, page, pageSize, pages };
    },

    /** Paid orders still to deliver, by method: the "Sin enviar" and "Para retirar" counts. */
    async countToDeliver(): Promise<{ shipping: number; pickup: number }> {
      const rows = (await sql.query(
        "SELECT delivery ->> 'method' AS method, count(*)::int AS n FROM orders WHERE status = 'paid' GROUP BY 1",
      )) as { method: string; n: number }[];
      const count = (method: string) => rows.find((row) => row.method === method)?.n ?? 0;
      return { shipping: count("shipping"), pickup: count("pickup") };
    },

    async countByStatus(): Promise<Record<OrderStatus, number>> {
      const rows = (await sql.query("SELECT status, count(*)::int AS n FROM orders GROUP BY status")) as { status: OrderStatus; n: number }[];
      return Object.fromEntries(ORDER_STATUSES.map((status) => [status, rows.find((row) => row.status === status)?.n ?? 0])) as Record<OrderStatus, number>;
    },

    /**
     * Creates the order, its frozen items and the stock reservations in one
     * statement. Reserving more than is available violates inventory's
     * reserved <= on_hand check, so the whole order fails: no overselling, even
     * with simultaneous checkouts. A repeated idempotency key returns the first order.
     */
    async placeOrder(input: NewOrder): Promise<Order> {
      const existing = await findByIdempotencyKey(input.idempotencyKey);
      if (existing) return existing;
      const lines = input.lines.map((line) => ({
        sku: line.sku,
        product_id: line.productId,
        name: line.name,
        qty: line.quantity,
        unit_price: line.unitPriceMinor,
        design_id: line.designId ?? null,
        design_name: line.designName ?? null,
        design_placement: line.designId && line.designPlacement ? line.designPlacement : null,
      }));
      const subtotal = input.lines.reduce((total, line) => total + line.unitPriceMinor * line.quantity, 0);
      const minutes = input.reservationMinutes ?? RESERVATION_MINUTES;
      try {
        const [row] = (await sql.query(
          `WITH req AS (
             SELECT r.*, v.id AS variant_id, v.options, v.track_stock
             FROM jsonb_to_recordset($1::jsonb) AS r(sku text, product_id text, name text, qty int, unit_price bigint, design_id uuid, design_name text, design_placement jsonb)
             JOIN product_variants v ON v.sku = r.sku
           ),
           -- The same SKU can come in several lines (with and without a design): stock is held per variant.
           per_variant AS (
             SELECT variant_id, sku, track_stock, sum(qty)::int AS qty FROM req GROUP BY variant_id, sku, track_stock
           ),
           -- Every data-modifying step runs: reserve only when the whole order will be created.
           reserve AS (
             UPDATE inventory i SET reserved = i.reserved + pv.qty, updated_at = now()
             FROM per_variant pv WHERE i.variant_id = pv.variant_id AND pv.track_stock AND (SELECT count(*) FROM req) = $12
             RETURNING i.variant_id
           ),
           -- A tracked variant without an inventory row has no stock: inserting (0 on hand, N
           -- reserved) violates reserved <= on_hand on purpose, so the order fails as out of stock.
           uncounted AS (
             INSERT INTO inventory (variant_id, on_hand, reserved)
             SELECT pv.variant_id, 0, pv.qty FROM per_variant pv
             WHERE pv.track_stock AND NOT EXISTS (SELECT 1 FROM inventory i WHERE i.variant_id = pv.variant_id)
             RETURNING variant_id
           ),
           created AS (
             INSERT INTO orders (access_token, customer_id, contact_name, contact_email, contact_phone, delivery, notes,
                                 subtotal_minor, idempotency_key, expires_at, shipping_minor, shipping,
                                 discount_minor, promotions, coupon_code, payment_preference)
             SELECT $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, now() + make_interval(mins => $11), $13, $14::jsonb,
                    $15, $16::jsonb, $17, $18
             WHERE (SELECT count(*) FROM req) = $12
             RETURNING *
           ),
           -- One use per promotion; a coupon past its limit breaks promotions_uses_limit and nothing is written.
           redeemed AS (
             INSERT INTO promotion_redemptions (promotion_id, order_id, discount_minor)
             SELECT (p->>'promotionId')::uuid, created.id, sum((p->>'amountMinor')::bigint)
             FROM created, jsonb_array_elements($16::jsonb) AS p
             GROUP BY 1, 2
             RETURNING promotion_id
           ),
           used AS (
             UPDATE promotions SET uses_count = uses_count + 1 WHERE id IN (SELECT promotion_id FROM redeemed)
           ),
           items AS (
             INSERT INTO order_items (order_id, variant_id, product_legacy_id, sku, name, options, quantity, unit_price_minor, line_total_minor,
                                      design_id, design_name, design_placement)
             SELECT created.id, req.variant_id, req.product_id, req.sku, req.name, req.options, req.qty, req.unit_price, req.unit_price * req.qty,
                    req.design_id, req.design_name, req.design_placement
             FROM created, req
           ),
           holds AS (
             INSERT INTO stock_reservations (variant_id, quantity, expires_at, idempotency_key, order_id)
             SELECT pv.variant_id, pv.qty, created.expires_at, created.id || ':' || pv.sku, created.id
             FROM created, per_variant pv WHERE pv.track_stock
             RETURNING id, variant_id, quantity
           ),
           moved AS (
             INSERT INTO inventory_movements (variant_id, delta_reserved, reason, reservation_id, actor, note)
             SELECT holds.variant_id, holds.quantity, 'reservation_created', holds.id, 'checkout', 'Pedido SUB-' || created.number
             FROM holds, created
           ),
           history AS (
             INSERT INTO order_events (order_id, from_status, to_status, actor, note)
             SELECT id, NULL, 'pending_payment', 'checkout', 'Pedido creado; stock reservado por ' || $19::text || '.' FROM created
           )
           SELECT * FROM created`,
          [
            JSON.stringify(lines),
            randomBytes(24).toString("base64url"),
            input.customerId,
            input.contactName,
            input.contactEmail,
            input.contactPhone,
            JSON.stringify(input.delivery),
            input.notes,
            subtotal,
            input.idempotencyKey,
            minutes,
            lines.length,
            input.shipping.costMinor,
            JSON.stringify(input.shipping),
            input.discountMinor ?? 0,
            JSON.stringify(input.promotions ?? []),
            input.couponCode ?? null,
            input.paymentPreference ?? "any",
            durationLabel(minutes),
          ],
        )) as OrderRow[];
        // A SKU that disappeared between the quote and the order: nothing was written.
        if (!row) throw new OrderError("insufficient_stock", "Un producto dejó de estar disponible. Revisá el carrito.");
        return toOrder(row);
      } catch (error) {
        if (pgCode(error) === "23514" && pgConstraint(error) === "promotions_uses_limit") {
          throw new OrderError("coupon_exhausted", "El cupón se terminó de usar mientras completabas el pedido. Quitalo y confirmá de nuevo.");
        }
        if (pgCode(error) === "23514" && pgConstraint(error).startsWith("inventory")) {
          throw new OrderError("insufficient_stock", "Mientras completabas el pedido se agotó el stock de algún producto. Revisá el carrito.");
        }
        if (pgCode(error) === "23505" && pgConstraint(error).includes("idempotency")) {
          // The same submit arrived twice at the same time: return the order that won.
          const first = await findByIdempotencyKey(input.idempotencyKey);
          if (first) return first;
        }
        throw error;
      }
    },

    /**
     * Releases reservations whose time ran out and expires their unpaid orders.
     * Called before reading availability and from the admin, so expiry does not
     * depend on a scheduled job. Safe to run concurrently.
     */
    async releaseExpired(): Promise<{ reservations: number; orders: number }> {
      const [row] = (await sql.query(
        // Lock order: orders first, then reservations, then inventory, the same as
        // confirmPayment and cancelOrder, so a payment arriving at the expiry never
        // deadlocks (docs/inventory-stabilization.md, 7). A pending order that a
        // payment is confirming waits here and is then skipped (no longer pending).
        `WITH due_orders AS (
           SELECT o.id FROM orders o
           WHERE o.status = 'pending_payment'
             AND EXISTS (SELECT 1 FROM stock_reservations r WHERE r.order_id = o.id AND r.status = 'active' AND r.expires_at < now())
           ORDER BY o.id
           FOR UPDATE OF o
         ),
         due AS (
           UPDATE stock_reservations SET status = 'expired', resolved_at = now()
           WHERE status = 'active' AND expires_at < now()
             AND (order_id IS NULL OR order_id IN (SELECT id FROM due_orders))
           RETURNING id, variant_id, quantity, order_id
         ),
         per_variant AS (SELECT variant_id, sum(quantity)::int AS quantity FROM due GROUP BY variant_id),
         released AS (
           UPDATE inventory i SET reserved = i.reserved - pv.quantity, updated_at = now()
           FROM per_variant pv WHERE i.variant_id = pv.variant_id RETURNING i.variant_id
         ),
         moved AS (
           INSERT INTO inventory_movements (variant_id, delta_reserved, reason, reservation_id, actor, note)
           SELECT variant_id, -quantity, 'reservation_expired', id, 'system', 'Reserva vencida' FROM due
         ),
         expired AS (
           UPDATE orders SET status = 'expired', updated_at = now()
           WHERE status = 'pending_payment' AND id IN (SELECT order_id FROM due) RETURNING id
         ),
         history AS (
           ${event("'system'", "pending_payment", "expired", `'Venció la reserva de stock sin pago confirmado.'`)} FROM expired
         ),
         -- An unpaid order gives its coupon uses back (the order keeps its frozen discount).
         freed AS (DELETE FROM promotion_redemptions WHERE order_id IN (SELECT id FROM expired) RETURNING promotion_id),
         unused AS (
           UPDATE promotions p SET uses_count = greatest(0, p.uses_count - f.n)
           FROM (SELECT promotion_id, count(*)::int AS n FROM freed GROUP BY promotion_id) f WHERE p.id = f.promotion_id
         )
         SELECT (SELECT count(*) FROM due)::int AS reservations, (SELECT count(*) FROM expired)::int AS orders`,
      )) as { reservations: number; orders: number }[];
      return row;
    },

    /**
     * Payment received. In time: the reservation becomes a sale. Late (the order
     * expired): stock is taken only if still available; otherwise the order goes
     * to needs_review for a manual decision (restock, delay or refund), and stock
     * already promised to others is never touched.
     */
    async confirmPayment(actor: string, id: string, note = ""): Promise<OrderStatus> {
      let order = await getOrder(id);
      // Its money lives on the request: confirming here would count the whole total again.
      if (order.customRequestId) {
        throw new OrderError("invalid_transition", "Este pedido viene de un encargo: registrá los pagos en el encargo.");
      }
      if (order.status === "pending_payment") {
        try {
          await transition(
          id,
          `WITH open_order AS (SELECT id FROM orders WHERE id = $1 AND status = 'pending_payment'),
           sold AS (
             UPDATE stock_reservations SET status = 'converted', resolved_at = now()
             WHERE order_id = (SELECT id FROM open_order) AND status = 'active'
             RETURNING id, variant_id, quantity
           ),
           per_variant AS (SELECT variant_id, sum(quantity)::int AS quantity FROM sold GROUP BY variant_id),
           stock AS (
             UPDATE inventory i SET on_hand = i.on_hand - pv.quantity, reserved = i.reserved - pv.quantity, updated_at = now()
             FROM per_variant pv WHERE i.variant_id = pv.variant_id RETURNING i.variant_id
           ),
           moved AS (
             INSERT INTO inventory_movements (variant_id, delta_on_hand, delta_reserved, reason, reservation_id, actor, note)
             SELECT variant_id, -quantity, -quantity, 'sale', id, $2, 'Venta confirmada' FROM sold
           ),
           -- Re-checked under the row lock: a concurrent expiry or confirmation makes this a no-op.
           paid AS (UPDATE orders SET status = 'paid', updated_at = now() WHERE id = (SELECT id FROM open_order) AND status = 'pending_payment' RETURNING id),
           history AS (${event("$2", "pending_payment", "paid", "$3")} FROM paid)
           SELECT id FROM paid`,
          [id, actor, historyNote(note || "Pago confirmado.")],
          "El pedido ya no está pendiente de pago.",
          );
          return "paid";
        } catch (error) {
          // The reservation expired while this payment arrived: record it as a late payment.
          if (!(error instanceof OrderError) || error.code !== "invalid_transition") throw error;
          order = await getOrder(id);
          if (order.status !== "expired") throw error;
        }
      }
      if (order.status === "expired") {
        try {
          await transition(
            id,
            // FOR UPDATE: a second confirmation waits, then finds the order no longer expired and
            // discounts nothing (docs/inventory-stabilization.md, 1).
            `WITH late AS (SELECT id, number FROM orders WHERE id = $1 AND status = 'expired' FOR UPDATE),
             wanted AS (
               SELECT oi.variant_id, sum(oi.quantity)::int AS quantity
               FROM order_items oi JOIN product_variants v ON v.id = oi.variant_id AND v.track_stock
               WHERE oi.order_id = (SELECT id FROM late) GROUP BY oi.variant_id
             ),
             stock AS (
               UPDATE inventory i SET on_hand = i.on_hand - w.quantity, updated_at = now()
               FROM wanted w WHERE i.variant_id = w.variant_id RETURNING i.variant_id
             ),
             moved AS (
               INSERT INTO inventory_movements (variant_id, delta_on_hand, reason, actor, note)
               SELECT variant_id, -quantity, 'sale', $2, 'Venta con pago tardío · Pedido SUB-' || (SELECT number FROM late) FROM wanted
             ),
             paid AS (UPDATE orders SET status = 'paid', updated_at = now() WHERE id = (SELECT id FROM late) AND status = 'expired' RETURNING id),
             history AS (${event("$2", "expired", "paid", "$3")} FROM paid)
             SELECT id FROM paid`,
            [id, actor, historyNote(`Pago tardío confirmado; había stock disponible. ${note}`.trim())],
            "El pedido ya no está vencido.",
          );
          return "paid";
        } catch (error) {
          // Only the inventory checks mean "no stock": anything else is a real failure.
          if (pgCode(error) !== "23514" || !pgConstraint(error).startsWith("inventory")) throw error;
          await transition(
            id,
            `WITH review AS (UPDATE orders SET status = 'needs_review', updated_at = now() WHERE id = $1 AND status = 'expired' RETURNING id)
             ${event("$2", "expired", "needs_review", "$3")} FROM review RETURNING order_id AS id`,
            [id, actor, historyNote(`Pago tardío sin stock suficiente: definir reposición, demora o devolución. ${note}`.trim())],
            "El pedido ya no está vencido.",
          );
          return "needs_review";
        }
      }
      throw new OrderError("invalid_transition", "Solo se confirma el pago de pedidos pendientes o vencidos.");
    },

    /** Cancels an unpaid order and releases its reserved stock. */
    async cancelOrder(actor: string, id: string, note: string): Promise<void> {
      const order = await getOrder(id);
      await transition(
        id,
        `WITH ${LOCK_REQUEST},
         target AS (
           SELECT id, status FROM orders
           WHERE id = $1 AND status IN ('pending_payment', 'expired', 'needs_review') AND (SELECT count(*) FROM request_lock) >= 0
         ),
         freed AS (
           UPDATE stock_reservations SET status = 'released', resolved_at = now()
           WHERE order_id = (SELECT id FROM target) AND status = 'active'
           RETURNING id, variant_id, quantity
         ),
         per_variant AS (SELECT variant_id, sum(quantity)::int AS quantity FROM freed GROUP BY variant_id),
         stock AS (
           UPDATE inventory i SET reserved = i.reserved - pv.quantity, updated_at = now()
           FROM per_variant pv WHERE i.variant_id = pv.variant_id RETURNING i.variant_id
         ),
         moved AS (
           INSERT INTO inventory_movements (variant_id, delta_reserved, reason, reservation_id, actor, note)
           SELECT variant_id, -quantity, 'reservation_released', id, $2, 'Pedido cancelado' FROM freed
         ),
         cancelled AS (
           UPDATE orders SET status = 'cancelled', cancelled_from = status, updated_at = now()
           WHERE id = (SELECT id FROM target) AND status IN ('pending_payment', 'expired', 'needs_review') RETURNING id
         ),
         history AS (${event("$2", order.status, "cancelled", "$3")} FROM cancelled),
         -- Like expiry: the coupon use goes back (docs/admin-orders-rules.md, 1). Only an order that
         -- still holds it (a pending one) has a redemption row; the order keeps its frozen discount.
         ${FREE_COUPON_USES},
         ${closeRequest("cancelled", "cancelled", "$2", "Encargo cerrado: se canceló el pedido")}
         SELECT id FROM cancelled`,
        [id, actor, note || "Pedido cancelado."],
        "Solo se cancelan pedidos sin pago confirmado (los pagados se cancelan indicando qué pasa con el stock).",
      );
    },

    /**
     * Cancels a paid or shipped order with a reason. Stock goes back only when the
     * person chooses it (and, once shipped, confirms the goods are back); the
     * coupon use is freed like in any cancel. No money moves: refunds are recorded
     * apart (recordRefund).
     */
    async cancelPaidOrder(actor: string, id: string, input: { reason: string; restock: boolean; goodsReturned?: boolean }): Promise<RestockResult> {
      const reason = normalizeText(input.reason);
      if (!reason || reason.length > CANCEL_REASON_MAX) throw new OrderError("invalid_input", `Contá por qué se cancela (hasta ${CANCEL_REASON_MAX} caracteres).`);
      const repeated = (order: Order): RestockResult => {
        if (order.status !== "cancelled" || (order.cancelledFrom !== "paid" && order.cancelledFrom !== "shipped")) {
          throw new OrderError("invalid_transition", "Solo se cancelan así los pedidos pagados o enviados.");
        }
        if (input.restock && !order.restockedAt) {
          throw new OrderError("invalid_transition", "El pedido ya estaba cancelado sin reponer stock. Usá «Reponer stock».");
        }
        return { changed: false, restockedUnits: 0 };
      };
      const order = await getOrder(id);
      if (input.restock && order.customRequestId) throw new OrderError("invalid_input", NO_STOCK);
      if (order.status !== "paid" && order.status !== "shipped") return repeated(order);
      if (input.restock && order.status === "shipped" && !input.goodsReturned) {
        throw new OrderError("invalid_input", "El pedido ya salió: solo se repone stock si confirmás que la mercadería volvió.");
      }
      const stockNote = order.customRequestId ? "Sin stock que reponer." : input.restock ? "Stock repuesto." : "Sin reponer stock.";
      const note = [`Cancelado. ${stockNote}`, "No se devolvió dinero automáticamente.", `Motivo: ${reason}`].join(" ");
      const [row] = (await sql.query(
        `WITH ${LOCK_REQUEST},
         cancelled AS (
           UPDATE orders SET status = 'cancelled', cancelled_from = $4, updated_at = now(),
                             restocked_at = CASE WHEN $5::boolean THEN now() END
           WHERE id = $1 AND status = $4 AND (SELECT count(*) FROM request_lock) >= 0 RETURNING id, number
         ),
         restocked AS (SELECT id, number FROM cancelled WHERE $5::boolean),
         ${restockSql("restocked", "$2", "Reposición por cancelación")},
         history AS (${event("$2", order.status, "cancelled", "$3")} FROM cancelled),
         ${FREE_COUPON_USES},
         ${closeRequest("cancelled", "cancelled", "$2", "Encargo cerrado: se canceló el pedido")}
         SELECT id, ${RESTOCKED_UNITS} FROM cancelled`,
        [id, actor, historyNote(note), order.status, input.restock],
      )) as { units: number }[];
      // The order moved meanwhile (a double submit, or someone else): say what it is now.
      if (!row) return repeated(await getOrder(id));
      return { changed: true, restockedUnits: row.units };
    },

    /** The later restock of a cancelled paid order (e.g. the parcel came back). Applied at most once. */
    async restockCancelledOrder(actor: string, id: string, input: { goodsReturned?: boolean; note?: string }): Promise<RestockResult> {
      const order = await getOrder(id);
      if (order.customRequestId) throw new OrderError("invalid_transition", NO_STOCK);
      if (order.status !== "cancelled" || (order.cancelledFrom !== "paid" && order.cancelledFrom !== "shipped")) {
        throw new OrderError("invalid_transition", "Solo se repone el stock de pedidos pagados que se cancelaron.");
      }
      if (order.restockedAt) return { changed: false, restockedUnits: 0 };
      if (order.cancelledFrom === "shipped" && !input.goodsReturned) {
        throw new OrderError("invalid_input", "El pedido ya había salido: confirmá que la mercadería volvió.");
      }
      const [row] = (await sql.query(
        `WITH restocked AS (
           UPDATE orders SET restocked_at = now(), updated_at = now()
           WHERE id = $1 AND status = 'cancelled' AND cancelled_from IN ('paid', 'shipped') AND restocked_at IS NULL
           RETURNING id, number
         ),
         ${restockSql("restocked", "$2", "Reposición de pedido cancelado")},
         history AS (
           INSERT INTO order_events (order_id, kind, from_status, to_status, actor, note)
           SELECT id, 'restocked', 'cancelled', 'cancelled', $2, $3 FROM restocked
         )
         SELECT id, ${RESTOCKED_UNITS} FROM restocked`,
        [id, actor, historyNote(`Stock repuesto. ${normalizeText(input.note)}`.trim())],
      )) as { units: number }[];
      return row ? { changed: true, restockedUnits: row.units } : { changed: false, restockedUnits: 0 };
    },

    /**
     * Records a refund already made outside the panel (no money moves here). The
     * refunded total is raised under the order's row lock, so refunds never exceed
     * what was paid; the form's key makes a double submit record it once.
     */
    async recordRefund(actor: string, id: string, input: NewRefund): Promise<RefundResult> {
      const method = REFUND_METHODS.find((option) => option.value === input.method);
      if (!method || !Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0 || !input.note.trim()) {
        throw new OrderError("invalid_input", "El reembolso necesita importe, medio y motivo.");
      }
      const remainingOf = (order: OrderDetail) => order.paidMinor - order.refundedMinor;
      const repeated = async (): Promise<RefundResult | null> => {
        const [first] = (await sql.query("SELECT order_id, amount_minor, method, reference, note FROM order_refunds WHERE idempotency_key = $1", [
          input.idempotencyKey,
        ])) as { order_id: string; amount_minor: string | number; method: string; reference: string; note: string }[];
        if (!first) return null;
        const same =
          first.order_id === id && Number(first.amount_minor) === input.amountMinor && first.method === input.method &&
          first.reference === input.reference && first.note === input.note;
        if (!same) throw new OrderError("duplicate", "Ese formulario ya registró otro reembolso. Actualizá la página.");
        return { changed: false, remainingMinor: remainingOf(await getOrder(id)) };
      };
      await getOrder(id); // not_found when it does not exist
      const earlier = await repeated();
      if (earlier) return earlier;
      const note = [
        `Reembolso registrado: ${formatPrice(input.amountMinor / 100)} (${method.label}).`,
        input.reference && `Referencia: ${input.reference}.`,
        "Registro manual: no mueve dinero.",
        input.note,
      ].filter(Boolean).join(" ");
      try {
        const [row] = (await sql.query(
          `WITH raised AS (
             UPDATE orders SET refunded_minor = refunded_minor + $3::bigint, updated_at = now()
             WHERE id = $1 AND refunded_minor + $3::bigint <= ${PAID_SQL}
             RETURNING id, status, refunded_minor, ${PAID_SQL} AS paid_minor
           ),
           recorded AS (
             INSERT INTO order_refunds (order_id, amount_minor, method, reference, note, actor, idempotency_key)
             SELECT id, $3::bigint, $4, $5, $6, $2, $7 FROM raised
             RETURNING id
           ),
           history AS (
             INSERT INTO order_events (order_id, kind, from_status, to_status, actor, note, data)
             SELECT raised.id, 'refund_recorded', raised.status, raised.status, $2, $8,
                    jsonb_build_object('refundId', recorded.id, 'amountMinor', $3::bigint, 'method', $4::text)
             FROM raised, recorded
           )
           SELECT paid_minor - refunded_minor AS remaining FROM raised`,
          [id, actor, input.amountMinor, input.method, input.reference, input.note, input.idempotencyKey, historyNote(note)],
        )) as { remaining: string | number }[];
        if (row) return { changed: true, remainingMinor: Number(row.remaining) };
      } catch (error) {
        if (pgCode(error) !== "23505") throw error;
      }
      // Either the same submit won a race, or the amount does not fit.
      const won = await repeated();
      if (won) return won;
      const remaining = remainingOf(await getOrder(id));
      throw new OrderError(
        "refund_exceeds_paid",
        remaining > 0 ? `El importe supera lo que queda por reembolsar (${formatPrice(remaining / 100)}).` : "No queda dinero cobrado por reembolsar en este pedido.",
      );
    },

    /** A paid order being prepared. The status stays 'paid'. */
    async markPreparing(actor: string, id: string, note: string): Promise<StepResult> {
      const order = await getOrder(id);
      const [row] = await sql.query(
        `WITH step AS (
           UPDATE orders SET preparing_at = now(), updated_at = now()
           WHERE id = $1 AND status = 'paid' AND preparing_at IS NULL AND ready_at IS NULL RETURNING id
         )
         INSERT INTO order_events (order_id, kind, from_status, to_status, actor, note)
         SELECT id, 'preparing', 'paid', 'paid', $2, $3 FROM step RETURNING order_id`,
        [order.id, actor, historyNote(note || "Pedido en preparación.")],
      );
      if (row) return { changed: true };
      const current = await getOrder(id);
      if (current.status === "paid" && current.preparingAt && !current.readyAt) return { changed: false };
      throw new OrderError("invalid_transition", "Solo se preparan pedidos pagados que todavía no están listos ni enviados.");
    },

    /** A paid pickup order waiting for the customer. */
    async markReadyForPickup(actor: string, id: string, note: string): Promise<StepResult> {
      const order = await getOrder(id);
      const [row] = await sql.query(
        `WITH step AS (
           UPDATE orders SET ready_at = now(), updated_at = now()
           WHERE id = $1 AND status = 'paid' AND delivery ->> 'method' = 'pickup' AND ready_at IS NULL RETURNING id
         )
         INSERT INTO order_events (order_id, kind, from_status, to_status, actor, note)
         SELECT id, 'ready_for_pickup', 'paid', 'paid', $2, $3 FROM step RETURNING order_id`,
        [order.id, actor, historyNote(note || "Listo para retirar.")],
      );
      if (row) return { changed: true };
      const current = await getOrder(id);
      if (current.status === "paid" && current.readyAt) return { changed: false };
      throw new OrderError("invalid_transition", "Solo los pedidos pagados con retiro se marcan listos para retirar.");
    },

    /** Corrects the tracking of a dispatched order; the history keeps the previous and the new one. */
    async updateTracking(actor: string, id: string, tracking: Tracking, note: string): Promise<StepResult> {
      const order = await getOrder(id);
      if (order.delivery.method !== "shipping" || (order.status !== "shipped" && order.status !== "fulfilled")) {
        throw new OrderError("invalid_transition", "Solo se corrige el seguimiento de envíos ya despachados.");
      }
      const text = (value: Tracking | null) => (value ? [value.carrier, value.code, value.url].filter(Boolean).join(" ") : "sin datos");
      const reason = normalizeText(note);
      const [row] = await sql.query(
        `WITH old AS (
           SELECT id, status, tracking FROM orders
           WHERE id = $1 AND status IN ('shipped', 'fulfilled') AND delivery ->> 'method' = 'shipping' AND tracking IS DISTINCT FROM $3::jsonb
           FOR UPDATE
         ),
         changed AS (UPDATE orders o SET tracking = $3::jsonb, updated_at = now() FROM old WHERE o.id = old.id RETURNING o.id)
         INSERT INTO order_events (order_id, kind, from_status, to_status, actor, note, data)
         SELECT old.id, 'tracking_updated', old.status, old.status, $2, $4, jsonb_build_object('before', old.tracking, 'after', $3::jsonb)
         FROM old JOIN changed ON changed.id = old.id RETURNING order_id`,
        [
          order.id,
          actor,
          JSON.stringify(tracking),
          historyNote(`Seguimiento corregido: ${text(order.tracking)} → ${text(tracking)}.${reason ? ` Motivo: ${reason}` : ""}`),
        ],
      );
      return { changed: Boolean(row) };
    },

    /** Paid shipping orders go out with their tracking (carrier, code and an optional link). */
    async markShipped(actor: string, id: string, tracking: Tracking, note: string): Promise<void> {
      await transition(
        id,
        `WITH sent AS (
           UPDATE orders SET status = 'shipped', tracking = $4::jsonb, shipped_at = now(), updated_at = now()
           WHERE id = $1 AND status = 'paid' AND delivery ->> 'method' = 'shipping' RETURNING id
         )
         ${event("$2", "paid", "shipped", "$3")} FROM sent RETURNING order_id AS id`,
        [id, actor, note || `Enviado por ${tracking.carrier}${tracking.code ? ` (${tracking.code})` : ""}.`, JSON.stringify(tracking)],
        "Solo se envían pedidos pagados con envío a domicilio.",
      );
    },

    /** Delivered: pickups straight from paid, shipments once shipped. */
    async markFulfilled(actor: string, id: string, note: string): Promise<void> {
      const order = await getOrder(id);
      await transition(
        id,
        `WITH done AS (
           UPDATE orders SET status = 'fulfilled', updated_at = now()
           WHERE id = $1 AND (status = 'shipped' OR (status = 'paid' AND delivery ->> 'method' = 'pickup')) RETURNING id
         ),
         ${closeRequest("done", "delivered", "$2", "Entregado con el pedido")}
         ${event("$2", order.status, "fulfilled", "$3")} FROM done RETURNING order_id AS id`,
        [id, actor, note || (order.delivery.method === "pickup" ? "Retirado en el taller." : "Pedido entregado.")],
        order.delivery.method === "shipping" && order.status === "paid"
          ? "Primero marcá el pedido como enviado (con el seguimiento)."
          : "Solo se entregan pedidos pagados o enviados.",
      );
    },
  };
}

export type OrderRepository = ReturnType<typeof createOrderRepository>;
