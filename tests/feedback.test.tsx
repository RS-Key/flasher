// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Notice } from "../app/ui/feedback";

it.each([
  ["warning", "status", "triangle-alert"],
  ["danger", "alert", "circle-x"],
] as const)("distinguishes a %s even without a heading", (tone, role, icon) => {
  const html = renderToStaticMarkup(<Notice tone={tone}>Check the file.</Notice>);
  expect(html).toContain('role="' + role + '"');
  expect(html).toContain("lucide-" + icon);
  expect(html).toContain('aria-hidden="true"');
  expect(html).toContain("Check the file.");
});
