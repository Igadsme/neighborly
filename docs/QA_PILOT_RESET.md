# Scoped pilot data reset

`backend/src/ops/pilot-reset.ts` (run as `pnpm prisma:reset-pilot` from
`backend/`) removes only synthetic pilot accounts and the rows derived from
them. It exists so repeated supervised sessions can start clean without
truncating shared staging tables or touching seed, audit, smoke, or real
accounts.

## Scope

An account is in scope only when its email matches the reserved namespace:

```
^pilot\.[a-z0-9][a-z0-9._-]{0,63}@(?:neighborly\.test|example\.com)$
```

Examples in scope: `pilot.a01@neighborly.test`, `pilot.demo-two@example.com`.

Out of scope by construction: `seed.*@example.com`, `audit.*`,
`docker-gate-*@example.com`, `security-*@neighborly.test`, real addresses, and
lookalikes such as `pilot@example.com` or `pilot.a@sub.example.com`. There is
no prefix or wildcard flag to widen the scope from the command line.

## Usage

Take a fresh backup first (`scripts/backup-postgres.sh` or
`scripts/staging-backup.sh`). Run from `backend/` with `DATABASE_URL` pointing
at the target environment:

```bash
cd backend
pnpm prisma:reset-pilot            # dry-run: prints matching accounts and row counts
pnpm prisma:reset-pilot --execute  # delete in one transaction
```

The dry-run is the default and performs no writes. `--execute` is the only
accepted argument; any other argument exits with code 2.

## What the reset removes

In one database transaction, using the matched pilot user ids:

- The pilot `User` rows and their account state, sessions, tokens, profiles,
  preferences, privacy settings, badges, staff roles, blocks, reports they
  filed, and trust records about them.
- Listings, requests, offers, transactions, reviews, conversations, messages,
  notifications, saved-search alerts, and outbox rows tied to those accounts.
- Borrow requests, reservations, handoffs, condition reports, extensions,
  disputes, and evidence tied to those accounts or their listings.
- Housing, jobs, services, community posts/events/comments/reactions/RSVPs,
  lost-and-found items, giveaways, and missions organized by pilot accounts,
  plus pilot participation in non-pilot missions.
- Reports and moderation actions targeting pilot content or authored by pilot
  accounts. A non-pilot giveaway claimed by a pilot account is **released**
  (`claimed=false`, `claimedById=null`), not deleted.

Non-pilot accounts and their owned rows are never selected for deletion.

## Limits

- **Object storage is not touched.** Uploaded listing/service/community images
  and dispute evidence objects remain in RustFS/S3; only their database rows
  are removed. Delete orphaned objects separately if required.
- **Redis counters are not reset** because rate limits are not source data.
- The script rewrites only data; it does not run migrations, seed categories,
  or restart the API. Restart or let pooled connections settle as usual.
- Use `pilot.*` addresses when creating accounts for supervised sessions. Rows
  created by other scripts (for example `audit.new.*` or `docker-gate-*`) are
  intentionally outside this reset's scope.

## Verification status

- Scope guard unit tests: `backend/src/ops/pilot-reset.spec.ts` (Jest).
- TypeScript and backend unit suite are run locally; a live dry-run/execute
  against PostgreSQL has not been executed in this checkout yet because
  Docker/staging was unavailable. Run the dry-run first when a database is
  available and inspect the matched account list and counts before using
  `--execute`.
