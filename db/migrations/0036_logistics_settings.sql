-- 0036 · Launch logistics and settings (docs/launch-settings.md): cash as its own
-- payment choice and the "botón de arrepentimiento" requests. Settings themselves
-- live in store_settings (keys 'delivery', 'payments', 'business', 'carriers').
-- Additive: one wider check and one new table; no existing row changes.
-- Reverse (cash orders must be relabelled before the old check fits):
--   DROP TABLE withdrawal_requests;
--   UPDATE orders SET payment_preference = 'transfer' WHERE payment_preference = 'cash';
--   ALTER TABLE orders DROP CONSTRAINT orders_payment_preference_check;
--   ALTER TABLE orders ADD CONSTRAINT orders_payment_preference_check CHECK (payment_preference IN ('any', 'transfer'));

ALTER TABLE orders DROP CONSTRAINT orders_payment_preference_check;
ALTER TABLE orders
  ADD CONSTRAINT orders_payment_preference_check CHECK (payment_preference IN ('any', 'transfer', 'cash'));

-- A consumer asking to withdraw from a purchase. Recording it decides nothing:
-- no order, payment, refund or stock changes. Staff review it and note what was done.
CREATE TABLE withdrawal_requests (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Shown to the person as ARR-<number>.
  number           bigint GENERATED ALWAYS AS IDENTITY (START WITH 1001) UNIQUE,
  idempotency_key  text NOT NULL UNIQUE CHECK (length(idempotency_key) BETWEEN 8 AND 120),
  name             text NOT NULL CHECK (length(name) BETWEEN 2 AND 120),
  email            text NOT NULL CHECK (position('@' IN email) > 1 AND length(email) <= 200),
  phone            text NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  -- What the person typed; order_id is set only when number and email match.
  order_reference  text NOT NULL DEFAULT '' CHECK (length(order_reference) <= 40),
  order_id         uuid REFERENCES orders (id) ON DELETE SET NULL,
  message          text NOT NULL DEFAULT '' CHECK (length(message) <= 1000),
  status           text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'handled')),
  resolution_note  text NOT NULL DEFAULT '' CHECK (length(resolution_note) <= 500),
  handled_by       text,
  handled_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'handled') = (handled_at IS NOT NULL))
);

CREATE INDEX withdrawal_requests_status_idx ON withdrawal_requests (status, number DESC);
