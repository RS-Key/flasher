// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 RS-Key contributors

import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ConnectDrawing } from "../app/illustrations/drawings";

// At full press the arrow has no translation. Account for both 3-unit strokes.
it.each(["stick", "romu", "display"] as const)("leaves air between the BOOT arrow and the %s outline", (model) => {
  const svg = renderToStaticMarkup(<ConnectDrawing model={model} activity="idle" />);
  const path = svg.match(/ d="M([\d.]+) ([\d.]+)([vhV])(-?[\d.]+)m-?8/)!;
  const [, x, y, command, length] = path;
  const tip = command === "V" ? Number(length) : Number(command === "h" ? x : y) + Number(length);
  const gap = model === "display" ? tip - 131 : model === "romu" ? tip - 94 : 44 - tip;
  expect(gap).toBeGreaterThanOrEqual(6);
});
