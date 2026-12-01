# Releasing Cursor Buddy

## What runs automatically

| Workflow | When | What it does |
|---|---|---|
| `CI` (`.github/workflows/ci.yml`) | every push to `main`, every pull request, by hand | `node --test` on `windows-latest` and `ubuntu-latest`, then a smoke launch on Windows: `npm ci` and `node scripts/smoke-launch.mjs`, which passes when the app logs `Cursor Buddy started` and is still running 8 s later |
| `Release` (`.github/workflows/release.yml`) | a pushed `v*.*.*` tag, or by hand | Checks the tag matches `package.json` and that `CHANGELOG.md` has the version, runs the tests, builds the NSIS installer, checks the signature and `latest.yml`, writes `SHA256SUMS.txt`, and keeps everything as a workflow artifact for 30 days |

The smoke launch only proves the app boots. Codex sign-in, the hotkey, speech models (CI can't download them)
and agents are not exercised, so a Windows check by hand is still part of each release.

## Shipping a version

1. Set `version` in `package.json` (`npm version X.Y.Z --no-git-tag-version`) and replace `Unreleased` with the
   date in `CHANGELOG.md`. Merge to `main`.
2. Actions → **Release** → Run workflow on `main` with **publish** ticked (or push a `vX.Y.Z` tag to only build).
3. The `publish` job waits for approval on the `release` environment. Approve it.
4. It creates a **draft** release `vX.Y.Z` in `cursor-buddy-releases` with the installer, blockmap,
   `latest.yml`, checksums and the changelog section. Installed copies only see **published** releases.
5. Download the installer from the draft, install it on Windows, check the basics, then press **Publish**.
   Installed copies update within 6 hours.

To undo before step 5, delete the draft. After publishing, ship a fixed higher version; don't delete a release
people may already be updating from.

## One-time setup (repository owner)

- **`release` environment** (Settings → Environments → New environment): add yourself as a required reviewer
  and limit it to the `main` branch. Put `RELEASES_TOKEN` here, not in repository secrets.
- **`RELEASES_TOKEN`**: a fine-grained personal access token with **Contents: Read and write** on
  `CosmonautJones/cursor-buddy-releases` only. The workflow's own token can't write to another repository.
- **Code signing (optional, recommended)**: repository secrets `WIN_CSC_LINK` (the `.pfx` file as base64, e.g.
  `[Convert]::ToBase64String([IO.File]::ReadAllBytes('cert.pfx'))`) and `WIN_CSC_KEY_PASSWORD`. electron-builder
  signs with them; the workflow fails if a certificate is set but the installer isn't validly signed. Without
  them the build is unsigned, says so in a warning and in the release notes, and SmartScreen warns users.
  Certificates issued since mid-2023 usually live on a hardware token or a cloud HSM and can't be exported as a
  `.pfx`; for those, use Azure Trusted Signing (`win.azureSignOptions` in electron-builder) or the vendor's
  signing service instead, which needs a small change to the build step.

Nobody in this repo, human or agent, should paste these secrets into chat, code or logs.

## Building locally

`npm run dist` builds `dist\Cursor-Buddy-Setup-<version>.exe` and `latest.yml` without publishing.
`npm run release` builds and uploads to `cursor-buddy-releases` with `GH_TOKEN` set; since 0.8.0 that also
creates a **draft** (`releaseType: draft` in `package.json`), so it still needs Publish by hand. Prefer the
workflow: it runs the tests first and records checksums.

On Linux, `npm ci` needs `--onnxruntime-node-install-cuda=skip` (onnxruntime-node tries to download CUDA
binaries that 404). Windows needs nothing extra.
