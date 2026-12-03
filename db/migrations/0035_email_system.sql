-- 0035 · Email system (docs/emails.md): cutoff, send log, persistent rate limits
-- for the account forms and marketing consent. Additive only: new tables and two
-- indexes; no existing column or row changes.
-- Reverse (loses the send log and the recorded marketing consents):
--   DROP TABLE marketing_announcements, marketing_consent_events, marketing_consents,
--     auth_rate_limits, email_messages, email_settings;
--   DROP INDEX order_events_created_idx, notification_outbox_created_idx;

-- One row. Only events recorded after enabled_at are ever emailed, so installing
-- the system never sends old history.
CREATE TABLE email_settings (
  id          boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO email_settings (id) VALUES (true);

-- Send log and queue. It never holds a link token: private links are built when
-- the message is sent, and account links (verification, reset) are sent at once
-- and cannot be retried from here (retriable = false).
CREATE TABLE email_messages (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- One message per event: a repeated run or submit never queues it twice. Also
  -- the provider's idempotency key.
  dedup_key            text NOT NULL UNIQUE CHECK (length(dedup_key) BETWEEN 1 AND 200),
  category             text NOT NULL CHECK (category IN ('account', 'transactional', 'marketing')),
  kind                 text NOT NULL CHECK (kind ~ '^[a-z_]+(\.[a-z_]+)+$'),
  recipient            text NOT NULL CHECK (position('@' IN recipient) > 1 AND length(recipient) <= 254),
  recipient_name       text NOT NULL DEFAULT '' CHECK (length(recipient_name) <= 120),
  -- Subject as sent (empty until composed).
  subject              text NOT NULL DEFAULT '' CHECK (length(subject) <= 200),
  -- Ids and amounts of the event. No tokens, links, notes or message bodies.
  data                 jsonb NOT NULL DEFAULT '{}'::jsonb,
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN (
                         'pending', 'sending', 'sent', 'simulated', 'failed', 'skipped', 'expired')),
  retriable            boolean NOT NULL DEFAULT true,
  attempts             integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at      timestamptz NOT NULL DEFAULT now(),
  -- Past this moment a waiting message is stale and is not sent by itself.
  expires_at           timestamptz NOT NULL,
  last_error           text CHECK (length(last_error) <= 300),
  provider             text CHECK (length(provider) <= 20),
  provider_message_id  text CHECK (length(provider_message_id) <= 120),
  retried_by           text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  sent_at              timestamptz,
  CHECK ((status = 'sent') = (sent_at IS NOT NULL))
);

CREATE INDEX email_messages_due_idx ON email_messages (next_attempt_at, id) WHERE status IN ('pending', 'sending');
CREATE INDEX email_messages_status_idx ON email_messages (status, id DESC);

-- The dispatcher reads recent events every minute.
CREATE INDEX order_events_created_idx ON order_events (created_at);
CREATE INDEX notification_outbox_created_idx ON notification_outbox (created_at);

-- Fixed windows for the account forms. Keys are hashes: no email or address is stored.
CREATE TABLE auth_rate_limits (
  key           text PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 120),
  window_start  timestamptz NOT NULL DEFAULT now(),
  count         integer NOT NULL DEFAULT 1 CHECK (count >= 1)
);

-- Marketing consent of an account: nothing here = never asked for news.
CREATE TABLE marketing_consents (
  auth_user_id       text PRIMARY KEY REFERENCES auth_users (id) ON DELETE CASCADE,
  granted            boolean NOT NULL,
  -- Where the current value came from.
  source             text NOT NULL CHECK (source IN ('signup', 'account', 'unsubscribe_link')),
  granted_at         timestamptz,
  revoked_at         timestamptz,
  -- Only allows unsubscribing (/baja?t=…).
  unsubscribe_token  text NOT NULL UNIQUE CHECK (unsubscribe_token ~ '^[A-Za-z0-9_-]{32,64}$'),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- Every change, as proof of when and how consent was given or withdrawn.
CREATE TABLE marketing_consent_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  auth_user_id  text NOT NULL REFERENCES auth_users (id) ON DELETE CASCADE,
  granted       boolean NOT NULL,
  source        text NOT NULL CHECK (source IN ('signup', 'account', 'unsubscribe_link')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX marketing_consent_events_user_idx ON marketing_consent_events (auth_user_id, id);

-- Announcements sent from /admin/emails. The id comes from the preview form, so a
-- double confirmation sends once.
CREATE TABLE marketing_announcements (
  id          uuid PRIMARY KEY,
  subject     text NOT NULL CHECK (length(subject) BETWEEN 1 AND 120),
  body        text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  link_url    text NOT NULL DEFAULT '' CHECK (length(link_url) <= 300),
  recipients  integer NOT NULL DEFAULT 0 CHECK (recipients >= 0),
  created_by  text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
