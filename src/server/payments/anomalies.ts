import { AdminDataError, type Admin } from "../admin/repository.ts";
import type { QueryFn } from "../db/client.ts";
import { normalizeText } from "../orders/lifecycle-fields.ts";

/** Money that needs a person; detected by webhook.ts (table payment_anomalies). */
export const ANOMALY_KINDS = ["amount_mismatch", "double_charge", "paid_cancelled", "paid_without_stock", "refunded", "charged_back"] as const;
export type AnomalyKind = (typeof ANOMALY_KINDS)[number];

export const ANOMALY_TEXT: Record<AnomalyKind, { label: string; action: string }> = {
  amount_mismatch: { label: "El monto no coincide", action: "Mercado Pago cobró un importe o una moneda distintos al total del pedido. No se aplicó." },
  double_charge: { label: "Posible doble cobro", action: "Llegó un pago aprobado que el pedido no esperaba: ya estaba pagado, o viene de un encargo y se cobra a mano. Revisá los cobros y devolvé el que sobre." },
  paid_cancelled: { label: "Pago de un pedido cancelado", action: "El cliente pagó un pedido cancelado. Coordiná la devolución." },
  paid_without_stock: { label: "Pago sin stock", action: "El pago llegó con la reserva vencida y sin stock. Definí reposición, demora o devolución." },
  refunded: { label: "Pago devuelto", action: "Mercado Pago informa una devolución. El pedido y el stock no cambiaron: revisá la entrega." },
  charged_back: { label: "Contracargo", action: "El cliente desconoció el pago en su banco o tarjeta. Revisá la entrega y respondé en Mercado Pago." },
};

export const RESOLUTION_NOTE_MAX = 500;

export type PaymentAnomaly = {
  id: string;
  orderId: string;
  orderNumber: number;
  externalId: string;
  kind: AnomalyKind;
  amountMinor: number;
  currency: string;
  detectedAt: Date;
  resolvedAt: Date | null;
  resolvedBy: string | null;
  resolutionNote: string | null;
};

export type OpenAnomalyCounts = { total: number; orders: number; byKind: Record<AnomalyKind, number> };

type AnomalyRow = {
  id: string | number;
  order_id: string;
  number: string | number;
  external_id: string;
  kind: AnomalyKind;
  amount_minor: string | number;
  currency: string;
  detected_at: Date | string;
  resolved_at: Date | string | null;
  resolved_by: string | null;
  resolution_note: string | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^\d{1,18}$/;
const SELECT = `SELECT a.id, a.order_id, o.number, a.external_id, a.kind, a.amount_minor, a.currency, a.detected_at,
       a.resolved_at, a.resolved_by, a.resolution_note
FROM payment_anomalies a JOIN orders o ON o.id = a.order_id`;

const toAnomaly = (row: AnomalyRow): PaymentAnomaly => ({
  id: String(row.id),
  orderId: row.order_id,
  orderNumber: Number(row.number),
  externalId: row.external_id,
  kind: row.kind,
  amountMinor: Number(row.amount_minor),
  currency: row.currency,
  detectedAt: new Date(row.detected_at),
  resolvedAt: row.resolved_at ? new Date(row.resolved_at) : null,
  resolvedBy: row.resolved_by,
  resolutionNote: row.resolution_note,
});

export function createAnomalyRepository(sql: QueryFn) {
  return {
    /** Every anomaly of one order: open ones first, oldest first. */
    async listForOrder(orderId: string): Promise<PaymentAnomaly[]> {
      if (!UUID.test(orderId)) return [];
      const rows = (await sql.query(`${SELECT} WHERE a.order_id = $1 ORDER BY (a.resolved_at IS NOT NULL), a.detected_at, a.id`, [orderId])) as AnomalyRow[];
      return rows.map(toAnomaly);
    },

    /** Anomalies nobody resolved yet, newest first (for the dashboard). */
    async listOpen(limit = 20): Promise<PaymentAnomaly[]> {
      const rows = (await sql.query(`${SELECT} WHERE a.resolved_at IS NULL ORDER BY a.detected_at DESC, a.id DESC LIMIT $1`, [limit])) as AnomalyRow[];
      return rows.map(toAnomaly);
    },

    /** Open anomalies in total, the orders they affect and how many of each kind. */
    async countOpen(): Promise<OpenAnomalyCounts> {
      const rows = (await sql.query(
        `SELECT kind, count(*)::int AS n, (SELECT count(DISTINCT order_id)::int FROM payment_anomalies WHERE resolved_at IS NULL) AS orders
         FROM payment_anomalies WHERE resolved_at IS NULL GROUP BY kind`,
      )) as { kind: AnomalyKind; n: number; orders: number }[];
      return {
        total: rows.reduce((sum, row) => sum + row.n, 0),
        orders: rows[0]?.orders ?? 0,
        byKind: Object.fromEntries(ANOMALY_KINDS.map((kind) => [kind, rows.find((row) => row.kind === kind)?.n ?? 0])) as Record<AnomalyKind, number>,
      };
    },

    /**
     * A person closes an anomaly, saying what was done. It changes no order,
     * payment or stock; the audit entry is written in the same statement.
     */
    async resolve(admin: Admin, orderId: string, anomalyId: string, note: string): Promise<void> {
      // A textarea submits CRLF: count each break once, like the browser's maxLength.
      const text = normalizeText(note);
      if (!text) throw new AdminDataError("conflict", "Contá cómo se resolvió.");
      if (text.length > RESOLUTION_NOTE_MAX) throw new AdminDataError("conflict", `La nota admite hasta ${RESOLUTION_NOTE_MAX} caracteres.`);
      if (!UUID.test(orderId) || !ID.test(anomalyId)) throw new AdminDataError("not_found", "La anomalía no existe.");
      const [row] = (await sql.query(
        `WITH done AS (
           UPDATE payment_anomalies SET resolved_at = now(), resolved_by = $4, resolution_note = $5
           WHERE id = $1 AND order_id = $2 AND resolved_at IS NULL
           RETURNING id, order_id, kind, external_id
         ),
         audited AS (
           INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
           SELECT $3, $4, 'order.anomaly_resolved', 'order', 'SUB-' || o.number,
                  jsonb_build_object('anomalyId', done.id, 'orderId', done.order_id, 'kind', done.kind, 'externalId', done.external_id, 'note', $5::text)
           FROM done JOIN orders o ON o.id = done.order_id
         )
         SELECT id FROM done`,
        [anomalyId, orderId, admin.authUserId, admin.email, text],
      )) as { id: string }[];
      if (!row) throw new AdminDataError("conflict", "Esa anomalía ya estaba resuelta o no existe. Actualizá la página.");
    },
  };
}

export type AnomalyRepository = ReturnType<typeof createAnomalyRepository>;
