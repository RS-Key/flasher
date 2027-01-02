// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { build } from "vite";

await build({
  configFile: false,
  envDir: false,
  publicDir: false,
  build: {
    ssr: "native/cli.ts",
    target: "node26",
    outDir: "dist/native",
    emptyOutDir: true,
  },
});
