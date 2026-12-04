import type { PaymentGuidance } from "@/server/orders/payment-guidance";

/** The shop's payment data and contact channels for a pending order (payment-guidance.ts). */
export function PaymentInstructions({ guidance, reference, total }: { guidance: PaymentGuidance; reference: string; total: string }) {
  return (
    <>
      {guidance.rows.length > 0 && (
        <dl className="order-facts">
          {guidance.rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          <div>
            <dt>Importe</dt>
            <dd>{total}</dd>
          </div>
          <div>
            <dt>Referencia</dt>
            <dd>{reference}</dd>
          </div>
        </dl>
      )}
      {guidance.notes && <p>{guidance.notes}</p>}
      {guidance.contacts.length > 0 && (
        <p>
          Contacto de la tienda: {guidance.contacts.join(" · ")}. Mencioná el pedido {reference}.
        </p>
      )}
    </>
  );
}
