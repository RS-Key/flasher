#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 RS-Key contributors
set -euo pipefail

image=$1
scratch=$(mktemp -d)
name="rs-key-flasher-smoke-${scratch##*.}"
volume=
container=
importer=
cleanup() {
  if [[ -n "$importer" ]]; then docker rm -f "$importer" >/dev/null || true; fi
  if [[ -n "$container" ]]; then docker rm -f "$container" >/dev/null || true; fi
  if [[ -n "$volume" ]]; then docker volume rm "$volume" >/dev/null || true; fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT

cat migrations/0001_preview_builds.sql tests/fixtures/d1-smoke.sql > "$scratch/dump.sql"
chmod 644 "$scratch/dump.sql"
[[ $(docker image inspect --format '{{.Config.User}}' "$image") == 10001:10001 ]]
volume=$(docker volume create "$name")
data="type=volume,source=$volume,target=/data"
importer=$(docker create --name "$name-import" --mount "$data" "$image" import /tmp/dump.sql /data/flasher.sqlite)
docker cp "$scratch/dump.sql" "$importer:/tmp/dump.sql"
docker start -a "$importer"
container=$(docker run -d --name "$name" --mount "$data" -p 127.0.0.1::8080 \
  -e PUBLIC_URL=http://localhost:8080 -e READ_ONLY=1 "$image")

address=$(docker port "$container" 8080/tcp)
curl -fsS --retry 10 --retry-delay 1 --retry-all-errors "http://$address/healthz" ||
  { docker logs "$container"; exit 1; }
curl -fsS -H 'Host: localhost:8080' "http://$address/" -o "$scratch/page.html"
grep -q '</html>' "$scratch/page.html"
curl -fsS -H 'Host: localhost:8080' "http://$address/api/previews/1%3A1" -o "$scratch/preview.json"
node -e 'if (require(process.argv[1]).id !== "1:1") process.exit(1)' "$scratch/preview.json"
docker stop --time 10 "$container" >/dev/null
[[ $(docker inspect --format '{{.State.ExitCode}}' "$container") == 0 ]]
