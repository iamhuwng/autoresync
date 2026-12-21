---
name: release-safety
description: Use this skill when preparing, assessing, deploying, recovering, or verifying a LuyenTap release across Hosting, Cloudflare Workers, Firebase rules, indexes, or the spare project.
---

# LuyenTap Release Safety Commands

Executable commands for Hosting, Cloudflare Workers, Firebase rules/indexes, and Spare QA. Inherit the active **Project Lifecycle Posture** in [`AGENTS.md`](../../../AGENTS.md) and read [`release-and-environments.md`](../../../documentation/ops/release-and-environments.md) before mutating or claiming deployed state.

## Hosting (`temp-a1437` / `https://hocthem.net` via Cloudflare `luyentap-web-prod`)

```powershell
git status --short --branch
npm.cmd run tooling:doctor
node scripts/release-check.mjs --mode release --target hosting --base <live_sha> --observe-hosting --env-fingerprint <production-env-sha256> --json
```

- Routine publication: manual `publish` dispatch in `.github/workflows/release-promotion-phase3.yml` from protected `main` (builds once, reads back `http://localhost:5173`, publishes `npm run build:production` + `npm run deploy:hosting -- --deploy-built`).
- Hotfix prep: `scripts/hotfix-prepare.mjs`; intentional non-main deploys require `--allow-non-main`.
- Resume interrupted readback: `npm.cmd run release:verify-existing -- --operation-id <uuid> --expected-revision <40-hex-sha>`
- When rolling back both Hosting and a Worker together, roll back Hosting first:

```powershell
node scripts/tooling-where.mjs --exec cloudflare-wrangler versions deploy <prior-version-id>@100% --config cloudflare/wrangler.web.jsonc --message rollback:<prior-version-id> --yes
```

## Cloudflare Workers

```powershell
npm.cmd run deploy:worker -- --list
npm.cmd run deploy:worker -- <service> --dry-run
npm.cmd run deploy:worker -- <service>
```

- Live production deploys require clean `HEAD === origin/main` (`--allow-non-main` for authorized hotfixes); `--skip-tests`, `--allow-dirty`, and `--offline` are restricted to `--dry-run`.
- `luyentap-notification-firestore-qa` is `deployable: false` — never overwrite.
- New Worker bootstrap: append `--bootstrap-new-worker` (plus `--secrets-file <outside-checkout-path>` when `secrets.required` is declared).
- New Durable Object class: append `--apply-do-migration <latest-tag>`, record `rollbackFloorVersionId`, and never roll back past that floor (Cloudflare hard-rejects rollbacks across DO migrations). Before `--apply-do-migration`, verify `pwd` and `git rev-parse HEAD` match the intended commit; if a pre-behavior rollback floor version was missed, upload a forward fix above the DO floor with `wrangler versions upload` (NOT `deploy`).
- Before deploying a Worker with shared request-parsing/middleware changes, run its full Worker Vitest suite (`node scripts/tooling-where.mjs --exec cloudflare-vitest run --config cloudflare/vitest.<worker>.config.mjs` on `C:`, keeping GREEN `cloudflare/__tests__/*.test.js` separate from RED negative-control `test/upload-worker-security.test.js`) and boot-check locally in `workerd` (pass `--persist-to "$env:TEMP\..."` on Windows to avoid SQLite `MAX_PATH` crashes).
- Roll back a Worker from repo root:

```powershell
node scripts/tooling-where.mjs --exec <wrangler-tool> versions deploy <priorVersion>@100% --config <package>/<config> --message rollback:<priorVersion> --yes
```

## Firebase Rules & Indexes

```powershell
npm.cmd run deploy:rules -- --dry-run --only database
npm.cmd run deploy:rules -- --only firestore:rules
npm.cmd run deploy:rules -- --only firestore:indexes
npm.cmd run deploy:rules -- --all
```

- Restore a known-good rules revision: `git checkout <known-good-revision>` then `node scripts/deploy-firebase-rules.mjs --only <target> --allow-non-main`.
- Never invoke raw `firebase`/`firebase.js`; always use `node scripts/tooling-where.mjs` with Temurin Java 21 (`$env:USERPROFILE\.jdks\temurin-21\bin`) prepended on Windows for emulator-gated `deploy:rules`.

## Spare Project (`luyentap-pdf-qa-20261021`)

```powershell
npm.cmd run dev -- --port auto
npm.cmd run build:spare
npm.cmd run preview:spare -- --port auto
node scripts/release-spare-readback.mjs http://localhost:<port>
npm.cmd run spare:sync-from-live -- --dry-run
npm.cmd run spare:provision-dev-accounts
```

## Stop Conditions

Treat `BLOCKED`, `UNVERIFIED`, and `REVIEW_REQUIRED` as non-deployed states. Never infer remote state from local tests or dry-runs; attach dated release evidence to the PR/workflow run and verify live state via direct provider readbacks.
