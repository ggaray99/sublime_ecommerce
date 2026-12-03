import { randomBytes } from "node:crypto";
import { newestFirst } from "../db/list-filter.ts";
import type { QueryFn } from "../customers/repository.ts";
import { MANUAL_PAYMENT_METHODS } from "../orders/manual-payment-fields.ts";
import type { Delivery, OrderStatus } from "../orders/repository.ts";
import { formatMinor } from "./money.ts";

export const REQUEST_STATUSES = ["received", "quoted", "accepted", "declined", "in_production", "delivered", "cancelled"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

/**
 * What a request looks like to people: its status, plus "ready" for one still
 * in_production whose work is finished (finished_at) and waits to be handed over.
 */
export const REQUEST_STAGES = ["received", "quoted", "accepted", "declined", "in_production", "ready", "delivered", "cancelled"] as const;
export type RequestStage = (typeof REQUEST_STAGES)[number];

export const requestStage = (request: { status: RequestStatus; finishedAt: Date | null }): RequestStage =>
  request.status === "in_production" && request.finishedAt ? "ready" : request.status;

export const PAYMENT_KINDS = ["deposit", "balance"] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
export const PAYMENT_KIND_LABEL: Record<PaymentKind, string> = { deposit: "Seña", balance: "Saldo" };
export type PaymentMethod = (typeof MANUAL_PAYMENT_METHODS)[number]["value"];
export const paymentMethodLabel = (method: string) => MANUAL_PAYMENT_METHODS.find((option) => option.value === method)?.label ?? method;

/** Statuses with an accepted quote, where money can be written down. */
export const PAYABLE_STATUSES: readonly RequestStatus[] = ["accepted", "in_production", "delivered"];

/** Statuses that can become an order: accepted, in production or finished. */
export const CONVERTIBLE_STATUSES: readonly RequestStatus[] = ["accepted", "in_production"];

/** Requests per email per hour (anti-spam for the public form). */
export const MAX_REQUESTS_PER_HOUR = 5;

export type FileRole = "reference" | "original" | "preview" | "production";
export type RequestFile = { id: string; originalName: string; contentType: string; sizeBytes: number; pathname: string; role: FileRole };
export type RequestEvent = { fromStatus: string | null; toStatus: string; actor: string; note: string; createdAt: Date };

export type QuoteVersion = {
  version: number;
  quoteMinor: number;
  depositMinor: number | null;
  message: string;
  validUntil: string | null;
  etaDays: number | null;
  createdBy: string;
  createdAt: Date;
};

export type NewRequestPayment = {
  kind: PaymentKind;
  amountMinor: number;
  method: PaymentMethod;
  reference: string;
  /** Staff only. */
  note: string;
  /** One per form: repeating it never records the money twice. */
  idempotencyKey: string;
};

export type RequestPayment = NewRequestPayment & { id: string; quoteVersion: number | null; recordedBy: string; createdAt: Date };

export type CustomRequest = {
  kind: RequestKind;
  /** Custom Lab settings (validated on the server when the request was made). */
  config: Record<string, unknown>;
  id: string;
  number: number;
  accessToken: string;
  customerId: string | null;
  contactName: string;
  contactEmail: string;
  productType: string;
  quantity: number;
  idea: string;
  reference: string;
  productSlug: string | null;
  status: RequestStatus;
  quoteMinor: number | null;
  depositMinor: number | null;
  quoteMessage: string;
  quoteValidUntil: string | null;
  quoteEtaDays: number | null;
  /** Version of the current quote (0 = none). */
  quoteVersion: number;
  acceptedQuoteVersion: number | null;
  paidMinor: number;
  finishedAt: Date | null;
  /** When it became an order; from then on delivery and cancellation happen on the order. */
  convertedAt: Date | null;
  createdAt: Date;
};

/** The order a request was converted into. `accessToken` is that order's private link: same audience as the request's. */
export type LinkedOrder = { id: string; number: number; accessToken: string; status: OrderStatus; refundedMinor: number };

export type CustomRequestDetail = CustomRequest & {
  files: RequestFile[];
  events: RequestEvent[];
  quotes: QuoteVersion[];
  payments: RequestPayment[];
  order: LinkedOrder | null;
};

/** What staff decide when converting: requests do not collect delivery data. */
export type RequestConversion = {
  /** The accepted quote version on screen. */
  quoteVersion: number;
  delivery: Delivery;
  /** The part of the accepted total that pays the shipping (0 = none apart). Never added on top. */
  shippingMinor: number;
};

export type ConversionResult = { changed: boolean; orderId: string; orderNumber: number };

/** What is still owed on the quoted total. */
export const pendingMinor = (request: Pick<CustomRequest, "quoteMinor" | "paidMinor">) => Math.max(0, (request.quoteMinor ?? 0) - request.paidMinor);

/** The part of the deposit not yet paid: production waits for it. */
export const depositDueMinor = (request: Pick<CustomRequest, "depositMinor" | "paidMinor">) => Math.max(0, (request.depositMinor ?? 0) - request.paidMinor);

export type RequestListItem = CustomRequest & {
  /** The account that made the request (signed in), which may differ from its contact. */
  account: { authUserId: string; name: string; email: string } | null;
  order: { id: string; number: number } | null;
};

export type RequestSearchResult = {
  items: RequestListItem[];
  /** Matches of every filter. */
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  /** Matches of the query and account per stage (the tabs). */
  counts: Record<RequestStage, number>;
};

export type NewCustomRequest = {
  idempotencyKey: string;
  customerId: string | null;
  contactName: string;
  contactEmail: string;
  productType: string;
  quantity: number;
  idea: string;
  reference: string;
  productSlug: string | null;
  file: { pathname: string; originalName: string; contentType: string; sizeBytes: number } | null;
  /** Custom Lab: what was designed and its server-validated settings. Default: the classic form. */
  kind?: RequestKind;
  config?: Record<string, unknown>;
  /** Custom Lab: every stored file with its role (original, preview, production). */
  files?: NewRequestFile[];
};

export type RequestKind = "free" | "sticker" | "tshirt";

export type NewRequestFile = {
  pathname: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  role: "reference" | "original" | "preview" | "production";
  width?: number | null;
  height?: number | null;
};

export type QuoteResponse = { quoteMinor: number; depositMinor: number | null; message: string; validUntil: string; etaDays: number | null };

export type CustomRequestErrorCode =
  | "not_found"
  | "invalid_transition"
  | "expired_quote"
  | "stale_quote"
  | "deposit_pending"
  | "over_total"
  | "payment_conflict"
  | "invalid_input"
  /** The request is already an order: that step happens there. */
  | "converted";

export class CustomRequestError extends Error {
  readonly code: CustomRequestErrorCode;

  constructor(code: CustomRequestErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

type RequestRow = {
  kind: RequestKind;
  config: Record<string, unknown> | null;
  id: string;
  number: string | number;
  access_token: string;
  customer_id: string | null;
  contact_name: string;
  contact_email: string;
  product_type: string;
  quantity: number;
  idea: string;
  reference: string;
  product_slug: string | null;
  status: RequestStatus;
  quote_minor: string | number | null;
  deposit_minor: string | number | null;
  quote_message: string;
  quote_valid_until: string | Date | null;
  quote_eta_days: number | null;
  quote_version: number;
  accepted_quote_version: number | null;
  paid_minor: string | number;
  finished_at: Date | null;
  converted_at?: Date | null;
  created_at: Date;
};

type QuoteRow = {
  version: number;
  quote_minor: string | number;
  deposit_minor: string | number | null;
  message: string;
  valid_until: string | Date | null;
  eta_days: number | null;
  created_by: string;
  created_at: Date;
};

type PaymentRow = {
  id: string;
  kind: PaymentKind;
  amount_minor: string | number;
  method: PaymentMethod;
  reference: string;
  note: string;
  quote_version: number | null;
  recorded_by: string;
  idempotency_key: string;
  created_at: Date;
};

const toQuote = (row: QuoteRow): QuoteVersion => ({
  version: row.version,
  quoteMinor: Number(row.quote_minor),
  depositMinor: row.deposit_minor === null ? null : Number(row.deposit_minor),
  message: row.message,
  validUntil: isoDate(row.valid_until),
  etaDays: row.eta_days,
  createdBy: row.created_by,
  createdAt: new Date(row.created_at),
});

const toPayment = (row: PaymentRow): RequestPayment => ({
  id: row.id,
  kind: row.kind,
  amountMinor: Number(row.amount_minor),
  method: row.method,
  reference: row.reference,
  note: row.note,
  quoteVersion: row.quote_version,
  recordedBy: row.recorded_by,
  idempotencyKey: row.idempotency_key,
  createdAt: new Date(row.created_at),
});

const isoDate = (value: string | Date | null) =>
  value === null ? null : typeof value === "string" ? value.slice(0, 10) : value.toISOString().slice(0, 10);

const toRequest = (row: RequestRow): CustomRequest => ({
  kind: row.kind ?? "free",
  config: row.config ?? {},
  id: row.id,
  number: Number(row.number),
  accessToken: row.access_token,
  customerId: row.customer_id,
  contactName: row.contact_name,
  contactEmail: row.contact_email,
  productType: row.product_type,
  quantity: row.quantity,
  idea: row.idea,
  reference: row.reference,
  productSlug: row.product_slug,
  status: row.status,
  quoteMinor: row.quote_minor === null ? null : Number(row.quote_minor),
  depositMinor: row.deposit_minor === null ? null : Number(row.deposit_minor),
  quoteMessage: row.quote_message,
  quoteValidUntil: isoDate(row.quote_valid_until),
  quoteEtaDays: row.quote_eta_days,
  quoteVersion: row.quote_version,
  acceptedQuoteVersion: row.accepted_quote_version,
  paidMinor: Number(row.paid_minor),
  finishedAt: row.finished_at ? new Date(row.finished_at) : null,
  convertedAt: row.converted_at ? new Date(row.converted_at) : null,
  createdAt: new Date(row.created_at),
});

/** Display number: ENC-5001. */
export const requestNumber = (request: Pick<CustomRequest, "number">) => `ENC-${request.number}`;

/** Today in Argentina (UTC−3, no DST), as YYYY-MM-DD. */
export const argentinaToday = (now = new Date()) => new Date(now.getTime() - 3 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** The customer can still accept: quoted and not past its validity date. */
export const quoteIsOpen = (request: Pick<CustomRequest, "status" | "quoteValidUntil">, today = argentinaToday()) =>
  request.status === "quoted" && request.quoteValidUntil !== null && request.quoteValidUntil >= today;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const CHANGED = "El encargo cambió mientras tanto. Recargá la página.";
const CONVERTED = "El encargo ya es un pedido: la entrega y la cancelación se hacen en el pedido.";
const WRONG_STATUS = "Esta acción no corresponde al estado actual del encargo.";
const STALE_QUOTE = "El presupuesto cambió mientras tanto. Revisá los datos actualizados antes de continuar.";

/** SQL of a request's stage, matching requestStage(). */
const STAGE_SQL = "CASE WHEN r.status = 'in_production' AND r.finished_at IS NOT NULL THEN 'ready' ELSE r.status END";

/** ILIKE pattern that takes % and _ (and the escape itself) literally. */
const containsPattern = (text: string) => `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;

const sameQuote = (current: CustomRequest, quote: QuoteResponse) =>
  current.status === "quoted" &&
  current.quoteMinor === quote.quoteMinor &&
  current.depositMinor === quote.depositMinor &&
  current.quoteMessage === quote.message &&
  current.quoteValidUntil === quote.validUntil &&
  current.quoteEtaDays === quote.etaDays;

export function createCustomRequestRepository(sql: QueryFn) {
  async function get(id: string): Promise<CustomRequestDetail> {
    if (!UUID.test(id)) throw new CustomRequestError("not_found", "El encargo no existe.");
    const [row] = (await sql.query("SELECT * FROM custom_requests WHERE id = $1", [id])) as RequestRow[];
    if (!row) throw new CustomRequestError("not_found", "El encargo no existe.");
    const [files, events, quotes, payments, linked] = await Promise.all([
      sql.query("SELECT id, original_name, content_type, size_bytes, pathname, role FROM custom_request_files WHERE request_id = $1 ORDER BY created_at", [id]) as Promise<
        { id: string; original_name: string; content_type: string; size_bytes: number; pathname: string; role: FileRole }[]
      >,
      sql.query("SELECT from_status, to_status, actor, note, created_at FROM custom_request_events WHERE request_id = $1 ORDER BY created_at, id", [id]) as Promise<
        { from_status: string | null; to_status: string; actor: string; note: string; created_at: Date }[]
      >,
      sql.query("SELECT * FROM custom_request_quotes WHERE request_id = $1 ORDER BY version", [id]) as Promise<QuoteRow[]>,
      sql.query("SELECT * FROM custom_request_payments WHERE request_id = $1 ORDER BY created_at, id", [id]) as Promise<PaymentRow[]>,
      sql.query("SELECT id, number, access_token, status, refunded_minor FROM orders WHERE custom_request_id = $1", [id]) as Promise<
        { id: string; number: string | number; access_token: string; status: OrderStatus; refunded_minor: string | number }[]
      >,
    ]);
    const [order] = linked;
    return {
      ...toRequest(row),
      files: files.map((file) => ({ id: file.id, originalName: file.original_name, contentType: file.content_type, sizeBytes: file.size_bytes, pathname: file.pathname, role: file.role })),
      events: events.map((event) => ({
        fromStatus: event.from_status,
        toStatus: event.to_status,
        actor: event.actor,
        note: event.note,
        createdAt: new Date(event.created_at),
      })),
      quotes: quotes.map(toQuote),
      payments: payments.map(toPayment),
      order: order
        ? { id: order.id, number: Number(order.number), accessToken: order.access_token, status: order.status, refundedMinor: Number(order.refunded_minor) }
        : null,
    };
  }

  /**
   * One change of a request with its history entry and notice, in one statement.
   * It applies only while the request is still in the status that was read.
   * `set`, `where` and `also` (extra CTEs over `changed`) take parameters from $8.
   * The outbox notice carries ids only, never the private token or contact data.
   */
  async function apply(
    current: CustomRequest,
    change: { to: RequestStatus; stage?: RequestStage; actor: string; note: string; notice: string; set?: string; where?: string; also?: string; params?: unknown[] },
  ): Promise<boolean> {
    const rows = (await sql.query(
      `WITH changed AS (
         UPDATE custom_requests SET status = $3, updated_at = now() ${change.set ?? ""}
         WHERE id = $1 AND status = $2 ${change.where ?? ""}
         RETURNING *
       ),
       ${change.also ?? ""}
       history AS (
         INSERT INTO custom_request_events (request_id, from_status, to_status, actor, note)
         SELECT id, $4, $5, $6, $7 FROM changed
       ),
       notice AS (
         INSERT INTO notification_outbox (kind, payload)
         SELECT '${change.notice}', jsonb_build_object('requestId', id, 'number', number, 'quoteVersion', quote_version) FROM changed
       )
       SELECT id FROM changed`,
      [current.id, current.status, change.to, requestStage(current), change.stage ?? change.to, change.actor, change.note, ...(change.params ?? [])],
    )) as { id: string }[];
    return rows.length > 0;
  }

  /** The request, only if it is in one of these statuses. */
  async function inStatus(id: string, from: RequestStatus[]) {
    const current = await get(id);
    if (!from.includes(current.status)) throw new CustomRequestError("invalid_transition", WRONG_STATUS);
    return current;
  }

  /** A change that no longer applies to a converted request, or that lost a race. */
  async function lost(id: string): Promise<never> {
    if ((await get(id)).convertedAt) throw new CustomRequestError("converted", CONVERTED);
    throw new CustomRequestError("invalid_transition", CHANGED);
  }

  /** A repeated payment form: true when it already recorded this same payment, an error when it recorded another. */
  async function alreadyRecorded(id: string, payment: NewRequestPayment): Promise<boolean> {
    const [row] = (await sql.query("SELECT * FROM custom_request_payments WHERE request_id = $1 AND idempotency_key = $2", [
      id,
      payment.idempotencyKey,
    ])) as PaymentRow[];
    if (!row) return false;
    const saved = toPayment(row);
    if (saved.kind === payment.kind && saved.amountMinor === payment.amountMinor && saved.method === payment.method && saved.reference === payment.reference) return true;
    throw new CustomRequestError("payment_conflict", "Este formulario ya registró otro pago. Recargá la página y revisá los pagos antes de cargar uno nuevo.");
  }

  return {
    get,

    async getByToken(id: string, token: string): Promise<CustomRequestDetail | null> {
      const request = await get(id).catch(() => null);
      return request && token && request.accessToken === token ? request : null;
    },

    async findByIdempotencyKey(key: string): Promise<CustomRequest | null> {
      const [row] = (await sql.query("SELECT * FROM custom_requests WHERE idempotency_key = $1", [key])) as RequestRow[];
      return row ? toRequest(row) : null;
    },

    async recentCountByEmail(email: string): Promise<number> {
      const [row] = (await sql.query(
        "SELECT count(*)::int AS n FROM custom_requests WHERE lower(contact_email) = lower($1) AND created_at > now() - interval '1 hour'",
        [email],
      )) as { n: number }[];
      return row.n;
    },

    async list(filter: { status?: RequestStatus; customerId?: string; limit?: number } = {}): Promise<CustomRequest[]> {
      const { text, params } = newestFirst("custom_requests", filter);
      const rows = (await sql.query(text, params)) as RequestRow[];
      return rows.map(toRequest);
    },

    /** The admin list: one page of matches, newest first, and the count of each stage. */
    async search(filter: {
      query: string;
      stage?: RequestStage;
      /** One account (customers.id); null lists nothing (unknown account). */
      customerId?: string | null;
      page: number;
      pageSize?: number;
    }): Promise<RequestSearchResult> {
      const pageSize = filter.pageSize ?? 50;
      const where: string[] = [];
      const params: unknown[] = [];
      const param = (value: unknown) => {
        params.push(value);
        return `$${params.length}`;
      };
      if (filter.customerId === null) where.push("false");
      else if (filter.customerId !== undefined) where.push(`r.customer_id = ${param(filter.customerId)}::uuid`);
      if (filter.query) {
        const number = /^(?:enc-?)?\s*(\d{1,15})$/i.exec(filter.query);
        if (number) where.push(`r.number = ${param(number[1])}::bigint`);
        else {
          const pattern = param(containsPattern(filter.query));
          const columns = ["r.contact_name", "r.contact_email", "r.product_type", "c.full_name", "c.email", "u.name", "u.email"];
          where.push(`(${columns.map((column) => `${column} ILIKE ${pattern} ESCAPE '\\'`).join(" OR ")})`);
        }
      }
      const from = "FROM custom_requests r LEFT JOIN customers c ON c.id = r.customer_id LEFT JOIN auth_users u ON u.id = c.auth_user_id";
      const clause = () => (where.length ? `WHERE ${where.join(" AND ")}` : "");
      const grouped = (await sql.query(`SELECT ${STAGE_SQL} AS stage, count(*)::int AS n ${from} ${clause()} GROUP BY 1`, [...params])) as {
        stage: RequestStage;
        n: number;
      }[];
      const counts = Object.fromEntries(REQUEST_STAGES.map((stage) => [stage, grouped.find((row) => row.stage === stage)?.n ?? 0])) as Record<RequestStage, number>;
      const total = filter.stage ? counts[filter.stage] : Object.values(counts).reduce((sum, n) => sum + n, 0);
      const pages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(filter.page, 1), pages);
      if (filter.stage) where.push(`${STAGE_SQL} = ${param(filter.stage)}`);
      const rows = (await sql.query(
        `SELECT r.*, u.id AS account_id, COALESCE(NULLIF(c.full_name, ''), u.name) AS account_name, u.email AS account_email,
                o.id AS order_id, o.number AS order_number
         ${from} LEFT JOIN orders o ON o.custom_request_id = r.id ${clause()}
         ORDER BY r.created_at DESC, r.number DESC
         LIMIT $${params.length + 1}::int OFFSET $${params.length + 2}::int`,
        [...params, pageSize, (page - 1) * pageSize],
      )) as (RequestRow & {
        account_id: string | null;
        account_name: string | null;
        account_email: string | null;
        order_id: string | null;
        order_number: string | number | null;
      })[];
      return {
        items: rows.map((row) => ({
          ...toRequest(row),
          account: row.account_id ? { authUserId: row.account_id, name: row.account_name ?? "", email: row.account_email ?? "" } : null,
          order: row.order_id ? { id: row.order_id, number: Number(row.order_number) } : null,
        })),
        total,
        page,
        pageSize,
        pages,
        counts,
      };
    },

    async countByStatus(): Promise<Record<RequestStatus, number>> {
      const rows = (await sql.query("SELECT status, count(*)::int AS n FROM custom_requests GROUP BY status")) as { status: RequestStatus; n: number }[];
      return Object.fromEntries(REQUEST_STATUSES.map((status) => [status, rows.find((row) => row.status === status)?.n ?? 0])) as Record<RequestStatus, number>;
    },

    /** Request, optional reference file and first history entry in one statement. */
    async create(input: NewCustomRequest): Promise<CustomRequest> {
      const [row] = (await sql.query(
        `WITH created AS (
           INSERT INTO custom_requests (access_token, customer_id, contact_name, contact_email, product_type, quantity, idea,
                                        reference, product_slug, idempotency_key, kind, config)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $12, $13::jsonb)
           ON CONFLICT (idempotency_key) DO NOTHING
           RETURNING *
         ),
         attached AS (
           INSERT INTO custom_request_files (request_id, pathname, original_name, content_type, size_bytes, role, width, height)
           SELECT created.id, f.pathname, f."originalName", f."contentType", f."sizeBytes", f.role, f.width, f.height
           FROM created, jsonb_to_recordset($11::jsonb) AS f(pathname text, "originalName" text, "contentType" text,
                                                             "sizeBytes" integer, role text, width integer, height integer)
         ),
         history AS (
           INSERT INTO custom_request_events (request_id, from_status, to_status, actor, note)
           SELECT id, NULL, 'received', 'cliente', 'Solicitud recibida.' FROM created
         ),
         -- Same statement as the request: a notice never announces something that was not saved.
         notice AS (
           INSERT INTO notification_outbox (kind, payload)
           SELECT 'request.created', jsonb_build_object('requestId', id, 'number', number, 'kind', kind) FROM created
         )
         SELECT * FROM created`,
        [
          randomBytes(24).toString("base64url"),
          input.customerId,
          input.contactName,
          input.contactEmail,
          input.productType,
          input.quantity,
          input.idea,
          input.reference,
          input.productSlug,
          input.idempotencyKey,
          JSON.stringify(input.files ?? (input.file ? [{ ...input.file, role: "reference" }] : [])),
          input.kind ?? "free",
          JSON.stringify(input.config ?? {}),
        ],
      )) as RequestRow[];
      if (row) return toRequest(row);
      // Same submit twice: return the first one.
      const existing = (await sql.query("SELECT * FROM custom_requests WHERE idempotency_key = $1", [input.idempotencyKey])) as RequestRow[];
      return toRequest(existing[0]);
    },

    /**
     * Publishes (or replaces) the quote; every version is kept. Sending the same
     * quote again changes nothing. `expectedVersion` is the version the form was
     * loaded with, so a stale page cannot overwrite a newer quote.
     */
    async sendQuote(actor: string, id: string, quote: QuoteResponse, expectedVersion?: number) {
      const current = await inStatus(id, ["received", "quoted"]);
      if (sameQuote(current, quote)) return;
      if (expectedVersion !== undefined && expectedVersion !== current.quoteVersion) throw new CustomRequestError("stale_quote", STALE_QUOTE);
      const done = await apply(current, {
        to: "quoted",
        actor,
        note: quote.message || "Presupuesto enviado.",
        notice: "request.quoted",
        set: ", quote_minor = $8, deposit_minor = $9, quote_message = $10, quote_valid_until = $11::date, quote_eta_days = $12, quote_version = quote_version + 1",
        where: "AND quote_version = $13",
        also: `version AS (
         INSERT INTO custom_request_quotes (request_id, version, quote_minor, deposit_minor, message, valid_until, eta_days, created_by)
         SELECT id, quote_version, quote_minor, deposit_minor, quote_message, quote_valid_until, quote_eta_days, $6 FROM changed
       ),`,
        params: [quote.quoteMinor, quote.depositMinor, quote.message, quote.validUntil, quote.etaDays, current.quoteVersion],
      });
      // The same submit twice at once: the other one saved it.
      if (!done && !sameQuote(await get(id), quote)) throw new CustomRequestError("invalid_transition", CHANGED);
    },

    /**
     * Accepts or declines an open quote: by the customer, or by staff recording
     * the answer. `version` is the quote that was on screen.
     */
    async decide(id: string, decision: "accept" | "decline", actor: string, version: number, note = "") {
      const current = await inStatus(id, ["quoted"]);
      if (version !== current.quoteVersion) throw new CustomRequestError("stale_quote", STALE_QUOTE);
      if (!quoteIsOpen(current)) throw new CustomRequestError("expired_quote", "El presupuesto venció. Escribinos y te mandamos uno actualizado.");
      const accept = decision === "accept";
      const done = await apply(current, {
        to: accept ? "accepted" : "declined",
        actor,
        note: note || (accept ? "El cliente aceptó el presupuesto." : "El cliente rechazó el presupuesto."),
        notice: accept ? "request.accepted" : "request.declined",
        set: accept ? ", accepted_quote_version = quote_version" : "",
        where: "AND quote_version = $8 AND quote_valid_until >= $9::date",
        params: [version, argentinaToday()],
      });
      if (!done) throw new CustomRequestError("stale_quote", STALE_QUOTE);
    },

    /**
     * Writes down money received for an accepted quote. The paid total never
     * exceeds the quoted one, and repeating a form records nothing new. This is
     * the only ledger of a converted request too: completing the total marks its
     * order paid in the same statement.
     */
    async recordPayment(actor: string, id: string, payment: NewRequestPayment): Promise<{ duplicate: boolean }> {
      const current = await get(id);
      if (await alreadyRecorded(id, payment)) return { duplicate: true };
      if (!PAYABLE_STATUSES.includes(current.status)) {
        throw new CustomRequestError("invalid_transition", "Solo se registran pagos de encargos con un presupuesto aceptado.");
      }
      const overTotal = (request: CustomRequest) =>
        new CustomRequestError("over_total", `El pago supera el saldo pendiente (${formatMinor(pendingMinor(request))}).`);
      if (payment.amountMinor > pendingMinor(current)) throw overTotal(current);
      const recorded = payment.kind === "deposit" ? "Seña registrada" : "Saldo registrado";
      const note = `${recorded}: ${formatMinor(payment.amountMinor)} (${paymentMethodLabel(payment.method)}).`;
      let rows: unknown[];
      try {
        // The row lock of the UPDATE re-checks the cap after a concurrent payment; a
        // repeated key then violates the unique index and undoes the whole statement.
        rows = await sql.query(
          `WITH changed AS (
             UPDATE custom_requests SET paid_minor = paid_minor + $2::bigint, updated_at = now()
             WHERE id = $1 AND status = ANY($3::text[]) AND quote_minor IS NOT NULL AND paid_minor + $2::bigint <= quote_minor
               -- A conversion that committed meanwhile is not visible to this statement: read again.
               AND (converted_at IS NOT NULL) = $11::boolean
             RETURNING *, CASE WHEN status = 'in_production' AND finished_at IS NOT NULL THEN 'ready' ELSE status END AS stage
           ),
           payment AS (
             INSERT INTO custom_request_payments (request_id, kind, amount_minor, method, reference, note, quote_version, recorded_by, idempotency_key)
             SELECT id, $4, $2::bigint, $5, $6, $7, accepted_quote_version, $8, $9 FROM changed
             RETURNING id
           ),
           history AS (
             INSERT INTO custom_request_events (request_id, from_status, to_status, actor, note)
             SELECT id, stage, stage, $8, $10 FROM changed
           ),
           notice AS (
             INSERT INTO notification_outbox (kind, payload)
             SELECT 'request.payment_recorded',
                    jsonb_build_object('requestId', changed.id, 'number', changed.number, 'paymentId', payment.id, 'paymentKind', $4::text,
                                       'amountMinor', $2::bigint, 'pendingMinor', changed.quote_minor - changed.paid_minor)
             FROM changed, payment
           ),
           order_paid AS (
             UPDATE orders o SET status = 'paid', updated_at = now() FROM changed
             WHERE o.custom_request_id = changed.id AND o.status = 'pending_payment' AND changed.paid_minor >= changed.quote_minor
             RETURNING o.id, changed.number AS request_number
           ),
           order_history AS (
             INSERT INTO order_events (order_id, from_status, to_status, actor, note)
             SELECT id, 'pending_payment', 'paid', $8, 'Pago completo, registrado en el encargo ENC-' || request_number || '.' FROM order_paid
           )
           SELECT id FROM payment`,
          [
            id, payment.amountMinor, PAYABLE_STATUSES, payment.kind, payment.method, payment.reference, payment.note, actor, payment.idempotencyKey, note,
            current.convertedAt !== null,
          ],
        );
      } catch (error) {
        if ((error as { code?: string }).code === "23505" && (await alreadyRecorded(id, payment))) return { duplicate: true };
        throw error;
      }
      if (rows.length) return { duplicate: false };
      if (await alreadyRecorded(id, payment)) return { duplicate: true };
      const latest = await get(id);
      // converted_at is set only once, so this retries at most once.
      if (latest.convertedAt && !current.convertedAt) return this.recordPayment(actor, id, payment);
      if (payment.amountMinor > pendingMinor(latest)) throw overTotal(latest);
      throw new CustomRequestError("invalid_transition", CHANGED);
    },

    /** Production starts only once the accepted quote's deposit, if any, is paid. */
    async startProduction(actor: string, id: string, note: string) {
      const current = await inStatus(id, ["accepted"]);
      const due = depositDueMinor(current);
      if (due > 0) throw new CustomRequestError("deposit_pending", `Falta registrar ${formatMinor(due)} de la seña antes de pasar a producción.`);
      const done = await apply(current, {
        to: "in_production",
        actor,
        note: note || "En producción.",
        notice: "request.production_started",
        where: "AND (deposit_minor IS NULL OR paid_minor >= deposit_minor)",
      });
      if (!done) throw new CustomRequestError("invalid_transition", CHANGED);
    },

    /** Production is done: waiting to be picked up or delivered. */
    async markFinished(actor: string, id: string, note: string) {
      const current = await inStatus(id, ["in_production"]);
      if (current.finishedAt) throw new CustomRequestError("invalid_transition", WRONG_STATUS);
      const done = await apply(current, {
        to: "in_production",
        stage: "ready",
        actor,
        note: note || "Terminado: listo para entregar o retirar.",
        notice: "request.finished",
        set: ", finished_at = now()",
        where: "AND finished_at IS NULL",
      });
      if (!done) throw new CustomRequestError("invalid_transition", CHANGED);
    },

    /** Hands over a finished request. A pending balance does not block it, but the history says so. */
    async markDelivered(actor: string, id: string, note: string) {
      const current = await inStatus(id, ["in_production"]);
      if (current.convertedAt) throw new CustomRequestError("converted", CONVERTED);
      if (!current.finishedAt) throw new CustomRequestError("invalid_transition", "Primero marcá el encargo como terminado.");
      const pending = pendingMinor(current);
      const done = await apply(current, {
        to: "delivered",
        actor,
        note: `${note || "Encargo entregado."}${pending ? ` Saldo pendiente: ${formatMinor(pending)}.` : ""}`,
        notice: "request.delivered",
        where: "AND finished_at IS NOT NULL AND paid_minor = $8 AND converted_at IS NULL",
        params: [current.paidMinor],
      });
      if (!done) await lost(id);
    },

    /** Recorded payments stay: returning money is handled outside the site. */
    async cancel(actor: string, id: string, note: string) {
      const current = await inStatus(id, ["received", "quoted", "accepted", "in_production"]);
      if (current.convertedAt) throw new CustomRequestError("converted", CONVERTED);
      const done = await apply(current, { to: "cancelled", actor, note, notice: "request.cancelled", where: "AND converted_at IS NULL" });
      if (!done) await lost(id);
    },

    /**
     * Turns an accepted request (also in production or finished) into an order,
     * once. The order keeps the contact, the accepted quote version and its total
     * (shipping included); its single line has no catalog product, stock or
     * reservation, and it never expires. Payments stay on the request, and the
     * order is 'paid' only when they cover the total.
     */
    async convertToOrder(actor: string, id: string, input: RequestConversion): Promise<ConversionResult> {
      const repeated = (request: CustomRequestDetail): ConversionResult | null =>
        request.order ? { changed: false, orderId: request.order.id, orderNumber: request.order.number } : null;
      const current = await get(id);
      const earlier = repeated(current);
      if (earlier) return earlier;
      if (!CONVERTIBLE_STATUSES.includes(current.status) || current.quoteMinor === null) {
        throw new CustomRequestError("invalid_transition", "Solo se convierten encargos aceptados, en producción o terminados.");
      }
      if (input.quoteVersion !== current.acceptedQuoteVersion) throw new CustomRequestError("stale_quote", STALE_QUOTE);
      const { delivery, shippingMinor } = input;
      if (!Number.isSafeInteger(shippingMinor) || shippingMinor < 0 || shippingMinor >= current.quoteMinor || (delivery.method === "pickup" && shippingMinor !== 0)) {
        throw new CustomRequestError(
          "invalid_input",
          delivery.method === "pickup"
            ? "Un retiro no lleva costo de envío."
            : `El envío es una parte del total presupuestado: tiene que ser menor que ${formatMinor(current.quoteMinor)}.`,
        );
      }
      const shipping = {
        method: delivery.method,
        costMinor: shippingMinor,
        label: delivery.method === "pickup" ? "Retiro en el taller" : "Acordado en el presupuesto",
        ruleId: null,
        free: false,
        etaMinDays: null,
        etaMaxDays: null,
      };
      // The request row is claimed only as it was read (status and money); the unique
      // link on orders is the backstop. The idempotency key has a ':', which a checkout cannot send.
      const rows = await sql.query(
        `WITH changed AS (
           UPDATE custom_requests SET converted_at = now(), updated_at = now()
           WHERE id = $1 AND converted_at IS NULL AND status = $2 AND accepted_quote_version = $3::int AND paid_minor = $4::bigint
           RETURNING *, CASE WHEN status = 'in_production' AND finished_at IS NOT NULL THEN 'ready' ELSE status END AS stage
         ),
         created AS (
           INSERT INTO orders (access_token, customer_id, contact_name, contact_email, delivery, status, subtotal_minor, shipping_minor, shipping,
                               idempotency_key, expires_at, custom_request_id, custom_quote_version)
           SELECT $5, customer_id, contact_name, contact_email, $6::jsonb, CASE WHEN paid_minor >= quote_minor THEN 'paid' ELSE 'pending_payment' END,
                  quote_minor - $7::bigint, $7::bigint, $8::jsonb, 'request:' || id, now(), id, accepted_quote_version
           FROM changed
           RETURNING id, number, status, subtotal_minor
         ),
         line AS (
           INSERT INTO order_items (order_id, variant_id, product_legacy_id, sku, name, quantity, unit_price_minor, line_total_minor)
           SELECT created.id, NULL, '', 'ENC-' || changed.number,
                  'Encargo ENC-' || changed.number || ': ' || changed.product_type || ' (' || changed.quantity || ' unidades aprox.)',
                  1, created.subtotal_minor, created.subtotal_minor
           FROM created, changed
         ),
         order_history AS (
           INSERT INTO order_events (order_id, from_status, to_status, actor, note)
           SELECT created.id, NULL, created.status, $9, 'Pedido creado desde el encargo ENC-' || changed.number || '. ' || $10 || ' Sin stock ni reserva.'
           FROM created, changed
         ),
         history AS (
           INSERT INTO custom_request_events (request_id, from_status, to_status, actor, note)
           SELECT changed.id, changed.stage, changed.stage, $9, 'Convertido en el pedido SUB-' || created.number || '.' FROM changed, created
         ),
         notice AS (
           INSERT INTO notification_outbox (kind, payload)
           SELECT 'request.converted', jsonb_build_object('requestId', changed.id, 'number', changed.number, 'quoteVersion', changed.accepted_quote_version,
                                                          'orderId', created.id, 'orderNumber', created.number)
           FROM changed, created
         )
         SELECT id, number FROM created`,
        [
          id,
          current.status,
          input.quoteVersion,
          current.paidMinor,
          randomBytes(24).toString("base64url"),
          JSON.stringify(delivery),
          shippingMinor,
          JSON.stringify(shipping),
          actor,
          `Pagos registrados en el encargo: ${formatMinor(current.paidMinor)} de ${formatMinor(current.quoteMinor)}.`,
        ],
      );
      const [row] = rows as { id: string; number: string | number }[];
      if (row) return { changed: true, orderId: row.id, orderNumber: Number(row.number) };
      // The same submit twice at once, or the request moved meanwhile.
      const won = repeated(await get(id));
      if (won) return won;
      throw new CustomRequestError("invalid_transition", CHANGED);
    },
  };
}

export type CustomRequestRepository = ReturnType<typeof createCustomRequestRepository>;
