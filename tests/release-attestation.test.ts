import { describe, expect, it, vi } from "vitest";
import { verifyReleaseAttestationClient } from "../lib/release-attestation-client";
import {
  assertReleaseAttestationClaims,
  parseReleaseStatement,
  createReleaseAttestationLoader,
  fetchReleaseAttestation,
  fetchReleaseAttestations,
} from "../lib/release-attestation";
import { verifyReleaseAttestationServer } from "../lib/release-attestation-server";
import type { ReleaseAttestation } from "../lib/release-attestation";
import type { Release } from "../lib/releases";
import fixture from "./fixtures/github-release-attestation.json";
import rotatedFixture from "./fixtures/github-release-v0.5.2.json";
import legacyBundles from "../lib/legacy-release-bundles.json";

function testData(): { release: Release; attestation: ReleaseAttestation } {
  return structuredClone(fixture) as { release: Release; attestation: ReleaseAttestation };
}

// Synthetic claims for the post-transfer GitHub API. Signature tests use the original bundles.
function newReleaseData(repository = "RS-Key/RS-Key", ownerId = "293686327") {
  const { release, attestation } = testData();
  const statement = parseReleaseStatement(attestation.bundle);
  release.tag = "v0.5.1";
  release.id = 900000001;
  const purl = `pkg:github/${repository}@${release.tag}`;
  const ref = statement.subject.find((s) => s.uri === statement.predicate.purl)!;
  ref.uri = purl;
  Object.assign(statement.predicate, { repository, ownerId, tag: release.tag, databaseId: String(release.id), purl });
  attestation.bundle.dsseEnvelope!.payload = btoa(JSON.stringify(statement));
  return { release, attestation };
}

