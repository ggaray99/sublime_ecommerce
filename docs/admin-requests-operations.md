# Custom requests (encargos): operations

Admin: `/admin/encargos` and `/admin/encargos/[id]`. Customer: `/encargo/[id]` (private link `?t=` or the signed-in account that sent it). Migrations: `db/migrations/0033_request_operations.sql` and `0034_request_conversion.sql`.

## Flow

| Stage | Stored as | Next | Condition |
|---|---|---|---|
| Recibido | `received` | publish quote, cancel | |
| Presupuestado | `quoted` | accept, decline, new quote version, cancel | a decision needs an unexpired quote and names the version seen |
| Aceptado | `accepted` | start production, cancel | the deposit of the accepted quote, if any, is fully recorded |
| En producción | `in_production` | mark finished, cancel | |
| Terminado | `in_production` + `finished_at` | mark delivered, cancel | |
| Entregado | `delivered` | none | a pending balance does not block delivery; the history records it |
| Rechazado / Cancelado | `declined` / `cancelled` | none | |

"Terminado" is a stage, not a new status: `requestStage()` derives it. Code that only reads `status` sees it as in production.

## Production requires the deposit

Conservative default, pending the owner's confirmation: if the accepted quote has a deposit (seña), production cannot start until payments reach it. There is no override. A quote without a deposit has no payment condition.

## Quotes

Every published quote is a row in `custom_request_quotes`; the `quote_*` columns hold the current one. Publishing the same quote again changes nothing. Admin and customer forms carry the version they were loaded with, so a stale page cannot overwrite or accept a newer quote. Quotes replaced before migration 0033 were not kept.

Staff can record an acceptance or rejection received by another channel; a note is required and the customer sees it in the history.

## Payments

Manual records in `custom_request_payments` (deposit or balance, amount, method, reference, internal note), allowed in `accepted`, `in_production` and `delivered`. The total paid never exceeds the quoted amount (one `UPDATE` on `paid_minor` plus a table constraint). Each form carries an idempotency key, so a double submit records once.

There is no edit, void or refund of a recorded payment. Cancelling keeps the records; money is returned outside the site.

The customer sees total, paid, pending, and each payment's kind, amount, method and date. Reference, note and staff identity are admin only.

## Conversion to an order

"Convertir en pedido" on the admin detail, for a request that is accepted, in production or finished. Received, quoted, delivered, declined and cancelled requests cannot be converted. It happens once and cannot be undone.

### What staff enter

Requests do not collect delivery data, so the form asks for it:

- Pickup, or shipping with the full address.
- For shipping, how much of the accepted total pays the shipping (0 if none apart). It is typed, never assumed, and is never added on top: the order total is always the accepted quote.
- A confirmation checkbox.

### What the order keeps

| From the request | On the order |
|---|---|
| Account, contact name and email | Copied |
| Accepted quote version and total | `orders.custom_quote_version`; subtotal = total − shipping |
| Description, files, quote, payments | Read from the request through `orders.custom_request_id` ("Encargo de origen"); not copied |
| History | Stays on the request, which gets "Convertido en el pedido SUB-n"; the order history starts with "Pedido creado desde el encargo ENC-n" |

The order has one line, "Encargo ENC-n: producto (N unidades aprox.)", quantity 1, with no catalog product, stock or reservation. It never expires.

### Money: one ledger, on the request

- Deposits and balance payments keep being recorded on the request. The order has no payment form of its own.
- The order is `paid` only when those payments cover the total; until then it is `pending_payment` ("Pago parcial" in its detail) and cannot be prepared, shipped or delivered. The payment that completes the total moves the order to `paid` in the same statement.
- Nothing charges the total again: no "Pagar con Mercado Pago", no manual "Confirmar pago", and an approved Mercado Pago notice for such an order is never applied. It is flagged as a payment anomaly (`double_charge`, `amount_mismatch` or `paid_cancelled`).
- The refund ceiling of the order is what was recorded on the request, plus any flagged Mercado Pago payment. Refunds are recorded on the order; the request page of the customer shows the refunded amount.

### Who does what afterwards

| Step | Where |
|---|---|
| Payments | Request |
| Start production, mark finished | Request (the deposit rule still applies) |
| Preparing, ready, ship, deliver | Order |
| Cancel, refunds | Order |

- Quotes and decisions are closed. Cancelling and delivering are refused on the request.
- Delivering the order marks the request delivered; cancelling it cancels the request. Both happen in the same statement and add a request history entry.
- A converted order never offers or applies a restock.

### Concurrency

- `orders.custom_request_id` is unique: a double submit or two people converting at once create one order.
- The conversion claims the request only with the status and paid amount it read (`custom_requests.converted_at` is set in the same statement). A payment recorded meanwhile makes it fail with "recargá la página"; a payment that raced the conversion is retried against the new order.
- Cancelling a converted order locks the request first, the same order a payment uses.
- Tested with PGlite (one connection), including interleavings forced between read and write. Not tested against a real PostgreSQL server with parallel connections.

### Pending owner decisions

Conservative choices made until the owner says otherwise:

1. A converted order with a pending balance cannot be shipped or delivered. Unconverted requests can still be delivered with a balance pending.
2. Shipping cannot be charged on top of the accepted quote: it must be part of the total. To charge it apart, quote it before the customer accepts.
3. A delivered request cannot be converted.
4. There is no undo and no second conversion: cancelling the order also cancels the request.
5. Balance payments are manual only; paying a balance with Mercado Pago is not built.
6. The order does not require production to be finished before it is prepared, shipped or delivered.
7. A refund recorded while the order is still unpaid does not raise the pending balance (same as rule 7 of `admin-orders-rules.md`: a refund changes no status).
8. Any admin (owner or editor) can convert.

## Private link

The admin detail shows the link to copy and send by hand. It is built from `SITE_URL` (or `BETTER_AUTH_URL`): check that it holds the public address.

## Notifications

No email is sent yet. Each change writes a history event and, in the same statement, a `notification_outbox` row with ids only (no token, no contact data):

| Kind | When | Extra payload |
|---|---|---|
| `request.created` | request received | `kind` |
| `request.quoted` | new quote version | `quoteVersion` |
| `request.accepted` / `request.declined` | decision | `quoteVersion` |
| `request.payment_recorded` | deposit or balance | `paymentId`, `paymentKind`, `amountMinor`, `pendingMinor` |
| `request.production_started` | production | |
| `request.finished` | ready to hand over (also the moment to ask for the balance) | |
| `request.delivered` | handed over | |
| `request.cancelled` | cancelled | |
| `request.converted` | converted to an order | `quoteVersion`, `orderId`, `orderNumber` |

After a conversion, delivery and cancellation write no `request.delivered` or `request.cancelled` row: the order history (`admin-orders-rules.md`, 11) is the notification point, so the customer is not told twice. Completing the payment writes both `request.payment_recorded` and the order's `pending_payment` → `paid` event.

The existing processor forwards pending rows to `NOTIFY_WEBHOOK_URL` when it is set, so that webhook now receives the new kinds too.
