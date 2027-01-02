// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PREVIEW_VARIANTS, previewAssetFilename } from "../lib/previews";
import { checkObjects, cleanupOrphanedPreviews } from "../native/data";
import { importD1 } from "../native/migrate";
import { DiskBucket } from "../native/objects";
import { cronRunner, serverSettings, startServer } from "../native/server";

vi.mock("../worker/github-oidc", async (original) => ({
  ...await original<typeof import("../worker/github-oidc")>(),
  verifyGitHubOidcToken: vi.fn(async (token: string) => token === "test-publisher"),
}));

const bytes = Buffer.from("synthetic archive");
const sha256 = createHash("sha256").update(bytes).digest("hex");
const options = { sha256: Uint8Array.from(Buffer.from(sha256, "hex")).buffer };
let directory: string;
let bucket: DiskBucket;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "flasher-test-"));
  await mkdir(join(directory, "objects"));
  bucket = new DiskBucket(join(directory, "objects"));
});

afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

it("imports SQLite and D1 SQL, applies only the pending migration and preserves an existing target", async () => {
  const sql = readFileSync("migrations/0001_preview_builds.sql", "utf8") + `
    CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY, name TEXT UNIQUE, applied_at TEXT);
    INSERT INTO d1_migrations VALUES (1, '0001_preview_builds.sql', 'synthetic');
    CREATE TABLE sample (id INTEGER PRIMARY KEY);
    INSERT INTO sample VALUES (1);
  `;
  const dump = join(directory, "dump.sql");
  const source = join(directory, "source.sqlite");
  await writeFile(dump, sql);
  const old = new DatabaseSync(source);
  old.exec(sql);
  old.close();
  for (const [index, path] of [source, dump].entries()) {
    const target = join(directory, `import-${index}.sqlite`);
    expect(importD1(path, target, "migrations")).toContainEqual({ table: "sample", source: 1, imported: 1 });
    const copy = new DatabaseSync(target, { readOnly: true });
    expect(copy.prepare("SELECT name FROM d1_migrations ORDER BY id").all().map(({ name }) => name)).
      toEqual(["0001_preview_builds.sql", "0002_preview_archives.sql"]);
    copy.close();
    const before = await readFile(target);
    expect(() => importD1(path, target, "migrations")).toThrow("already exists");
    expect(await readFile(target)).toEqual(before);
  }
  await writeFile(dump, sql + `
    PRAGMA foreign_keys=OFF;
    INSERT INTO preview_build_prs VALUES ('absent', 1, 'sample', 'https://example.test', 'main');
  `);
  const bad = join(directory, "bad.sqlite");
  expect(() => importD1(dump, bad, "migrations")).toThrow("break foreign keys");
  await expect(readFile(bad)).rejects.toHaveProperty("code", "ENOENT");
});

it("publishes disk objects atomically and rejects bad checksums, traversal and symlinks", async () => {
  const key = "previews/test";
  let finish!: () => void;
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 3));
      finish = () => {
        controller.enqueue(bytes.subarray(3));
        controller.close();
      };
    },
  });
  const put = bucket.put(key, stream, options);
  expect(await bucket.head(key)).toBeNull();
  finish();
  await put;
  await expect(bucket.put(key, new Blob(["wrong archive"]), options)).rejects.toThrow("SHA-256 mismatch");
  expect(await readFile(join(bucket.root, key))).toEqual(bytes);
  expect((await bucket.list({})).objects.map(({ key }) => key)).toEqual([key]);
  for (const path of ["../escape", "/escape", "folder/../../escape", "folder\\escape"]) {
    await expect(bucket.put(path, new Blob([bytes]), options)).rejects.toThrow("Invalid object key");
  }
  await symlink(directory, join(bucket.root, "symlink"));
  await expect(bucket.put("symlink/escape", new Blob([bytes]), options)).rejects.toThrow("not a directory");
});

