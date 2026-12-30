// Publish verified releases with the pages. Preview storage stays on its own origin.
import { runnerImport } from "vite";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dump } from "js-yaml";
import { frontendSpec } from "./frontend-openapi.mjs";

const value = process.env.VITE_FLASHER_API_BASE;
if (!value) throw new Error("Set VITE_FLASHER_API_BASE to the API origin, for example https://rskey.fob.wtf.");
const api = new URL(value);
if (value !== api.origin) throw new Error(`VITE_FLASHER_API_BASE must be an origin without a path: ${api.origin}`);

const build = spawnSync("npm", ["run", "build"], { stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

await runnerImport("./scripts/export-releases.ts", { configFile: false, envDir: false });

const specification = new URL("../dist/client/openapi.yml", import.meta.url);
const source = readFileSync(specification, "utf8");
writeFileSync(specification, dump(frontendSpec(source, api.origin), { noRefs: true }));
