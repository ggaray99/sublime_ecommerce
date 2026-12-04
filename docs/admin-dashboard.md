# Inicio del Admin (/admin)

Code: `src/server/admin/dashboard.ts`. Tests: `tests/admin-dashboard-signals.test.mjs`.

Each card shows only counts above zero. A card with a link counts with the query of that filtered list (its URL is parsed and run), so both numbers match. Two cards have no filtered list and list their records instead (up to 50; the count is never cut). Dates are Argentina days.

## Problems

| Card | Counts | Where it leads |
|---|---|---|
| Problemas de pago abiertos | Unresolved rows of `payment_anomalies` | Listed in the card; each opens its order |
| Pedidos en revisión | `status = needs_review` | `/admin/pedidos?estado=needs_review` |
| Envíos demorados | Paid shipping orders not dispatched (preparing included), placed 3 or more days ago (`DELAYED_SHIPPING_DAYS`) | `/admin/pedidos?entrega=sin-enviar&hasta=…` |
| Envíos sin costo confirmado | Shipping orders `pending_payment`, `paid` or `needs_review` with no shipping cost | Listed in the card; each opens its order |
| Emails fallidos | Send log, `failed` | `/admin/emails?estado=failed` |
| Emails vencidos sin enviar | Send log, `expired` (marked by the scheduled email run) | `/admin/emails?estado=expired` |

The delay is measured from the day the order was placed, not the day it was paid: the orders list can only filter by creation date.

## Orders

| Card | Counts | Where it leads |
|---|---|---|
| Nuevos | Orders placed yesterday or today, in any status (expired and cancelled included) | `/admin/pedidos?desde=…` |
| Pendientes de pago | `pending_payment`; due reservations are released first | `?estado=pending_payment` |
| Envíos por preparar o despachar | Paid shipping orders, preparing included | `?entrega=sin-enviar` |
| Retiros sin entregar | Paid pickup orders: to prepare, preparing or ready | `?entrega=para-retirar` |
| En preparación | Paid orders marked preparing and not ready (already in the two above) | `?entrega=en-preparacion` |
| Listos para retirar | Paid pickup orders marked ready (already in "Retiros sin entregar") | `?entrega=listo-para-retirar` |
| Arrepentimientos pendientes | Withdrawal requests not yet handled | `/admin/arrepentimientos?estado=pendientes` |
| Reembolsos pendientes | Cancelled orders whose recorded refunds are below the money recorded as received. A refund made outside and not recorded still counts | `?reembolso=pendiente` |

## Custom requests

| Card | Counts | Where it leads |
|---|---|---|
| Sin presupuestar | Stage `received` | `/admin/encargos?estado=received` |
| Presupuestos esperando respuesta | `quoted`, valid today or later | `?vista=presupuesto-vigente` |
| Presupuestos vencidos sin respuesta | `quoted`, validity passed or missing | `?vista=presupuesto-vencido` |
| Aceptados sin empezar | Stage `accepted` | `?estado=accepted` |
| En producción | Stage `in_production` (finished ones excluded) | `?estado=in_production` |
| Terminados sin entregar | Stage `ready` | `?estado=ready` |
| Con saldo pendiente | `accepted`, `in_production` or `delivered` with less paid than quoted | `?vista=saldo-pendiente` |

A `?vista=` list has no tabs or text search; `?cliente=` still narrows it. Requests accepted before payments were recorded (migration 0033) show nothing paid, so they appear with a pending balance until their payments are recorded.

## Stock

Counted per variant: active variants that keep stock, of published (`active`) products, so a sold-out size is not hidden by the product total. Available = on hand minus reserved; "sin" is 0 or less, "bajo" is 1 up to the product threshold (default 5). Links: `/admin/inventario?estado=sin|bajo&productos=publicados`. These numbers differ on purpose from the product counts of Productos and the inventory summary, which are per product and include drafts and archived products.

## Not available

- Sales, revenue and conversion: nothing computes them.
- Carrier delays or lost parcels: there is no carrier integration.
- Bounced or spam-marked emails: there is no delivery webhook. "Sent" means the provider accepted the message.
- Money moved in Mercado Pago that never produced a notification.

## Related rules

- Email queue: account and transactional messages are taken before marketing ones, each oldest first (`src/server/email/log.ts`).
- Customer "Total pagado": totals of paid, shipped and fulfilled orders minus the refunds recorded on those orders. Cancelled orders are not summed, so their refunds subtract nothing. Refunds are first applied to money charged on top of the sale (second or wrong-amount charges kept as anomalies). When such an anomaly is really the order's own payment, less is subtracted than was refunded; the total is never lowered by money that was not returned from the sale.
