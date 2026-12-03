-- 0031 · Payment anomalies: money that needs a person (wrong amount, second
-- charge, payment of a cancelled or out-of-stock order, refund, chargeback).
-- One row per payment and kind: webhook retries only refresh last_seen_at, and
-- a resolved anomaly stays resolved. Additive only: no existing row changes.
-- Reverse: DROP TABLE payment_anomalies;

CREATE TABLE payment_anomalies (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id         uuid NOT NULL REFERENCES orders (id),
  provider         text NOT NULL CHECK (provider IN ('mercadopago')),
  external_id      text NOT NULL CHECK (external_id ~ '^[A-Za-z0-9]{1,64}$'),
  kind             text NOT NULL CHECK (kind IN (
                     'amount_mismatch', 'double_charge', 'paid_cancelled', 'paid_without_stock', 'refunded', 'charged_back')),
  -- Paid amount as reported when first detected, in cents.
  amount_minor     bigint NOT NULL CHECK (amount_minor >= 0),
  currency         text NOT NULL CHECK (currency ~ '^[A-Z]{0,3}$'),
  detected_at      timestamptz NOT NULL DEFAULT now(),
  last_seen_at     timestamptz NOT NULL DEFAULT now(),
  resolved_at      timestamptz,
  resolved_by      text,
  resolution_note  text CHECK (length(resolution_note) BETWEEN 1 AND 500),
  UNIQUE (provider, external_id, kind),
  -- Resolved means who, when and why, all together.
  CHECK (num_nonnulls(resolved_at, resolved_by, resolution_note) IN (0, 3))
);

CREATE INDEX payment_anomalies_order_idx ON payment_anomalies (order_id, detected_at);
CREATE INDEX payment_anomalies_open_idx ON payment_anomalies (detected_at DESC) WHERE resolved_at IS NULL;
