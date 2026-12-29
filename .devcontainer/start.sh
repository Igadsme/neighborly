#!/usr/bin/env bash
# Starts the app. Codespaces runs this every time the codespace wakes up.
set -euo pipefail
source "$(dirname "$0")/env.sh"

run() { # name, folder, port, command...
  local name=$1 folder=$2 port=$3
  shift 3
  (cd "$folder" && PORT=$port exec setsid nohup "$@" > "$run_dir/$name.log" 2>&1 < /dev/null) &
  echo $! > "$run_dir/$name.pid"
}

stop_app
services
run api backend 3001 node dist/main.js
# The same app at two addresses. Browsers keep separate sign-ins for each, so
# one person can be two neighbors side by side.
run web . 8443 node_modules/.bin/vite preview
run web-second . 8444 node_modules/.bin/vite preview

for port in 8443 8444; do
  for attempt in $(seq 60); do
    curl -fsS -o /dev/null "http://localhost:$port/api/v1/ready" 2> /dev/null && break
    if [ "$attempt" = 60 ]; then
      echo "The app did not start. The end of each log:" >&2
      tail -n 30 "$run_dir"/*.log >&2
      exit 1
    fi
    sleep 1
  done
done

cat <<TEXT

Neighborly is running.
  App:              $(address 8443)
  Second neighbor:  $(address 8444)
  Email inbox:      $(address 8025)
TEXT
