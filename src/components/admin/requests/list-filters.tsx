import Link from "next/link";
import { requestStatusLabel } from "@/components/requests/request-view";
import { REQUEST_STAGES, type RequestStage } from "@/server/custom-requests/repository";
import { requestSearchToQuery, type RequestSearch } from "@/server/custom-requests/search";

const LIST = "/admin/encargos";

/** Search form: a GET to the list that keeps the status tab and the account. */
export function RequestSearchForm({ search }: { search: RequestSearch }) {
  return (
    <form action={LIST} className="admin-filters" role="search">
      {search.clientId !== undefined && <input type="hidden" name="cliente" value={search.clientId} />}
      {search.stage && <input type="hidden" name="estado" value={search.stage} />}
      <div className="field">
        <label htmlFor="encargos-q">Buscar encargos</label>
        <input
          key={search.query}
          id="encargos-q"
          type="search"
          name="q"
          defaultValue={search.query}
          maxLength={100}
          placeholder="Número, contacto, titular o producto"
        />
      </div>
      <button type="submit" className="btn btn--ghost">
        Buscar
      </button>
      {search.query && <Link href={`${LIST}${requestSearchToQuery(search, { query: "", page: 1 })}`}>Limpiar búsqueda</Link>}
    </form>
  );
}

/** Status tabs; they keep the search and the account, and count within them. */
export function RequestTabs({ search, counts }: { search: RequestSearch; counts: Record<RequestStage, number> }) {
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const tabs = [undefined, ...REQUEST_STAGES];
  return (
    <nav className="admin-tabs" aria-label="Filtrar por estado">
      {tabs.map((stage) => {
        const count = stage ? counts[stage] : total;
        return (
          <Link
            key={stage ?? "todos"}
            href={`${LIST}${requestSearchToQuery(search, { stage, page: 1 })}`}
            aria-current={search.stage === stage ? "page" : undefined}
            className={count ? undefined : "is-empty"}
          >
            <span className="admin-tabs__label">{stage ? requestStatusLabel[stage] : "Todos"}</span>
            <span className="visually-hidden">, </span>
            <span className="admin-tabs__count">{count}</span>
          </Link>
        );
      })}
    </nav>
  );
}
