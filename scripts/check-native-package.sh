#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 RS-Key contributors
set -euo pipefail

scratch=$(mktemp -d)
pid=
cleanup() {
  if [[ -n "$pid" ]]; then kill -TERM "$pid" 2>/dev/null || true; wait "$pid" || true; fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT

cat migrations/0001_preview_builds.sql tests/fixtures/d1-smoke.sql > "$scratch/dump.sql"
tar -xzf "$1" -C "$scratch"
cd "$scratch"/rs-key-flasher-*/
mkdir "$scratch/objects"
node dist/native/cli.js import "$scratch/dump.sql" "$scratch/flasher.sqlite"
OBJECT_DIR="$scratch/objects" node dist/native/cli.js check-objects "$scratch/flasher.sqlite"

HOST=127.0.0.1 PORT=0 PUBLIC_URL=http://localhost:8080 READ_ONLY=1 \
  DATABASE_PATH="$scratch/flasher.sqlite" OBJECT_DIR="$scratch/objects" \
  node dist/native/cli.js serve > "$scratch/server.log" 2>&1 &
pid=$!
for ((attempt=0; attempt<100; attempt++)); do
  if grep -q '^Listening on ' "$scratch/server.log" || ! kill -0 "$pid"; then break; fi
  sleep 0.1
done
port=$(sed -n 's/^Listening on 127\.0\.0\.1://p' "$scratch/server.log")
if [[ -z "$port" ]]; then cat "$scratch/server.log" >&2; exit 1; fi

curl -fsS "http://127.0.0.1:$port/healthz"
curl -fsS -H 'Host: localhost:8080' "http://127.0.0.1:$port/" -o "$scratch/page.html"
grep -q '</html>' "$scratch/page.html"
curl -fsS -H 'Host: localhost:8080' "http://127.0.0.1:$port/api/previews/1%3A1" -o "$scratch/preview.json"
node -e 'if (require(process.argv[1]).id !== "1:1") process.exit(1)' "$scratch/preview.json"
kill -TERM "$pid"
wait "$pid"
pid=
