# Email Delivery

> Updated for launch prep (milestones 17 to 20): see "Choosing a provider" at the end. `EMAIL_PROVIDER` now picks the transport; `EMAIL_SENDER=resend` still works.

Milestone 3 adds verification and password-recovery email. This document
states exactly what is delivered, what is **not** delivered in this
repository, and what a production deployment must supply.

## Current state: the Resend sender is implemented; no provider key is set

**No email provider key is configured in this repository, and none was activated.**
The application persists outbound messages to the `EmailOutbox` table instead
of transmitting them while `EMAIL_SENDER` is `outbox` (the default). The `resend`
sender — the production transport — is implemented in
`backend/src/auth/email-sender.ts` and is selected with `EMAIL_SENDER=resend`.
Nothing leaves the process until the `EmailOutboxWorker` drainer picks up a row and
the provider accepts it. With `EMAIL_SENDER=outbox`, a message is written to
`EmailOutbox` with `status=PENDING`, claimed by the drainer (`PENDING` ->
`PROCESSING`), sent through the provider, and marked `DELIVERED` (or retried with
backoff and marked `FAILED`).

A claim is a five-minute lease. If the API is killed while it is sending, that
message is picked up again when the lease ends, and rows claimed but never sent
are not left behind because each row is claimed only when it is about to be
sent. A message that is still unfinished after five attempts is marked
`FAILED`. Each provider call carries an `Idempotency-Key` built from the outbox
row id and gives up after 15 seconds, so a retry after a crash does not send a
second copy while Resend remembers the key (24 hours). The notification outbox
uses the same queue, `backend/src/events/outbox-queue.ts`.

Verification and recovery links can therefore be read from the outbox:

```sql
SELECT "toEmail", subject, body, status, "availableAt"
FROM "EmailOutbox"
ORDER BY "createdAt" DESC
LIMIT 10;
```

This is the local-development adapter, and it is what the integration tests
use to complete a verification or reset flow end to end.

## Adapters

`backend/src/auth/email-sender.ts` defines a provider-neutral `EmailSender`
interface. Two implementations exist:

| `EMAIL_SENDER` | Adapter | Use |
| --- | --- | --- |
| `outbox` (default) | `OutboxEmailSender` persists to `EmailOutbox`; `EmailOutboxWorker` drains to the provider | Recommended durable write path |
| `console` | `ConsoleEmailSender` | Writes the message to stdout. Local development only; refused in production. |
| `resend` | `ResendEmailSender` | Sends through the Resend HTTP API (`RESEND_API_KEY`, `EMAIL_FROM`). The production transport. |

Env validation **refuses** `EMAIL_SENDER=console` when `NODE_ENV=production`,
so a live verification or reset link can never reach a log stream by
configuration accident.

## Tokens are never logged

- The plaintext token appears only in the `EmailOutbox.body` column and in the
  email itself.
- The database stores `hashToken(token)`, a SHA-256 digest. A database leak
  yields nothing replayable.
- `audit()` records outcomes (`auth.password.reset_requested`, `auth.email.verified`)
  and never a token.
- The API responses for verify and reset carry no token.

`/auth/register` and `/auth/login` also write a verification email; the audit
log for those records the user id only.

## Production requirement

Before production, select a real transport.

1. Set the provider credentials: `RESEND_API_KEY` and `EMAIL_FROM`. The delivery
   sender (`buildDeliveryEmailSender`) refuses to deliver without a usable key
   and from address, and env validation refuses to boot it without both.
2. Keep `EMAIL_SENDER=outbox` and let `EmailOutboxWorker` drain the outbox
   through the provider (poll interval: `EMAIL_OUTBOX_POLL_MS`, default 5s), or
   set `EMAIL_SENDER=resend` to send directly through the provider inside the
   auth request and skip the outbox entirely.

A draining job is the lower-risk option because it decouples API latency from
provider availability: the API writes a row, and a separate process retries
delivery. A direct send keeps delivery simple but makes every registration and
recovery request depend on provider uptime.

No provider SDK is currently a dependency, deliberately. Adding one is a
deployment decision with a real dependency and cost.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `EMAIL_SENDER` | `outbox` | Adapter selection. `console` is rejected in production. |
| `EMAIL_OUTBOX_POLL_MS` | `5000` | Poll cadence for the email outbox drainer. |
| `RESEND_API_KEY` | – | Provider key for the Resend delivery sender. Required for live delivery. |
| `EMAIL_FROM` | – | From address for the Resend delivery sender. Required for live delivery. |
| `PUBLIC_WEB_ORIGIN` | `http://localhost:8443` | Origin prefixed to verification and reset links. Production must set this or links point at the wrong host. |

Both are validated in `backend/src/common/config/env.validation.ts`.

## Verification status

| Check | Status |
| --- | --- |
| Token generation, hashing, expiry, single use, replay refusal | Verified against real PostgreSQL |
| End-to-end verification and reset through the local adapter | Verified |
| Concurrent consumption and concurrent redemption | Verified, exactly one winner |
| Recovery of emails and notifications after a crash | Verified against real PostgreSQL (`outbox-recovery.integration.spec.ts`) |
| Outbox claim, delivery, `DELIVERED` / `FAILED` transitions, backoff | Verified via backend unit suites (`EmailOutboxWorker`) |
| Real provider delivery | **UNVERIFIED — no provider key is configured yet** | The drainer is implemented; real delivery requires `RESEND_API_KEY` + `EMAIL_FROM` and a live Resend account, then a staging run. |

## Notification emails (milestone 22)

The notification worker also queues an email for notifications that ask someone to act, only for verified accounts with the email switch on. They use the same outbox and sender, so they are delivered only once a provider key is set. See `MILESTONE_21_22_FIXES_AND_NOTIFICATIONS.md`.

## Choosing a provider (launch prep)

| Variable | Effect |
| --- | --- |
| `EMAIL_PROVIDER` | `resend`, `smtp` or `none`. When unset, a `RESEND_API_KEY` picks Resend, then an `SMTP_URL` picks SMTP, otherwise nothing is sent |
| `RESEND_API_KEY` | Resend API key. Placeholder values are refused in production |
| `SMTP_URL` | Any SMTP service, for example `smtps://user:pass@smtp.example.com:465` |
| `EMAIL_FROM` | Sender address on a domain verified with the provider. Required whenever a provider is set |
| `PUBLIC_API_URL` | Public API address used in one-click unsubscribe links. Defaults to `PUBLIC_WEB_ORIGIN/api/v1` |

With no provider, the drainer leaves messages `PENDING`, logs one warning, and
sends them once a provider is configured and the API restarts. Production
refuses to start with no provider unless `EMAIL_PROVIDER=none` is written out,
so mail is never held by accident.

Notification emails carry a signed unsubscribe link and the
`List-Unsubscribe` / `List-Unsubscribe-Post` headers, so mail apps can offer
one-click unsubscribe. The link only turns off notification emails; account
emails (verification, password reset) always send. Tokens are HMACs keyed from
`JWT_SECRET`, so rotating that secret invalidates old links.
