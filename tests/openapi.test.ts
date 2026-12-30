import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { frontendSpec } from "../scripts/frontend-openapi.mjs";

const documentedPaths = [
  "/api/releases",
  "/api/assets/{assetId}",
  "/api/previews",
  "/api/previews/{buildId}",
  "/api/previews/{buildId}/archive",
  "/api/preview-assets/{assetId}",
  "/api/preview-archives/{buildId}",
  "/api/storage/releases",
  "/api/storage/previews",
];

describe("OpenAPI documentation", () => {
  it("defaults all public operations to the project domain", async () => {
    const source = await readFile(new URL("../public/openapi.yml", import.meta.url), "utf8");
    const spec = frontendSpec(source);
    expect(JSON.stringify(spec)).not.toMatch(/rskey-assets\.cofob\.dev|rskey\.fob\.wtf/);
    expect(spec.paths["/api/previews"].post.description).toContain("https://flash.rskey.dev/api/previews");
    const listing = spec.paths["/api/storage/releases"].get.responses["200"];
    expect(listing.content["application/json"].examples.page.value).toEqual({ items: [], nextCursor: null });
    for (const path of documentedPaths) {
      const item = spec.paths[path];
      for (const method of ["get", "post", "put"]) {
        if (!item[method]) continue;
        const servers = item[method].servers ?? item.servers ?? spec.servers;
        expect(servers.map(({ url }: { url: string }) => url)).toEqual(["https://flash.rskey.dev"]);
      }
    }
  });

  it("uses the mirror for releases and the preview service for every storage and preview request", async () => {
    const source = await readFile(new URL("../public/openapi.yml", import.meta.url), "utf8");
    const preview = "https://preview.example.org";
    const spec = frontendSpec(source, preview);
    expect(spec.servers[0].url).toBe("https://flash.rskey.dev");
    expect(Object.keys(spec.paths)).toEqual(documentedPaths);
    for (const path of documentedPaths) {
      const item = spec.paths[path];
      const release = path === "/api/releases" || path === "/api/assets/{assetId}";
      for (const method of ["get", "post", "put"]) {
        if (!item[method]) continue;
        const servers = item[method].servers ?? item.servers ?? spec.servers;
        expect(servers.map(({ url }: { url: string }) => url)).toEqual([release ? "https://flash.rskey.dev" : preview]);
      }
    }
    const download = spec.paths["/api/assets/{assetId}"].get;
    expect(download.parameters).toEqual([{ $ref: "#/components/parameters/AssetId" }]);
    expect(download.responses["200"]).toBeDefined();
    expect(download.responses["307"]).toBeUndefined();
    expect(spec.paths["/api/previews"].post.requestBody.required).toBe(true);
    expect(spec.paths["/api/preview-archives/{buildId}"].get.responses["307"]).toBeDefined();
  });

  it("documents every public API path and redirect response", async () => {
    const specification = await readFile(new URL("../public/openapi.yml", import.meta.url), "utf8");
    expect(specification).toContain("openapi: 3.1.0");
    for (const path of documentedPaths) expect(specification).toContain(`  ${path}:`);
    expect(specification).toContain('"307": { $ref: "#/components/responses/AssetRedirect" }');
    expect(specification).toContain("https://flash.rskey.dev/previews/");
    for (const path of ["/api/releases", "/api/assets/{assetId}"]) {
      expect(specification).toContain(`  ${path}:\n    servers:\n      - url: /`);
    }
    expect(specification).toContain("serverVerification:");
    expect(specification).toContain("AntiRollbackEpochRecommendation:");
    expect(specification).toContain('antiRollbackEpoch: { $ref: "#/components/schemas/AntiRollbackEpochRecommendation" }');
  });

  it("loads the public specification from the Swagger page", async () => {
    const page = await readFile(new URL("../app/docs/swagger.tsx", import.meta.url), "utf8");
    expect(page).toContain('url="/openapi.yml"');
    expect(page).toContain("<SwaggerUI");
  });
});
