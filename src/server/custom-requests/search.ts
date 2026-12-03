import { REQUEST_STAGES, type RequestStage } from "./repository.ts";

/**
 * Admin request list filters (/admin/encargos?q=…&estado=ready). They travel in
 * the URL; unknown values are ignored (same rules as orders/order-search.ts).
 */
export const REQUEST_PAGE_SIZE = 50;

export type RequestSearch = {
  /** Request number (ENC-5001 or 5001), contact, product or account holder. */
  query: string;
  stage?: RequestStage;
  /** ?cliente=: one account. Present but unknown (even empty) lists nothing. */
  clientId?: string;
  page: number;
};

type Params = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function parseRequestSearch(params: Params): RequestSearch {
  const page = Number(first(params.pagina));
  const stage = first(params.estado);
  return {
    query: (first(params.q) ?? "").trim().slice(0, 100),
    stage: REQUEST_STAGES.find((value) => value === stage),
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
  if (next.page > 1) params.set("pagina", String(next.page));
  const query = params.toString();
  return query ? `?${query}` : "";
}
