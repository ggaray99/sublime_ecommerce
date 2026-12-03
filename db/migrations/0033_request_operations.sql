-- 0033 · Custom request operations (docs/admin-requests-operations.md): quote
-- versions, deposit/balance payments recorded by hand and a "finished" step.
-- Additive only: new columns and tables; no existing value is changed or removed.
-- Quotes replaced before this migration were overwritten and cannot be recovered:
-- only the current one becomes version 1.
-- Reverse (loses the recorded payments and quote versions):
--   DROP TABLE custom_request_payments;
--   DROP TABLE custom_request_quotes;
--   ALTER TABLE custom_requests
--     DROP COLUMN finished_at, DROP COLUMN paid_minor, DROP COLUMN accepted_quote_version, DROP COLUMN quote_version;

ALTER TABLE custom_requests
  -- Version of the quote in the quote_* columns (0 = none). A decision names the version it saw.
  ADD COLUMN quote_version          integer NOT NULL DEFAULT 0 CHECK (quote_version >= 0),
  ADD COLUMN accepted_quote_version integer CHECK (accepted_quote_version IS NULL OR accepted_quote_version >= 1),
  -- Sum of custom_request_payments, kept on the row so one UPDATE enforces the cap under concurrency.
  ADD COLUMN paid_minor             bigint NOT NULL DEFAULT 0,
  -- Production finished: ready to hand over (the status stays in_production until delivered).
  ADD COLUMN finished_at            timestamptz,
  ADD CONSTRAINT custom_requests_paid_check CHECK (
    paid_minor >= 0 AND (paid_minor = 0 OR (quote_minor IS NOT NULL AND paid_minor <= quote_minor))),
  ADD CONSTRAINT custom_requests_finished_check CHECK (
    finished_at IS NULL OR status IN ('in_production', 'delivered', 'cancelled'));

-- Every quote ever sent: replacing a quote never loses the old amounts.
CREATE TABLE custom_request_quotes (
  request_id     uuid NOT NULL REFERENCES custom_requests (id) ON DELETE CASCADE,
  version        integer NOT NULL CHECK (version >= 1),
  quote_minor    bigint NOT NULL CHECK (quote_minor > 0),
  deposit_minor  bigint CHECK (deposit_minor IS NULL OR (deposit_minor > 0 AND deposit_minor <= quote_minor)),
  message        text NOT NULL DEFAULT '' CHECK (length(message) <= 1500),
  valid_until    date,
  eta_days       integer CHECK (eta_days IS NULL OR eta_days BETWEEN 1 AND 180),
  created_by     text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (request_id, version)
);

-- Money received outside the site, written down by staff. No cascade: a request with payments cannot be deleted.
CREATE TABLE custom_request_payments (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id       uuid NOT NULL REFERENCES custom_requests (id),
  kind             text NOT NULL CHECK (kind IN ('deposit', 'balance')),
  amount_minor     bigint NOT NULL CHECK (amount_minor > 0),
  method           text NOT NULL CHECK (method IN ('transfer', 'cash', 'card', 'mercadopago', 'other')),
  reference        text NOT NULL DEFAULT '' CHECK (length(reference) <= 80),
  note             text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  quote_version    integer,
  recorded_by      text NOT NULL,
  -- One per admin form: a double submit cannot record the money twice.
  idempotency_key  text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 80),
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (request_id, idempotency_key)
);

INSERT INTO custom_request_quotes (request_id, version, quote_minor, deposit_minor, message, valid_until, eta_days, created_by, created_at)
SELECT r.id, 1, r.quote_minor, r.deposit_minor, r.quote_message, r.quote_valid_until, r.quote_eta_days,
       COALESCE(e.actor, 'sin registro'), COALESCE(e.created_at, r.updated_at)
FROM custom_requests r
LEFT JOIN LATERAL (
  SELECT actor, created_at FROM custom_request_events
  WHERE request_id = r.id AND to_status = 'quoted' ORDER BY created_at DESC, id DESC LIMIT 1
) e ON true
WHERE r.quote_minor IS NOT NULL;

UPDATE custom_requests SET quote_version = 1 WHERE quote_minor IS NOT NULL;

UPDATE custom_requests r SET accepted_quote_version = 1
WHERE r.quote_version = 1
  AND (r.status IN ('accepted', 'in_production', 'delivered')
       OR EXISTS (SELECT 1 FROM custom_request_events e WHERE e.request_id = r.id AND e.to_status = 'accepted'));
