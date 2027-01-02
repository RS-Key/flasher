// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { S3Bucket } from "../native/s3";

it("uses a path-style S3 endpoint and checks bytes before sending PutObject", async () => {
  const calls: string[] = [];
  let stored: Buffer | undefined;
  const server = createServer(async (request, response) => {
    const path = new URL(request.url!, "http://localhost").pathname;
    calls.push(`${request.method} ${path}`);
    if (path === "/fixture/" && request.method === "GET") {
      response.setHeader("Content-Type", "application/xml");
      response.end(`<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>previews/sample</Key><Size>${stored?.length}</Size><LastModified>2027-01-02T00:00:00Z</LastModified></Contents></ListBucketResult>`);
      return;
    }
    if (path !== "/fixture/previews/sample") {
      response.writeHead(400).end();
      return;
    }
    if (request.method === "PUT") {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      stored = Buffer.concat(chunks);
      response.end();
    } else if (request.method === "DELETE") {
      stored = undefined;
      response.writeHead(204).end();
    } else if (stored) {
      response.setHeader("Content-Length", stored.length);
      response.end(request.method === "GET" ? stored : undefined);
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const bucket = new S3Bucket("fixture", {
    endpoint: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    region: "us-east-1",
    credentials: { accessKeyId: "test-id", secretAccessKey: "test-secret" },
  });
  try {
    const key = "previews/sample";
    const bytes = Buffer.from("sample");
    const sha256 = Uint8Array.from(createHash("sha256").update(bytes).digest()).buffer;
    await expect(bucket.put(key, new Blob(["wrong!"]), { sha256 })).rejects.toThrow("SHA-256 mismatch");
    expect(calls).toEqual([]);
    await bucket.put(key, new Blob([bytes]), { sha256 });
    expect((await bucket.list({ prefix: "previews/" })).objects).toMatchObject([{ key, size: bytes.length }]);
    expect(await bucket.head(key)).toMatchObject({ size: bytes.length });
    const object = await bucket.get(key);
    expect(await new Response(object?.body).text()).toBe(bytes.toString());
    await bucket.delete(key);
    expect(await bucket.head(key)).toBeNull();
    expect(calls).toEqual([
      "PUT /fixture/previews/sample", "GET /fixture/", "HEAD /fixture/previews/sample",
      "GET /fixture/previews/sample", "DELETE /fixture/previews/sample", "HEAD /fixture/previews/sample",
    ]);
  } finally {
    bucket.client.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
