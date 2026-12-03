import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ConvertForm, PaymentForm, QuoteResponseForm, RequestActions } from "@/components/admin/request-forms";
import { RequestOwner } from "@/components/admin/requests/owner-card";
import { PrivateLink } from "@/components/admin/requests/private-link";
import { QuoteVersions } from "@/components/admin/requests/quote-versions";
import { AdminUnavailable, priceInput } from "@/components/admin/shared";
import { orderStatusLabel } from "@/components/orders/order-view";
import { PageIntro } from "@/components/page-intro";
import { hasPaymentInfo, RequestBalance, RequestHistory, RequestSummary } from "@/components/requests/request-view";
import { site } from "@/data/site";
import { adminAvailable, getCurrentAdmin } from "@/server/admin/session";
import { privateRequestUrl } from "@/server/custom-requests/history";
import { formatMinor } from "@/server/custom-requests/money";
import {
  argentinaToday,
  CONVERTIBLE_STATUSES,
  depositDueMinor,
  PAYABLE_STATUSES,
  pendingMinor,
  quoteIsOpen,
  requestNumber,
  requestStage,
} from "@/server/custom-requests/repository";
import { getCustomRequestRepository } from "@/server/custom-requests/session";
import { getCustomerAdminRepository } from "@/server/customers/session";
import { orderNumber } from "@/server/orders/repository";

export const metadata: Metadata = {
  title: "Encargo · Administración",
  robots: { index: false, follow: false },
  // The page shows the customer's private link.
  referrer: "no-referrer",
};

const inDays = (days: number) => {
  const date = new Date(`${argentinaToday()}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

async function RequestAdmin({ params }: { params: PageProps<"/admin/encargos/[id]">["params"] }) {
  await connection();
  if (!adminAvailable()) return <AdminUnavailable />;
  if (!(await getCurrentAdmin())) notFound();
  const { id } = await params;
  const request = await getCustomRequestRepository()
    .get(id)
    .catch(() => null);
  if (!request) notFound();
  const account = request.customerId ? await getCustomerAdminRepository().get(request.customerId) : null;
  const canQuote = request.status === "received" || request.status === "quoted";
  const payable = PAYABLE_STATUSES.includes(request.status);
  const due = depositDueMinor(request);
  const pending = pendingMinor(request);

  return (
    <div className="account">
      <p>
        <Link href="/admin/encargos">← Volver a encargos</Link>
      </p>
      <section className="account__section" aria-labelledby="encargo-title">
        <h2 id="encargo-title">Encargo {requestNumber(request)}</h2>
        <RequestOwner request={request} account={account} />
        {request.productSlug && (
          <p className="muted">
            Vino desde <Link href={`/producto/${request.productSlug}`}>{request.productSlug}</Link>
          </p>
        )}
        <RequestSummary request={request} production fileHref={(fileId) => `/api/encargos/${request.id}/archivos/${fileId}`} />
      </section>

      <section className="account__section" aria-labelledby="enlace-title">
        <h2 id="enlace-title">Enviar al cliente</h2>
        <PrivateLink url={privateRequestUrl(site.url, request)} />
      </section>

      {canQuote && (
        <section className="account__section" aria-labelledby="presupuesto-title">
          <h2 id="presupuesto-title">{request.status === "quoted" ? "Actualizar presupuesto" : "Responder con un presupuesto"}</h2>
          <QuoteResponseForm
            requestId={request.id}
            version={request.quoteVersion}
            resend={request.status === "quoted"}
            initial={{
              amount: request.quoteMinor ? priceInput(request.quoteMinor) : "",
              deposit: request.depositMinor ? priceInput(request.depositMinor) : "",
              message: request.quoteMessage,
              validUntil: request.quoteValidUntil ?? inDays(7),
              etaDays: request.quoteEtaDays ? String(request.quoteEtaDays) : "",
            }}
          />
        </section>
      )}

      {request.quotes.length > 0 && (
        <section className="account__section" aria-labelledby="versiones-title">
          <h2 id="versiones-title">Presupuestos enviados</h2>
          <QuoteVersions request={request} />
        </section>
      )}

      {request.order && (
        <section className="account__section" aria-labelledby="pedido-title">
          <h2 id="pedido-title">Pedido</h2>
          <p>
            Convertido en el pedido <Link href={`/admin/pedidos/${request.order.id}`}>{orderNumber(request.order)}</Link> · {orderStatusLabel[request.order.status]}
          </p>
          <p className="muted">La entrega, la cancelación y los reembolsos se hacen en el pedido.</p>
        </section>
      )}

      {!request.order && CONVERTIBLE_STATUSES.includes(request.status) && request.acceptedQuoteVersion !== null && request.quoteMinor !== null && (
        <section className="account__section" aria-labelledby="convertir-title">
          <h2 id="convertir-title">Convertir en pedido</h2>
          <ConvertForm requestId={request.id} version={request.acceptedQuoteVersion} total={formatMinor(request.quoteMinor)} recipient={request.contactName} />
        </section>
      )}

      {hasPaymentInfo(request) && (
        <section className="account__section" aria-labelledby="pagos-title">
          <h2 id="pagos-title">Pagos</h2>
          <RequestBalance request={request} audience="admin" />
          {payable && (
            <>
              <h3 className="account__subtitle">Registrar un pago recibido</h3>
              {request.order?.status === "pending_payment" && <p className="muted">Cuando los pagos cubran el total, el pedido queda pagado.</p>}
              <PaymentForm
                requestId={request.id}
                formKey={`pay-${request.payments.length}`}
                open={pending > 0}
                initial={{ kind: due > 0 ? "deposit" : "balance", amount: priceInput(due > 0 ? due : pending) }}
              />
            </>
          )}
        </section>
      )}

      <section className="account__section" aria-labelledby="acciones-title">
        <h2 id="acciones-title">Acciones</h2>
        <RequestActions
          requestId={request.id}
          stage={requestStage(request)}
          version={request.quoteVersion}
          quoteOpen={quoteIsOpen(request)}
          depositDue={due > 0 ? formatMinor(due) : null}
          paid={request.paidMinor ? formatMinor(request.paidMinor) : null}
          converted={request.order !== null}
        />
      </section>

      <section className="account__section" aria-labelledby="historial-title">
        <h2 id="historial-title">Historial y actividad</h2>
        <RequestHistory request={request} audience="admin" />
      </section>
    </div>
  );
}

export default function AdminRequestPage({ params }: PageProps<"/admin/encargos/[id]">) {
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Administración" title="Encargo" tone="light">
        <p>Detalle, presupuesto, pagos e historial del encargo.</p>
      </PageIntro>
      <Suspense fallback={<p className="panel panel--muted">Cargando…</p>}>
        <RequestAdmin params={params} />
      </Suspense>
    </main>
  );
}
