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
- **`workerd` & Wrangler hard traps:** Inside Workers (`workerd`), never invoke detached `fetch` (`TypeError: Illegal invocation`), use `fetch(..., { redirect: 'manual' })` (`workerd` rejects `redirect: 'error'`), return `503` (never `401`) on upstream OAuth/JWKS failures, and send `Access-Control-Request-Method` on CORS `OPTIONS` probes. Keep Free Workers within the **64 `vars` + `secrets.required` cap** (error `10055`); `--dry-run` masks first-deploy `secrets.required` failures.
- **Sync traps:** Regenerate `cloudflare/notification-release/notification-command-active.mjs` when TS notification sources change; keep `scripts/release-hosting-dependencies.mjs` synced for Worker-imported `*.domain.ts` files; never point `scripts/spare-dev-config.mjs` at an unbootstrapped Worker URL; keep optional vars commented in `env.example.txt`.

## 3. External Platform Quotas & Sunsets

- **Cloudflare Workers Free caps (50 subrequests / 10ms CPU):**
  - Heavy multi-source workloads (e.g., full RTDB+Firestore backup ZIPs, 3+ unit Component-PDF publishing, or multi-student Book Homework fanout) hit the 50-subrequest ceiling or CPU limit. Never build self-calling Worker chains; split into idempotent client-driven steps (or upgrade to Workers Paid).
- **Gemini US Relay (Vercel Hobby `iad1`):** Production `thcs-gemma` routes Google AI Studio Gemini calls through `vercel/gemini-relay` (`https://luyentap-gemini-relay.vercel.app/generateContent`, pinned to `iad1` US East to avoid Cloudflare `HKG` geo-blocks). Legacy `deno/gemini-relay` has been retired and removed from the repository.

## 4. Storage & Static Asset Hosting Boundaries

- **Strict R2 metering boundary (no hard stop):** Cloudflare R2 bills overage past free allowances (`10 GB` storage, `1M` Class A writes, `10M` Class B reads/month) with no hard stop (even with `$0` egress).
  - **NEVER place frontend bundles, fonts, icons, or repo-shipped UI/3D assets in R2.**
  - Reserve R2 strictly for low-volume dynamic user-uploaded images (`avatars/`, `images/`, `book-covers/`, `announcements/`) in bucket `kahoot-media` via custom domain `https://media.hocthem.net` (keep legacy `https://pub-9785039d4a7e4f76b2446f9fae6b2ca1.r2.dev` enabled until legacy stored links are normalized/migrated), plus scoped private listening audio (`luyentap-listening-audio-private`) and scheduled backups (`r2-backup-worker`).
  - Keep heavy dynamic teacher-uploaded Book PDFs and external audio in OCI Object Storage / Backblaze B2 (`audio.hocthem.net` proxy).
- **Static asset hosting & quotas (`dist/`):**
  - Ship all frontend code and repo-shipped UI/3D assets in `dist/` (served in production on Cloudflare Workers Static Assets via `luyentap-web-prod` at `https://hocthem.net`).
  - Cloudflare Workers Static Assets Free provides unlimited static requests and bandwidth with hard platform limits of **`25 MiB` per file**, `20,000` files per version, and `100` retained versions (keep release footprints within `2,000` files / `256 MiB` total for manifest & readback budgets).
  - Omit `run_worker_first` for static frontend assets so existing assets and `Sec-Fetch-Mode: navigate` SPA routes serve directly from Cloudflare's edge with **`0` Worker compute invocations**.
- **Caching, immutability & missing-asset `404` invariants:**
  - **Missing `/assets/*` and `/fonts/*` MUST return HTTP `404` + `Cache-Control: no-store`:** Never rewrite missing assets to `200 OK` `/index.html` or let a fallback inherit an `immutable` cache header.
  - **Tiered `Cache-Control` (never mark overwritable or unhashed paths `immutable`):**
    - HTML / SPA routes (`index.html`, `/`, app routes): `no-cache, must-revalidate`.
    - Content-hashed Vite bundles (`/assets/*.js`, `/assets/*.mjs`, `/assets/*.css`) and explicitly versioned immutable asset packs (e.g., `/assets/student-world/<version>/*` — never overwrite a shipped versioned path in place): `public, max-age=31536000, immutable`.
    - Unhashed repo static assets (`/fonts/**`, `/assets/material-test-types/**`, `/vite.svg`): `public, max-age=86400, stale-while-revalidate=604800`.
    - Overwritable R2 singletons (e.g., `avatars/{uid}/avatar`): `public, max-age=300, must-revalidate`.
    - Release manifest (`/.well-known/luyentap-release.json`) and `404.html`: `no-store`.
  - **Cloudflare `_headers` rule:** Always emit `! Cache-Control` before overriding `Cache-Control` on more-specific paths (Cloudflare appends rather than replaces headers by default), and exclude `_headers` from `/.well-known/luyentap-release.json`.
  - **Staging & `public/` blindspots:** `src/services/firebaseRuntimeConfig.js` auto-switches to Spare only on `*.web.app`—never deploy `dist/` to a custom staging hostname without `build:spare` (`dist-spare/`). `scripts/check-bundle-budget.mjs` does **not** guard `public/` files copied into `dist/`—audit `public/assets/**` and delete superseded proof folders before merge.

## 5. Diagnostics, Harness & Remote-State Proof

- **Google Cloud CLI first:** For GCP, Gemini, Vertex, API-key restrictions, IAM, or service enablement issues, diagnose with `gcloud` before editing code or rotating keys: `gcloud auth list`, `gcloud config get-value project`, `gcloud services api-keys list/describe`, `gcloud services list --enabled`.
- **Windows x64 / `workerd` runtime proof:** On Wrangler, `workerd`, or Miniflare startup/binary errors, inspect `npm.cmd run tooling:doctor` and `node -p "process.arch + ' ' + process.execPath"` before modifying Worker application code.
- **Harness vs product failure:** Before calling a failed test/emulator/build a product bug, verify the runner actually discovered and executed the target tests with zero skipped emulator branches.
- **Remote-state proof boundary:** Local tests, local builds, localhost browser checks, and `--dry-run` outputs NEVER prove deployed remote state. Claims about live Firebase rules, Hosting, Workers, or R2 require direct provider readback (active version ID, module SHA-256, bindings, `OPTIONS` probe, or live URL verification); otherwise report `BLOCKED` or `UNVERIFIED`.
