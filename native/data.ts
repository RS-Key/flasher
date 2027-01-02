// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import type { DatabaseSync } from "node:sqlite";
import type { ObjectBucket } from "../worker/storage";
import { readVerifiedObject } from "./download";
import { listAll } from "./objects";

interface PreviewObject {
  r2_key: string;
  size: number;
  sha256: string;
}

function previewObjects(db: DatabaseSync) {
  return db.prepare(`
    SELECT r2_key, size, sha256 FROM preview_assets WHERE r2_key IS NOT NULL
    UNION ALL SELECT r2_key, size, sha256 FROM preview_archives
  `).all() as unknown as PreviewObject[];
}

export async function checkObjects(db: DatabaseSync, bucket: ObjectBucket) {
  const rows = previewObjects(db);
  const expected = new Set(rows.map(({ r2_key }) => r2_key));
  const inventory = await listAll(bucket);
  const missing: string[] = [];
  const invalid: string[] = [];
  for (const row of rows) {
    // A real read checks the bytes, including objects copied without checksum metadata.
    let bytes;
    try {
      bytes = await readVerifiedObject(bucket, row.r2_key, row);
    } catch {
      invalid.push(row.r2_key);
      continue;
    }
    if (!bytes) missing.push(row.r2_key);
  }
  return {
    referenced: rows.length,
    listed: inventory.length,
    missing,
    invalid,
    extra: inventory.map(({ key }) => key).filter((key) => !expected.has(key)),
  };
}

const ORPHAN_AGE_MS = 370 * 24 * 60 * 60 * 1000;

export async function cleanupOrphanedPreviews(db: DatabaseSync, bucket: ObjectBucket, signal: AbortSignal) {
  const cutoff = Date.now() - ORPHAN_AGE_MS;
  const referenced = db.prepare(`
    SELECT 1 FROM preview_assets WHERE r2_key = ?
    UNION ALL SELECT 1 FROM preview_archives WHERE r2_key = ?
  `);
  for (const { key, uploaded } of await listAll(bucket, "previews/")) {
    if (signal.aborted) return;
    if (uploaded.getTime() > cutoff || referenced.get(key, key)) continue;
    const current = await bucket.head(key);
    if (current && current.uploaded.getTime() <= cutoff && !referenced.get(key, key)) {
      await bucket.delete(key);
    }
  }
}
