// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { RS_KEY_REPOSITORY, RS_KEY_REPOSITORY_ID } from "../lib/repository";
import {
  CLEANUP_PREVIEWS_CRON, MIRROR_ASSETS_CRON, REFRESH_RELEASES_CRON,
  createWorker, getReleases, mirrorAsset, readOnlyResponse, releaseStorageKey,
  type Env, type WorkerContext,
} from "../worker/app";
import { downloadPreview } from "../worker/frontend";
import { MAX_METADATA_SIZE } from "../worker/previews";
import { parseAssetPublicBaseUrl, type ObjectBucket } from "../worker/storage";
import { cleanupOrphanedPreviews } from "./data";
import { SqliteD1 } from "./d1";
import { downloadPreflight, downloadResponse, readVerifiedObject } from "./download";
import { migrate } from "./migrate";
import { MAX_OBJECT_SIZE } from "./objects";
import { staticSite } from "./static";

const api = createWorker();
const releaseHeaders = {
  "Content-Type": "application/octet-stream",
  "Content-Disposition": "attachment",
  "Cache-Control": "public, max-age=31536000, immutable",
  "X-Content-Type-Options": "nosniff",
};

export interface ServerSettings {
  host: string;
  port: number;
  publicUrl: URL;
  legacyUrl: URL | null;
  clientIpHeader?: string;
  database: string;
  site: string;
  readOnly?: string;
  githubToken?: string;
  audiences: string[];
}

export function serverSettings(env: Record<string, string | undefined>): ServerSettings {
  const publicUrl = parseAssetPublicBaseUrl(env.PUBLIC_URL);
  const legacyUrl = parseAssetPublicBaseUrl(env.LEGACY_PUBLIC_URL);
  if (!publicUrl || (env.LEGACY_PUBLIC_URL && !legacyUrl) || legacyUrl?.host === publicUrl.host) {
    throw new Error("Set PUBLIC_URL and, if used, a distinct LEGACY_PUBLIC_URL to HTTP(S) origins.");
  }
  const port = Number(env.PORT ?? "8080");
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid PORT.");
  const clientIpHeader = env.CLIENT_IP_HEADER?.toLowerCase();
  if (clientIpHeader && !/^[a-z0-9-]+$/.test(clientIpHeader)) throw new Error("Invalid CLIENT_IP_HEADER.");
  const defaultAudiences = [publicUrl, legacyUrl].flatMap((url) => url ? [url.origin + "/api/previews"] : []);
  const audiences = env.GITHUB_OIDC_AUDIENCES?.split(",").map((value) => value.trim()) ?? defaultAudiences;
  if (audiences.some((audience) => !audience)) throw new Error("Invalid GITHUB_OIDC_AUDIENCES.");
  return {
    host: env.HOST ?? "127.0.0.1",
    port,
    publicUrl,
    legacyUrl,
    clientIpHeader,
    database: env.DATABASE_PATH ?? "work/flasher.sqlite",
    site: env.STATIC_DIR ?? "dist/client",
    readOnly: env.READ_ONLY,
    githubToken: env.GITHUB_TOKEN,
    audiences,
  };
}

function requestHeaders(request: IncomingMessage, settings: ServerSettings) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value !== undefined) headers.set(name, [value].flat().join(", "));
  }
  const forwardedIp = settings.clientIpHeader && headers.get(settings.clientIpHeader);
  for (const name of ["forwarded", "x-forwarded-host", "x-forwarded-proto", "x-forwarded-for", "x-real-ip", "cf-connecting-ip"]) {
    headers.delete(name);
  }
  if (forwardedIp && isIP(forwardedIp)) headers.set("CF-Connecting-IP", forwardedIp);
  return headers;
}

