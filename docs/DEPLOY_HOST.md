# Deploying to a host (staging or production)

**Nothing has been deployed.** No host, domain, email provider or photo store
has been chosen, and no account has been opened. This page is the setup that
waits for those choices. It works on any Linux machine with Docker that you
can reach over SSH; it does not assume a cloud provider.

## What you need first (owner decisions)

| Decision | Where it goes |
| --- | --- |
| A host for staging and one for production (separate machines are simplest) | `--host` on `scripts/deploy-host.sh` |
| A domain and its DNS records for the web and API addresses | `PUBLIC_WEB_ORIGIN`, `VITE_API_URL`, `CORS_ORIGIN`, the Caddyfile |
| A managed Postgres 16 with PostGIS, and a Redis | `DATABASE_URL`, `REDIS_URL` |
| An email provider: Resend (API key) or any SMTP service | `RESEND_API_KEY` or `SMTP_URL`, plus `EMAIL_FROM` on a domain you verified with that provider |
| An S3-compatible bucket for photos | `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY` |
| Whether sign-up is open or invite-only | `SIGNUP_MODE` (production defaults to `invite`) |
| The reviewed terms version, once a lawyer has signed off | `LEGAL_TERMS_VERSION` |

## One-time host setup

1. Install Docker Engine with the Compose plugin, and git.
2. Clone this repository to `/srv/neighborly` (or pass `--dir`).
3. Copy `env.production.example` to `/srv/neighborly/.env.production`
   (or `.env.staging` on the staging host) and fill in every `REPLACE_` value.
   The file stays on the host. `deploy-host.sh` never copies secrets, and
   `.gitignore` keeps `.env*` out of git.
4. Put a TLS edge in front of the two loopback ports (frontend `8080`,
   API `3000`). `deploy/production/Caddyfile` is a ready example; Caddy gets
   certificates itself once DNS points at the host.
5. Give the deploy user SSH key access. `deploy-host.sh` uses `BatchMode`, so it
   never prompts for a password.

## Deploying

```bash
# See every step without touching the host
bash scripts/deploy-host.sh staging --host deploy@STAGING_HOST --dry-run

# Staging, from main
bash scripts/deploy-host.sh staging --host deploy@STAGING_HOST

# Production, from a tag, with the explicit flag
bash scripts/deploy-host.sh production --host deploy@PROD_HOST --ref v1.0.0 --confirm-production
```

Each run, in order:

1. Checks Docker, the clone and the env file on the host.
2. Records the running version in `.deploy/<environment>/previous`.
3. Backs up the database with `pg_dump` into `backups/` on the host, and stops if
   the backup is empty.
4. Checks out the requested ref, builds the images and applies migrations with
   the `migrate` service (`prisma migrate deploy`).
5. Starts the new version and waits for the health checks.
6. Runs `scripts/check-deploy.sh` against the public addresses. It only reads:
   `/health`, `/ready` (Postgres and Redis), the sign-up settings, a rejected
   empty sign-up, the web security headers, the legal and unknown pages, and a
   missing asset returning 404. Production expects invite-only sign-up.

`scripts/test-deploy-scripts.sh` checks this order in CI without a host.

## Rolling back

```bash
bash scripts/deploy-host.sh production --host deploy@PROD_HOST --rollback --confirm-production
```

This returns to the recorded version and does **not** run migrations, so it is
safe only when the migrations added since then left the old columns in place.
`0024_launch_prep` only adds a table and columns, so rolling back across it is
fine. Before rolling back across any other migration, read it: if it drops or
renames something, restore the backup taken just before that deploy instead:

```bash
docker run --rm -i --network host --env-file .env.production postgres:16-alpine \
  sh -c 'pg_restore --clean --if-exists -d "${DATABASE_URL%%\?*}"' < backups/production-STAMP.dump
```

Restoring replaces the data, so it is an owner decision every time.
`docs/INCIDENT_ROLLBACK.md` has the wider incident steps.

## Email and photos switch on with keys

- **Email.** With no provider set, mail waits in the `EmailOutbox` table and
  nothing is sent; staging sets `EMAIL_PROVIDER=none` on purpose. Production
  refuses to start without a provider unless you write `EMAIL_PROVIDER=none`.
  Setting `RESEND_API_KEY` (or `SMTP_URL`) with `EMAIL_FROM` starts delivery,
  and held mail goes out then. See `docs/EMAIL_DELIVERY.md`.
- **Photos.** Setting all five `S3_` values turns uploads on; a partial set is
  refused at startup, and with none set the API still runs, reports
  `{ configured: false }` at `/listings/storage-status`, and refuses uploads with
  a clear message. See `docs/STORAGE.md`.
