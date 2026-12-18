#!/usr/bin/env bash
# Checks the image garmin-personal-mcp-remote with the limits of compose.yaml and an empty key: it calls no
# Garmin. ci.yml and release.yml run it. It deletes its volume at the end, so do not run it next to a server
# that you use: give another COMPOSE_PROJECT_NAME.
set -euo pipefail
cd "$(dirname "$0")/.."
export GARMIN_REMOTE_URL=https://image.test GARMIN_API_KEY_FILE=/dev/null
# the image of this build, not the published one
export GARMIN_REMOTE_IMAGE=garmin-personal-mcp-remote
export COMPOSE_PROJECT_NAME="${COMPOSE_PROJECT_NAME:-garmin-image-test}"
address="localhost:${PORT:-8788}"
fail() { echo "FAIL  $*"; docker compose logs; exit 1; }
trap 'docker compose down -v >/dev/null 2>&1' EXIT

docker compose run --rm garmin setup >/dev/null || fail "setup"
docker compose up -d --no-build --wait --wait-timeout 90 || fail "the server is not healthy"
[ "$(curl -fs "$address/health")" = ok ] || fail "the server does not answer"
status=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Host: image.test' "$address/mcp")
[ "$status" = 401 ] || fail "a call without a token got $status"
docker compose exec -T garmin remote allow 0123abcd | grep -q '10 minutes' || fail "allow"
docker compose exec -T garmin remote clients | grep -q 'No app has access' || fail "clients"
# the copy of guide/docker.md: the server must start with the files that come back
docker compose stop >/dev/null 2>&1
copy="$(mktemp)"
docker run --rm --volumes-from "$(docker compose ps -aq garmin)" busybox:1@sha256:850f8d5ddea5167d5818f023fbbf809d9dcffc9d3c844e597e26b27b401ab7d5 tar -cz -C /state . >"$copy" || fail "copy"
docker compose down -v >/dev/null 2>&1
docker compose create --no-build >/dev/null 2>&1 || fail "create"
docker run --rm -i --volumes-from "$(docker compose ps -aq garmin)" busybox:1@sha256:850f8d5ddea5167d5818f023fbbf809d9dcffc9d3c844e597e26b27b401ab7d5 tar -xz -C /state <"$copy" || fail "restore"
rm "$copy"
docker compose up -d --no-build --wait --wait-timeout 90 || fail "the server does not start with the copy"
if docker compose exec -T garmin sh -c id >/dev/null 2>&1; then fail "the image has a shell"; fi
user=$(docker compose exec -T garmin node -p 'process.getuid()')
[ "$user" = 1000 ] || fail "the server runs as user $user"
echo "PASS  the image starts, refuses a call without a token, and has no shell"
