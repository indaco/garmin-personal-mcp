#!/usr/bin/env bash
# Scans a Docker image in a file for known flaws, once for each processor. It shows all of them, and fails
# for a High or Critical one that has a fix. ci.yml and release.yml run it.
# usage: scan.sh <oci-archive|docker-archive> <file> <amd64|arm64>...
set -euo pipefail
# no tool updates this version: do it by hand. Each run downloads the newest list of flaws
grype=anchore/grype:v0.122.1@sha256:661583704a253c0448ed63998b5ea2cd9d5a76ee71eedc4aed439b8ce3e93a1c
format="$1" file="$(realpath "$2")"
shift 2
scan() {
  docker run --rm -v "$file:/image.tar:ro" -v grype-db:/db -e GRYPE_DB_CACHE_DIR=/db \
    "$grype" "$format:/image.tar" -q "$@"
}
failed=
for arch in "${@:?}"; do
  echo "All known flaws, $arch:"
  scan --platform "linux/$arch"
  echo "High or Critical, with a fix, $arch:"
  scan --platform "linux/$arch" --only-fixed --fail-on high || failed="$failed $arch"
done
if [ -n "$failed" ]; then
  echo "::error::a flaw of the image has a fix, or the scan failed:$failed"
  exit 1
fi
