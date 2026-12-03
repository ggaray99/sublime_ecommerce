# Custom requests (encargos): operations

Admin: `/admin/encargos` and `/admin/encargos/[id]`. Customer: `/encargo/[id]` (private link `?t=` or the signed-in account that sent it). Migration: `db/migrations/0033_request_operations.sql`.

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

The existing processor forwards pending rows to `NOTIFY_WEBHOOK_URL` when it is set, so that webhook now receives the new kinds too.
