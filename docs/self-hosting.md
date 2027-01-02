# Self-host RS-Key Web Flasher

Build with Node.js 26. The Node process serves the Vinext export, verifies the release
catalog, mirrors release files, and runs the preview API. Nginx terminates HTTPS.
Run one instance per database and object store.

## Install

Download `rs-key-flasher-VERSION.tar.gz` and `SHA256SUMS` from the same
[GitHub release](https://github.com/RS-Key/flasher/releases).

```sh
sha256sum -c SHA256SUMS
tar -xzf rs-key-flasher-VERSION.tar.gz
cd rs-key-flasher-VERSION
PUBLIC_URL=https://flash.rskey.dev LEGACY_PUBLIC_URL=https://rskey.fob.wtf node dist/native/cli.js serve
```

The archive runs on Linux amd64 and arm64 with Node.js 26. It includes the
runtime dependencies and the `import` and `check-objects` commands. Run these
commands from the extracted directory.

The same files are in `ghcr.io/rs-key/flasher:VERSION` for both architectures.
The image listens on port 8080 and runs as UID and GID 10001. Use a volume at
`/data`, or a host directory writable by that user. Grant that user read access
to the mounted export. With S3 storage, pass
`-e OBJECT_DIR=` along with the S3 settings.

```sh
docker run --rm -v flasher-data:/data -v "$PWD/dump.sql:/dump.sql:ro" \
  ghcr.io/rs-key/flasher:VERSION import /dump.sql /data/flasher.sqlite
docker run --rm -p 127.0.0.1:8080:8080 -v flasher-data:/data \
  -e PUBLIC_URL=https://flash.rskey.dev -e LEGACY_PUBLIC_URL=https://rskey.fob.wtf \
  ghcr.io/rs-key/flasher:VERSION
```

Each image or archive contains the static site from its build. The server
refreshes and verifies new firmware releases while it runs, without a new build.

## Build from source

```sh
npm ci
npm run build:native
PUBLIC_URL=https://flash.rskey.dev LEGACY_PUBLIC_URL=https://rskey.fob.wtf npm run start:native
```

The build produces `dist/client` and `dist/native`. Keep both, along with `migrations/`,
`api-public/`, `package.json`, and the production dependencies. Run from the checkout
or the root of the installed copy. Deploys using Wrangler still use their existing build commands.
If you change the public hostname, set `SITE_URL` to `PUBLIC_URL` at build time
for page metadata and update the appropriate security contact. Leave
`VITE_FLASHER_API_BASE` unset for same-origin preview requests.

## Settings

| Environment variable | Purpose | Default |
| --- | --- | --- |
| `HOST`, `PORT` | HTTP listen address and port | `127.0.0.1`, `8080` |
| `PUBLIC_URL` | Public site and storage download origin | Required |
| `LEGACY_PUBLIC_URL` | Second origin for the API, security contact and page redirects | Disabled |
| `CLIENT_IP_HEADER` | Accept one IP from this request header. Configure nginx to overwrite it | Disabled |
| `DATABASE_PATH` | SQLite path | `work/flasher.sqlite` |
| `STATIC_DIR` | Directory with the Vinext export | `dist/client` |
| `OBJECT_DIR` | Directory that holds objects under their original keys | `work/objects` |
| `S3_ENDPOINT` | S3 origin, for example `https://s3.example.org` | Disk storage |
| `S3_BUCKET`, `S3_REGION` | Bucket and signing region for path-style S3 | Required for S3 |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | S3 credentials scoped to the bucket | Required for S3 |
| `GITHUB_TOKEN` | GitHub API token for public release and tag reads | Anonymous GitHub limits |
| `GITHUB_OIDC_AUDIENCES` | Comma-separated list of exact publisher audiences | `/api/previews` on each configured origin |
| `READ_ONLY` | Set to `1` to freeze writes and skip jobs | Writable |

Store `GITHUB_TOKEN`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` in the
systemd environment file with restricted permissions. Leave `OBJECT_DIR` unset for
S3. Use a private, persistent filesystem for the database and disk objects. Disk
storage must support atomic rename from its staging directories. Keep the S3 bucket
private and allow the server to list, read, write, and delete objects. Size the
temporary filesystem for concurrent uploads and memory for concurrent verified
downloads. Each download verifies at most 96 MiB before it starts sending bytes.

Use the same nginx upstream for both domains. Preserve the request `Host`, allow up
to 96 MiB per request, and keep the native listen port private. For example, set
`proxy_set_header Host $http_host`. If you set `CLIENT_IP_HEADER=X-Real-IP`, set
`proxy_set_header X-Real-IP $remote_addr` on this ingress. The app builds its links
from the configured origins. `GET /healthz` is available on the local port.

A systemd unit can use `WorkingDirectory=/opt/rs-key-flasher`,
`ExecStart=/usr/bin/node dist/native/cli.js serve`, `StateDirectory=rs-key-flasher`,
`EnvironmentFile=/etc/rs-key-flasher.env`, and `Restart=on-failure`. Set the
database and disk object paths under the state directory. Use a dedicated unprivileged
service user. Systemd sends SIGTERM to stop the server. It stops accepting requests,
drains handlers and background work, and closes SQLite.

The UTC jobs refresh the signed release catalog on the hour, mirror releases at
minute 20, and clean previews at 03:40. Cleanup also removes unreferenced
`previews/` objects older than 370 days. S3 writes use a staged single PUT.
The native publisher accepts the current JSON and `tar.zst` flow. Individual UF2
objects already in the database remain readable. Cloudflare still supports the
older multipart upload and has its own archiver.

## Cutover

1. Build the native target and prepare the service, database path, bucket or object
   directory, and TLS ingress. Keep `READ_ONLY=1` until the data and routes are
   ready. Start the server only after the database import. For a test run, import
   to a separate path and use a separate bucket or directory.
2. Copy the original release-assets bucket to the new storage. Configure rclone
   remotes for source R2 and target path-style S3. Keep the root of each bucket
   as the transfer root, so keys remain identical. For disk, use the absolute
   object directory in place of `target:flasher`.

   ```sh
   rclone copy old-r2:rs-key-flasher-release-assets target:flasher --metadata
   ```

3. Set `READ_ONLY=1` on the API, frontend and archiver Workers. Pause delivery to
   the archiver queue and wait for in-flight uploads and archiving to finish.
   The queue consumer delays messages while frozen. A long pause at the queue
   avoids using retries. Confirm upload requests return 503 with `Retry-After`.
4. Export the D1 database from the account that served the old API. Use a Wrangler
   export or a SQLite copy. Import to a new path on the native host.

   ```sh
   wrangler d1 export rs-key-flasher-previews --remote -c wrangler.api.jsonc --output dump.sql
   node dist/native/cli.js import dump.sql /var/lib/rs-key-flasher/flasher.sqlite
   ```

   The import preserves the D1 migration ledger, compares table counts, and
   checks integrity and foreign keys before publishing the database. Repeat an
   import to a new path. Stop the service before replacing any database.
5. Repeat the rclone copy while the source is frozen to pick up changes.
   Compare objects with the imported database. The audit reads each referenced
   object and verifies size and SHA-256. It exits unsuccessfully for missing
   objects or mismatched bytes. It counts every unreferenced key as extra,
   including release mirrors and the storage security contact. Add
   `--show-keys` to list affected keys in a private terminal.

   ```sh
   node dist/native/cli.js check-objects /var/lib/rs-key-flasher/flasher.sqlite
   ```

6. Start the service and test both virtual hosts through nginx before switching
   traffic. Check `/healthz`, `/docs`, `/preview`, a preview list and a real archive
   download. On a writable staging copy, verify a signed release catalog and
   download through `/api/assets/{id}` from the demo origin. A fresh read-only
   database needs an existing release cache to serve `/api/releases`.
7. Move both hostnames to the ingress and enable writes on the native service.
   Keep the former hostname serving `/api/` and redirecting pages. Keep the old
   OIDC audience until the publisher changes `PREVIEW_API_URL` in
   `.github/workflows/preview-publish.yml` to
   `https://flash.rskey.dev/api/previews`. The publisher requests a token for
   that URL. Check a real CI upload and all eight firmware downloads before
   removing the old audience. `PREVIEW_PAGE_URL` stays on the main host.
   No webhook or OAuth redirect URL is used by this publisher.
8. Keep the original databases and buckets for rollback. If existing links to
   `rskey-assets.cofob.dev` need to follow the migration, keep its TLS and
   security contact and redirect the original release and preview object paths
   to the same paths on the main host. New download links go through the app.

### Second account

The owner of the frontend account must export its D1 database with
`wrangler.frontend.jsonc` and copy its private `rs-key-flasher-previews` bucket
to separate staging storage. Verify that export and its objects independently.
Compare builds by `(run_id, run_attempt)`, including repository, commit,
variants, hashes, and archive metadata, before merging.

Keep the canonical build ID and preserve its related pull requests, availability
and expiration. Resolve divergent records for the same run explicitly. Numeric
`preview_assets.id` values can collide between accounts. Keep the IDs already
in use on the hostname that will serve existing links and assign unused IDs to
conflicting rows from the other account. Plan redirects for any published URLs
that must retain a conflicting ID on the other hostname. Copy unshared objects
with their original keys, compare bytes when keys overlap, keep one migration
ledger, and check counts and foreign keys on the merged copy. Run the object
audit again before cutover.

### Rollback

Freeze native writes and scheduled work, then wait for in-flight requests.
If native accepted uploads, export those changes and copy their objects back
before reopening Cloudflare. Reconcile IDs, hash conflicts, and preview
expirations on a copy first. Restore both DNS routes and the previous publisher
URL and audience, lift the Worker freeze, and resume the archiver consumer.
Verify the upload and download paths. Keep a database snapshot and its matched
object inventory for each side until rollback is complete.
