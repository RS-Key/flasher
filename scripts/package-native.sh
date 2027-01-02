#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Copyright (C) 2026 RS-Key contributors
set -euo pipefail

version=$(node -p 'require("./package.json").version')
if [[ "${GITHUB_REF:-}" == refs/tags/* ]]; then version="${GITHUB_REF_NAME#v}"; fi
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-rc\.[1-9][0-9]*)?$ ]]
name="rs-key-flasher-$version"
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT

package="$stage/$name"
mkdir -p "$package/dist" dist/package
# The server bundle imports these packages. The site already has its dependencies bundled.
node - "$package/package.json" "$version" <<'NODE'
const fs = require("node:fs");
const source = require("./package.json");
const dependencies = Object.fromEntries(
  ["@aws-sdk/client-s3", "asn1js", "pkijs"].map((name) => [name, source.dependencies[name]]),
);
fs.writeFileSync(process.argv[2], JSON.stringify({
  name: source.name, version: process.argv[3], private: true, license: source.license,
  type: "module", engines: { node: "26.x" }, dependencies,
}, null, 2) + "\n");
NODE
cp package-lock.json "$package/"
npm ci --prefix "$package" --omit=dev --ignore-scripts --no-audit --no-fund
rm "$package/package-lock.json"
if [[ -n $(find "$package/node_modules" -name '*.node' -print -quit) ]]; then
  echo "The archive must be portable across Linux architectures." >&2
  exit 1
fi
cp -R dist/client dist/native "$package/dist/"
rm -rf -- "$package/dist/client/.vite"
cp -R api-public migrations LICENSE "$package/"
chmod -R a+rX "$package"
tar -C "$stage" -czf "dist/package/$name.tar.gz" "$name"
