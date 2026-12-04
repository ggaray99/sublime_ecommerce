# Launch settings

## Payment methods (`/admin/ajustes`, "Medios de pago")

| Method | Offered when | Default | Default stock hold |
|---|---|---|---|
| Mercado Pago | Enabled and connected | enabled | 15 minutes (15 to 1440) |
| Bank transfer | Enabled with an account holder and a CBU/CVU or alias | disabled | 48 hours (1 to 168) |
| Cash on pickup | Enabled and pickup is offered | disabled | 48 hours (1 to 168) |
| Arrange with the shop | Enabled and Mercado Pago is not offered | enabled | 48 hours (1 to 168) |

- Transfer data appears on the order page and in the order confirmation email. Nothing is pre-filled.
- Changes apply to new orders. An existing order keeps its reservation deadline.
- The default hold times are provisional until the owner decides them.

## Delivery

- Pickup is offered only when it is enabled and has an address (`/admin/envios`).
- Home delivery is offered only when some active shipping rule delivers somewhere.

## Without an admin screen yet

These have server code and safe empty defaults, but nothing in the panel edits them: carriers and their tracking templates, business legal data, and the home delivery switch.

## Withdrawal requests ("botón de arrepentimiento")

- Public form at `/arrepentimiento`, linked from the footer and open during maintenance. It shows a code (`ARR-…`).
- It only records the request: no order, payment, refund or stock changes. No email is sent for it.
- Staff handle them at `/admin/arrepentimientos` with a mandatory note; the admin home counts the pending ones.
- The owner still has to validate the page wording against the legal obligations.

## Migration 0036

Additive: allows `cash` as a payment preference and creates `withdrawal_requests`. Reverse steps are in the file header.
