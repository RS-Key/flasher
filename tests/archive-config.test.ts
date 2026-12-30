import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { RS_KEY_REPOSITORY, RS_KEY_REPOSITORY_ID } from "../lib/repository";
import { CLEANUP_PREVIEWS_CRON, MIRROR_ASSETS_CRON, REFRESH_RELEASES_CRON } from "../worker/app";

const readConfig = async (name: string) => {
  const source = await readFile(new URL(`../${name}`, import.meta.url), "utf8");
  return JSON.parse(source.replace(/^\s*\/\/.*$/gm, "")) as Record<string, unknown> & {
    triggers?: { crons: string[] };
    vars?: Record<string, string>;
  };
};

describe("Workers Free configuration", () => {
  it.each(["wrangler.jsonc", "wrangler.api.jsonc", "wrangler.frontend.jsonc"])("%s has no paid features", async (name) => {
    const configuration = await readConfig(name);
    for (const key of ["containers", "durable_objects", "queues", "limits"]) expect(configuration).not.toHaveProperty(key);
  });

  it("does not verify signatures in the Workers Free layout", async () => {
    expect((await readConfig("wrangler.jsonc")).vars?.RELEASE_ATTESTATION_MODE).toBe("claims");
  });

  it.each(["wrangler.jsonc", "wrangler.api.jsonc"])("%s has a trigger for each scheduled job", async (name) => {
    expect((await readConfig(name)).triggers?.crons)
      .toEqual([REFRESH_RELEASES_CRON, MIRROR_ASSETS_CRON, CLEANUP_PREVIEWS_CRON]);
  });

  it.each(["wrangler.jsonc", "wrangler.api.jsonc"])("%s trusts the current preview publisher", async (name) => {
    expect((await readConfig(name)).vars).toMatchObject({
      GITHUB_OIDC_REPOSITORY_ID: String(RS_KEY_REPOSITORY_ID),
      GITHUB_OIDC_WORKFLOW_REF: `${RS_KEY_REPOSITORY}/.github/workflows/preview-publish.yml@refs/heads/main`,
    });
  });

  it("keeps signed releases static and runs preview requests on the project domain", async () => {
    const config = await readConfig("wrangler.frontend.jsonc");
    expect(config).toMatchObject({
      main: "./worker/frontend.ts",
      assets: { directory: "./dist/client", run_worker_first: [
        "/api/previews", "/api/previews/*", "/api/preview-archives/*", "/api/preview-assets/*", "/api/storage/*", "/previews/*",
      ] },
      vars: {
        ASSET_PUBLIC_BASE_URL: "https://flash.rskey.dev",
        GITHUB_OIDC_AUDIENCE: "https://flash.rskey.dev/api/previews",
        GITHUB_OIDC_REPOSITORY_ID: String(RS_KEY_REPOSITORY_ID),
        GITHUB_OIDC_WORKFLOW_REF: `${RS_KEY_REPOSITORY}/.github/workflows/preview-publish.yml@refs/heads/main`,
      },
      routes: [{ pattern: "flash.rskey.dev", custom_domain: true }],
      d1_databases: [{ binding: "PREVIEWS", database_name: "rs-key-flasher-previews" }],
      r2_buckets: [{ binding: "RELEASE_ASSETS", bucket_name: "rs-key-flasher-previews" }],
      triggers: { crons: [CLEANUP_PREVIEWS_CRON] },
    });
  });
});

describe("preview archive Cloudflare configuration", () => {
  it("uses one Queue consumer with retries, a DLQ, and one basic Container", async () => {
    const configuration = await readConfig("wrangler.archiver.jsonc") as unknown as {
      queues: {
        producers: unknown[];
        consumers: unknown[];
      };
      containers: unknown[];
    };

    expect(configuration.queues.producers).toContainEqual({
      binding: "PREVIEW_TASKS",
      queue: "rs-key-preview-tasks",
    });
    expect(configuration.queues.consumers).toContainEqual(expect.objectContaining({
      queue: "rs-key-preview-tasks",
      max_batch_size: 1,
      max_concurrency: 1,
      max_retries: 5,
      dead_letter_queue: "rs-key-preview-tasks-dlq",
    }));
    expect(configuration.containers).toEqual([expect.objectContaining({
      class_name: "PreviewArchiver",
      instance_type: "basic",
      max_instances: 1,
    })]);
  });

  it("uses level 15 without a long-distance window", async () => {
    const source = await readFile(new URL("../worker/preview-archiver.ts", import.meta.url), "utf8");
    expect(source).toContain("zstd -T0 -15 -o archive.tar.zst");
    expect(source).not.toContain("--long");
  });

  it("destroys the Container after each archive job and idle timeout", async () => {
    const source = await readFile(new URL("../worker/preview-archiver.ts", import.meta.url), "utf8");
    expect(source).toContain('sleepAfter = "30s"');
    expect(source.match(/await this\.destroy\(\)/g)).toHaveLength(2);
  });
});
