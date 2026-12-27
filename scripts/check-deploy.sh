#!/usr/bin/env bash
# Post-deploy checks for any Neighborly deployment: local smoke, staging or
# production. Read-only: it sends GET requests and one refused sign-up, and
# changes nothing.
#
#   scripts/check-deploy.sh --api https://staging.example.com/api/v1 --web https://staging.example.com
#   scripts/check-deploy.sh --api ... --web ... --expect-signup invite
#
# Exits non-zero on the first failure, naming it.
set -euo pipefail

api="" web="" expect_signup=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --api) api="${2%/}"; shift 2 ;;
    --web) web="${2%/}"; shift 2 ;;
    --expect-signup) expect_signup="$2"; shift 2 ;;
    -h|--help) sed -n '2,10p' "$0"; exit 0 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ -n "$api" && -n "$web" ]] || { echo "usage: $0 --api URL --web URL [--expect-signup open|invite]" >&2; exit 2; }

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "ok: $*"; }
status_of() { curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$@"; }
body_of() { curl -fsS --max-time 15 "$@"; }

[[ "$(status_of "$api/health")" == 200 ]] || fail "$api/health is not 200"
ready="$(body_of "$api/ready")" || fail "$api/ready is not 200"
[[ "$ready" == *'"postgres":"up"'* && "$ready" == *'"redis":"up"'* ]] || fail "not ready: $ready"
pass 'the API is up and reaches PostgreSQL and Redis'

config="$(body_of "$api/auth/signup-config")" || fail 'the sign-up settings are not served'
[[ "$config" == *'"signupMode":"open"'* || "$config" == *'"signupMode":"invite"'* ]] || fail "unexpected sign-up settings: $config"
if [[ -n "$expect_signup" ]]; then
  [[ "$config" == *"\"signupMode\":\"$expect_signup\""* ]] || fail "sign-up is not $expect_signup: $config"
fi
pass "sign-up settings: $config"

# A sign-up with nothing in it is refused, and says why, without creating anything.
code="$(status_of -H 'Content-Type: application/json' -d '{}' "$api/auth/register")"
[[ "$code" == 400 ]] || fail "an empty sign-up returned $code, expected 400"
pass 'input validation is on'

headers="$(curl -fsS -D - -o /dev/null --max-time 15 "$web/")" || fail "$web/ is not served"
for header in X-Content-Type-Options X-Frame-Options Referrer-Policy; do
  grep -qi "^$header:" <<<"$headers" || fail "$web/ is missing $header"
done
pass 'the web app is served with its security headers'

for path in /terms /privacy /requests /no-such-page; do
  [[ "$(status_of "$web$path")" == 200 ]] || fail "$web$path does not load the app"
done
[[ "$(status_of "$web/assets/missing.js")" == 404 ]] || fail 'a missing asset did not return 404'
pass 'app addresses load and a missing asset is a 404'

echo 'Post-deploy checks passed.'
