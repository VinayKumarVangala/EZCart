#!/bin/sh
# Runs the Render image with the free plan's limits against the Compose backing services.
#   sh tests/deployment/render-smoke.sh <image>      needs "npm run setup" and the backing services
set -eu
image=$1
cpus=${CPUS:-0.1}
origin=https://ezcart.example
. ./.env
export DEMO_PASSWORD
db=render_smoke
docker compose exec -T postgres psql -q -U ezcart -d postgres -c "DROP DATABASE IF EXISTS $db WITH (FORCE)" -c "CREATE DATABASE $db"
cleanup() { docker rm -f ezcart-render >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup
docker run -d --name ezcart-render --network ezcart_default -p 127.0.0.1:10000:10000 \
  --memory 512m --memory-swap 512m --cpus "$cpus" \
  -e RENDER_EXTERNAL_URL=$origin -e SEED_DEMO_DATA=true -e DEMO_PASSWORD -e DB_POOL_MAX=8 -e DEV_PANEL_ENABLED=false \
  -e MESSAGING_NAMESPACE=render-smoke -e PSEUDONYM_SECRET="$PSEUDONYM_SECRET" \
  -e DATABASE_URL="postgres://ezcart:$POSTGRES_PASSWORD@postgres:5432/$db" -e REDIS_URL=redis://redis:6379/7 \
  -e RABBITMQ_URL="amqp://ezcart:$RABBITMQ_PASSWORD@rabbitmq:5672" "$image" >/dev/null

if ! node tests/deployment/render-smoke.mjs http://127.0.0.1:10000 $origin; then
  docker logs --tail 80 ezcart-render
  docker inspect -f 'state: {{json .State}}' ezcart-render
  exit 1
fi
docker stats --no-stream --format 'memory: {{.MemUsage}}, processor: {{.CPUPerc}}' ezcart-render

begin=$(date +%s)
docker stop -t 30 ezcart-render >/dev/null
echo "stopped in $(($(date +%s) - begin)) s with exit code $(docker inspect -f '{{.State.ExitCode}}' ezcart-render)"
[ "$(docker inspect -f '{{.State.ExitCode}}' ezcart-render)" = 0 ]

begin=$(date +%s)
docker start ezcart-render >/dev/null
until curl -sf -o /dev/null http://127.0.0.1:10000/healthz && curl -sf -o /dev/null http://127.0.0.1:10000/; do
  [ $(($(date +%s) - begin)) -lt 300 ] || { docker logs --tail 80 ezcart-render; exit 1; }
  sleep 1
done
echo "started again in $(($(date +%s) - begin)) s"
[ "$(docker logs ezcart-render 2>&1 | grep -c '^Seeded')" = 1 ] || { echo 'expected exactly one seeding'; exit 1; }
