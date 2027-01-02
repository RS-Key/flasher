// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { extname, join, relative, resolve } from "node:path";

const contentTypes: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/vnd.microsoft.icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webm": "video/webm",
  ".woff2": "font/woff2",
  ".yml": "text/yaml; charset=utf-8",
};

function parseHeaders(source: string) {
  const rules: { pattern: string; headers: Headers }[] = [];
  for (const raw of source.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    if (line === raw) {
      rules.push({ pattern: line, headers: new Headers() });
    } else {
      const colon = line.indexOf(":");
      rules.at(-1)?.headers.append(line.slice(0, colon), line.slice(colon + 1).trim());
    }
  }
  return rules;
}

export async function staticSite(root: string) {
  root = resolve(root);
  const files = new Map<string, { bytes: Uint8Array<ArrayBuffer>; etag: string }>();
  for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
    const name = relative(root, join(entry.parentPath, entry.name));
    if (!entry.isFile() || name.split("/").some((part) => part.startsWith(".")) &&
        name !== ".well-known/security.txt" || name === "_headers") continue;
    const bytes = await readFile(join(root, name));
    files.set("/" + name, { bytes, etag: `"${createHash("sha256").update(bytes).digest("hex")}"` });
  }
  const headersFile = await readFile(join(root, "_headers"), "utf8");
  const rules = parseHeaders(headersFile);
  for (const path of ["/index.html", "/docs.html", "/preview.html", "/404.html"]) {
    if (!files.has(path)) throw new Error(`The static export is missing ${path}.`);
  }

  return (request: Request): Response => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
    }
    const url = new URL(request.url);
    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      return new Response(null, { status: 400 });
    }
    // Workers Static Assets uses auto-trailing-slash on the exported HTML.
    const base = path.replace(/(?:\/index(?:\.html)?|\.html|\/)$/, "") || "/";
    if (path === "/index" || path !== base && !files.has(path) && files.has(base + ".html") ||
        path.endsWith(".html") && files.has(path)) {
      return new Response(null, { status: 307, headers: { Location: base + url.search } });
    }
    let filePath = path === "/" ? "/index.html" : files.has(path) ? path : path + ".html";
    let status = 200;
    if (!files.has(filePath)) {
      filePath = "/404.html";
      status = 404;
    }
    const { bytes, etag } = files.get(filePath)!;
    const headers = new Headers({
      "Content-Type": contentTypes[extname(filePath)] ?? "application/octet-stream",
      ETag: etag,
    });
    if (!request.headers.has("Authorization") && !request.headers.has("Range")) {
      headers.set("Cache-Control", "public, max-age=0, must-revalidate");
    }
    for (const { pattern, headers: values } of rules) {
      if (pattern === path || pattern.endsWith("*") && path.startsWith(pattern.slice(0, -1))) {
        values.forEach((value, name) => headers.set(name, value));
      }
    }
    if (status === 200 && request.headers.get("If-None-Match") === etag) {
      return new Response(null, { status: 304, headers });
    }
    headers.set("Content-Length", String(bytes.length));
    return new Response(request.method === "HEAD" ? null : bytes, { status, headers });
  };
}
