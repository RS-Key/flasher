// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { lstat, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { checkObjects } from "./data";
import { importD1 } from "./migrate";
import { DiskBucket } from "./objects";
import { S3Bucket } from "./s3";
import { serverSettings, startServer } from "./server";

async function openStorage(create: boolean, signal?: AbortSignal) {
  const { OBJECT_DIR, S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY } = process.env;
  if (S3_ENDPOINT || S3_BUCKET) {
    if (OBJECT_DIR || !S3_ENDPOINT || !S3_BUCKET || !S3_REGION || !S3_ACCESS_KEY_ID || !S3_SECRET_ACCESS_KEY) {
      throw new Error("Set S3_ENDPOINT, S3_BUCKET, S3_REGION, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY for S3 storage.");
    }
    const endpoint = new URL(S3_ENDPOINT);
    if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password ||
        endpoint.pathname !== "/" || endpoint.search || endpoint.hash) throw new Error("Invalid S3_ENDPOINT.");
    const bucket = new S3Bucket(S3_BUCKET, {
      endpoint: endpoint.origin,
      region: S3_REGION,
      credentials: { accessKeyId: S3_ACCESS_KEY_ID, secretAccessKey: S3_SECRET_ACCESS_KEY },
    }, signal);
    return { bucket, close: () => bucket.client.destroy() };
  }
  const bucket = new DiskBucket(OBJECT_DIR ?? "work/objects");
  if (create) await mkdir(bucket.root, { recursive: true, mode: 0o700 });
  if (!(await lstat(bucket.root)).isDirectory()) throw new Error("OBJECT_DIR must be a directory.");
  return { bucket, close() {} };
}

async function main(args: string[]) {
  const [command, source, target] = args;
  if ((command === "import" || command === "import-d1") && args.length === 3) {
    try {
      console.table(importD1(source, target, "migrations"));
    } catch (error) {
      const { message, code } = error as Error & { code?: string };
      if (code === "EEXIST" || message.endsWith(" already exists")) throw new Error("The target database already exists.");
      if (/^(Row counts differ:|\d+ rows break foreign keys|The export has no d1_migrations)/.test(message)) {
        throw error;
      }
      throw new Error(`D1 import failed during export validation or database creation${code ? ` (${code})` : ""}.`);
    }
    return;
  }
  if (command === "check-objects" && source && (args.length === 2 || target === "--show-keys" && args.length === 3)) {
    const storage = await openStorage(false);
    try {
      const db = new DatabaseSync(source, { readOnly: true });
      try {
        const { missing, invalid, extra, ...counts } = await checkObjects(db, storage.bucket);
        console.log(JSON.stringify({ ...counts, missing: missing.length, invalid: invalid.length, extra: extra.length }));
        if (target === "--show-keys") console.log(JSON.stringify({ missing, invalid, extra }, null, 2));
        if (missing.length || invalid.length) process.exitCode = 1;
      } finally {
        db.close();
      }
    } finally {
      storage.close();
    }
    return;
  }
  if (command === "serve" && args.length === 1) {
    const settings = serverSettings(process.env);
    await mkdir(dirname(settings.database), { recursive: true, mode: 0o700 });
    const shutdown = new AbortController();
    const storage = await openStorage(true, shutdown.signal);
    try {
      const server = await startServer(settings, storage.bucket, shutdown);
      const address = server.address;
      if (address && typeof address !== "string") console.log(`Listening on ${address.address}:${address.port}`);
      const close = () => {
        void server.close().catch(() => {
          console.error("Shutdown failed.");
          process.exitCode = 1;
        }).finally(storage.close);
      };
      process.once("SIGTERM", close);
      process.once("SIGINT", close);
    } catch (error) {
      storage.close();
      throw error;
    }
    return;
  }
  throw new Error("Use serve, import <export> <database>, or check-objects <database> [--show-keys].");
}

process.umask(0o077);
try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : "The command failed.");
  process.exitCode = 1;
}
