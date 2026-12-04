import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CheckoutDemo } from "@/components/cart/checkout-demo";
import { CheckoutForm } from "@/components/cart/checkout-form";
import { PageIntro } from "@/components/page-intro";
import { getCurrentCustomer, getCustomerRepository } from "@/server/customers/session";
import { PROVINCES } from "@/server/customers/validation";
import { getShippingRepository, ordersAvailable } from "@/server/orders/session";
import { onlinePaymentsAvailable } from "@/server/payments/session";
import { getStorefrontDesigns, getStorefrontProducts } from "@/server/storefront";
import { parseEmailConfig } from "@/server/email/config";
import { durationLabel, paymentOffer, reservationMinutes, type PaymentKind } from "@/server/settings/payments";
import { getPaymentSettingsRepository } from "@/server/settings/session";
import { pickupOffered, shippingOffered } from "@/server/shipping/rules";
import { toCartDesign } from "@/lib/cart";
import { forClient } from "@/lib/catalog";

export const metadata: Metadata = {
  title: "Checkout",
  description: "Confirmá tu pedido en Sublime.",
  alternates: { canonical: "/checkout" },
  robots: { index: false, follow: true },
};

/** Request-time: reads the session to pre-fill contact data and saved addresses. */
async function RealCheckout() {
  await connection();
  const [products, designs] = await Promise.all([getStorefrontProducts(), getStorefrontDesigns()]);
  const catalog = products.map((product) => forClient(product));
  const customer = await getCurrentCustomer().catch(() => null);
  const shipping = getShippingRepository();
  const [addresses, shippingRules, delivery, pickup, onlineConnected, payments] = await Promise.all([
    customer ? getCustomerRepository().listAddresses(customer.id) : Promise.resolve([]),
    shipping.listRules({ activeOnly: true }),
    shipping.getDelivery(),
    shipping.getPickup(),
    onlinePaymentsAvailable(),
    getPaymentSettingsRepository().get(),
  ]);
  const hold = (kind: PaymentKind) => durationLabel(reservationMinutes(payments, kind));
  return (
    <CheckoutForm
      catalog={catalog}
      designs={designs.map(toCartDesign)}
      offer={paymentOffer(payments, { onlineConnected, pickupOffered: pickupOffered(pickup) })}
      // Only durations reach the browser; the transfer data shows on the order page.
      holds={{ online: hold("online"), coordinate: hold("coordinate"), transfer: hold("transfer"), cash: hold("cash") }}
      emails={parseEmailConfig().mode === "resend"}
      signedIn={Boolean(customer)}
      prefill={{ name: customer?.fullName ?? "", email: customer?.email ?? "", phone: customer?.phone ?? "" }}
      // The default address comes first and is pre-selected.
      addresses={addresses}
      provinces={PROVINCES}
      shippingRules={shippingRules}
      shippingOn={shippingOffered(shippingRules, delivery.shipping)}
      pickup={pickup}
      pickupOn={pickupOffered(pickup)}
    />
  );
}

export default async function CheckoutPage() {
  if (!ordersAvailable()) {
    const [products, designs] = await Promise.all([getStorefrontProducts(), getStorefrontDesigns()]);
    const catalog = products.map((product) => forClient(product));
    return (
      <main id="contenido" className="page">
        <PageIntro
          kicker="Checkout simulado"
          title={
            <>
              CHECKOUT <em>DEMO.</em>
            </>
          }
        >
          <p>
            Así se organizaría la compra cuando la tienda esté habilitada. Hoy no hay pagos, envíos ni pedidos reales: ningún
            paso solicita ni procesa datos.
          </p>
        </PageIntro>
        <CheckoutDemo catalog={catalog} designs={designs.map(toCartDesign)} />
      </main>
    );
  }

  return (
    <main id="contenido" className="page">
      <PageIntro
        kicker="Checkout"
        title={
          <>
            CONFIRMÁ TU <em>PEDIDO.</em>
          </>
        }
      >
        <p>Completá tus datos y elegí la entrega y cómo pagar.</p>
      </PageIntro>
      <Suspense fallback={<p className="panel panel--muted">Cargando el checkout…</p>}>
        <RealCheckout />
      </Suspense>
    </main>
  );
}
