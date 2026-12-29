# Settings for the browser test copy. Sourced by setup.sh and start.sh.
# Every value is for this throwaway copy only.
cd "$(dirname "${BASH_SOURCE[0]}")/.."
run_dir=/tmp/neighborly
mkdir -p "$run_dir"

# In Codespaces each port has its own https address. Elsewhere it is localhost.
address() {
  if [ -n "${CODESPACE_NAME:-}" ]; then
    echo "https://$CODESPACE_NAME-$1.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
  else
    echo "http://localhost:$1"
  fi
}

# Kept in a gitignored file so a restart does not sign everyone out.
secret_file=.devcontainer/.env.secret
[ -s "$secret_file" ] || (umask 077 && node -p 'crypto.randomBytes(48).toString("hex")' > "$secret_file")

export NODE_ENV=development
export DATABASE_URL=postgresql://neighborly:neighborly@127.0.0.1:5432/neighborly
export REDIS_URL=redis://127.0.0.1:6379
JWT_SECRET=$(cat "$secret_file"); export JWT_SECRET
PUBLIC_WEB_ORIGIN=$(address 8443); export PUBLIC_WEB_ORIGIN
# Both web addresses, plus localhost because the Codespaces proxy can pass
# requests on with a localhost origin.
CORS_ORIGIN="$PUBLIC_WEB_ORIGIN,$(address 8444),http://localhost:8443,http://localhost:8444,https://localhost:8443,https://localhost:8444"
export CORS_ORIGIN
# Everybody here comes from one address, so the sign-up limits would block a tester.
export RATE_LIMIT_AUTH_REGISTER=100 RATE_LIMIT_AUTH_LOGIN=200 RATE_LIMIT_AUTH_VERIFY=100
export RATE_LIMIT_AUTH_RESEND=50 RATE_LIMIT_AUTH_FORGOT_PASSWORD=50 RATE_LIMIT_AUTH_RESET_PASSWORD=50
export S3_ENDPOINT=http://127.0.0.1:9000 S3_BUCKET=neighborly-test
export S3_ACCESS_KEY=neighborly-test S3_SECRET_KEY=neighborly-test-only
export EMAIL_PROVIDER=smtp SMTP_URL=smtp://127.0.0.1:1025 EMAIL_FROM="Neighborly test <test@neighborly.invalid>"
# The web app calls the API on whichever address it was opened from.
export VITE_API_URL=/api/v1
# Vite refuses unknown host names unless they are listed.
export __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=".${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"

services() {
  # Docker can still be starting when a codespace has just woken up.
  for _ in $(seq 60); do docker info > /dev/null 2>&1 && break; sleep 1; done
  docker compose -f docker-compose.yml -f .devcontainer/compose.yml up -d --wait postgres redis photos mail
}

stop_app() {
  for file in "$run_dir"/*.pid; do
    [ -e "$file" ] || continue
    # Each process was started with setsid, so its id is also its group's id.
    kill -- "-$(cat "$file")" 2> /dev/null || true
    rm -f "$file"
  done
}
