// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { load } from "js-yaml";

export function frontendSpec(source, preview = "https://flash.rskey.dev") {
  const spec = load(source);
  spec.servers = [{ url: "https://flash.rskey.dev", description: "Verified release mirror" }];
  spec.info.description = [
    "Download verified releases from flash.rskey.dev. The mirror refreshes at deployment.",
    `Preview builds and storage inventory use ${preview}. Follow the download redirect and check the archive and UF2 hashes.`,
  ].join("\n\n");
  for (const [path, item] of Object.entries(spec.paths)) {
    if (path === "/api/releases" || path === "/api/assets/{assetId}") {
      delete item.servers;
    } else {
      item.servers = [{ url: preview, description: "Preview and storage API" }];
    }
  }
  const catalog = spec.paths["/api/releases"].get;
  spec.paths["/api/previews"].post.description +=
    `Request a token with audience ${preview}/api/previews. Send both upload requests directly without following redirects.`;
  spec.paths["/api/storage/releases"].get.description =
    "Lists release objects in R2. Static release files appear in GET /api/releases only.";
  catalog.description = "The mirror checks the release signatures and files at deployment. Verify the attestation and file hashes before use.";
  delete catalog.responses["200"].headers["X-RS-Key-Cache"];
  delete catalog.responses["502"];

  const download = spec.paths["/api/assets/{assetId}"].get;
  download.operationId = "downloadReleaseAsset";
  download.summary = "Download a verified release file by ID";
  download.description = "Use an asset ID from GET /api/releases. Check the file size and SHA-256 against the signed release.";
  download.parameters = download.parameters.filter((parameter) => parameter.in !== "query");
  download.responses = { "200": download.responses["200"], "404": { description: "Unknown asset ID." } };
  return spec;
}
