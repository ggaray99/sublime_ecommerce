-- 0030 · Internal notes on a customer (/admin/clientes/[id]). Additive only: a
-- new table and one more audit entity. Notes are staff-only and never shown to
-- the customer. They hang from the account (auth_users), so an account that has
-- not opened Mi cuenta yet (no customers row) can have them too.
-- Reverse (customer entries must leave audit_logs before the old check fits):
--   DROP TABLE customer_notes;
--   DELETE FROM audit_logs WHERE entity = 'customer';
--   ALTER TABLE audit_logs DROP CONSTRAINT audit_logs_entity_check;
--   ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_entity_check CHECK (
--     entity IN ('product', 'inventory', 'admin', 'category', 'integration', 'order', 'shipping', 'point', 'home', 'settings', 'promotion', 'design'));

CREATE TABLE customer_notes (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id        text NOT NULL REFERENCES auth_users (id) ON DELETE CASCADE,
  author_auth_user_id text NOT NULL,
  author_email        text NOT NULL,
  body                text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX customer_notes_account_idx ON customer_notes (auth_user_id, created_at DESC);

ALTER TABLE audit_logs DROP CONSTRAINT audit_logs_entity_check;
ALTER TABLE audit_logs
  ADD CONSTRAINT audit_logs_entity_check CHECK (
    entity IN ('product', 'inventory', 'admin', 'category', 'integration', 'order', 'shipping', 'point', 'home', 'settings', 'promotion', 'design', 'customer'));
