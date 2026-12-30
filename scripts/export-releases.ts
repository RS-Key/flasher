// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { RS_KEY_RELEASES_URL } from "../lib/release-attestation";
import type { ReleaseAsset } from "../lib/releases";
import { fetchCatalog, validateAsset } from "./release-catalog";

const cache = "work/release-assets";
const output = "dist/client/api";
const maxSize = 25 * 1024 * 1024;
const concurrency = 6;

async function download(tag: string, asset: ReleaseAsset) {
  const url = `${RS_KEY_RELEASES_URL}/download/${encodeURIComponent(tag)}/${encodeURIComponent(asset.name)}`;
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (response.ok) {
      if (Number(response.headers.get("Content-Length")) !== asset.size) {
        throw new Error(`Unexpected size for ${url}`);
      }
      return new Uint8Array(await response.arrayBuffer());
    }
    await response.body?.cancel();
    if (attempt === 2 || (response.status < 500 && response.status !== 429)) {
      throw new Error(`GitHub returned ${response.status} for ${url}`);
    }
    await delay(1000 * 2 ** attempt);
  }
}

async function mirror(tag: string, asset: ReleaseAsset) {
  if (asset.size > maxSize) throw new Error(`${asset.name} exceeds the static asset limit.`);
  const path = join(cache, String(asset.id));
  const cached = await readFile(path).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
  const bytes = cached ?? await download(tag, asset);
  validateAsset(asset, bytes);
  if (!cached) await writeFile(path, bytes);
  await writeFile(join(output, "assets", String(asset.id)), bytes, { flag: "wx" });
}

const catalog = await fetchCatalog();
const assets = catalog.releases.flatMap(({ tag, assets }) => assets.map((asset) => ({ tag, asset })));
console.log(`Verified ${catalog.releases.length} release signatures. Checking ${assets.length} files.`);
await mkdir(cache, { recursive: true });
await mkdir(join(output, "assets"), { recursive: true });
let completed = 0;
const pending = assets.values();
await Promise.all(Array.from({ length: concurrency }, async () => {
  for (const { tag, asset } of pending) {
    await mirror(tag, asset);
    if (++completed % 50 === 0) console.log(`Checked ${completed}/${assets.length} files.`);
  }
}));
await writeFile(join(output, "releases"), JSON.stringify(catalog), { flag: "wx" });
console.log(`Published ${completed} verified files to the build directory.`);
