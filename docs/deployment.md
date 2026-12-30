# Deployment

The service runs on Workers Free. The pages are exported at build time and Static Assets serves them, so a page view does not start the Worker. Select one of two layouts:

| Layout | Commands | Use |
| --- | --- | --- |
| Complete | `npm run deploy` | Pages, API, and storage in one account |
| Hybrid | `npm run deploy:frontend` | Pages and verified releases in one account, previews served by a separate API |

Set `CLOUDFLARE_ACCOUNT_ID` for each command when you use more than one account. Set the `GITHUB_TOKEN` secret on the Worker that has the API. Without it, GitHub applies the rate limit to the shared Cloudflare addresses and refreshes can fail.

## Complete layout

`wrangler.jsonc` configures this layout. Create the storage and add the IDs to the file:

```sh
wrangler kv namespace create GITHUB_CACHE
wrangler d1 create rs-key-flasher-previews
wrangler d1 migrations apply rs-key-flasher-previews --remote
wrangler r2 bucket create rs-key-flasher-release-assets
wrangler r2 bucket cors set rs-key-flasher-release-assets --file asset-storage-cors.json
wrangler secret put GITHUB_TOKEN
```

Connect a public domain to the bucket and set it in `ASSET_PUBLIC_BASE_URL`. If this domain cached objects before the CORS policy was applied, purge that hostname.

The old domain needs only a redirect rule in its zone (Rules, Redirect Rules) and a proxied DNS record. Use the expression `http.host eq "rskey.fob.wtf" and not starts_with(http.request.uri.path, "/api/")` and this dynamic target, with "Preserve query string" off:

```
concat("https://flash.rskey.dev", http.request.uri.path, "?from_old_domain=true&", http.request.uri.query)
```

Do not redirect `/api/` while the RS-Key publisher uses the old address. An HTTP client removes the `Authorization` header when a redirect goes to a different host.

## Hybrid layout

- `wrangler.api.jsonc` configures the API, the storage, and the scheduled jobs. It redirects page requests to `PAGES_REDIRECT_ORIGIN` and adds `from_old_domain=true`. It never redirects `/api/`.
- `wrangler.frontend.jsonc` serves the pages, `/api/releases` and `/api/assets/{id}` at `flash.rskey.dev`. `VITE_FLASHER_API_BASE` selects the separate preview and storage API, by default `https://rskey.fob.wtf`.

The [API reference](https://flash.rskey.dev/docs) uses the release mirror as its default server. Use the asset ID from the manifest to download a release file. Check its size and SHA-256 against the signed release. Preview and inventory requests use the server listed on each path in [OpenAPI](https://flash.rskey.dev/openapi.yml). Updating the frontend leaves the preview upload handler in place.

Run `npm run deploy:frontend` after each firmware release. The build reads the public GitHub catalog, verifies the signed release statements against the live tags and checks every file by size and SHA-256. It rechecks files in `work/release-assets/` before reuse. An invalid signature or file stops the build before upload. The browser also verifies the selected release and download.

Check the newest stable tag in `https://flash.rskey.dev/api/releases`, the **Release verified** status, and a fresh emulator session at `https://demo.rskey.dev/`. A release update requires no preview API deployment. For a build without publishing, run `VITE_FLASHER_API_BASE=https://rskey.fob.wtf npm run build:frontend`.

For an initial split of a combined Worker, deploy in this sequence.

1. `npm run deploy:api:with-pages` keeps the pages on the old domain and adds CORS to the API.
2. `npm run deploy:frontend` publishes the new domain. Test it.
3. `npm run deploy:api` starts the redirect. To stop it, do step 1 again.

The first API deployment deletes the `PreviewArchiver` Durable Object class. You cannot restore it with `wrangler rollback`. The class has no data.

## Security contacts

The frontend serves `public/.well-known/security.txt`. The API deployment
serves `api-public/.well-known/security.txt` before redirecting page requests.
Keep the contact, policy and expiration in sync and use each host's own
HTTPS URL for `Canonical`. Verify a plain text response on each host after
deployment.

For the hybrid layout, publish `storage-public/.well-known/security.txt` as
the single object `.well-known/security.txt` on the configured asset host
with content type `text/plain; charset=utf-8`. Check the bucket's public
hostname first. If it differs, update the canonical URL before uploading.
For the complete layout, serve the old host's contact before its redirect
rule if that host remains active.

## Preview archives

The RS-Key publisher sends one `tar.zst` archive for each build. The API stores it and does not decompress it. The browser verifies the SHA-256 of each file.

Deploy the API and frontend before switching the CI publisher. Current previews
contain eight images (`default`, `pqc`, `fips-pqc`, `display`, `2mb`, `16mb`, `romu`
and `token2-pico`). The API and both archive readers also accept the previous
complete set of 20 images. Mixed and incomplete sets are rejected.

The API also accepts the earlier upload with separate files, but this upload can exceed the CPU limit of Workers Free. On Workers Paid, the optional archiver Worker compresses these builds in a Cloudflare Container and removes the separate files after 24 hours:

```sh
wrangler queues create rs-key-preview-tasks-dlq
wrangler queues create rs-key-preview-tasks
npm run deploy:archiver
```

The privileged `preview-publish` workflow authenticates with a short-lived GitHub Actions OIDC token. The Worker verifies GitHub's signature, the dedicated audience, the `RS-Key/RS-Key` repository name, the repository and owner IDs, and the publisher workflow ref on `main`. Preview publishing does not use a shared secret.

## Release data

The hybrid site publishes a snapshot with the frontend. Its `refreshedAt` records the build time. Only the standalone API Worker has hourly jobs to refresh the list and mirror missing assets. That Worker reports stale data after 24 hours without a successful refresh.

GitHub stopped serving the original release attestations after the repository transfer.
`lib/legacy-release-bundles.json` contains the 32 signed bundles through `v0.5.0` from the last verified flasher catalog before the transfer.
The loader checks the live Git tag digest and release ID against the pins in `lib/repository.ts` before using a bundle.
New releases must have an attestation from `RS-Key/RS-Key`. The archive never authorizes preview uploads.

`RELEASE_ATTESTATION_MODE` selects the check in the Worker:

- `claims` (default) checks that the attestation describes the repository, the tag, and the SHA-256 of every asset. It does not verify the signature.
- `signature` also verifies the keyless signature. One release needs more CPU time than Workers Free permits, so use this mode only on Workers Paid. `wrangler.api.jsonc` uses it because the API account is on Workers Paid.

The browser always verifies the signature before it trusts a release. `serverVerification` in `/api/releases` shows which check the Worker completed.

`lib/github-trusted-root.json` contains the GitHub Sigstore trust root used for offline verification. Refresh it with a current `gh attestation trusted-root` result when GitHub rotates this root.

## Preview archive WASM

The generated Rust/WASM fallback is committed, so a normal build does not need Rust. To regenerate it, install Rust 1.98.0, `wasm32-unknown-unknown`, and `wasm-bindgen-cli` 0.2.127, then run `npm run wasm:build`.
