// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { createHash } from "node:crypto";
import type { ObjectBucket } from "../worker/storage";
import { MAX_OBJECT_SIZE } from "./objects";

interface ExpectedObject {
  size: number;
  sha256: string;
}

export async function readVerifiedObject(bucket: ObjectBucket, key: string, expected: ExpectedObject) {
  if (!Number.isSafeInteger(expected.size) || expected.size < 1 || expected.size > MAX_OBJECT_SIZE) {
    throw new Error("Invalid object size.");
  }
  const object = await bucket.get(key);
  if (!object) return null;
  if (object.size !== expected.size) {
    await object.body.cancel();
    throw new Error("Object size mismatch.");
  }

  const bytes = new Uint8Array(expected.size);
  const reader = object.body.getReader();
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > bytes.length - length) throw new Error("Object size mismatch.");
      bytes.set(value, length);
      length += value.byteLength;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }
  if (length !== expected.size) throw new Error("Object size mismatch.");
  if (createHash("sha256").update(bytes).digest("hex") !== expected.sha256) throw new Error("Object SHA-256 mismatch.");
  return bytes;
}

const exposedHeaders = "Accept-Ranges, Content-Disposition, Content-Length, ETag";

export function downloadPreflight(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD",
      "Access-Control-Allow-Headers": "Range",
      "Access-Control-Max-Age": "7200",
    },
  });
}

export function downloadResponse(
  request: Request,
  bytes: Uint8Array<ArrayBuffer>,
  sha256: string,
  initialHeaders: HeadersInit,
): Response {
  const headers = new Headers(initialHeaders);
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Expose-Headers", exposedHeaders);
  headers.set("Accept-Ranges", "bytes");
  const etag = `"${sha256}"`;
  headers.set("ETag", etag);
  const matches = request.headers.get("If-None-Match")?.split(",").some((tag) => {
    const value = tag.trim();
    return value === "*" || value.replace(/^W\//, "") === etag;
  });
  headers.delete("Content-Length");
  if (matches) return new Response(null, { status: 304, headers });

  const range = request.method === "GET" && request.headers.get("Range");
  const ifRange = request.headers.get("If-Range");
  if (range && (!ifRange || ifRange === etag)) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    const start = match?.[1] ? Number(match[1]) : Math.max(0, bytes.length - Number(match?.[2]));
    const end = match?.[1] && match[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
    if (!match || start > end) {
      headers.set("Content-Range", `bytes */${bytes.length}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${bytes.length}`);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(bytes.subarray(start, end + 1), { status: 206, headers });
  }
  headers.set("Content-Length", String(bytes.length));
  return new Response(request.method === "HEAD" ? null : bytes, { headers });
}
