import { argentinaToday, createCustomRequestRepository, type RequestStage } from "../custom-requests/repository.ts";
import { parseRequestSearch, searchRequestView, type RequestView } from "../custom-requests/search.ts";
import type { QueryFn } from "../customers/repository.ts";
import { createEmailLog } from "../email/log.ts";
import { searchInventory } from "../inventory/admin-inventory.ts";
import { parseInventorySearch } from "../inventory/inventory-search.ts";
import { parseOrderSearch } from "../orders/order-search.ts";
import { createOrderRepository } from "../orders/repository.ts";
import { createWithdrawalRepository } from "../orders/withdrawals.ts";
import { ANOMALY_TEXT, createAnomalyRepository } from "../payments/anomalies.ts";
import { createAdminRepository, type AuditEntry } from "./repository.ts";

/**
 * Admin dashboard (/admin): what needs attention today. Each count comes from the
 * query of the filtered list it links to (the card's own URL is parsed and run),
 * so the numbers match. Records without a filtered list are listed in the card
 * itself. Sales metrics are not computed anywhere yet: the page shows them as
 * unavailable instead of inventing numbers. Definitions: docs/admin-dashboard.md.
 */

export const RECENT_ACTIVITY = 5;
/** A paid shipping order still not dispatched is delayed once it was placed this many Argentina days ago (or more). */
export const DELAYED_SHIPPING_DAYS = 3;
/** Records listed inside a card; the count is never cut. */
export const LISTED_RECORDS = 50;

export type AttentionTone = "attention" | "warning" | "critical" | "info";

export type AttentionRecord = { id: string; label: string; detail: string; href: string };

export type AttentionItem = {
  label: string;
  description: string;
  count: number;
  /** The filtered list with exactly these records; absent when the card lists them itself. */
  href?: string;
  records?: AttentionRecord[];
  tone: AttentionTone;
};

export type AttentionGroup = {
  id: "problems" | "orders" | "requests" | "stock";
  title: string;
  listHref: string;
  listLabel: string;
  emptyMessage: string;
  /** What this group cannot detect. */
  note?: string;
  /** Only the items with something to do (count > 0). */
  items: AttentionItem[];
};

export type DashboardData = { attention: AttentionGroup[]; recent: AuditEntry[] };

type Definition = Pick<AttentionItem, "label" | "description" | "tone">;

const dayBefore = (now: Date, days: number) => argentinaToday(new Date(now.getTime() - days * 24 * 60 * 60 * 1000));
const query = (href: string) => Object.fromEntries(new URL(href, "http://panel.invalid").searchParams);

