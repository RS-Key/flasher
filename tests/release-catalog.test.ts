// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { fetchCatalog, validateAsset } from "../scripts/release-catalog";
import fixture from "./fixtures/github-release-v0.5.2.json";

function github() {
  const { release, attestation } = structuredClone(fixture);
  const api = vi.fn(async (input: string | Request | URL) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/releases")) return Response.json([{
      ...release, tag_name: release.tag, published_at: release.publishedAt,
      assets: release.assets.map((asset) => ({ ...asset, digest: `sha256:${asset.sha256}` })),
    }]);
    if (url.pathname.endsWith("/matching-refs/tags/")) return Response.json([{
      ref: `refs/tags/${release.tag}`, object: { sha: attestation.refDigest.slice(5) },
    }]);
    if (url.pathname.endsWith(`/attestations/${attestation.refDigest}`)) {
      return Response.json({ attestations: [{
        initiator: "github", repository_id: attestation.repositoryId, bundle: attestation.bundle,
      }] });
    }
    throw new Error(`Unexpected request to ${url}`);
  });
  return { api, attestation, release };
}

describe("static releases", () => {
  it("publishes the full verified release with its original attestation", async () => {
    const { api, release, attestation } = github();
    const manifest = await fetchCatalog(api);
    expect(manifest.releases).toEqual([{ ...release, attestation, serverVerification: "signature" }]);
  });

  it("stops the export when a signature fails", async () => {
    const { api, attestation } = github();
    const sig = attestation.bundle.dsseEnvelope.signatures[0];
    sig.sig = (sig.sig.startsWith("A") ? "B" : "A") + sig.sig.slice(1);
    await expect(fetchCatalog(api)).rejects.toThrow("timestamp signature is invalid");
  });

  it("rejects duplicate storage paths and incomplete catalogs", async () => {
    const { api, release } = github();
    release.assets[1].id = release.assets[0].id;
    await expect(fetchCatalog(api)).rejects.toThrow(/duplicate asset/i);
    await expect(fetchCatalog(async () => Response.json([]))).rejects.toThrow(/no releases/i);
    await expect(fetchCatalog(async () => Response.json([{}]))).rejects.toThrow(/incomplete/i);
  });

  it("requires both the exact length and SHA-256, including for cached bytes", () => {
    const bytes = Buffer.from([1, 2, 3]);
    const asset = { ...fixture.release.assets[0], size: 3, sha256: createHash("sha256").update(bytes).digest("hex") };
    expect(() => validateAsset(asset, bytes)).not.toThrow();
    expect(() => validateAsset(asset, bytes.subarray(1))).toThrow(/size/);
    expect(() => validateAsset(asset, Buffer.from([1, 2, 4]))).toThrow(/SHA-256/);
  });
});
