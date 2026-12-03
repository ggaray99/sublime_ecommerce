# Orders: business decisions (2026-11-27)

The three rules below were pending from the orders redesign (`docs/admin-orders-audit.md`). The owner approved them on 2026-11-27. Each one records the decision, what the code does today, the effects on reservations and concurrency, and how to implement it.

## 1. A cancelled order gives its coupon use back

**Decision (verbatim):** "Al cancelar un pedido, liberar el uso reservado del cupón si corresponde, para que pueda volver a utilizarse mientras siga vigente y cumpla sus condiciones."

### Current implementation (coupons)

- **Checkout** (`placeOrder`, `src/server/orders/repository.ts`).
  - In the same statement that creates the order, it inserts one `promotion_redemptions` row per promotion applied (`PRIMARY KEY (promotion_id, order_id)`).
  - It also increments `promotions.uses_count`.
  - `promotions_uses_limit CHECK (max_uses IS NULL OR uses_count <= max_uses)` refuses the order when the coupon has no uses left (error `coupon_exhausted`).
- **Expiry** (`releaseExpired`).
  - The statement that expires unpaid orders also deletes their `promotion_redemptions` rows (`freed`).
  - It also lowers `uses_count` by the number of rows deleted (`unused`, with `greatest(0, …)`).
  - The order keeps its frozen discount (`discount_minor`, `promotions`), which is history.
- **Cancel** (`cancelOrder`).
  - Allowed from `pending_payment`, `expired` and `needs_review`.
  - Releases active stock reservations.
  - **Does not touch** `promotion_redemptions` or `uses_count`. This is the gap.

### When a coupon use applies ("si corresponde")

| Cancelled from | Redemption row exists? | Effect of the new rule |
| --- | --- | --- |
| `pending_payment` | Yes, created at checkout | The row is deleted and `uses_count` goes down by 1 per promotion |
| `expired` | No, expiry already deleted it | Nothing (no double release) |
| `needs_review` | No. The order expired first, which freed it; the late payment does not create a new one | Nothing |

### Effects on reservations and concurrency

- **Same statement.** The release goes into the cancel statement itself, as two more CTEs (`freed`, `unused`) keyed on the order the statement actually cancelled.
  - The statement only changes an order whose status is still cancellable.
  - So a cancel racing with expiry, or with a payment confirmation, releases the coupon at most once.
  - The order row update serializes them, and only the winner sees the redemption row to delete.
- **Stock.** Reservations are not affected: the stock release already in `cancelOrder` stays as it is.
- **Concurrent checkout.** A checkout running at the same time can take the freed use only after the cancel commits. `promotions_uses_limit` keeps guarding the limit.
- **Validity.** Releasing a use does not make an expired or inactive coupon valid. Checkout still checks `active`, `starts_at`, `ends_at`, minimums and limits, so the coupon "can be used again while still valid and meeting its conditions" without new code.
- **History.** The order keeps its frozen discount and coupon code.

**Observed, not decided.** An order that expired and is then paid late (`expired` → `paid` or `needs_review`) keeps its frozen discount. Its coupon use, however, was freed at expiry and is not taken again, so that sale does not count against `max_uses`. Only checkout inserts redemptions, and only expiry deletes them (`repository.ts`). Changing that is a separate decision.

### Implementation plan

- Add the same `freed`/`unused` CTEs that `releaseExpired` uses to `cancelOrder`'s statement, scoped to the `cancelled` order.
- Tests (PGlite):
  - Cancelling a pending order with a coupon frees it.
  - That coupon at its `max_uses` becomes usable again.
  - Cancelling an expired order frees nothing more.
  - A cancel and an expiry on the same order free it only once.
  - Stock moves exactly as today.
- Risk: item 1 (it changes stored counters) and item 4 (concurrency). It needs an independent verifier before delivery.

## 2. Orders in review can only be cancelled

**Decision (verbatim):** "Los pedidos en revisión solamente pueden cancelarse. Mantener las restricciones actuales."

**Current implementation:** `needs_review` comes from a late payment with no stock left (`confirmPayment`). The only transition out of it is `cancelOrder`; ship, fulfill and confirm refuse it. The order detail explains this in the Pago card (stage 3).

**Change:** none. The rule is now documented and must be kept. Cancelling a `needs_review` order does not refund the money; the dialog says a refund is handled separately.

## 3. Order events in Admin › Actividad

