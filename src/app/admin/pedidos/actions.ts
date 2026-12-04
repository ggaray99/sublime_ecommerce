"use server";

import { revalidatePath, updateTag } from "next/cache";
import { dataError, formValues, requireAdmin, type AdminFormState } from "@/server/admin/guard";
import { getSql } from "@/server/db/client";
import { normalizeText } from "@/server/orders/lifecycle-fields";
import { confirmManualPayment } from "@/server/orders/manual-payment";
import { ORDER_COMMANDS, runOrderCommand, type OrderCommand } from "@/server/orders/order-commands";
import { OrderError } from "@/server/orders/repository";
import { getOrderRepository } from "@/server/orders/session";
import { getCarrierRepository } from "@/server/settings/session";
import { createAnomalyRepository } from "@/server/payments/anomalies";
import { CATALOG_TAG } from "@/server/storefront";

const ACTIONS = ["confirm", "cancel", "fulfill", ...ORDER_COMMANDS] as const;
const isCommand = (intent: string): intent is OrderCommand => (ORDER_COMMANDS as readonly string[]).includes(intent);

/** One action for the order buttons; the clicked button says which step. */
export async function orderAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin();
  const orderId = String(form.get("orderId") ?? "");
  const intent = String(form.get("intent") ?? "") as (typeof ACTIONS)[number];
  const note = normalizeText(String(form.get("note") ?? "")).slice(0, 500);
  if (!ACTIONS.includes(intent)) return { error: "Acción desconocida." };
  if (intent === "cancel" && !note) return { fields: { note: "Contá por qué se cancela." } };

  const orders = getOrderRepository();
  let ok: string;
  try {
    if (isCommand(intent)) {
      const carriers = intent === "ship" || intent === "tracking" ? await getCarrierRepository().list() : [];
      const result = await runOrderCommand(orders, admin.email, intent, formValues(form), carriers);
      if (!result.ok) return result;
      ok = result.ok;
    } else if (intent === "confirm") {
      const values = formValues(form);
      const result = await confirmManualPayment(orders, admin.email, orderId, values);
      if (!result.ok) return { fields: result.fields };
      ok = result.status === "paid" ? "Pago confirmado: el stock reservado pasó a venta." : "Pago tardío sin stock suficiente: el pedido quedó en revisión.";
    } else if (intent === "cancel") {
      const { customRequestId } = await orders.getOrder(orderId);
      await orders.cancelOrder(admin.email, orderId, note);
      ok = customRequestId ? "Pedido y encargo cancelados. No había stock reservado." : "Pedido cancelado; el stock reservado se liberó.";
    } else {
      await orders.markFulfilled(admin.email, orderId, note);
      ok = "Pedido marcado como entregado.";
    }
  } catch (error) {
    if (error instanceof OrderError) return { error: error.message };
    throw error;
  }
  // Cancelling, selling or restocking changes the stock the store shows.
  updateTag(CATALOG_TAG);
  revalidatePath("/admin/pedidos");
  revalidatePath(`/admin/pedidos/${orderId}`);
  // Delivering or cancelling an order from a request also closes the request.
  revalidatePath("/admin/encargos", "layout");
  return { ok };
}

/** Closes a payment anomaly with a note of what was done. Changes no order, payment or stock. */
export async function resolveAnomalyAction(_state: AdminFormState, form: FormData): Promise<AdminFormState> {
  const admin = await requireAdmin();
  const values = formValues(form);
  const orderId = values.orderId ?? "";
  try {
    await createAnomalyRepository(getSql()).resolve(admin, orderId, values.anomalyId ?? "", values.note ?? "");
  } catch (error) {
    return dataError(error, values);
  }
  revalidatePath("/admin", "layout");
  revalidatePath(`/admin/pedidos/${orderId}`);
  return { ok: "Anomalía marcada como resuelta." };
}
