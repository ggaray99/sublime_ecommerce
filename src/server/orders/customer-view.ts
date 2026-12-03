import { formatPrice } from "../../lib/format.ts";
import type { OrderDetail } from "./repository.ts";

/**
 * Where a paid or cancelled order is, in the customer's words (/pedido/[id]).
 * Never shows internal notes. Null while unpaid, expired or in review: the page
 * already explains those.
 */
export type CustomerLogistics = { title: string; detail: string };

type View = Pick<OrderDetail, "status" | "delivery" | "preparingAt" | "readyAt" | "paidMinor" | "refundedMinor">;

const refunded = (order: View) => (order.refundedMinor > 0 ? `Registramos un reembolso de ${formatPrice(order.refundedMinor / 100)}.` : "");

function progress(order: View): CustomerLogistics | null {
  const shipping = order.delivery.method === "shipping";
  switch (order.status) {
    case "paid":
      if (order.readyAt && !shipping) {
        return { title: "Tu pedido está listo para retirar", detail: "Podés pasar por el taller a buscarlo. Escribinos si necesitás coordinar el horario." };
      }
      if (order.preparingAt) {
        return {
          title: "Estamos preparando tu pedido",
          detail: shipping ? "Cuando lo despachemos vas a ver el seguimiento acá." : "Cuando esté listo para retirar lo vas a ver acá.",
        };
      }
      return { title: "Pago confirmado", detail: shipping ? "Todavía no despachamos tu pedido." : "Tu pedido todavía no está listo para retirar." };
    case "shipped":
      return { title: "Tu pedido está en camino", detail: "Los datos del envío están en «Seguimiento»." };
    case "fulfilled":
      return { title: shipping ? "Pedido entregado" : "Pedido retirado", detail: "" };
    case "cancelled": {
      if (order.paidMinor <= 0) return { title: "Pedido cancelado", detail: "" };
      if (order.refundedMinor >= order.paidMinor) return { title: "Pedido cancelado", detail: refunded(order) };
      return { title: "Pedido cancelado", detail: `${refunded(order)} La devolución del dinero no es automática: escribinos si necesitás coordinarla.`.trim() };
    }
    default:
      return null;
  }
}

export function customerLogistics(order: View): CustomerLogistics | null {
  const view = progress(order);
  // A cancelled order already says it; the others mention a recorded refund too.
  if (!view || order.status === "cancelled" || !order.refundedMinor) return view;
  return { title: view.title, detail: `${view.detail} ${refunded(order)}`.trim() };
}
