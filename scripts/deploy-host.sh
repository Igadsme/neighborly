#!/usr/bin/env bash
# Deploy Neighborly to a Linux host with Docker, for staging or production.
# Host-neutral: any VM you can reach over SSH works. Nothing in this
# repository runs it, and no host has been chosen yet.
#
#   scripts/deploy-host.sh staging    --host deploy@203.0.113.10 [--ref main] [--dry-run]
#   scripts/deploy-host.sh production --host deploy@203.0.113.20 --ref v1.0.0 --confirm-production
#   scripts/deploy-host.sh staging    --host deploy@203.0.113.10 --rollback
#
# What it expects on the host (see docs/DEPLOY_HOST.md):
#   - a clone of this repository at --dir (default /srv/neighborly)
#   - the filled-in env file at <dir>/.env.<environment>, which never leaves
#     the host. This script does not copy secrets anywhere.
#   - a TLS edge (deploy/production/Caddyfile) in front of the two loopback ports
#
# Order: record the running version, back up the database, check out the
# new version, build, migrate, start and wait for health, then run the
# read-only checks in scripts/check-deploy.sh against the public address.
# --rollback goes back to the recorded version without migrating.
set -euo pipefail

usage() { sed -n '2,20p' "$0"; exit 2; }

environment="${1:-}"
[[ "$environment" == staging || "$environment" == production ]] || usage
shift
host="" dir="/srv/neighborly" ref="main" dry_run=0 rollback=0 confirmed=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --host) host="$2"; shift 2 ;;
    --dir) dir="$2"; shift 2 ;;
    --ref) ref="$2"; shift 2 ;;
    --dry-run) dry_run=1; shift ;;
    --rollback) rollback=1; shift ;;
    --confirm-production) confirmed=1; shift ;;
    *) usage ;;
  esac
done
[[ -n "$host" ]] || usage
[[ "$ref" =~ ^[A-Za-z0-9._/-]+$ ]] || { echo "unsafe --ref: $ref" >&2; exit 2; }
[[ "$dir" =~ ^/[A-Za-z0-9._/-]+$ ]] || { echo "unsafe --dir: $dir" >&2; exit 2; }
if [[ "$environment" == production && $confirmed -eq 0 && $dry_run -eq 0 ]]; then
  echo "Refusing to deploy production without --confirm-production." >&2
  exit 2
fi

env_file=".env.$environment"
# One Compose project per environment, so staging and production can share a host.
compose="docker compose -p neighborly-$environment --env-file $env_file -f compose.production.yml"
state=".deploy/$environment"

run() {
  local description="$1" command="$2"
  echo "==> $description"
  if [[ $dry_run -eq 1 ]]; then
    printf '    ssh %s: %s\n' "$host" "$command"
  else
    ssh -o BatchMode=yes "$host" "set -euo pipefail; cd '$dir'; $command"
  fi
}

run 'Check the host has Docker, the repository and the env file' \
  "docker compose version >/dev/null && git rev-parse --git-dir >/dev/null && test -f $env_file"

if [[ $rollback -eq 1 ]]; then
  run 'Find the version that ran before the last deploy' "test -s $state/previous && cat $state/previous"
  run 'Check that version out' 'git checkout --detach "$(cat '"$state"'/previous)"'
  run 'Build and start it, without migrating' "$compose build && $compose up -d --wait"
  echo 'Rolled back. Migrations are forward-only: if the newer version changed the schema in a way'
  echo 'the older one cannot read, restore the backup taken before that deploy (docs/DEPLOY_HOST.md).'
else
  run 'Record the running version' "mkdir -p $state && git rev-parse HEAD > $state/previous"
  # DATABASE_URL may carry Prisma's ?schema= option, which pg_dump does not take.
  run 'Back up the database before anything changes' \
    "mkdir -p backups && stamp=\$(date -u +%Y%m%dT%H%M%SZ) && docker run --rm --network host --env-file $env_file postgres:16-alpine sh -c 'pg_dump \"\${DATABASE_URL%%\\?*}\" -Fc' > backups/$environment-\$stamp.dump && test -s backups/$environment-\$stamp.dump && echo backups/$environment-\$stamp.dump"
  run "Check out $ref" "git fetch --tags origin && git checkout --detach '$ref' && git rev-parse HEAD > $state/current"
  run 'Build the images' "$compose --profile migrate build"
  run 'Apply database migrations' "$compose run --rm migrate"
  run 'Start the new version and wait until it is healthy' "$compose up -d --wait backend frontend"
fi

if [[ $dry_run -eq 1 ]]; then
  echo '==> Run the post-deploy checks'
  echo "    scripts/check-deploy.sh --api <VITE_API_URL from $env_file> --web <PUBLIC_WEB_ORIGIN from $env_file>"
  exit 0
fi
web="$(ssh -o BatchMode=yes "$host" "cd '$dir' && sed -n 's/^PUBLIC_WEB_ORIGIN=//p' $env_file | tail -1")"
api="$(ssh -o BatchMode=yes "$host" "cd '$dir' && sed -n 's/^VITE_API_URL=//p' $env_file | tail -1")"
expect=""
[[ "$environment" == production ]] && expect="--expect-signup invite"
"$(dirname "$0")/check-deploy.sh" --api "$api" --web "$web" $expect
