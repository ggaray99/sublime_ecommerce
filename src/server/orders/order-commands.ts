import { formatPrice } from "../../lib/format.ts";
import type { AdminFormState } from "../admin/guard.ts";
import { normalizeText, parsePaidCancel, parseRefund, parseTracking } from "./lifecycle-fields.ts";
import { OrderError, type OrderRepository } from "./repository.ts";
import { trackingUrlFor, type Carrier } from "../shipping/carriers.ts";

/*
 * The logistic, cancel and refund actions of one order, from the form values to
 * the message the panel shows. Authorization and revalidation stay in the
 * server action (src/app/admin/pedidos/actions.ts).
 */

export const ORDER_COMMANDS = ["prepare", "ready", "ship", "tracking", "cancel_paid", "restock", "refund"] as const;
export type OrderCommand = (typeof ORDER_COMMANDS)[number];

const restockText = (units: number) =>
  units ? `${units === 1 ? "1 unidad volvió" : `${units} unidades volvieron`} al stock.` : "El pedido no tenía unidades con stock controlado.";
const NO_MONEY = "No se devolvió dinero: hacé la devolución por fuera y registrala en el pedido.";

export async function runOrderCommand(
  orders: OrderRepository,
  actor: string,
  command: OrderCommand,
  values: Record<string, string | undefined>,
  /** Configured carriers: their official template fills an empty tracking link. */
  carriers: readonly Carrier[] = [],
): Promise<AdminFormState> {
  const tracked = () => {
    const parsed = parseTracking(values);
    if (parsed.ok && !parsed.value.url) parsed.value.url = trackingUrlFor(carriers, parsed.value.carrier, parsed.value.code);
    return parsed;
  };
  const id = values.orderId ?? "";
  const note = normalizeText(values.note).slice(0, 500);
  try {
    switch (command) {
      case "prepare": {
        const { changed } = await orders.markPreparing(actor, id, note);
        return { ok: changed ? "Pedido en preparación." : "El pedido ya estaba en preparación: no se guardó nada nuevo." };
      }
      case "ready": {
        const { changed } = await orders.markReadyForPickup(actor, id, note);
        return { ok: changed ? "Pedido listo para retirar." : "El pedido ya estaba listo para retirar: no se guardó nada nuevo." };
      }
      case "ship": {
        const tracking = tracked();
        if (!tracking.ok) return { fields: tracking.fields };
        await orders.markShipped(actor, id, tracking.value, note);
        return { ok: "Pedido marcado como enviado." };
      }
      case "tracking": {
        const tracking = tracked();
        if (!tracking.ok) return { fields: tracking.fields };
        const { changed } = await orders.updateTracking(actor, id, tracking.value, note);
        return { ok: changed ? "Seguimiento corregido." : "No hubo cambios en el seguimiento: no se guardó nada." };
      }
      case "cancel_paid": {
        const order = await orders.getOrder(id);
        // An order from a request holds no stock, so there is no choice to make; asking for a restock is refused.
        const choice = order.customRequestId ? { ...values, restock: values.restock || "none" } : values;
        const input = parsePaidCancel(choice, order.status === "shipped" || order.cancelledFrom === "shipped");
        if (!input.ok) return { fields: input.fields };
        const result = await orders.cancelPaidOrder(actor, id, input.value);
        if (!result.changed) return { ok: "El pedido ya estaba cancelado: no se guardó nada nuevo." };
        const stock = order.customRequestId ? "No había stock que reponer." : input.value.restock ? restockText(result.restockedUnits) : "El stock no cambió.";
        return { ok: `Pedido cancelado. ${stock} ${NO_MONEY}` };
      }
      case "restock": {
        const order = await orders.getOrder(id);
        const goodsReturned = values.goodsReturned === "on";
        if (!order.customRequestId && order.cancelledFrom === "shipped" && !goodsReturned) return { fields: { goodsReturned: "Confirmá que la mercadería volvió." } };
        const result = await orders.restockCancelledOrder(actor, id, { goodsReturned, note });
        return { ok: result.changed ? `Stock repuesto. ${restockText(result.restockedUnits)}` : "El stock de este pedido ya se había repuesto." };
      }
      case "refund": {
        const input = parseRefund(values);
        if (!input.ok) return { fields: input.fields, error: input.fields.idempotencyKey };
        const result = await orders.recordRefund(actor, id, input.value);
        if (!result.changed) return { ok: "Ese reembolso ya estaba registrado: no se guardó de nuevo." };
        const left = result.remainingMinor > 0 ? ` Quedan ${formatPrice(result.remainingMinor / 100)} sin reembolsar.` : "";
        return { ok: `Reembolso registrado. No se movió dinero desde el panel.${left}` };
      }
    }
  } catch (error) {
    if (!(error instanceof OrderError)) throw error;
    return error.code === "refund_exceeds_paid" ? { fields: { amount: error.message } } : { error: error.message };
  }
}
