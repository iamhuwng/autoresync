# Release & External Environment Boundaries

External cloud infrastructure, project boundaries, quota limits, and remote-state rules outside repository code. Inherits the active **Project Lifecycle Posture** in [`AGENTS.md`](../../AGENTS.md). For deploy/rollback commands, see [`.agents/skills/release-safety/SKILL.md`](../../.agents/skills/release-safety/SKILL.md).

## 1. Firebase Projects & Local Dev / Spare QA

| Environment | Firebase Project | Hosting / URL | Purpose |
|---|---|---|---|
| **Production** | `temp-a1437` | `https://hocthem.net` (`luyentap-web-prod`, Cloudflare Workers Static Assets) · legacy `https://kahut1.web.app` 301-redirects | Deployed app (posture in [`AGENTS.md`](../../AGENTS.md)) — protect Tier-1 `$0` billing, security rules, and working live behavior; never run destructive experiments from feature branches or local dev |
| **Spare QA** | `luyentap-pdf-qa-20261021` | `http://localhost:5173–5182` | Default `npm.cmd run dev` & `preview:spare` target; avoids headless Google OAuth blocks (no hosted Spare site, no Spare `luyentap-release.json`, and no Spare `r2-backup-worker`) |
| **Emulators** | Disposable local | `npm.cmd run dev:emulators` | Fully offline RTDB/Firestore/Auth emulator run (`npm.cmd run firebase:bootstrap-local`) |

- **Localhost URL policy:** Always use `http://localhost:<port>/login` (never `127.0.0.1`). Teacher default is `5173`; student default is `5174`; `npm.cmd run dev -- --port auto` selects a free port in the whitelisted `5173–5182` CORS pool supported by `luyentap-qualification-upload-signer`.
- **Dev Quick Login recovery:** `npm.cmd run spare:sync-from-live --only auth` intentionally strips `passwordHash` and `salt`. After any confirmed Spare sync, run `npm.cmd run spare:provision-dev-accounts` to restore `teacher@test.com` / `student@test.com` credentials and `/users/{uid}` profiles (the helper hard-refuses `temp-a1437`). Never copy R2/B2 media objects during Spare sync.

## 2. Hosting, Workers & Rules Promotion Boundaries

- **Production Hosting:** Publishes `dist/` to Cloudflare Workers Static Assets (`luyentap-web-prod` on `https://hocthem.net`, `cloudflare/wrangler.web.jsonc`) exclusively from protected `main` via manual dispatch of `.github/workflows/release-promotion-phase3.yml` (never deploy prod Hosting directly from a feature branch; hotfixes require `scripts/hotfix-prepare.mjs` + `--allow-non-main`). Legacy `https://kahut1.web.app` runs the static 301 redirect config (`firebase.kahut1-redirect.json`).
- **Cloudflare Workers (`npm.cmd run deploy:worker -- --list` for current registry):**
  - **Non-deployable production proxy:** **`luyentap-notification-firestore-qa`** (`deployable: false`, external-DO proxy bound to Production notification/homework/enrollment URLs) — never overwrite via generic deploys and never send `X-Request-Id` headers to it.
  - **Irreversible DO rollback floor:** `--apply-do-migration <tag>` sets a hard Cloudflare rollback floor (for `thcs-gemma` `v1-ai-quota-ledger`, never roll back past `f0148437-f752-45d2-b83d-b797b3c0e827`; on rollback/return run `POST /ai/keys/reconcile`).
  - **Combined rollback order:** When rolling back both Hosting and a Worker together, roll Hosting back first and verify readback before rolling back the Worker.
- **`workerd` & Wrangler traps:** Inside Workers (`workerd`), never invoke detached `fetch` (`TypeError: Illegal invocation`), use `fetch(..., { redirect: 'manual' })` (`workerd` rejects `redirect: 'error'`), return `503` (never `401`) on upstream OAuth/JWKS failures, and send `Access-Control-Request-Method` on CORS `OPTIONS` probes. `--dry-run` masks first-deploy `secrets.required` failures (`64`-binding & CPU Free caps are enforced by `repo-policy-guardrails.test.mjs`).
- **Sync traps:** Regenerate `cloudflare/notification-release/notification-command-active.mjs` when TS notification sources change; keep `scripts/release-hosting-dependencies.mjs` synced for Worker-imported `*.domain.ts`; never point `scripts/spare-dev-config.mjs` at an unbootstrapped Worker URL; keep optional vars commented in `env.example.txt`.

## 3. External Platform Quotas & Sunsets

- **Cloudflare Workers Free caps (50 subrequests / 10ms CPU):** Heavy multi-source workloads (backup ZIPs, multi-unit PDF publishing, multi-student Book fanout) hit these limits—never build self-calling Worker chains; split into idempotent client-driven steps.
- **Gemini US Relay (Vercel Hobby `iad1`):** `thcs-gemma` routes Gemini calls via `vercel/gemini-relay` (`https://luyentap-gemini-relay.vercel.app/generateContent`, pinned to `iad1` US East to avoid Cloudflare `HKG` geo-blocks).

## 4. Storage & Static Asset Hosting Boundaries

- **Strict R2 metering boundary (no hard stop):** R2 bills past free allowances (`10 GB` storage, `1M` Class A writes, `10M` Class B reads/mo). **NEVER** place frontend bundles, fonts, icons, repo-shipped UI/3D assets, or heavy Book PDFs/external audio in R2. Reserve R2 strictly for low-volume dynamic images (`avatars/`, `images/`, `book-covers/`, `announcements/` on `https://media.hocthem.net`, keeping legacy `pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev` enabled until legacy links clear; overwritable singletons like `avatars/{uid}/avatar` use `max-age=300, must-revalidate`), scoped private listening audio (`luyentap-listening-audio-private`), and backups (`r2-backup-worker`). Keep heavy Book PDFs & external audio in OCI/B2 (`audio.hocthem.net`).
- **Static assets (`dist/`) & staging trap:** Ship all frontend/UI/3D assets in `dist/` (tiered `Cache-Control`, `! Cache-Control` detach, `404`+`no-store` missing assets, `0` Worker invocations without `run_worker_first`, and `25 MiB` per-file / `2,000`-file / `256 MiB` limits are mechanically enforced by `cloudflare-web-headers-policy.test.mjs`, `web-static-fallback-worker.test.mjs`, `release-evidence.mjs`, and `repo-policy-guardrails.test.mjs`). Never overwrite shipped versioned packs under `/assets/student-world/<version>/*`. `firebaseRuntimeConfig.js` auto-switches to Spare only on `*.web.app`—never deploy prod `dist/` to a custom staging hostname without `build:spare`.

## 5. Diagnostics, Harness & Remote-State Proof

- **Google Cloud CLI first:** For GCP, Gemini, Vertex, API-key restrictions, IAM, or service enablement issues, diagnose with `gcloud` before editing code or rotating keys: `gcloud auth list`, `gcloud config get-value project`, `gcloud services api-keys list/describe`, `gcloud services list --enabled`.
- **Windows x64 / `workerd` runtime proof:** On Wrangler, `workerd`, or Miniflare startup/binary errors, inspect `npm.cmd run tooling:doctor` and `node -p "process.arch + ' ' + process.execPath"` before modifying Worker application code.
- **Remote-state & harness proof:** Verify the test runner executed the target tests with zero skipped emulator branches before calling a failure a product bug. Local tests, builds, localhost checks, and `--dry-run` outputs NEVER prove deployed remote state—claims about live rules, Hosting, Workers, or R2 require direct provider readback; otherwise report `BLOCKED` or `UNVERIFIED`.
