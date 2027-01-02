// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { createWorker, type Env, type WorkerContext } from "./app";

const api = createWorker();

export async function downloadPreview(
  request: Request,
  env: Env,
  key: string,
  verifiedDownload?: (object: { size: number; sha256: string }, headers: HeadersInit) => Promise<Response>,
): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  if (!env.PREVIEWS || !env.RELEASE_ASSETS) return new Response(null, { status: 503 });
  const match = key.match(/^previews\/[1-9]\d*\/[1-9]\d*\/([0-9a-f]{64})-(?:previews\.tar\.zst|[a-z0-9-]+\.uf2)$/);
  if (!match) return new Response(null, { status: 404 });
  const archive = key.endsWith(".tar.zst");
  const table = archive ? "preview_archives" : "preview_assets";
  const row = await env.PREVIEWS.prepare(`
    SELECT a.size, a.sha256 FROM ${table} a JOIN preview_builds b ON b.id = a.build_id
    WHERE a.r2_key = ? AND b.status = 'ready' AND b.expires_at > ?
  `).bind(key, Math.floor(Date.now() / 1000)).first<{ size: number; sha256: string }>();
  if (!row) return new Response(null, { status: 404 });
  if (match[1] !== row.sha256) return new Response(null, { status: 502 });
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=60",
    "Content-Disposition": "attachment",
    "Content-Type": archive ? "application/zstd" : "application/octet-stream",
    "Content-Length": String(row.size),
    "X-Content-Type-Options": "nosniff",
  };
  if (verifiedDownload) return verifiedDownload(row, headers);

  const object = request.method === "HEAD"
    ? await env.RELEASE_ASSETS.head(key)
    : await env.RELEASE_ASSETS.get(key);
  const digest = object?.checksums?.toJSON().sha256;
  if (!object || object.size !== row.size || (digest && digest !== row.sha256)) {
    return new Response(null, { status: 502 });
  }
  return new Response("body" in object ? object.body as ReadableStream : null, {
    headers,
  });
}

export default {
  scheduled: api.scheduled,
  async fetch(request: Request, env: Env, ctx: WorkerContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/previews/")) return downloadPreview(request, env, pathname.slice(1));
    if (/^\/api\/(?:previews|preview-archives|preview-assets|storage)(?:\/|$)/.test(pathname)) {
      return api.fetch(request, env, ctx);
    }
    // Missing static files must never fall back to the live release API.
    return new Response(null, { status: 404 });
  },
};
