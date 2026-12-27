<!-- SPDX-License-Identifier: AGPL-3.0-only -->
<!-- Copyright (C) 2026 RS-Key contributors -->

# Working on the RS-Key Web Flasher

Read the [README](README.md) for the browser requirements. The browser
handles the board and signing flow. The [Worker](worker/) serves releases,
previews and archives. Keep private key material on the client.

## Follow the operation

| Change | Start here | Test |
|---|---|---|
| Board selection and progress | [App](app/) and [operation state](app/use-operation.ts) | [Board model](tests/board-model.test.ts), [boot cycle](tests/boot-cycle.test.ts) |
| Release identity and verification | [Releases](lib/releases.ts) and [attestation](lib/release-attestation.ts) | [Attestation fixtures](tests/release-attestation.test.ts) |
| Image and USB commands | [UF2](lib/uf2.ts), [PICOBIN](lib/picobin.ts) and [PICOBOOT](lib/picoboot.ts) | [UF2](tests/uf2.test.ts) and [USB](tests/picoboot.test.ts) |
| Provisioning | [Provisioning](lib/provisioning.ts) and [OTP](lib/otp.ts) | [Provisioning](tests/provisioning.test.ts) and [OTP](tests/otp.test.ts) |
| Preview downloads | [Archive reader](wasm/preview-archive/) and [storage](worker/storage.ts) | [Archive](tests/preview-archive.test.ts) and [storage](tests/storage.test.ts) |

## Working discipline

- **Define the observable result.** Trace the public entry point to its owner
  and callers. State assumptions that affect the outcome. Resolve ambiguity
  about compatibility, data loss or permissions before changing behavior.
- **Keep the diff surgical.** Check the working tree first. Preserve unrelated
  edits. Separate refactoring from behavior changes. For a shared contract,
  check every reader and writer, including older persisted data.
- **Prove the fix.** Start with the smallest failing case through the affected
  interface. Read the assertion and confirm it fails for the reported reason.
  Keep a regression test that fails if the fix is removed. For a new guard,
  pass a deliberately bad input through the command or CI step that calls it.
- **Report evidence.** Match the relevant CI checks. Give the commands, results
  and untested cases. Distinguish a build from a runtime test. Keep changes
  local unless the maintainer explicitly requests a commit, push or release.

## Code style

- **KISS and YAGNI.** Use the smallest change that covers the whole contract,
  including errors, cancellation and cleanup. Use existing idioms. Add a
  configuration option or abstraction only when a current caller needs it.
- **DRY.** Give each shared rule, limit and status mapping one owner. Use
  domain names and units for constants. Derive expected test values
  from the contract so the same bug cannot change both sides of a test.
- **Model state explicitly.** Use typed values for decisions. Translate them
  into labels and colors at the UI boundary. Test invalid transitions and
  late replies when an operation can be cancelled or retried.
- **Make effects visible.** Keep parsing, validation and formatting free of
  writes and network calls. Name operations that change state. Preserve the
  cause of an error and test any intentional fallback.
- **Keep modules focused.** Put a new command, codec or screen beside its
  peers. Explain a constraint or design decision in at most three lines
  per comment. Move longer explanations into the relevant guide.
- **Justify dependencies.** Check the license, build hooks and lockfile impact.
  Preserve attribution and follow nearby SPDX headers for new source files.

## Safety and compatibility

- Treat releases, previews and local files as distinct sources. Keep the
  verified release bound to the expected repository, workflow, tag and
  artifact digest. Test a valid fixture and one mismatch at a time.
- Bound archive expansion and validate image addresses before any erase or
  write. Reject the wrong target. Exercise disconnect, cancellation and
  read-back failure with a fake transport. Check the calls it received.
- Keep irreversible steps and their warnings explicit. Never retry a write
  automatically when the device may have accepted it. Do not send secrets
  to a Worker or put them in logs, screenshots, traces or test fixtures.
- Use synthetic inputs. Real device writes, signing, OTP changes, deployment
  and remote storage or database changes require explicit authorization.

## Local checks

Use Node.js 24.11 or newer. From a checkout with the lockfile installed, run

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

When the archive reader changes, rebuild it with `npm run wasm:build` before
testing the browser consumer. For a UI change, check the selected board,
warnings, focus order and recovery from cancellation in both themes.
Keep generated files tied to their sources. See [deployment](docs/deployment.md)
for the service layout. Deployment commands are outside the local checks.
