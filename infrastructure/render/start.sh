#!/bin/sh
# Prepares the database, then runs the API, worker, website and proxy. If one stops, all stop, so
# the host restarts the container instead of leaving it half working.
set -eu

export PORT="${PORT:-10000}"
export WEB_ORIGIN="${WEB_ORIGIN:-${RENDER_EXTERNAL_URL:-http://localhost:$PORT}}"
export TRUSTED_PROXY_HOPS=1

NODE_OPTIONS=--max-old-space-size=160 node apps/api-gateway/dist/migrate.js

pids=
stop() {
  trap '' TERM INT
  # shellcheck disable=SC2086
  kill -TERM $pids 2>/dev/null || true
  wait
}
trap 'stop; exit 0' TERM INT

METRICS_PORT=9464 NODE_OPTIONS=--max-old-space-size=144 node apps/api-gateway/dist/main.js &
pids="$pids $!"
METRICS_PORT=9465 NODE_OPTIONS=--max-old-space-size=80 node apps/api-gateway/dist/worker.js &
pids="$pids $!"
PORT=3000 HOSTNAME=127.0.0.1 NODE_OPTIONS=--max-old-space-size=96 node /web/apps/web/server.js &
pids="$pids $!"
caddy run --config infrastructure/render/Caddyfile --adapter caddyfile &
pids="$pids $!"

while :; do
  for pid in $pids; do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "process $pid stopped; stopping the container" >&2
      stop
      exit 1
    fi
  done
  sleep 2 &
  wait $!
done
