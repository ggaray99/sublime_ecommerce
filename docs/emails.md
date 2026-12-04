# Email system

One service (`src/server/email/`) sends every email: account, orders, payments, logistics, custom requests and announcements. Nothing else in the app talks to an email provider. No provider is contracted yet: until one is configured, **nothing is sent and nothing is marked as sent**.

## How it works

1. **Events.** The app already records what happens (`order_events`, `payments`, `notification_outbox` rows `request.*`). The minute cron (`POST /api/internal/outbox`, `deploy/outbox.sh`) turns new events into rows of `email_messages`. The webhook channel (`NOTIFY_WEBHOOK_URL`) is independent and unchanged.
2. **Send log.** `email_messages` is both queue and log. A unique `dedup_key` per event means a repeated run, webhook or submit never creates a second email.
3. **Composition at send time.** The message is built from the current records, so private links are never stored and a notice overtaken by a later change is marked "skipped" instead of saying something untrue.
4. **Delivery.** A provider adapter (`transport.ts`). Up to 5 attempts with backoff (1, 5, 15 and 60 minutes). A permanent rejection (HTTP 400/422) fails at once. The dedup key, prefixed with the environment (`prod:` or `test:`, since both share one provider account), is sent as Resend's `Idempotency-Key`, which Resend keeps for 24 hours.
5. **Admin.** `/admin/emails` lists every message with its state and error, and retries failed, skipped, expired or simulated ones. A sent message cannot be resent.

### Never stale history

- Only events recorded after `email_settings.enabled_at` (set when migration `0035` runs) are emailed.
- A message still waiting after `EMAIL_MAX_AGE_HOURS` (default 48) becomes "expired" and is not sent by itself. This includes the time without a provider: when one is configured, only the last 48 hours go out.

### Modes

| `EMAIL_PROVIDER` | Behaviour |
| --- | --- |
| empty (default) | Held: messages wait as "pending". |
| `log` | Test mode: nothing is sent; messages end as "simulated". |
| `resend` | Real sending, only if `RESEND_API_KEY`, `EMAIL_FROM` and `BETTER_AUTH_URL` are set. Outside production `EMAIL_ALLOWLIST` is required and only those recipients get email (others are "skipped"). In production `SUBLIME_EMAIL_IN_PRODUCTION=enabled` is also required. |

Incomplete configuration means "held", and `/admin/emails` says which variable is missing.

## Which emails exist

| Area | Emails | Source |
| --- | --- | --- |
| Account | Welcome, confirm email, reset password, password changed | Better Auth hooks |
| Orders | Received (with pending payment), payment confirmed, payment under review (paid without stock), cancelled, refund recorded | `order_events` |
| Payments | Mercado Pago payment in process, rejected (only while the order still awaits payment) | `payments` |
| Logistics | Preparing, ready for pickup, shipped (carrier, code and link only when recorded), tracking corrected, delivered or picked up | `order_events` |
| Custom Lab | Received, quote available, accepted, declined, payment (deposit or balance), production, finished (with pending balance), delivered, cancelled, converted into an order | `notification_outbox` |
| Marketing | Announcement written in `/admin/emails/anuncio` | consent list |

