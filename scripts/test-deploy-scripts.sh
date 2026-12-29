#!/usr/bin/env bash
# Checks the deploy scripts without a host: the dry run lists the steps in a
# safe order, production needs an explicit flag, and bad input is refused.
set -euo pipefail
cd "$(dirname "$0")/.."

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "ok: $*"; }

for script in scripts/deploy-host.sh scripts/check-deploy.sh; do bash -n "$script"; done
pass 'the deploy scripts parse'

plan="$(bash scripts/deploy-host.sh staging --host deploy@203.0.113.10 --dry-run)"
order=(Record 'Back up' 'Check out' Build 'Apply database migrations' 'Start the new version' 'post-deploy checks')
last=0
for step in "${order[@]}"; do
  line="$(grep -n "==> .*$step" <<<"$plan" | head -1 | cut -d: -f1)"
  [[ -n "$line" ]] || fail "the plan has no step matching '$step'"
  (( line > last )) || fail "'$step' comes too early in the plan"
  last=$line
done
grep -q -- '-p neighborly-staging --env-file .env.staging' <<<"$plan" || fail 'staging does not use its own project and env file'
pass 'a deploy records the version, backs up, then migrates, starts and checks'

rollback="$(bash scripts/deploy-host.sh staging --host deploy@203.0.113.10 --dry-run --rollback)"
grep -q 'run --rm migrate' <<<"$rollback" && fail 'a rollback runs migrations'
grep -q '.deploy/staging/previous' <<<"$rollback" || fail 'a rollback does not use the recorded version'
pass 'a rollback returns to the recorded version without migrating'

if bash scripts/deploy-host.sh production --host deploy@203.0.113.20 --ref v1.0.0 >/dev/null 2>&1; then
  fail 'production deployed without --confirm-production'
fi
pass 'production needs --confirm-production'

for bad in "--ref main;rm" "--dir relative/path" "--ref \$(id)"; do
  # shellcheck disable=SC2086
  if bash scripts/deploy-host.sh staging --host h --dry-run $bad >/dev/null 2>&1; then fail "accepted $bad"; fi
done
bash scripts/deploy-host.sh nowhere --host h --dry-run >/dev/null 2>&1 && fail 'accepted an unknown environment'
pass 'unsafe arguments and unknown environments are refused'

bash scripts/check-deploy.sh >/dev/null 2>&1 && fail 'check-deploy ran with no addresses'
pass 'check-deploy needs both addresses'
echo 'Deploy script checks passed.'
