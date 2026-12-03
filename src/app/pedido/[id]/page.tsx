import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { ClearCart } from "@/components/cart/clear-cart";
import { argentinaTime, loadOrderMockups, OrderSummary } from "@/components/orders/order-view";
import { PageIntro } from "@/components/page-intro";
import { getCurrentCustomer } from "@/server/customers/session";
import { orderNumber, type OrderDetail } from "@/server/orders/repository";
import { getOrderRepository, ordersAvailable } from "@/server/orders/session";
import { SubmitButton } from "@/components/submit-button";
import { canPayOnline } from "@/server/payments/checkout";
import { PAYMENT_RECEIVED, paymentReturnView, type PaymentNotice } from "@/server/payments/return-view";
import { onlinePaymentsAvailable } from "@/server/payments/session";
import { createPaymentRepository } from "@/server/payments/webhook";
import { getSql } from "@/server/db/client";
import { payWithMercadoPagoAction } from "./actions";

export const metadata: Metadata = {
  title: "Tu pedido",
  robots: { index: false, follow: false },
  // The URL carries the private token: never send it to other sites.
  referrer: "no-referrer",
};

type Props = PageProps<"/pedido/[id]">;

const PAYMENT_NOTICES: Record<string, PaymentNotice> = {
  confirming: { ok: true, text: PAYMENT_RECEIVED },
  not_payable: { ok: false, text: "Este pedido ya no se puede pagar online (ya se pagó, venció o se coordina por transferencia)." },
  not_connected: { ok: false, text: "El pago online no está disponible en este momento. Te vamos a escribir para coordinar el pago." },
  unavailable: { ok: false, text: "No pudimos abrir Mercado Pago. Probá de nuevo en unos segundos." },
};

/**
 * Visible with the private link (?t=token) or to the signed-in customer who placed it.
 * Anyone else gets a 404, so order ids reveal nothing.
 */
async function OrderPage({ params, searchParams }: Pick<Props, "params" | "searchParams">) {
  await connection();
  if (!ordersAvailable()) notFound();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const token = typeof query.t === "string" ? query.t : "";
  const repo = getOrderRepository();
  await repo.releaseExpired();

  let order: OrderDetail | null = await repo.getOrderByToken(id, token);
  if (!order) {
    const customer = await getCurrentCustomer().catch(() => null);
    const candidate = customer ? await repo.getOrder(id).catch(() => null) : null;
    order = candidate && customer && candidate.customerId === customer.id ? candidate : null;
  }
  if (!order) notFound();
  const mockups = await loadOrderMockups(order, repo);

  const payable = canPayOnline(order) && (await onlinePaymentsAvailable());
  // ?status= when Mercado Pago sends the customer back; ?pago= from the pay action.
  const view = paymentReturnView({
    orderStatus: order.status,
    returnStatus: typeof query.status === "string" ? query.status : undefined,
    hasPaid: order.status === "pending_payment" && (await createPaymentRepository(getSql()).hasPaid(order.id)),
    payable,
  });
  const payOnline = view.showPay;
  const paymentNotice = PAYMENT_NOTICES[String(query.pago ?? "")] ?? view.notice;
  // The same page again, keeping what Mercado Pago sent back: reloading must not offer a second payment.
  const reload = `/pedido/${order.id}?${new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[0] !== "nuevo"))}`;

  return (
    <div className="account">
      {query.nuevo && <ClearCart />}
      <section className="account__section" aria-labelledby="pedido-title">
        <h2 id="pedido-title">{query.nuevo ? `¡Recibimos tu pedido ${orderNumber(order)}!` : `Pedido ${orderNumber(order)}`}</h2>
        {paymentNotice && (
          <p className={paymentNotice.ok ? "panel panel--muted" : "form-alert"} role={paymentNotice.ok ? "status" : "alert"}>
            {paymentNotice.text}
          </p>
        )}
        {order.status === "pending_payment" && view.confirming && (
          <div className="panel panel--muted" role="status">
            <p>
              <strong>Estamos confirmando el pago.</strong> Si en unos minutos el pedido sigue pendiente, escribinos antes de volver a pagar.
            </p>
            <p>
              <a href={reload}>Actualizar el estado</a>
            </p>
          </div>
        )}
        {order.status === "pending_payment" && !view.confirming && (
          <div className="panel panel--muted" role="status">
            <p>
              <strong>Reservamos el stock hasta las {argentinaTime(order.expiresAt).split(" ")[1]} (hora de Argentina).</strong>{" "}
              {payOnline
                ? "Pagalo ahora con Mercado Pago: tarjeta, dinero en cuenta o Mercado Crédito."
                : order.paymentPreference === "transfer"
                  ? `Te vamos a escribir a ${order.contactEmail} con los datos para la transferencia.`
                  : `Te vamos a escribir a ${order.contactEmail} para coordinar el pago.`}
            </p>
            {payOnline && (
              <form action={payWithMercadoPagoAction}>
                <input type="hidden" name="orderId" value={order.id} />
                <input type="hidden" name="t" value={token} />
                <SubmitButton className="btn btn--violet btn--lg" pendingLabel="Abriendo Mercado Pago…">
                  Pagar con Mercado Pago
                </SubmitButton>
              </form>
            )}
            <p className="muted">Si la reserva vence sin pago confirmado, el pedido queda vencido y el stock se libera.</p>
          </div>
        )}
        {order.status === "expired" && (
          <p className="form-alert" role="status">
            La reserva venció sin pago confirmado. Si ya pagaste, escribinos: revisamos el stock disponible.
          </p>
        )}
        <OrderSummary order={order} mockups={mockups} />
        <p className="muted">
          Guardá este enlace para volver a ver tu pedido. {order.customerId ? "También lo ves en Mi cuenta." : ""}
        </p>
        <div className="actions">
          <Link className="btn btn--ghost" href="/tienda">
            Seguir comprando
          </Link>
          {order.customerId && (
            <Link className="btn btn--coal" href="/cuenta">
              Ir a Mi cuenta
            </Link>
          )}
        </div>
      </section>
    </div>
  );
}

export default function PedidoPage({ params, searchParams }: Props) {
  return (
    <main id="contenido" className="page page--light">
      <PageIntro kicker="Pedido" title="TU PEDIDO." tone="light">
        <p>El estado de tu pedido y el seguimiento del envío.</p>
      </PageIntro>
      <Suspense fallback={<p className="panel panel--muted">Cargando el pedido…</p>}>
        <OrderPage params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