describe("GitHub keyless release attestation", () => {
  it("verifies all 32 archived releases through v0.5.0 using only live tag refs", async () => {
    const releases: Release[] = [];
    const refs: Array<{ ref: string; object: { sha: string } }> = [];
    for (const [tag, bundle] of Object.entries(legacyBundles)) {
      const { predicate, subject } = parseReleaseStatement(bundle);
      const sha = subject.find((item) => item.uri === predicate.purl)!.digest!.sha1;
      refs.push({ ref: `refs/tags/${tag}`, object: { sha } });
      releases.push({
        ...fixture.release, tag, id: Number(predicate.databaseId),
        assets: subject.flatMap(({ name, digest }, id) =>
          name ? [{ id, name, size: 1, sha256: digest!.sha256 }] : []),
      });
    }
    expect(releases).toHaveLength(32);
    expect(releases).toContainEqual(expect.objectContaining({ tag: "v0.5.0", id: 467107153 }));
    const fetcher = vi.fn(async (url: string | URL | Request) =>
      String(url).includes("/git/matching-refs/tags/") ? Response.json(refs) : new Response(null, { status: 404 }));
    const attestations = await fetchReleaseAttestations(releases, undefined, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    for (const [index, release] of releases.entries()) {
      await verifyReleaseAttestationServer(release, attestations[index]);
    }
  });

  it("verifies v0.5.2 after GitHub rotated the timestamp and signing authorities", async () => {
    const { release, attestation } = rotatedFixture;
    await verifyReleaseAttestationServer(release, attestation);
    await verifyReleaseAttestationClient(release, attestation);
  });

  it("verifies the official release bundle on the server", async () => {
    const { release, attestation } = testData();
    await expect(verifyReleaseAttestationServer(release, attestation)).resolves.toBeUndefined();
  });

  it("verifies the official release bundle in the browser verifier", async () => {
    const { release, attestation } = testData();
    await expect(verifyReleaseAttestationClient(release, attestation)).resolves.toBeUndefined();
  });

  it.each([
    ["RS-Key/RS-Key", "293686327", true],
    ["TheMaxMur/RS-Key", "31189199", false],
    ["RS-Key/RS-Key", "31189199", false],
  ] as const)("checks claims for a new tag from %s with owner ID %s", (repository, ownerId, accepted) => {
    const { release, attestation } = newReleaseData(repository, ownerId);
    const check = () => assertReleaseAttestationClaims(release, attestation);
    if (accepted) expect(check).not.toThrow();
    else expect(check).toThrow(/does not describe/);
  });

  it("binds a legacy release to its original owner, release ID and Git tag object", () => {
    const { release, attestation } = testData();
    const statement = parseReleaseStatement(attestation.bundle);
    const check = () => assertReleaseAttestationClaims(release, attestation);
    const encode = () => { attestation.bundle.dsseEnvelope!.payload = btoa(JSON.stringify(statement)); };
    statement.predicate.ownerId = "293686327";
    encode();
    expect(check).toThrow(/does not describe/);
    statement.predicate.ownerId = "31189199";
    release.id += 1;
    statement.predicate.databaseId = String(release.id);
    encode();
    expect(check).toThrow(/does not describe/);
    release.id -= 1;
    statement.predicate.databaseId = String(release.id);
    const digest = "f".repeat(40);
    statement.subject.find((s) => s.uri === statement.predicate.purl)!.digest!.sha1 = digest;
    attestation.refDigest = `sha1:${digest}`;
    encode();
    expect(check).toThrow(/does not describe/);
  });

  it("rejects a different repository ID even when the name matches", () => {
    const { release, attestation } = testData();
    attestation.repositoryId += 1;
    expect(() => assertReleaseAttestationClaims(release, attestation)).toThrow(/wrong repository ID/);
  });

  it("rejects an asset digest that is not in the signed statement", () => {
    const { release, attestation } = testData();
    release.assets[0].sha256 = "0".repeat(64);
    expect(() => assertReleaseAttestationClaims(release, attestation)).toThrow(/does not match/);
  });

  it("rejects a different release tag", () => {
    const { release, attestation } = testData();
    release.tag = "v0.4.11";
    expect(() => assertReleaseAttestationClaims(release, attestation)).toThrow(/does not describe/);
  });

  it("rejects a modified keyless signature on the server and client", async () => {
    const { release, attestation } = testData();
    const signature = attestation.bundle.dsseEnvelope!.signatures[0];
    signature.sig = `${signature.sig[0] === "A" ? "B" : "A"}${signature.sig.slice(1)}`;
    await expect(verifyReleaseAttestationServer(release, attestation)).rejects.toThrow();
    await expect(verifyReleaseAttestationClient(release, attestation)).rejects.toThrow(/timestamp signature is invalid/);
  });

  it("loads the release attestation by the signed Git tag digest", async () => {
    const { release, attestation } = newReleaseData();
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/git/ref/tags/")) {
        return Response.json({ object: { sha: attestation.refDigest.slice("sha1:".length) } });
      }
      return Response.json({ attestations: [{
        initiator: "github",
        repository_id: attestation.repositoryId,
        bundle: attestation.bundle,
      }] });
    });

    await expect(fetchReleaseAttestation(release, undefined, fetcher)).resolves.toEqual(attestation);
    expect(String(fetcher.mock.calls[0][0])).toContain("/repos/RS-Key/RS-Key/git/ref/");
    expect(String(fetcher.mock.calls[1][0])).toContain(`/attestations/${attestation.refDigest}`);
  });

  it("loads attestations on demand and shares concurrent and completed requests", async () => {
    const { release, attestation } = newReleaseData();
    const other = { ...release, tag: "unselected-release" };
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      if (String(input).includes("/git/matching-refs/tags/")) {
        return Response.json([release, other].map((item) => ({
          ref: `refs/tags/${item.tag}`,
          object: { sha: attestation.refDigest.slice("sha1:".length) },
        })));
      }
      return Response.json({ attestations: [{
        initiator: "github",
        repository_id: attestation.repositoryId,
        bundle: attestation.bundle,
      }] });
    });
    const load = createReleaseAttestationLoader(undefined, fetcher);
    expect(fetcher).not.toHaveBeenCalled();
    await expect(Promise.all([load(release), load(release)])).resolves.toEqual([attestation, attestation]);
    await expect(load(release)).resolves.toEqual(attestation);
    expect(fetcher).toHaveBeenCalledTimes(2);
    // A later selection reuses the tag list but must pass its own claims check.
    await expect(load(other)).rejects.toThrow(/does not describe/);
    expect(fetcher).toHaveBeenCalledTimes(3);
    await expect(load(other)).rejects.toThrow(/does not describe/);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("loads tag refs once when it loads a release list", async () => {
    const { release, attestation } = newReleaseData();
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/git/matching-refs/tags/")) {
        return Response.json([{ ref: `refs/tags/${release.tag}`, object: {
          sha: attestation.refDigest.slice("sha1:".length),
        } }]);
      }
      return Response.json({ attestations: [{
        initiator: "github",
        repository_id: attestation.repositoryId,
        bundle: attestation.bundle,
      }] });
    });

    await expect(fetchReleaseAttestations([release], undefined, fetcher)).resolves.toEqual([attestation]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
