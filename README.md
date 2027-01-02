# RS-Key Web Flasher

Download, sign, and flash [RS-Key](https://github.com/RS-Key/RS-Key) firmware on RP2350 devices from the browser: **[flash.rskey.dev](https://flash.rskey.dev/)**

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-dark.png">
  <img src="docs/screenshot-light.png" alt="The flasher with three steps: firmware, board, and flash">
</picture>

Flashing requires a desktop Chromium browser. Secure Boot and OTP changes can be permanent, so read the warnings in the app first.

Use [a board link](https://flash.rskey.dev/?board=romu) to preselect a board on the release page.
The `board` parameter accepts `2`, `4` or `16` for flash size in MB, `romu`, `token2-pico`,
or `display` for the Waveshare Touch-LCD-2.8 V1 (CST328). V2 needs a
[separate build](https://docs.rskey.dev/guides/display.html#building-and-flashing).
The link only selects a board. Check the selection before connecting a device.

## Development

Requires Node.js 24.11 or newer.

```sh
npm install
npm run dev
npm run check
```

Use `npm run check:source` to run ESLint, TypeScript and Vitest in parallel.
`npm run check` then builds the site and verifies the exported pages.
Use `npm test` for Vitest alone.

See [Deployment](docs/deployment.md) for the Cloudflare setup and
[Self-hosting](docs/self-hosting.md) for Node.js and SQLite.

## Pre-commit checks

Install [Betterleaks 2.0.3](https://github.com/betterleaks/betterleaks/releases/tag/v2.0.3)
on your PATH and enable the [hook](.githooks/pre-commit) once per clone.

```sh
git config --local core.hooksPath .githooks
git hook run pre-commit
```

The hook scans the staged snapshot for secrets, redacts findings and
checks the diff for whitespace errors. Unstaged edits stay out of the checks.

Run `npm ci` first. The hook runs ESLint, TypeScript and Vitest.
Changes to `wasm/preview-archive/` also run Clippy and Rust unit tests.
Install the pinned Rust toolchain with Clippy and fetch the archive
dependencies once with
`cargo fetch --locked --manifest-path wasm/preview-archive/Cargo.toml`.
The scanner ignores only the exact fingerprint of the PEM formatting
template.

## License

[AGPL-3.0-only](LICENSE). Copyright © 2026 cofob (Egor Ternovoi) and RS-Key contributors.