**Decision (verbatim):** "Los eventos relevantes de pedidos deben integrarse en Admin → Actividad, reutilizando el historial existente y evitando duplicaciones."

### Current implementation

- Actividad (`src/app/admin/actividad/page.tsx`) lists `audit_logs` only, through `listAudit`. It pages by `audit_logs.id` (`before`).
- Order transitions are written to `order_events` (`from_status`, `to_status`, `actor`, `note`, `created_at`). They never reach `audit_logs`, so the "Pedidos y encargos" area is empty.
- Encargos have their own `custom_request_events`. The same problem applies to them, but it is not part of this decision.

### Plan (no duplication: read the existing history, write nothing new)

- Actividad reads `audit_logs` and `order_events` together: one query with `UNION ALL`, newest first.
- Each order event shows as "SUB-n · Pago confirmado (antes: Pendiente de pago)", with its actor, note and date, and links to the order.
- **Paging:** today it uses the `audit_logs` id. It changes to a `(created_at, source, id)` cursor so both sources page together. `order_events` already has a `(order_id, created_at)` index; a `created_at` index may be needed for the merged ordering.
- **Area filter:** "Pedidos y encargos" includes order events. The other areas are unchanged.
- **"Relevant events":** every status change. Each one is already an event with a note.
- **Unchanged:** the order's own history in the detail page, and `audit_logs` (no new rows).
- Risk: item 6 (rendering), and paging changes for an existing page (item 3, Actividad's `?antes=` links). It needs tests for the merged ordering and the cursor.

## Status

- **Rule 1: implemented** (`3ed6d2c`). `cancelOrder` frees the redemption and lowers `uses_count` in its own statement. Tests: `tests/order-coupon-release.test.mjs`, covering pending, expired, a concurrent cancel and expiry, paid, review, and stock movements.
- **Rule 2:** no change. It is documented and kept.
- **Rule 3: implemented.**
  - `listActivity` reads `audit_logs` and `order_events` together; nothing is copied.
  - The cursor is `<epoch microseconds>.<source>.<id>`, compared as integers. Old numeric `?antes=` links still work.
  - The "Pedidos y encargos" area includes order events. Each event links to its order and shows readable actors.
  - Tests: `tests/admin-activity.test.mjs`, covering merge order, area filter, paging across sources, same-instant ties, the legacy cursor, malformed cursors, and `listAudit` unchanged.
- **Not included:**
  - Encargo events (`custom_request_events`) in Actividad.
  - The Inicio dashboard's "Actividad reciente", which still reads `audit_logs` only.

# Payment integrity (launch readiness, 2026-12-03)

## 4. A paid payment is never lost

- The webhook saves the payment before confirming the order. If the confirmation fails, the cron (`/api/internal/outbox`) asks Mercado Pago again about paid payments of the last 30 days that neither confirmed their order nor were flagged as an anomaly.
- Confirming stays a single statement, so a retry or a repeated notice never sells stock twice.

## 5. Payment anomalies

Money that needs a person is stored in `payment_anomalies` (migration 0031), one row per payment and kind:

| Kind | When |
| --- | --- |
| `amount_mismatch` | Paid amount or currency differs from the order total. Never applied |
| `double_charge` | Approved payment for an order that something else (another payment or a manual confirmation) already moved |
| `paid_cancelled` | Approved payment for a cancelled order |
| `paid_without_stock` | Late payment that left the order in review |
| `refunded`, `charged_back` | Reported for an order that had been paid. The order and its stock do not change |

- They show in the order detail ("Problemas de pago"). Resolving one requires a note and writes `order.anomaly_resolved` in `audit_logs`; it changes no order, payment or stock.
- Webhook retries only refresh `last_seen_at`: a resolved anomaly stays resolved.
- `createAnomalyRepository(sql).listOpen()` and `.countOpen()` are there for the dashboard.

## 6. Manual "Confirmar pago"

- Requires the payment method and a justification (up to 240 characters); the reference is optional (up to 80). All three are written in the order history.
- Mercado Pago confirms as the `mercadopago` actor with the payment id in the note.

## 7. Paying again

The order page offers no new payment while the store has a received payment not yet applied, or right after Mercado Pago returns the customer with `status=approved`, `in_process` or `pending`. The return URL never marks anything as paid.

# Order lifecycle (launch readiness, 2026-12-03)

Migration 0032 is additive: no status value changes. A paid order's progress is kept in `orders.preparing_at` / `ready_at`; cancellations keep `cancelled_from` and `restocked_at`; refunds live in `order_refunds` with their sum in `orders.refunded_minor`. These rules supersede, for cancellation and money, `docs/returns-spec.md`, whose per-unit returns and inspection flow are still not implemented.

## 8. Steps and transitions

| Step | Allowed from | Effect |
| --- | --- | --- |
| En preparación | `paid`, not yet preparing or ready | Mark only; once |
| Listo para retirar | `paid` pickup, not yet ready | Mark only; once |
| Marcar enviado | `paid` shipping | `shipped`, with carrier, optional code and optional `https://` link |
| Corregir seguimiento | `shipped` or `fulfilled` shipping | New tracking; the history row keeps before and after |
| Marcar entregado | `shipped`, or `paid` pickup | Unchanged |
| Cancelar (unpaid) | `pending_payment`, `expired`, `needs_review` | Unchanged |
| Cancelar (paid) | `paid`, `shipped` | Reason (up to 300) and an explicit stock choice |
| Reponer stock | cancelled after `paid`/`shipped`, not yet restocked | Once, for the whole order |
| Registrar reembolso | any order with money received and not refunded | Record only |

- Preparing and ready are optional: a paid order can still be shipped, or a pickup delivered, directly.
- Tracking links are stored exactly as typed. The store never builds or guesses one.
- A repeated submit of a step writes nothing again.

## 9. Cancelling a paid order

- A delivered order cannot be cancelled: that is a return, still handled outside the panel.
- Restocking has no default. It puts back what the order actually sold (its converted reservations, or its late-payment sale), as `restock` movements, at most once.
- Once the order was shipped, restocking also requires confirming that the goods are back and sellable. Otherwise it can be done later with "Reponer stock".
- The coupon use goes back, like in any cancellation (rule 1).
- No money is returned. The history says so, and the order stays under "Reembolso: Cancelado con dinero sin reembolsar" until the refunds cover what was received.
- A repeated Mercado Pago notice of the payment that had confirmed the order is a duplicate. A different payment is still `paid_cancelled`, and a chargeback is still flagged.

## 10. Refund records

- Amount, method, optional reference (up to 80) and a required reason (up to 300). Nothing calls Mercado Pago and no status or stock changes.
- Ceiling: the order total once a payment was confirmed, plus each Mercado Pago payment in pesos flagged as `double_charge`, `paid_cancelled` or `amount_mismatch`. When a person confirmed the order as "Mercado Pago (fuera del checkout)", the first `double_charge` or `amount_mismatch` is taken as that same money.
- Enforced in one statement on the order row; each form carries a key, so a double submit records once.
- A record cannot be edited or deleted from the panel.

## Orders converted from a custom request

Orders with `custom_request_id` (migration 0034) hold no stock, have no catalog line, never expire, are not payable online or confirmable by hand, and their money is recorded on the request: see `admin-requests-operations.md`, "Conversion to an order". Differences with the rules above: "Cobrado" and the refund ceiling (10) are what was recorded on the request; cancelling and restocking (9) never touch stock; delivering or cancelling them also closes the request.

## 11. Customer notifications (not sent yet)

Nothing is emailed. Every notification point is a row in `order_events` (its `id` can dedupe a send): `kind = 'status'` with `to_status` `pending_payment`, `paid`, `needs_review`, `expired`, `shipped`, `fulfilled` or `cancelled`; and `kind` `preparing`, `ready_for_pickup`, `tracking_updated` (`data.before` / `data.after`) or `refund_recorded` (`data.amountMinor`, `data.method`). `restocked` is internal.

## Pending owner decisions

Conservative choices made until the owner says otherwise:

1. Preparing and "ready" are optional steps, not requirements.
2. Shipped orders can be cancelled; delivered ones cannot.
3. The coupon use is returned when a paid or shipped order is cancelled.
4. Restock is all or nothing; partial or damaged units are adjusted from Stock.
5. Any admin (owner or editor) can cancel paid orders and record refunds.
6. Refunds are records only; refunding through Mercado Pago from the panel is not built.
7. A refund does not cancel the order or stop its delivery; the panel only shows it.
8. A manual confirmation other than "Mercado Pago (fuera del checkout)" followed by a Mercado Pago `double_charge` counts as two payments. Confirmations older than the payment-method dialog fall here: check the account before refunding.
9. The customer sees the state and refunded amount, never the cancel reason or internal notes.
