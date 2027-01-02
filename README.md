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

## Container image

Release images for Linux amd64 and arm64 are published to
`ghcr.io/rs-key/flasher`. Set the public URL and mount a volume for the database
and objects.

```sh
docker run --rm -p 8080:8080 -v flasher-data:/data \
  -e PUBLIC_URL=http://localhost:8080 ghcr.io/rs-key/flasher:latest
```

To enable anonymous pulls, set the package visibility to Public after the first
publish. [GitHub Container Registry documentation](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry#pushing-container-images)

## Linux archive

Download and verify `rs-key-flasher-VERSION.tar.gz` from
[Releases](https://github.com/RS-Key/flasher/releases). Extract it and run this
command from the extracted directory with Node.js 26.

```sh
PUBLIC_URL=http://localhost:8080 node dist/native/cli.js serve
```

The image and archive contain the static site from their build. The running
server refreshes the verified firmware catalog, so new firmware releases appear
without a new image or archive.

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
