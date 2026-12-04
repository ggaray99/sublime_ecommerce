import Link from "next/link";
import { formatMinor } from "@/server/custom-requests/money";
import { pendingMinor, requestNumber, type CustomRequestDetail } from "@/server/custom-requests/repository";
import type { Order } from "@/server/orders/repository";

/**
 * The customer's view of an order made from a request: what was paid and what is
 * left (no online payment, no reservation), and the request with its files.
 */
export function ConvertedOrderPanel({ order, request }: { order: Order; request: CustomRequestDetail }) {
  const link = <Link href={`/encargo/${request.id}?t=${encodeURIComponent(request.accessToken)}`}>encargo {requestNumber(request)}</Link>;
  return (
    <div className="panel panel--muted" role="status">
      {order.status === "pending_payment" ? (
        <>
          <p>
            <strong>
              Ya registramos {formatMinor(request.paidMinor)} de {formatMinor(request.quoteMinor ?? 0)}. Saldo pendiente: {formatMinor(pendingMinor(request))}.
            </strong>{" "}
            El saldo se acuerda directamente con la tienda: este pedido no se paga desde esta página.
          </p>
          <p>El detalle de los pagos está en tu {link}.</p>
        </>
      ) : (
        <p>Este pedido viene de tu {link}.</p>
      )}
    </div>
  );
}
