import type { QueryFn } from "../customers/repository.ts";
import { argentinaToday, PAYABLE_STATUSES, REQUEST_STAGES, type RequestListItem, type RequestStage, type RequestStatus } from "./repository.ts";

/**
 * Admin request list filters (/admin/encargos?q=…&estado=ready). They travel in
 * the URL; unknown values are ignored (same rules as orders/order-search.ts).
 */
export const REQUEST_PAGE_SIZE = 50;

/**
 * ?vista=: lists that are not one stage (the Inicio dashboard links to them).
 * A view replaces the stage tabs and the text search; ?cliente= still narrows it.
 */
export const REQUEST_VIEWS = ["presupuesto-vigente", "presupuesto-vencido", "saldo-pendiente"] as const;
export type RequestView = (typeof REQUEST_VIEWS)[number];
export const REQUEST_VIEW_LABEL: Record<RequestView, string> = {
  "presupuesto-vigente": "Presupuestos vigentes esperando respuesta",
  "presupuesto-vencido": "Presupuestos vencidos sin respuesta",
  "saldo-pendiente": "Encargos con saldo pendiente",
};

export type RequestSearch = {
  /** Request number (ENC-5001 or 5001), contact, product or account holder. */
  query: string;
  stage?: RequestStage;
  /** ?cliente=: one account. Present but unknown (even empty) lists nothing. */
  clientId?: string;
  view?: RequestView;
  page: number;
};

type Params = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseRequestSearch(params: Params): RequestSearch {
  const page = Number(first(params.pagina));
  const stage = first(params.estado);
  const view = REQUEST_VIEWS.find((value) => value === first(params.vista));
  return {
    query: view ? "" : (first(params.q) ?? "").trim().slice(0, 100),
    stage: view ? undefined : REQUEST_STAGES.find((value) => value === stage),
    ...(view && { view }),
    clientId: first(params.cliente),
    page: Number.isInteger(page) && page > 1 && page < 10_000 ? page : 1,
  };
}

/** The URL query for a search, omitting defaults. */
export function requestSearchToQuery(search: RequestSearch, patch: Partial<RequestSearch> = {}): string {
  const next = { ...search, ...patch };
  const params = new URLSearchParams();
  if (next.clientId !== undefined) params.set("cliente", next.clientId);
  if (next.query) params.set("q", next.query);
  if (next.stage) params.set("estado", next.stage);
  if (next.view) params.set("vista", next.view);
  if (next.page > 1) params.set("pagina", String(next.page));
  const query = params.toString();
  return query ? `?${query}` : "";
}

/** The columns of the admin list. */
export type RequestViewRow = Pick<
  RequestListItem,
  "id" | "number" | "createdAt" | "contactName" | "contactEmail" | "productType" | "quantity" | "quoteMinor" | "paidMinor" | "status" | "finishedAt" | "account" | "order"
>;

/** WHERE of a view over custom_requests r. A quote is open exactly while quoteIsOpen() says so. */
function viewCondition(view: RequestView, param: (value: unknown) => string, now: Date): string {
  switch (view) {
    case "presupuesto-vigente":
      return `r.status = 'quoted' AND r.quote_valid_until >= ${param(argentinaToday(now))}::date`;
    case "presupuesto-vencido":
      return `r.status = 'quoted' AND (r.quote_valid_until IS NULL OR r.quote_valid_until < ${param(argentinaToday(now))}::date)`;
    case "saldo-pendiente":
      return `r.status = ANY(${param(PAYABLE_STATUSES)}::text[]) AND r.quote_minor > r.paid_minor`;
  }
}

type ViewRow = {
  id: string;
  number: string | number;
  created_at: Date;
  contact_name: string;
  contact_email: string;
  product_type: string;
  quantity: number;
  quote_minor: string | number | null;
  paid_minor: string | number;
  status: RequestStatus;
  finished_at: Date | null;
  account_id: string | null;
  account_name: string | null;
  account_email: string | null;
  order_id: string | null;
  order_number: string | number | null;
};

/** One page of a view, newest first. `customerId` null lists nothing (unknown account). */
export async function searchRequestView(
  sql: QueryFn,
  filter: { view: RequestView; customerId?: string | null; page: number; pageSize?: number },
  now = new Date(),
): Promise<{ items: RequestViewRow[]; total: number; page: number; pageSize: number; pages: number }> {
  const params: unknown[] = [];
  const param = (value: unknown) => `$${params.push(value)}`;
  const where = [viewCondition(filter.view, param, now)];
  if (filter.customerId === null) where.push("false");
  else if (filter.customerId !== undefined) where.push(`r.customer_id = ${param(filter.customerId)}::uuid`);
  const clause = `WHERE ${where.join(" AND ")}`;
  const [{ n: total }] = (await sql.query(`SELECT count(*)::int AS n FROM custom_requests r ${clause}`, [...params])) as { n: number }[];
  const pageSize = filter.pageSize ?? REQUEST_PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(filter.page, 1), pages);
  const rows = (await sql.query(
    `SELECT r.id, r.number, r.created_at, r.contact_name, r.contact_email, r.product_type, r.quantity, r.quote_minor, r.paid_minor, r.status, r.finished_at,
            u.id AS account_id, COALESCE(NULLIF(c.full_name, ''), u.name) AS account_name, u.email AS account_email, o.id AS order_id, o.number AS order_number
     FROM custom_requests r
     LEFT JOIN customers c ON c.id = r.customer_id
     LEFT JOIN auth_users u ON u.id = c.auth_user_id
     LEFT JOIN orders o ON o.custom_request_id = r.id
     ${clause}
     ORDER BY r.created_at DESC, r.number DESC
     LIMIT $${params.length + 1}::int OFFSET $${params.length + 2}::int`,
    [...params, pageSize, (page - 1) * pageSize],
  )) as ViewRow[];
  return {
    items: rows.map((row) => ({
      id: row.id,
      number: Number(row.number),
      createdAt: new Date(row.created_at),
      contactName: row.contact_name,
      contactEmail: row.contact_email,
      productType: row.product_type,
      quantity: row.quantity,
      quoteMinor: row.quote_minor === null ? null : Number(row.quote_minor),
      paidMinor: Number(row.paid_minor),
      status: row.status,
      finishedAt: row.finished_at ? new Date(row.finished_at) : null,
      account: row.account_id ? { authUserId: row.account_id, name: row.account_name ?? "", email: row.account_email ?? "" } : null,
      order: row.order_id ? { id: row.order_id, number: Number(row.order_number) } : null,
    })),
    total,
    page,
    pageSize,
    pages,
  };
}
