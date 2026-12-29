#!/usr/bin/env bash
# Builds and starts compose.production.yml with production settings, against
# throwaway PostgreSQL and Redis containers, and checks what it serves.
#
# Safe to run locally: it uses its own Compose project and ports, generates its
# own secrets, sends no email, and removes only what it created.
set -Eeuo pipefail
cd "$(dirname "$0")/.."

project="neighborly-prod-smoke-${GITHUB_RUN_ID:-$$}"
web_port="${SMOKE_WEB_PORT:-18080}"
api_port="${SMOKE_API_PORT:-13000}"
origin="https://neighborly-smoke.example"
work="$(mktemp -d)"
env_file="$work/production.env"
compose=(docker compose -p "$project" --env-file "$env_file" -f compose.production.yml -f deploy/production/compose.smoke.yml)

cleanup() {
  status=$?
  if [[ $status -ne 0 ]]; then
    "${compose[@]}" ps --all >&2 || true
    "${compose[@]}" logs --no-color --tail 80 backend frontend >&2 || true
  fi
  "${compose[@]}" --profile migrate down --volumes --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$work"
  exit "$status"
}
trap cleanup EXIT

fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "ok: $*"; }
sql() { "${compose[@]}" exec -T smoke-postgres psql -h 127.0.0.1 -U smoke -d neighborly -Atc "$1"; }
status_of() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

# Values already in the shell would win over the env file.
for name in $(sed -n 's/^#\{0,1\} \{0,1\}\([A-Z][A-Z0-9_]*\)=.*/\1/p' env.production.example); do unset "$name"; done

if docker compose --env-file env.production.example -f compose.production.yml config >/dev/null 2>&1; then
  fail 'the unedited env.production.example was accepted'
fi
pass 'the unedited template is refused'

# Start from the template an operator fills in, so a variable that is missing
# from it, or that Compose does not pass on, fails here.
db_password="$(openssl rand -hex 16)"
declare -A values=(
  [DATABASE_URL]="postgresql://smoke:$db_password@smoke-postgres:5432/neighborly"
  [REDIS_URL]="redis://smoke-redis:6379"
  [TRUST_PROXY]="1"
  [JWT_SECRET]="$(openssl rand -hex 32)"
  [CORS_ORIGIN]="$origin"
  [PUBLIC_WEB_ORIGIN]="$origin"
  [VITE_API_URL]="$origin/api/v1"
  [RESEND_API_KEY]="re_smoke_$(openssl rand -hex 12)"
  [EMAIL_FROM]="no-reply@neighborly-smoke.example"
)
while IFS= read -r line; do
  name="${line%%=*}"
  if [[ "$line" == [A-Z]*=* && -n "${values[$name]:-}" ]]; then
    echo "$name=${values[$name]}"
    unset "values[$name]"
  else
    echo "$line"
  fi
done < env.production.example > "$env_file"
[[ ${#values[@]} -eq 0 ]] || fail "env.production.example does not mention: ${!values[*]}"
# The hour-long poll means the worker never calls the email provider here.
cat >> "$env_file" <<EOF
EMAIL_OUTBOX_POLL_MS=3600000
SMOKE_DB_PASSWORD=$db_password
FRONTEND_PORT=$web_port
BACKEND_PORT=$api_port
EOF

"${compose[@]}" --profile migrate build
"${compose[@]}" up -d --wait smoke-postgres smoke-redis
"${compose[@]}" run --rm migrate
[[ "$(sql 'SELECT count(*) > 0 FROM "Category"')" == t ]] || fail 'categories were not created'
[[ "$(sql 'SELECT count(*) FROM "User"')" == 0 ]] || fail 'the migrate step created users'
pass 'migrations and categories are in place, with no demo accounts'

"${compose[@]}" up -d --wait backend frontend
pass 'the API and web containers started and are healthy'

api="http://127.0.0.1:$api_port/api/v1"
web="http://127.0.0.1:$web_port"
ready="$(curl -fsS "$api/ready")"
[[ "$ready" == *'"postgres":"up"'* && "$ready" == *'"redis":"up"'* ]] || fail "not ready: $ready"
pass 'PostgreSQL and Redis are reachable from the API'

[[ "$("${compose[@]}" exec -T backend id -u)" != 0 ]] || fail 'the API runs as root'
[[ "$(status_of "http://127.0.0.1:$api_port/docs")" == 404 ]] || fail 'Swagger is exposed'
pass 'the API is not root and does not expose Swagger'

[[ "$(status_of "$web/")" == 200 && "$(status_of "$web/requests")" == 200 ]] || fail 'the web app is not served'
[[ "$(status_of "$web/assets/missing.js")" == 404 ]] || fail 'a missing asset did not return 404'
"${compose[@]}" exec -T frontend grep -rqF "$origin/api/v1" /usr/share/nginx/html/assets \
  || fail 'the web bundle does not call the configured API'
pass 'the web app is served and points at the configured API'

signup='{"email":"smoke@neighborly-smoke.example","password":"Smoke-test-passphrase-1","firstName":"Smoke","lastName":"Test"'
code="$(curl -s -o "$work/register.json" -w '%{http_code}' -H 'Content-Type: application/json' -H "Origin: $origin" \
  -d "$signup}" "$api/auth/register")"
[[ "$code" == 403 ]] || fail "sign-up without an invite code returned $code, expected 403"
pass 'the template starts invite-only and refuses sign-up without a code'

# A staff member would make this code at /staff/invites. Only its digest is stored.
invite_digest="$(printf 'neighborly-invite:SMKESMKESMKE' | sha256sum | cut -d' ' -f1)"
sql "INSERT INTO \"BetaInvite\" (id, \"codeHash\", label, \"maxUses\") VALUES (gen_random_uuid(), '$invite_digest', 'Smoke', 1)" >/dev/null
code="$(curl -s -o "$work/register.json" -w '%{http_code}' -H 'Content-Type: application/json' -H "Origin: $origin" \
  -d "$signup,\"inviteCode\":\"nb-smke-smke-smke\"}" "$api/auth/register")"
[[ "$code" == 201 ]] || fail "registration returned $code: $(cat "$work/register.json")"
body="$(sql 'SELECT body FROM "EmailOutbox" LIMIT 1')"
[[ "$body" == *"$origin/"* ]] || fail 'the verification link does not use PUBLIC_WEB_ORIGIN'
[[ "$body" != *localhost* ]] || fail 'the verification link points at localhost'
[[ "$(sql 'SELECT uses FROM "BetaInvite"')" == 1 ]] || fail 'the invite code was not spent'
pass 'sign-up with an invite works and the emailed link uses the public origin'

bash scripts/check-deploy.sh --api "$api" --web "$web"
pass 'the post-deploy checks pass against this deployment'

"${compose[@]}" stop backend
exit_code="$(docker inspect -f '{{.State.ExitCode}}' "$("${compose[@]}" ps --all -q backend)")"
[[ "$exit_code" != 137 ]] || fail 'the API ignored SIGTERM and was killed'
pass "the API shut down on SIGTERM (exit $exit_code)"

echo 'Production Compose smoke test passed.'
