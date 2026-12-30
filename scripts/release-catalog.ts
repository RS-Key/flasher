// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { createHash } from "node:crypto";
import { fetchReleaseAttestations } from "../lib/release-attestation";
import { verifyReleaseAttestationServer } from "../lib/release-attestation-server";
import { releaseManifestFromGitHub, type ReleaseAsset, type ReleaseManifest } from "../lib/releases";
import { RS_KEY_RELEASE_API } from "../lib/repository";

export async function fetchCatalog(fetcher: typeof fetch = fetch): Promise<ReleaseManifest> {
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "rs-key-web-flasher" };
  const manifest: ReleaseManifest = { refreshedAt: new Date().toISOString(), stale: false, releases: [] };
  const ids = new Set<number>();
  for (let page = 1; ; page++) {
    const response = await fetcher(`${RS_KEY_RELEASE_API}?per_page=100&page=${page}`, { headers });
    if (!response.ok) throw new Error(`GitHub returned ${response.status} for release page ${page}.`);
    const raw = await response.json() as unknown;
    const { releases } = releaseManifestFromGitHub(raw);
    if (!Array.isArray(raw) || releases.length !== raw.length) {
      throw new Error(`Incomplete GitHub release page ${page}.`);
    }
    for (const release of releases) {
      if (!/^v[\w.-]+$/.test(release.tag) || !release.assets.length) {
        throw new Error(`Invalid release: ${release.tag}`);
      }
      for (const asset of release.assets) {
        if (ids.has(asset.id)) throw new Error(`Duplicate asset ID ${asset.id}`);
        ids.add(asset.id);
        delete asset.downloadUrl;
      }
    }
    manifest.releases.push(...releases);
    if (!response.headers.get("Link")?.includes('rel="next"')) break;
  }
  if (!manifest.releases.length) throw new Error("GitHub returned no releases.");
  const attestations = await fetchReleaseAttestations(manifest.releases, headers, fetcher);
  for (const [index, release] of manifest.releases.entries()) {
    await verifyReleaseAttestationServer(release, attestations[index]);
    release.attestation = attestations[index];
    release.serverVerification = "signature";
  }
  return manifest;
}

export function validateAsset(asset: ReleaseAsset, bytes: Uint8Array): void {
  if (asset.size !== bytes.length) throw new Error(`Unexpected size for ${asset.name}`);
  if (createHash("sha256").update(bytes).digest("hex") !== asset.sha256) {
    throw new Error(`SHA-256 mismatch for ${asset.name}`);
  }
}