/** Loads every signal and the latest activity. Read-only apart from releasing due reservations. */
export async function loadDashboard(sql: QueryFn, now = new Date()): Promise<DashboardData> {
  const orders = createOrderRepository(sql);
  const requests = createCustomRequestRepository(sql);
  const anomalies = createAnomalyRepository(sql);
  // Same as the orders list: due reservations are released on read (no scheduled job),
  // so "Pendientes de pago" does not count orders that already expired.
  await orders.releaseExpired();

  const orderItem = async (definition: Definition, href: string): Promise<AttentionItem> => ({
    ...definition,
    href,
    count: (await orders.searchOrders(parseOrderSearch(query(href)))).total,
  });

  const stageCounts = requests.search({ query: "", page: 1, pageSize: 1 }).then((result) => result.counts);
  const stageItem = async (definition: Definition, stage: RequestStage): Promise<AttentionItem> => ({
    ...definition,
    href: `/admin/encargos?estado=${stage}`,
    count: (await stageCounts)[stage],
  });
  const viewItem = async (definition: Definition, view: RequestView): Promise<AttentionItem> => {
    const href = `/admin/encargos?vista=${view}`;
    const search = parseRequestSearch(query(href));
    return { ...definition, href, count: (await searchRequestView(sql, { view: search.view!, page: 1, pageSize: 1 }, now)).total };
  };

  const stockItem = async (definition: Definition, state: "sin" | "bajo"): Promise<AttentionItem> => {
    const href = `/admin/inventario?estado=${state}&productos=publicados`;
    return { ...definition, href, count: (await searchInventory(sql, { ...parseInventorySearch(query(href)), pageSize: 1 })).total };
  };

  const paymentProblems = async (): Promise<AttentionItem> => {
    const [counts, open] = await Promise.all([anomalies.countOpen(), anomalies.listOpen(LISTED_RECORDS)]);
    return {
      label: "Problemas de pago abiertos",
      description: "Cobros que necesitan una persona. Se resuelven desde el pedido.",
      tone: "critical",
      count: counts.total,
      records: open.map((anomaly) => ({
        id: anomaly.id,
        label: `SUB-${anomaly.orderNumber}`,
        detail: ANOMALY_TEXT[anomaly.kind].label,
        href: `/admin/pedidos/${anomaly.orderId}`,
      })),
    };
  };

  /** Shipping orders in progress whose cost was never set. The orders list has no filter for it. */
  const unconfirmedShipping = async (): Promise<AttentionItem> => {
    const rows = (await sql.query(
      `SELECT id::text, number, contact_name, count(*) OVER ()::int AS total FROM orders
       WHERE delivery ->> 'method' = 'shipping' AND shipping_minor IS NULL AND status IN ('pending_payment', 'paid', 'needs_review')
       ORDER BY created_at, number LIMIT $1`,
      [LISTED_RECORDS],
    )) as { id: string; number: string | number; contact_name: string; total: number }[];
    return {
      label: "Envíos sin costo confirmado",
      description: "Pedidos en curso con envío y sin costo cargado.",
      tone: "warning",
      count: rows[0]?.total ?? 0,
      records: rows.map((row) => ({ id: row.id, label: `SUB-${row.number}`, detail: row.contact_name, href: `/admin/pedidos/${row.id}` })),
    };
  };

  const withdrawalItem = async (): Promise<AttentionItem> => ({
    label: "Arrepentimientos pendientes",
    description: "Pedidos de revocación sin atender.",
    tone: "critical",
    href: "/admin/arrepentimientos?estado=pendientes",
    count: await createWithdrawalRepository(sql).countPending(),
  });

  const emailCounts = createEmailLog(sql).counts();
  const emailItem = async (definition: Definition, status: "failed" | "expired"): Promise<AttentionItem> => ({
    ...definition,
    href: `/admin/emails?estado=${status}`,
    count: (await emailCounts)[status],
  });

  const group = async (definition: Omit<AttentionGroup, "items">, items: Promise<AttentionItem>[]): Promise<AttentionGroup> => ({
    ...definition,
    items: (await Promise.all(items)).filter((item) => item.count > 0),
  });

  const [attention, recent] = await Promise.all([
    Promise.all([
      group(
        {
          id: "problems",
          title: "Problemas",
          listHref: "/admin/emails",
          listLabel: "Ver emails",
          emptyMessage: "No hay problemas de pagos, envíos ni emails registrados",
          note: "No hay integración con transportistas ni aviso de rebotes: las demoras del correo y los emails devueltos no se detectan.",
        },
        [
          paymentProblems(),
          orderItem({ label: "Pedidos en revisión", description: "Pagados sin stock disponible: necesitan una decisión.", tone: "critical" }, "/admin/pedidos?estado=needs_review"),
          orderItem(
            { label: "Envíos demorados", description: `Pagados y sin despachar, con pedido hecho hace ${DELAYED_SHIPPING_DAYS} días o más.`, tone: "warning" },
            `/admin/pedidos?entrega=sin-enviar&hasta=${dayBefore(now, DELAYED_SHIPPING_DAYS)}`,
          ),
          unconfirmedShipping(),
          emailItem({ label: "Emails fallidos", description: "No se pudieron enviar.", tone: "warning" }, "failed"),
          emailItem({ label: "Emails vencidos sin enviar", description: "Pasó el plazo máximo y no salieron.", tone: "warning" }, "expired"),
        ],
      ),
      group(
        { id: "orders", title: "Pedidos", listHref: "/admin/pedidos", listLabel: "Ver pedidos", emptyMessage: "No hay pedidos para atender" },
        [
          orderItem({ label: "Nuevos", description: "Ingresados ayer u hoy, en cualquier estado.", tone: "info" }, `/admin/pedidos?desde=${dayBefore(now, 1)}`),
          orderItem({ label: "Pendientes de pago", description: "Esperan que se confirme el pago.", tone: "attention" }, "/admin/pedidos?estado=pending_payment"),
          orderItem(
            { label: "Envíos por preparar o despachar", description: "Pagados con envío y sin despachar, incluidos los que están en preparación.", tone: "attention" },
            "/admin/pedidos?entrega=sin-enviar",
          ),
          orderItem({ label: "Retiros sin entregar", description: "Pagados con retiro: por preparar, en preparación o listos.", tone: "attention" }, "/admin/pedidos?entrega=para-retirar"),
          orderItem({ label: "En preparación", description: "Ya contados en envíos o retiros.", tone: "info" }, "/admin/pedidos?entrega=en-preparacion"),
          orderItem({ label: "Listos para retirar", description: "Esperan que el cliente los retire.", tone: "info" }, "/admin/pedidos?entrega=listo-para-retirar"),
          orderItem({ label: "Reembolsos pendientes", description: "Cancelados con dinero cobrado y sin reembolso registrado por completo.", tone: "warning" }, "/admin/pedidos?reembolso=pendiente"),
          withdrawalItem(),
        ],
      ),
      group(
        { id: "requests", title: "Encargos", listHref: "/admin/encargos", listLabel: "Ver encargos", emptyMessage: "No hay encargos para atender" },
        [
          stageItem({ label: "Sin presupuestar", description: "Esperan un presupuesto.", tone: "attention" }, "received"),
          viewItem({ label: "Presupuestos esperando respuesta", description: "Enviados y todavía vigentes.", tone: "info" }, "presupuesto-vigente"),
          viewItem({ label: "Presupuestos vencidos sin respuesta", description: "Pasó la vigencia: hay que actualizarlos o cerrarlos.", tone: "warning" }, "presupuesto-vencido"),
          stageItem({ label: "Aceptados sin empezar", description: "Todavía no pasaron a producción.", tone: "attention" }, "accepted"),
          stageItem({ label: "En producción", description: "Trabajos sin terminar.", tone: "info" }, "in_production"),
          stageItem({ label: "Terminados sin entregar", description: "Listos para entregar o despachar.", tone: "attention" }, "ready"),
          viewItem({ label: "Con saldo pendiente", description: "Aceptados, en producción o entregados que todavía deben dinero.", tone: "warning" }, "saldo-pendiente"),
        ],
      ),
      group(
        { id: "stock", title: "Stock", listHref: "/admin/inventario", listLabel: "Ver inventario", emptyMessage: "No hay variantes publicadas sin stock ni con stock bajo" },
        [
          stockItem({ label: "Variantes sin stock", description: "Variantes activas de productos publicados sin unidades disponibles.", tone: "critical" }, "sin"),
          stockItem({ label: "Variantes con stock bajo", description: "Variantes activas de productos publicados con pocas unidades.", tone: "warning" }, "bajo"),
        ],
      ),
    ]),
    createAdminRepository(sql).listAudit({ limit: RECENT_ACTIVITY }),
  ]);
  return { attention, recent };
}
