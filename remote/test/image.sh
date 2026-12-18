#!/usr/bin/env bash
# Checks the image garmin-personal-mcp-remote with the limits of compose.yaml and an empty key: it calls no
# Garmin. ci.yml and release.yml run it. It deletes its volume at the end, so do not run it next to a server
# that you use: give another COMPOSE_PROJECT_NAME.
set -euo pipefail
cd "$(dirname "$0")/.."
export GARMIN_REMOTE_URL=https://image.test GARMIN_API_KEY_FILE=/dev/null
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-garmin-image-test}"
address="localhost:${PORT:-8788}"
fail() { echo "FAIL  $*"; docker compose logs; exit 1; }
trap 'docker compose down -v >/dev/null 2>&1' EXIT

docker compose run --rm garmin setup >/dev/null || fail "setup"
docker compose up -d --no-build
for _ in $(seq 30); do [ "$(curl -fs "$address/health")" = ok ] && break; sleep 1; done
[ "$(curl -fs "$address/health")" = ok ] || fail "the server does not answer"
status=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Host: image.test' "$address/mcp")
[ "$status" = 401 ] || fail "a call without a token got $status"
docker compose exec -T garmin node dist/main.js allow 0123abcd | grep -q '10 minutes' || fail "allow"
docker compose exec -T garmin node dist/main.js clients | grep -q 'No app has access' || fail "clients"
if docker compose exec -T garmin sh -c id >/dev/null 2>&1; then fail "the image has a shell"; fi
user=$(docker compose exec -T garmin node -p 'process.getuid()')
[ "$user" = 1000 ] || fail "the server runs as user $user"
echo "PASS  the image starts, refuses a call without a token, and has no shell"
