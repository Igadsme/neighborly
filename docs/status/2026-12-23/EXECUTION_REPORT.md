# 23 Dec 2026 — Activation follow-up and local verification

Baseline `main` at `6fc8f91` (`implementation of Emailoutbox`), followed by:

- `641bebe` — `docs: document production activation and email outbox delivery`
- `0aa8e8e` — `feat(ops): add scoped pilot fixture reset`

## Completed in this pass

### 1. Production activation docs committed

- `docs/PRODUCTION_ACTIVATION_CHECKLIST.md` added.
- `docs/DEPLOYMENT.md`, `docs/PRODUCTION.md`, and `docs/EMAIL_DELIVERY.md`
  aligned on the email outbox path.
- Corrected the `EMAIL_SENDER` production wording to match
  `backend/src/common/config/env.validation.ts`: `outbox` is the default
  durable path, `resend` is also accepted in production when
  `RESEND_API_KEY` and `EMAIL_FROM` are configured, and `console` is refused
  in production. The checklist no longer says `outbox` is the only allowed
  production value.

### 2. Full local verification suite

Run on Node 22 / pnpm with materialized working files.

| Check | Result | Evidence |
| --- | --- | --- |
| Frontend `tsc --noEmit` | Pass | exit 0 |
| Frontend ESLint (`src/**/*.{ts,tsx}`, `vite.config.ts`, `vitest.config.ts`) | Pass | exit 0 |
| Frontend Vitest | Pass | 29 test files, 291 tests passed |
| Frontend `vite build` | Pass with `VITE_API_URL=https://api.example.test/api/v1` | exit 0; fails without `VITE_API_URL` by design |
| Backend `prisma validate` | Pass with a placeholder `DATABASE_URL` | schema valid |
| Backend `tsc --noEmit` | Pass | exit 0 |
| Backend ESLint (`src/**/*.ts`, including `src/ops/*.ts`) | Pass | exit 0 |
| Backend Jest | Pass | 50 suites, 369 tests passed (`--runInBand --no-cache`) |
| Backend `nest build` | Pass | exit 0 |

One initial frontend Vitest run reported transient failures in
`src/pages/safety/report-queue.test.tsx`; an immediate rerun and the final run
both passed all 291 tests. Backend Jest was also rerun with `--no-cache` after
adding the reset tests. No failures remain in the final runs.

### 3. Live Resend delivery — blocked

Not tested. This checkout has no `.env` or `backend/.env`, `RESEND_API_KEY`
is unset, no live `EMAIL_FROM` is configured, and no loopback staging
environment is running. Real provider delivery remains **UNVERIFIED** in
`docs/EMAIL_DELIVERY.md`; no credentials were created, read, or committed.

### 4. Disposable Postgres/RustFS restore rehearsal — blocked

Not executed. Docker daemon is unavailable (`docker info` exits 1) and
`/Volumes` contains only `Claude` and `Macintosh HD`; the T7 Shield QA backup
package and staging containers are not mounted/running in this environment.
Do not treat the 19 Oct prepared restore procedure as a rehearsal.

### 5. Scoped synthetic-account fixture reset — implemented

Added `backend/src/ops/pilot-reset.ts` with `pnpm prisma:reset-pilot`
(`tsx src/ops/pilot-reset.ts` from `backend/`):

- Scope is fixed to emails matching
  `pilot.*@neighborly.test` or `pilot.*@example.com`; seed, audit, smoke,
  docker-gate, real and lookalike addresses are rejected. There is no
  command-line wildcard or prefix override.
- Default mode is a dry-run that lists matching accounts and row counts;
  `--execute` performs all deletes in one transaction.
- Deletes pilot accounts and derived marketplace, borrowing, transaction,
  messaging, moderation, mission, vertical, and account-state rows in foreign
  key-safe order. Non-pilot giveaways merely claimed by a pilot account are
  released rather than deleted.
- `backend/src/ops/pilot-reset.spec.ts` covers the scope guard (3 tests
  passing inside the 369-test backend suite).
- Usage and limits are documented in `docs/QA_PILOT_RESET.md`.

A live dry-run or `--execute` against PostgreSQL has **not** been run because
no database/Docker daemon is available here. RustFS/S3 objects are not
deleted by the reset. Run the dry-run first and take a backup before
`--execute` when a database is available.

### 6. Browser journey, manual accessibility review, and beta reassessment

The two-user marketplace browser journey, manual accessibility review, live
Resend verification, and disposable restore rehearsal remain **not run** in
this environment: no staging containers, Docker daemon, T7 backup mount, or
email provider credentials are available. Per project reporting rules they
are not claimed as passed.

## Readiness assessment

- **Local code health:** GREEN — frontend/backend type-check, lint, unit
  suites, and builds pass.
- **Production activation:** CONDITIONAL — requires a real Resend key/from,
  staging deployment with `0016_email_outbox_delivery`, live delivery
  verification, and a real backup/restore rehearsal.
- **Supervised real-user beta:** HOLD until the blocked staging/browser,
  accessibility, restore, and live-email checks are executed and recorded.
