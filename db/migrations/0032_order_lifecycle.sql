-- 0032 · Order lifecycle: preparing and ready-for-pickup marks, cancelling paid
-- orders with an explicit restock, and manual refund records. Additive only: no
-- status value changes and no existing row changes.
-- Reverse:
--   DROP TABLE order_refunds;
--   DELETE FROM order_events WHERE kind <> 'status';
--   ALTER TABLE order_events DROP COLUMN kind, DROP COLUMN data;
--   ALTER TABLE orders DROP COLUMN preparing_at, DROP COLUMN ready_at, DROP COLUMN cancelled_from,
--     DROP COLUMN restocked_at, DROP COLUMN refunded_minor;

ALTER TABLE orders
  -- Progress of a paid order; the status stays 'paid' until it is shipped or delivered.
  ADD COLUMN preparing_at   timestamptz,
  ADD COLUMN ready_at       timestamptz,
  -- Status the order was cancelled from (NULL for cancels made before this migration).
  ADD COLUMN cancelled_from text CHECK (cancelled_from IN ('pending_payment', 'expired', 'needs_review', 'paid', 'shipped')),
  -- Set once, when the units of a cancelled paid order went back to stock.
  ADD COLUMN restocked_at   timestamptz,
  -- Sum of order_refunds: raised in the same statement, so concurrent refunds never exceed what was paid.
  ADD COLUMN refunded_minor bigint NOT NULL DEFAULT 0 CHECK (refunded_minor >= 0);

-- History rows that are not status changes keep from_status = to_status and say what happened.
ALTER TABLE order_events
  ADD COLUMN kind text NOT NULL DEFAULT 'status' CHECK (kind IN (
    'status', 'preparing', 'ready_for_pickup', 'tracking_updated', 'refund_recorded', 'restocked')),
  ADD COLUMN data jsonb;

-- Refunds made outside the panel, recorded by a person. No money moves from here.
CREATE TABLE order_refunds (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id        uuid NOT NULL REFERENCES orders (id),
  amount_minor    bigint NOT NULL CHECK (amount_minor > 0),
  method          text NOT NULL CHECK (method IN ('transfer', 'cash', 'card', 'mercadopago', 'other')),
  reference       text NOT NULL DEFAULT '' CHECK (length(reference) <= 80),
  note            text NOT NULL CHECK (length(note) BETWEEN 1 AND 300),
  actor           text NOT NULL,
  -- A repeated submit of the same form records the refund once.
  idempotency_key text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 120),
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX order_refunds_order_idx ON order_refunds (order_id, created_at);
