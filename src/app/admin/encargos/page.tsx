import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { RequestSearchForm, RequestTabs } from "@/components/admin/requests/list-filters";
import { RowCheckbox, SelectableTable, SelectAllCheckbox } from "@/components/admin/selectable-table";
import { ExportSelectedButton, SelectionBar } from "@/components/admin/selection-bar";
import { AdminUnavailable } from "@/components/admin/shared";
import { Pagination } from "@/components/admin/ui";
import { argentinaTime } from "@/components/orders/order-view";
import { PageIntro } from "@/components/page-intro";
import { requestStatusLabel } from "@/components/requests/request-view";
import { adminAvailable, getCurrentAdmin } from "@/server/admin/session";
import { formatMinor } from "@/server/custom-requests/money";
import { orderNumber } from "@/server/orders/repository";
import { requestNumber, requestStage } from "@/server/custom-requests/repository";
import { parseRequestSearch, REQUEST_PAGE_SIZE, REQUEST_VIEW_LABEL, requestSearchToQuery, searchRequestView } from "@/server/custom-requests/search";
import { getCustomRequestRepository } from "@/server/custom-requests/session";
import { getCustomerAdminRepository } from "@/server/customers/session";
import { getSql } from "@/server/db/client";

export const metadata: Metadata = {
  title: "Encargos · Administración",
  robots: { index: false, follow: false },
};

const LIST = "/admin/encargos";

async function Requests({ searchParams }: { searchParams: PageProps<"/admin/encargos">["searchParams"] }) {
  await connection();
  if (!adminAvailable()) return <AdminUnavailable />;
  if (!(await getCurrentAdmin())) notFound();
  const search = parseRequestSearch(await searchParams);
  // ?cliente= narrows the list to one account (customer_id); an unknown value lists nothing.
  const account = search.clientId === undefined ? undefined : await getCustomerAdminRepository().get(search.clientId);
  const customerId = account === undefined ? undefined : (account?.customerId ?? null);
  // ?vista= (linked from Inicio) lists what is not one stage: no tabs and no text search.
  const result = search.view
    ? { ...(await searchRequestView(getSql(), { view: search.view, customerId, page: search.page })), counts: null }
    : await getCustomRequestRepository().search({ query: search.query, stage: search.stage, customerId, page: search.page, pageSize: REQUEST_PAGE_SIZE });
  const query = requestSearchToQuery(search, { page: result.page });

  return (
    <div className="account account--wide">
      <section className="account__section admin-list" aria-labelledby="encargos-title">
        {/* The page title already says "Encargos": the heading stays for screen readers. */}
        <h2 id="encargos-title" className="visually-hidden">
          Encargos personalizados
        </h2>
        {account !== undefined && (
          <p className="panel panel--muted">
            {account ? (
              <>
                Encargos de la cuenta de{" "}
                <Link href={`/admin/clientes/${encodeURIComponent(account.authUserId)}`}>{account.name || account.email}</Link>. Los enviados sin iniciar
                sesión no están incluidos, aunque usen el mismo email.
              </>
            ) : (
              "No encontramos esa cuenta."
            )}{" "}
            <Link href={LIST}>Ver todos los encargos</Link>
          </p>
        )}
        {search.view && (
          <p className="panel panel--muted">
            {REQUEST_VIEW_LABEL[search.view]}. <Link href={LIST}>Ver todos los encargos</Link>
          </p>
        )}
        {result.counts && (
          <>
            <RequestSearchForm search={search} />
            <RequestTabs search={search} counts={result.counts} />
          </>
        )}
        {result.items.length ? (
          // Another tab, search or page starts with nothing selected (key).
          <SelectableTable key={query} ids={result.items.map((request) => request.id)}>
            <SelectionBar hint={result.pages > 1 ? "La selección vale para los encargos de esta página." : undefined}>
              <ExportSelectedButton endpoint={`${LIST}/exportar`} />
            </SelectionBar>
            <div className="admin-table-wrap">
              <table className="admin-table admin-table--selectable">
                <thead>
                  <tr>
                    <th scope="col" className="admin-table__select">
                      <SelectAllCheckbox />
                    </th>
                    <th scope="col">Encargo</th>
                    <th scope="col">Fecha</th>
                    <th scope="col">Contacto</th>
                    <th scope="col">Titular de la cuenta</th>
                    <th scope="col">Producto</th>
                    <th scope="col">Presupuesto</th>
                    <th scope="col">Pagado</th>
                    <th scope="col">Estado</th>
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((request) => (
                    <tr key={request.id} className={request.status === "received" ? "is-low" : undefined}>
                      <td className="admin-table__select">
                        <RowCheckbox id={request.id} label={requestNumber(request)} />
                      </td>
                      <th scope="row">
                        <Link href={`${LIST}/${request.id}`}>{requestNumber(request)}</Link>
                      </th>
                      <td>{argentinaTime(request.createdAt)}</td>
                      <td>
                        {request.contactName}
                        <br />
                        <span className="muted">{request.contactEmail}</span>
                      </td>
                      <td>
                        {request.account ? (
                          <Link href={`/admin/clientes/${encodeURIComponent(request.account.authUserId)}`}>{request.account.name || request.account.email}</Link>
                        ) : (
                          <span className="muted">Sin cuenta</span>
                        )}
                      </td>
                      <td>
                        {request.productType} · {request.quantity}
                      </td>
                      <td>{request.quoteMinor === null ? "—" : formatMinor(request.quoteMinor)}</td>
                      <td>{request.paidMinor ? formatMinor(request.paidMinor) : "—"}</td>
                      <td>
                        {requestStatusLabel[requestStage(request)]}
                        {request.order && (
                          <>
                            <br />
                            <Link href={`/admin/pedidos/${request.order.id}`}>Pedido {orderNumber(request.order)}</Link>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </SelectableTable>
        ) : (
          <p className="muted">
            {search.query ? "No hay encargos con esta búsqueda." : `No hay encargos ${search.view ? "en esta lista" : search.stage ? "en este estado" : "todavía"}.`}
          </p>
        )}
        {result.pages > 1 ? (
          <Pagination
            page={result.page}
            pageSize={result.pageSize}
            total={result.total}
            baseHref={LIST}
            searchParams={Object.fromEntries(new URLSearchParams(requestSearchToQuery(search, { page: 1 }).slice(1)))}
          />
        ) : (
          result.total > 0 && (
            <p className="muted" role="status">
              {result.total} {result.total === 1 ? "encargo" : "encargos"}
            </p>
          )
        )}
        <p className="muted">Los marcados en rojo esperan presupuesto.</p>
      </section>
    </div>
  );
}

export default function AdminRequestsPage({ searchParams }: PageProps<"/admin/encargos">) {
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Administración" title="Encargos" tone="light">
        <p>Solicitudes de encargos personalizados.</p>
      </PageIntro>
      <Suspense fallback={<p className="panel panel--muted">Cargando…</p>}>
        <Requests searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