A payment is announced as approved only when the order was confirmed by the backend (Mercado Pago's verified notice, or staff with a justification), never from the return page. Emails never include internal notes, justifications, references or the free text of a request.

Not covered: expired reservations; a refund or chargeback that Mercado Pago reports but nobody recorded (it appears as a payment anomaly); a separate balance reminder (the balance is in the "finished" and "delivered" emails).

## Account links and tokens

- Reset links: single use, 1 hour, stored hashed; using one closes every session. The session cookie cache means a revoked session can keep working for up to 5 minutes.
- Confirmation links: signed, 24 hours; once the email is confirmed they do nothing else. Accounts that never confirm keep signing in.
- These two emails carry a one-time link, so they are **sent immediately and never stored**. If sending fails (or no provider is configured) the log shows "failed", with no retry button: the person asks for a new link.
- The reset form answers the same whether or not the email has an account. While no real provider is configured it says recovery is unavailable.

## Rate limits

The site's forms call Better Auth from Server Actions, which skip its built-in limiter, so a persistent one (`auth_rate_limits`, hashed keys) runs inside Better Auth for forms and `/api/auth/*`: sign-in 8 per 15 min per email and address (30 per email, 40 per address); sign-up 5 per hour per address (3 per email); reset request 3 per hour per email (10 per address); confirmation resend 3 per hour; reset and password change 10 per 15 min per address (5 per account for changes). The address is the last `X-Forwarded-For` entry, added by Traefik; another proxy in front (a CDN) would need this reviewed.

## Marketing

- Consent is opt-in (unchecked by default) at sign-up and in Mi cuenta, with date, source and history (`marketing_consents`, `marketing_consent_events`).
- Unsubscribing needs no sign-in: `/baja?t=…` (with a button) and one-click `List-Unsubscribe`.
- Announcements: owners only, preview and confirmation, only to accounts that consent **and have confirmed their email**; consent is checked again when sending. They use `EMAIL_MARKETING_FROM` and the same send log. No campaigns or segmentation.
- Transactional email never depends on consent.

## Provider recommendation

**Resend** (adapter included, plain `fetch`, no new dependency): simple HTTPS API, idempotency keys, domain verification with SPF and DKIM, and a free tier that should cover the launch volume (check current limits and prices before contracting). Alternatives: **Postmark** (strong transactional deliverability, paid) or **Amazon SES** (cheapest at volume, more setup). Either needs a new adapter in `transport.ts`. Contracting any of them is the owner's decision.

## Setup (once per environment)

1. Create the provider account and add a sending domain. A subdomain such as `mail.sublimestudio.com.ar` keeps the main domain's reputation apart.
2. DNS, with the exact values the provider shows:
   - **SPF:** the TXT record the provider asks for. A name can hold only one `v=spf1` record: merge, do not add a second one.
   - **DKIM:** the TXT or CNAME records with the signing keys.
   - **DMARC:** TXT at `_dmarc.sublimestudio.com.ar`, starting with `v=DMARC1; p=none; rua=mailto:<mailbox you read>`. After a few weeks of clean reports, move to `p=quarantine` and later `p=reject`.
   - **MX:** if the provider asks for one for bounces, add it on the sending subdomain only.
3. Wait until the provider marks the domain verified.
4. Create an API key with sending permission only. Put it only in the server's env file, never in the repository.
5. In `staging.env`: `EMAIL_PROVIDER=resend`, `RESEND_API_KEY`, `EMAIL_FROM="Sublime <pedidos@mail.sublimestudio.com.ar>"`, `EMAIL_REPLY_TO` (a mailbox someone reads), `EMAIL_ALLOWLIST` (the testers).
6. In `production.env`: the same without the allowlist, plus `SUBLIME_EMAIL_IN_PRODUCTION=enabled`. Auth emails also need accounts enabled there.
7. Apply migration `0035` (the deploy scripts do it) and check that the cron log shows `"email":{"mode":"resend",…}`.

Marketing volume can hurt transactional deliverability: if announcements grow, send them from a separate subdomain.

## Testing

- Automated: `node --test tests/email-*.test.mjs tests/auth-account.test.mjs tests/marketing.test.mjs` (PGlite, fake transport; no real email).
- Local without a provider: `EMAIL_PROVIDER=log`, call the cron route and look at `/admin/emails`. Account links cannot be read in this mode because they are never stored or logged.
- Staging, with allowlisted addresses:
  1. Register: welcome and confirmation arrive; confirm; sign in.
  2. "¿Olvidaste tu contraseña?": the link works once; open sessions close; the change is confirmed.
  3. Buy with pickup and with shipping: received, paid, preparing, ready or shipped, delivered; cancel and record a refund on another.
  4. Custom Lab: send a request, quote, accept, record the deposit, produce, finish, deliver.
  5. Opt in, confirm the email, send an announcement, unsubscribe from its link.
  6. Check SPF, DKIM and DMARC pass in the received message's headers.
