/**
 * "Botón de arrepentimiento": a consumer asks to withdraw from a purchase. This
 * only records the request for staff; it never cancels, refunds or moves stock.
 */
import type { LimitRule } from "../auth/rate-limit.ts";
import type { QueryFn } from "../db/client.ts";

export type NewWithdrawal = { idempotencyKey: string; name: string; email: string; phone: string; orderReference: string; message: string };
export type Withdrawal = {
  id: string;
  number: number;
  name: string;
  email: string;
  phone: string;
  orderReference: string;
  orderId: string | null;
  orderNumber: number | null;
  message: string;
  status: "pending" | "handled";
  resolutionNote: string;
  handledBy: string | null;
  handledAt: Date | null;
  createdAt: Date;
};

export class WithdrawalError extends Error {}

export const withdrawalCode = (number: number) => `ARR-${number}`;
export const RESOLUTION_MAX = 500;

type Data = Record<string, unknown>;
const text = (data: Data, key: string) => (typeof data[key] === "string" ? (data[key] as string).replace(/\r\n?/g, "\n").trim() : "");

export function parseWithdrawal(data: Data): { ok: true; value: NewWithdrawal } | { ok: false; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const idempotencyKey = text(data, "idempotencyKey");
  if (!/^[A-Za-z0-9-]{8,120}$/.test(idempotencyKey)) errors.form = "Recargá la página e intentá de nuevo.";
  // Honeypot: people never see this field.
  if (text(data, "website")) errors.form = "No pudimos registrar la solicitud.";
  const name = text(data, "name");
  if (name.length < 2 || name.length > 120) errors.name = "Completá tu nombre.";
  const email = text(data, "email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 200) errors.email = "Ingresá un email válido.";
  const phone = text(data, "phone");
  if (phone && !/^[+()\d\s-]{6,40}$/.test(phone)) errors.phone = "Revisá el teléfono, con código de área.";
  const orderReference = text(data, "orderReference");
  if (orderReference.length > 40) errors.orderReference = "Hasta 40 caracteres.";
  const message = text(data, "message");
  if (message.length > 1000) errors.message = "Hasta 1000 caracteres.";
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, value: { idempotencyKey, name, email, phone, orderReference, message } };
}

export function withdrawalLimitRules(ip: string | null, email: string): LimitRule[] {
  return [
    { key: `withdrawal:pair:${email}:${ip ?? ""}`, max: 3, windowSeconds: 3600 },
    ...(ip ? [{ key: `withdrawal:ip:${ip}`, max: 8, windowSeconds: 3600 }] : []),
  ];
}

type Row = {
  id: string;
  number: string | number;
  name: string;
  email: string;
  phone: string;
  order_reference: string;
  order_id: string | null;
  order_number: string | number | null;
  message: string;
  status: Withdrawal["status"];
  resolution_note: string;
  handled_by: string | null;
  handled_at: Date | null;
  created_at: Date;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createWithdrawalRepository(sql: QueryFn) {
  async function findByIdempotencyKey(key: string): Promise<{ code: string } | null> {
    const [row] = (await sql.query("SELECT number FROM withdrawal_requests WHERE idempotency_key = $1", [key])) as { number: string | number }[];
    return row ? { code: withdrawalCode(Number(row.number)) } : null;
  }

  return {
    findByIdempotencyKey,

    /** A repeated submit returns the same code. The answer never says whether an order matched. */
    async create(input: NewWithdrawal): Promise<{ code: string }> {
      const orderNumber = /^(?:sub[-\s]?)?(\d{1,15})$/i.exec(input.orderReference)?.[1] ?? null;
      await sql.query(
        `INSERT INTO withdrawal_requests (idempotency_key, name, email, phone, order_reference, order_id, message)
         VALUES ($1, $2, $3, $4, $5, (SELECT id FROM orders WHERE number = $6::bigint AND lower(contact_email) = $3), $7)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [input.idempotencyKey, input.name, input.email, input.phone, input.orderReference, orderNumber, input.message],
      );
      return (await findByIdempotencyKey(input.idempotencyKey))!;
    },

    /** Newest first. */
    async list(filter: { status?: Withdrawal["status"]; limit?: number }): Promise<Withdrawal[]> {
      const rows = (await sql.query(
        `SELECT w.*, o.number AS order_number FROM withdrawal_requests w LEFT JOIN orders o ON o.id = w.order_id
         WHERE ($1::text IS NULL OR w.status = $1) ORDER BY w.number DESC LIMIT $2`,
        [filter.status ?? null, filter.limit ?? 100],
      )) as Row[];
      return rows.map((row) => ({
        id: row.id,
        number: Number(row.number),
        name: row.name,
        email: row.email,
        phone: row.phone,
        orderReference: row.order_reference,
        orderId: row.order_id,
        orderNumber: row.order_number === null ? null : Number(row.order_number),
        message: row.message,
        status: row.status,
        resolutionNote: row.resolution_note,
        handledBy: row.handled_by,
        handledAt: row.handled_at ? new Date(row.handled_at) : null,
        createdAt: new Date(row.created_at),
      }));
    },

    async countPending(): Promise<number> {
      const [row] = (await sql.query("SELECT count(*)::int AS n FROM withdrawal_requests WHERE status = 'pending'")) as { n: number }[];
      return row.n;
    },

    /** Staff record what was done. Money, order and stock are handled in the order itself. */
    async markHandled(actor: { authUserId: string; email: string }, id: string, note: string): Promise<void> {
      const resolution = note.replace(/\r\n?/g, "\n").trim();
      if (!resolution || resolution.length > RESOLUTION_MAX) throw new WithdrawalError(`Contá qué se hizo (hasta ${RESOLUTION_MAX} caracteres).`);
      if (!UUID.test(id)) throw new WithdrawalError("La solicitud no existe.");
      const rows = (await sql.query(
        `WITH handled AS (
           UPDATE withdrawal_requests SET status = 'handled', resolution_note = $2, handled_by = $3, handled_at = now()
           WHERE id = $1 AND status = 'pending' RETURNING id, number
         ),
         logged AS (
           INSERT INTO audit_logs (actor_auth_user_id, actor_email, action, entity, entity_id, changes)
           SELECT $4, $3, 'withdrawal.handled', 'settings', 'arr-' || number, jsonb_build_object('note', $2::text) FROM handled
         )
         SELECT id FROM handled`,
        [id, resolution, actor.email, actor.authUserId],
      )) as { id: string }[];
      if (!rows.length) throw new WithdrawalError("La solicitud ya estaba cerrada o no existe.");
    },
  };
}
