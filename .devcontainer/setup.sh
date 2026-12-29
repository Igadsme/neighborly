#!/usr/bin/env bash
# Installs, builds and fills the test copy. Safe to run again after pulling new
# code; follow it with start.sh. Existing test accounts and posts are kept.
set -euo pipefail
source "$(dirname "$0")/env.sh"

node -e 'process.exit(process.versions.node.split(".")[0] >= 22 ? 0 : 1)' || {
  echo "This needs Node 22 or newer, and found $(node -v)." >&2
  exit 1
}
[ "$(pnpm --version 2> /dev/null)" = 10.34.3 ] || npm install -g pnpm@10.34.3

services &
services_pid=$!
pnpm install --frozen-lockfile
(cd backend && pnpm install --frozen-lockfile)
wait "$services_pid"

node scripts/e2e-bucket.cjs
(cd backend && pnpm exec prisma generate && pnpm exec prisma migrate deploy && pnpm prisma:seed && pnpm build)
# env.sh sets development for the API. The web app has to be the production build,
# or React runs every effect twice and email links look already used.
NODE_ENV=production pnpm build