it("drains running cron jobs and skips overlapping invocations", async () => {
  let finish!: () => void;
  const run = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
  const cron = cronRunner(run, vi.fn());
  cron.tick(new Date("2027-01-02T03:00:00Z"));
  cron.tick(new Date("2027-01-02T03:00:05Z"));
  cron.tick(new Date("2027-01-02T04:00:00Z"));
  expect(run.mock.calls).toHaveLength(1);
  finish();
  await cron.drain();
  cron.tick(new Date("2027-01-02T05:00:00Z"));
  expect(run.mock.calls).toHaveLength(2);
  finish();
  await cron.drain();
});

it("serves both hosts, publishes verified previews, audits objects and freezes writes", async () => {
  const site = join(directory, "site");
  await mkdir(site);
  for (const page of ["index", "docs", "preview", "404"]) await writeFile(join(site, page + ".html"), page);
  await writeFile(join(site, "_headers"), "");
  const settings = serverSettings({
    HOST: "127.0.0.1",
    PORT: "0",
    PUBLIC_URL: "https://flash.example",
    LEGACY_PUBLIC_URL: "https://old.example",
    DATABASE_PATH: join(directory, "previews.sqlite"),
    STATIC_DIR: site,
  });
  let server = await startServer(settings, bucket);
  const request = async (path: string, init?: RequestInit, host = settings.publicUrl.host) => {
    const address = server.address;
    if (!address || typeof address === "string") throw new Error("Server did not start.");
    const request = new Request(`http://127.0.0.1:${address.port}${path}`, init);
    request.headers.set("Host", host);
    const body = request.body && Buffer.from(await request.arrayBuffer());
    if (body) request.headers.set("Content-Length", String(body.length));
    return new Promise<Response>((resolve, reject) => {
      const client = httpRequest(request.url, {
        method: request.method, headers: Object.fromEntries(request.headers),
      }, async (response) => {
        try {
          const chunks = [];
          for await (const chunk of response) chunks.push(chunk);
          const bytes = Buffer.concat(chunks);
          resolve(new Response(bytes.length ? Uint8Array.from(bytes) : null, {
            status: response.statusCode,
            headers: response.headers as Record<string, string>,
          }));
        } catch (error) {
          reject(error);
        }
      });
      client.on("error", reject);
      client.end(body ?? undefined);
    });
  };
  try {
    expect((await request("/healthz")).status).toBe(200);
    expect(await (await request("/preview")).text()).toBe("preview");
    const errorPage = await request("/unknown");
    expect(errorPage.status).toBe(404);
    expect(await errorPage.text()).toBe("404");
    expect((await request("/docs.html?q=1")).headers.get("Location")).toBe("/docs?q=1");
    expect((await request("/preview?board=romu", {}, "old.example")).headers.get("Location"))
      .toBe("https://flash.example/preview?board=romu&from_old_domain=true");
    expect((await request("/", {}, "unknown.example")).status).toBe(421);
    const authorization = { Authorization: "Bearer test-publisher" };
    const metadata = {
      schemaVersion: 2,
      repository: "RS-Key/RS-Key",
      repositoryId: 1266469959,
      event: "push",
      runId: 1,
      runAttempt: 1,
      runUrl: "https://github.com/RS-Key/RS-Key/actions/runs/1",
      commitSha: "a".repeat(40),
      branch: "main",
      actor: "fixture",
      sourceRepository: "RS-Key/RS-Key",
      createdAt: "2027-01-02T00:00:00Z",
      pullRequests: [],
      assets: PREVIEW_VARIANTS.map((variant) => ({
        variant, filename: previewAssetFilename(variant), size: 512, sha256: "b".repeat(64),
      })),
      archive: { sha256, size: bytes.length },
    };
    expect((await request("/api/previews", { method: "POST", body: new FormData() })).status).toBe(415);
    const started = await request("/api/previews", {
      method: "POST",
      headers: { ...authorization, "Content-Type": "application/json", "X-Forwarded-Host": "invalid.example" },
      body: JSON.stringify(metadata),
    }, "old.example");
    expect(started.status).toBe(202);
    await expect(started.json()).resolves.toMatchObject({
      uploadUrl: "https://old.example/api/previews/1%3A1/archive",
    });
    const upload = (body: Buffer<ArrayBuffer>) => request("/api/previews/1%3A1/archive", {
      method: "PUT", headers: authorization, body,
    }, "old.example");
    const bad = Buffer.from(bytes);
    bad[0] ^= 0xff;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect((await upload(bad)).status).toBe(502);
    } finally {
      logged.mockRestore();
    }
    expect((await request("/api/previews/1%3A1")).status).toBe(404);
    expect((await upload(bytes)).status).toBe(201);
    expect((await upload(bytes)).status).toBe(200);
    const key = `previews/1/1/${sha256}-previews.tar.zst`;
    const archive = await request("/api/preview-archives/1%3A1", {}, "old.example");
    expect(archive.headers.get("Location")).toBe("https://flash.example/" + key);
    const download = await request("/" + key, { headers: { Range: "bytes=0-2", Origin: "https://demo.example" } });
    expect(download.status).toBe(206);
    expect(download.headers.get("Content-Type")).toBe("application/zstd");
    expect(download.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(download.headers.get("Access-Control-Expose-Headers")).toContain("Content-Disposition");
    expect(Buffer.from(await download.arrayBuffer())).toEqual(bytes.subarray(0, 3));
    const preflight = await request("/" + key, { method: "OPTIONS" });
    expect(preflight.headers.get("Access-Control-Allow-Headers")).toBe("Range");
    expect(preflight.headers.get("Access-Control-Max-Age")).toBe("7200");

    const db = new DatabaseSync(settings.database, { readOnly: true });
    try {
      const extra = "previews/orphan";
      await bucket.put(extra, new Blob([bytes]), options);
      const old = new Date(Date.now() - 371 * 86400000);
      for (const file of [extra, key]) await utimes(join(bucket.root, file), old, old);
      expect(await checkObjects(db, bucket)).toEqual({ referenced: 1, listed: 2, extra: [extra], invalid: [], missing: [] });
      await cleanupOrphanedPreviews(db, bucket, new AbortController().signal);
      expect(await bucket.head(extra)).toBeNull();
      expect(await bucket.head(key)).not.toBeNull();
      await writeFile(join(bucket.root, key), bad);
      expect((await checkObjects(db, bucket)).invalid).toEqual([key]);
      expect((await request("/" + key)).status).toBe(502);
      await bucket.delete(key);
      expect((await checkObjects(db, bucket)).missing).toEqual([key]);
    } finally {
      db.close();
    }

    await server.close();
    const cache = new DatabaseSync(settings.database);
    try {
      cache.prepare("INSERT INTO native_cache VALUES (?, ?)").run("releases:v3", JSON.stringify({
        refreshedAt: Date.now(),
        releases: [{
          tag: "v1.0.0", serverVerification: "signature", attestation: {},
          assets: [{ id: 42, name: "test.uf2", size: bytes.length, sha256 }],
        }],
      }));
    } finally {
      cache.close();
    }
    await bucket.put("releases/v1.0.0/test.uf2", new Blob([bytes]), options);
    server = await startServer({ ...settings, readOnly: "1" }, bucket);
    const frozen = await upload(bytes);
    expect(frozen.status).toBe(503);
    expect(frozen.headers.get("Retry-After")).toBe("300");
    expect((await request("/api/previews/1%3A1")).status).toBe(200);
    const release = await request("/api/assets/42");
    expect(release.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(release.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(Buffer.from(await release.arrayBuffer())).toEqual(bytes);
    const head = await request("/api/assets/42", { method: "HEAD" });
    expect(head.headers.get("Content-Length")).toBe(String(bytes.length));
    expect(head.body).toBeNull();
    await writeFile(join(bucket.root, "releases/v1.0.0/test.uf2"), bad);
    expect((await request("/api/assets/42")).status).toBe(503);
  } finally {
    await server.close();
  }
});