async function releaseDownload(
  request: Request,
  env: Env,
  bucket: ObjectBucket,
  lookup: { id: number } | { tag: string; name: string },
) {
  if (request.method === "OPTIONS") return downloadPreflight();
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD, OPTIONS" } });
  }
  if ("id" in lookup && (!Number.isSafeInteger(lookup.id) || lookup.id < 1)) {
    return new Response(null, { status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
  }
  try {
    const { value } = await getReleases(env);
    const id = "id" in lookup ? lookup.id : null;
    const release = value.releases.find((item) => item.serverVerification === "signature" && item.attestation &&
      ("id" in lookup ? item.assets.some((asset) => asset.id === lookup.id) : item.tag === lookup.tag));
    const asset = release?.assets.find((item) => "id" in lookup ? item.id === lookup.id : item.name === lookup.name);
    if (!release || !asset) return new Response(null, { status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
    const query = new URL(request.url).searchParams;
    if (id && ["tag", "name", "size", "sha256"].some((key) => query.has(key)) &&
        (query.get("tag") !== release.tag || query.get("name") !== asset.name || Number(query.get("size")) !== asset.size ||
         query.get("sha256")?.toLowerCase() !== asset.sha256)) {
      return new Response(null, { status: 404, headers: { "Access-Control-Allow-Origin": "*" } });
    }
    const key = releaseStorageKey(release.tag, asset.name);
    let bytes = await readVerifiedObject(bucket, key, asset).catch(() => null);
    if (!bytes) {
      if (env.READ_ONLY === "1") return readOnlyResponse();
      await mirrorAsset(bucket, release.tag, asset, env.UPSTREAM_SIGNAL);
      bytes = await readVerifiedObject(bucket, key, asset);
    }
    if (!bytes) throw new Error("Missing mirrored object.");
    return downloadResponse(request, bytes, asset.sha256, releaseHeaders);
  } catch {
    return new Response(null, { status: 502, headers: { "Access-Control-Allow-Origin": "*" } });
  }
}

export function cronRunner(
  run: (cron: string) => Promise<void>,
  reportError: (cron: string) => void,
) {
  const active = new Map<string, Promise<void>>();
  const launched = new Map<string, number>();
  return {
    tick(now = new Date()) {
      const minute = now.getUTCMinutes();
      const cron = minute === 0 ? REFRESH_RELEASES_CRON :
        minute === 20 ? MIRROR_ASSETS_CRON :
        minute === 40 && now.getUTCHours() === 3 ? CLEANUP_PREVIEWS_CRON : undefined;
      const slot = Math.floor(now.getTime() / 60000);
      if (!cron || active.has(cron) || launched.get(cron) === slot) return;
      launched.set(cron, slot);
      active.set(cron, run(cron).catch(() => reportError(cron)).finally(() => active.delete(cron)));
    },
    drain: () => Promise.all(active.values()),
  };
}

export async function startServer(settings: ServerSettings, bucket: ObjectBucket, shutdown = new AbortController()) {
  const serveSite = await staticSite(settings.site);
  const oldContact = settings.legacyUrl && await readFile("api-public/.well-known/security.txt");
  const database = new SqliteD1(settings.database);
  try {
    migrate(database.sqlite, "migrations");
    database.sqlite.exec("CREATE TABLE IF NOT EXISTS native_cache (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
    const cacheGet = database.sqlite.prepare("SELECT value FROM native_cache WHERE key = ?");
    const cachePut = database.sqlite.prepare("INSERT OR REPLACE INTO native_cache (key, value) VALUES (?, ?)");
    const env: Env = {
      // The kit implements the subset of D1 used by the Worker.
      PREVIEWS: database as unknown as D1Database,
      RELEASE_ASSETS: bucket,
      ASSET_PUBLIC_BASE_URL: settings.publicUrl.origin,
      GITHUB_CACHE: {
        async get<T>(key: string) {
          const value = cacheGet.get(key)?.value;
          return typeof value === "string" ? JSON.parse(value) as T : null;
        },
        async put(key, value) { cachePut.run(key, value); },
      },
      RELEASE_ATTESTATION_MODE: "signature",
      RELEASE_LIMITS: { attestations: Infinity, mirrorDownloads: Infinity },
      GITHUB_TOKEN: settings.githubToken,
      GITHUB_OIDC_AUDIENCES: settings.audiences,
      GITHUB_OIDC_REPOSITORY_ID: String(RS_KEY_REPOSITORY_ID),
      GITHUB_OIDC_WORKFLOW_REF: `${RS_KEY_REPOSITORY}/.github/workflows/preview-publish.yml@refs/heads/main`,
      PREVIEW_ARCHIVE_UPLOADS_ONLY: true,
      READ_ONLY: settings.readOnly,
      UPSTREAM_SIGNAL: shutdown.signal,
    };
    const legacy = { ...env, PAGES_REDIRECT_ORIGIN: settings.publicUrl.origin };
    const background = new Set<Promise<unknown>>();
    const context: WorkerContext = {
      passThroughOnException() {},
      waitUntil(promise) {
        background.add(promise);
        void promise.catch(() => console.error("Background request failed.")).finally(() => background.delete(promise));
      },
    };
    const cron = cronRunner(async (name) => {
      const jobs: Promise<unknown>[] = [];
      await api.scheduled({ cron: name }, env, { ...context, waitUntil: (job) => jobs.push(job) });
      const results = await Promise.allSettled(jobs);
      if (name === CLEANUP_PREVIEWS_CRON && !shutdown.signal.aborted) {
        await cleanupOrphanedPreviews(database.sqlite, bucket, shutdown.signal);
      }
      if (results.some(({ status }) => status === "rejected")) throw new Error("Scheduled job failed.");
    }, (name) => {
      if (!shutdown.signal.aborted) console.error(`Scheduled job failed (${name}).`);
    });

    async function route(request: Request, oldHost: boolean): Promise<Response> {
      const { pathname } = new URL(request.url);
      if (env.READ_ONLY === "1" && pathname.startsWith("/api/") &&
          !["GET", "HEAD", "OPTIONS"].includes(request.method)) return readOnlyResponse();
      if (pathname === "/api/previews" && request.method === "POST" &&
          request.headers.get("Content-Type")?.toLowerCase().startsWith("application/json")) {
        const length = request.headers.get("Content-Length");
        if (!length) return new Response(null, { status: 411 });
        if (Number(length) > MAX_METADATA_SIZE) return new Response(null, { status: 413 });
      }
      if (request.method === "PUT" && Number(request.headers.get("Content-Length")) > MAX_OBJECT_SIZE) {
        return new Response(null, { status: 413 });
      }
      if (oldHost && !pathname.startsWith("/api/")) {
        if (pathname === "/.well-known/security.txt" && oldContact && ["GET", "HEAD"].includes(request.method)) {
          return new Response(request.method === "HEAD" ? null : oldContact, {
            headers: {
              "Content-Type": "text/plain; charset=utf-8", "Content-Length": String(oldContact.length),
              "Cache-Control": "public, max-age=0, must-revalidate",
            },
          });
        }
        return api.fetch(request, legacy, context);
      }
      const releaseId = pathname.match(/^\/api\/assets\/(\d+)$/)?.[1];
      if (releaseId) return releaseDownload(request, env, bucket, { id: Number(releaseId) });
      const releaseKey = pathname.match(/^\/releases\/([0-9A-Za-z][0-9A-Za-z._-]{0,63})\/([0-9A-Za-z][0-9A-Za-z._-]{0,199})$/);
      if (releaseKey) return releaseDownload(request, env, bucket, { tag: releaseKey[1], name: releaseKey[2] });
      if (request.method === "OPTIONS" && /^\/api\/preview-(archives|assets)\//.test(pathname)) {
        return downloadPreflight();
      }
      if (pathname.startsWith("/previews/")) {
        if (request.method === "OPTIONS") return downloadPreflight();
        const key = pathname.slice(1);
        return downloadPreview(request, env, key, async (row, headers) => {
          const bytes = await readVerifiedObject(bucket, key, row).catch(() => null);
          return bytes ? downloadResponse(request, bytes, row.sha256, headers) : new Response(null, { status: 502 });
        });
      }
      if (pathname.startsWith("/api/")) {
        const response = await api.fetch(request.method === "HEAD" && pathname === "/api/releases"
          ? new Request(request, { method: "GET" }) : request, env, context);
        if (pathname === "/api/releases") {
          response.headers.set("X-Content-Type-Options", "nosniff");
          response.headers.set("Access-Control-Allow-Origin", "*");
          if (response.ok && response.headers.get("Cache-Control") !== "no-store") {
            response.headers.set("Cache-Control", "public, max-age=60, must-revalidate");
          }
        }
        return response;
      }
      return serveSite(request);
    }

    const handle = async (incoming: IncomingMessage, outgoing: ServerResponse) => {
      const host = incoming.headers.host?.toLowerCase();
      const oldHost = host === settings.legacyUrl?.host && settings.legacyUrl !== null;
      const site = oldHost ? settings.legacyUrl! : settings.publicUrl;
      const method = incoming.method ?? "GET";
      try {
        let response: Response;
        if (incoming.url === "/healthz" && (method === "GET" || method === "HEAD")) {
          response = new Response("ok\n", { headers: { "Cache-Control": "no-store" } });
        } else if (host !== site.host || !incoming.url?.startsWith("/")) {
          response = new Response(null, { status: 421 });
        } else {
          const init: RequestInit & { duplex?: "half" } = { method, headers: requestHeaders(incoming, settings) };
          if (method !== "GET" && method !== "HEAD") {
            init.body = Readable.toWeb(incoming) as ReadableStream;
            init.duplex = "half";
          }
          response = await route(new Request(site.origin + incoming.url, init), oldHost);
        }
        outgoing.writeHead(response.status, Object.fromEntries(response.headers));
        if (response.body && method !== "HEAD") {
          await pipeline(Readable.fromWeb(response.body as import("node:stream/web").ReadableStream), outgoing);
        } else {
          await response.body?.cancel();
          outgoing.end();
        }
      } catch {
        if (!outgoing.headersSent) outgoing.writeHead(500).end();
        else outgoing.destroy();
      }
    };
    const requests = new Set<Promise<void>>();
    const server = createServer({ requestTimeout: 120000 }, (incoming, outgoing) => {
      const pending = handle(incoming, outgoing).finally(() => requests.delete(pending));
      requests.add(pending);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(settings.port, settings.host, () => {
        server.off("error", reject);
        resolve();
      });
    });
    const timer = settings.readOnly === "1" ? undefined : setInterval(() => cron.tick(), 1000).unref();
    let closing: Promise<void> | undefined;
    return {
      address: server.address(),
      close() {
        closing ??= (async () => {
          clearInterval(timer);
          shutdown.abort();
          const deadline = setTimeout(() => server.closeAllConnections(), 25000).unref();
          await new Promise<void>((resolve) => server.close(() => resolve()));
          clearTimeout(deadline);
          await Promise.all([cron.drain(), Promise.allSettled(requests)]);
          await Promise.allSettled(background);
          database.close();
        })();
        return closing;
      },
    };
  } catch (error) {
    database.close();
    throw error;
  }
}
