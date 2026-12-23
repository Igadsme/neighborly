# Production Activation Checklist

Ordered, checkable steps to activate a validated Neighborly environment. This
checklist sits on top of the engineering readiness work: the code, migrations,
and tests are done, and this document records what must be true before the
product owner signs off on standing the stack up.

Companion documents:

- `docs/EMAIL_DELIVERY.md` — email adapter, drainer, and provider wiring.
- `docs/PRODUCTION.md` — public production path Phase 7 prepared.
- `docs/PHASE_7_PROD_PREP.md` — Phase 7 preparation package.
- `docs/LAUNCH_CHECKLIST.md` — public launch sign-off form; every public row
  there is blocked on the product owner.
- `docs/INCIDENT_ROLLBACK.md` — backup and rollback steps that exist.

## 0. Preconditions

- [ ] Product owner approval recorded for a named host, domain, and secret store.
- [ ] Phase 6 staging QA complete (P0/P1 = 0) and Phase 7 preparation accepted.
- [ ] Real-service validations completed or explicitly waived: two-user
      marketplace journey, security probes, accessibility checks, backup/restore.
- [ ] No production credentials or real user data in any QA run.

## 1. Backend environment

Apply via the host secret store; never commit real values. The boot rules live in
`backend/src/common/config/env.validation.ts` and the placeholder templates in
`env.example` (local) and `env.production.example` (production).

### Required in every environment

| Variable | Rule |
| --- | --- |
| `NODE_ENV` | `production` for activation. |
| `DATABASE_URL` | Managed Postgres URI (not localhost / staging ports). |
| `JWT_SECRET` | ≥ 32 chars, not a placeholder, ≥ 8 distinct characters. |
| `CORS_ORIGIN` | Comma-separated absolute http(s) origins; no `*`, no userinfo. Browser origin only. |
| `PUBLIC_WEB_ORIGIN` | Absolute https origin of the web app; used to build verification/reset links. Must match the deployed web origin. |

### Required in production only

| Variable | Rule |
| --- | --- |
| `REDIS_URL` | `rediss://…` preferred; rate-limit counters only, not source data. |
| `TRUST_PROXY` | Exactly `0` or `1`; `1` only when the edge overwrites `X-Forwarded-For`. |

### Email (Milestone 3/4 — now code-complete, pending live activation)

| Variable | Value / rule |
| --- | --- |
| `EMAIL_SENDER` | `outbox` (default; persist + `EmailOutboxWorker` drain) or `resend` (direct send). `console` is refused in production. |
| `RESEND_API_KEY` | Live provider key. Required for the Resend sender; env validation refuses to boot it without a usable key and `EMAIL_FROM`. |
| `EMAIL_FROM` | From address accepted by the provider; validated as an email address. |
| `EMAIL_OUTBOX_POLL_MS` | Optional positive int; default 5000. Poll cadence for the email outbox drainer. |

Activation steps:

1. Set `RESEND_API_KEY` and `EMAIL_FROM` in the production secret store.
2. Set `EMAIL_SENDER=resend` and restart, or keep `EMAIL_SENDER=outbox` and let
   `EmailOutboxWorker` drain through the provider.
3. Set `PUBLIC_WEB_ORIGIN` to the public https origin.
4. Verify: registration/login writes reach the provider; outbox rows transition
   `PENDING` → `PROCESSING` → `DELIVERED` (or send directly when `EMAIL_SENDER=resend`).

### Optional

- `S3_ENDPOINT` / `S3_BUCKET` / `S3_ACCESS_KEY` / `S3_SECRET_KEY` — set all four or none; listing image upload is mounted when set.
- `SENTRY_DSN` — optional https DSN; forwarding hook only, SDK not bundled.
- `MAPBOX_TOKEN`, `STRIPE_*` — not wired; leave blank.
- Rate-limit overrides and `SLOW_QUERY_LOG` / `SLOW_QUERY_MS`.

## 2. Frontend environment

| Variable | Rule |
| --- | --- |
| `VITE_API_URL` | Baked into the web image at build time; must be the public API origin (`https://<host>/api/v1`). Rebuild the image after change. |
| `PUBLIC_WEB_ORIGIN` | Public web origin used for links. |

## 3. Database

- Run `pnpm prisma generate` in `backend/`.
- Apply migrations with `prisma migrate deploy` (includes `0016_email_outbox_delivery`).
- Run the staging/production seed as appropriate.

## 4. Runtime checks

- Start the API; `GET /api/v1/health` and `GET /api/v1/ready` (Postgres `SELECT 1`, Redis ping when `REDIS_URL` set).
- Confirm the email outbox drainer is scheduled (default poll 5s; override with `EMAIL_OUTBOX_POLL_MS`).
- Smoke: health, readiness, auth register/login, listings read.

## 5. Go / no-go gates

- [ ] Email delivery verified against the live provider.
- [ ] Two-user marketplace journey verified.
- [ ] Security probes verified.
- [ ] Accessibility checks verified.
- [ ] Backup/restore verified.
- [ ] Product owner approval.

## 6. Rollback

- Environment-level rollback: flip `EMAIL_SENDER`, adjust secrets, stop API.
- Data rollback: `scripts/restore-postgres.sh` / `scripts/backup-postgres.sh`; stop the API before a restore.
- Full incident procedure: `docs/INCIDENT_ROLLBACK.md`.
