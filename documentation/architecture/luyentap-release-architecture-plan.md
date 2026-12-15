# LuyenTap release architecture plan

This plan is the concise source of truth for the active LuyenTap release architecture.
Executable workflows and scripts define behavior. The root [AGENTS.md](../../AGENTS.md)
is the single canonical instruction file for every agent. Verify live state via direct
provider readbacks and keep deployment evidence in PR/workflow outputs rather than
appending historical logs to this active plan.

## Objectives

- Keep source, build input, artifact, provider state, authorization, and recovery
  boundaries explicit.
- Select checks from the changed service instead of replaying a universal ceremony.
- Keep Hosting publication serialized and independently readable after mutation.
- Give Worker and Firebase rules/index releases their own native lifecycle and
  rollback evidence.
- Keep local and spare qualification isolated from production data and objects.

## Active release architecture

### Hosting publication

`.github/workflows/release-promotion-phase3.yml` is a manual dispatch on protected
`refs/heads/main`. `health` and `plan` use the read-only `preflight` job and
`luyentap-hosting-read-only`. `publish` is the only serialized Hosting writer under
`luyentap-hosting-production`. It federates through OIDC, observes the live manifest,
runs the scoped Hosting release check, builds once, reads the artifact over localhost,
publishes with `npm run deploy:hosting -- --deploy-built`, and polls readback for up to
90 seconds. `verify-existing` performs read-only recovery and never rebuilds or
redeploys.

The production summary reports the site URL, source SHA, manifest SHA-256, operation,
prior and live versions, and verified files. It includes native Hosting clone rollback
and `npm run release:verify-existing -- --operation-id <uuid>` recovery commands.

`target: hosting` changes on protected `main` use the protected-main review, scoped
`observeHostingDependencies()` probes, and hotfix preservation without a manual
review-card JSON file for frontend or Hosting-scoped backend changes. For checks outside
`target: hosting` (including `target: all` and manual or hotfix full-stack checks), an
explicit compatibility review is required when application frontend files (`src/`,
`vite.config*`, or `index.html`) change, alongside the service-specific evidence for
changed surfaces. The first manifest-bearing release uses
`npm run build:production -- --build-only`.

### Worker publication

`npm run deploy:worker -- <service>` calls `scripts/deploy-worker.mjs` (`--list` lists registered services).
The eight deployable production Workers are `luyentap-book-pdf-prod`,
`luyentap-external-notifications`, `luyentap-notification-command`,
`luyentap-student-agenda`, `luyentap-teacher-schedule`, `r2-backup-worker`,
`r2-upload-signer` and `thcs-gemma`. The three spare Workers are
`luyentap-qualification-upload-signer`, `luyentap-student-agenda-spare` and
`luyentap-teacher-schedule-spare`.

`luyentap-notification-firestore-qa` is marked `deployable: false`. It is an
external-DO public-entry proxy and cannot be generically overwritten. Worker release
restricts `--skip-tests`, `--allow-dirty`, and `--offline` to `--dry-run`, verifies
`HEAD` matches protected `origin/main` on live `production` deploys (with
`--allow-non-main` for authorized exceptions). Dry-runs and spare Workers can use
feature branches. The standard release pins
`CLOUDFLARE_ACCOUNT_ID`, verifies the authenticated Wrangler account via `whoami`, runs
clean-tree checks, targeted Vitest, Wrangler dry-run, prior-version capture, version
upload, pre-promotion drift re-check, 100% promotion, version-addressed module hash
readback, and a safe `OPTIONS` probe. The exact prior-version rollback is
`node scripts/tooling-where.mjs --exec <wrangler-tool> versions deploy <priorVersion>@100% --config <package>/<config> --message rollback:<priorVersion> --yes`.

Two cases use `wrangler deploy` directly and suppress the prior-version rollback command.

- For a new Worker, run `npm run deploy:worker -- <service> --bootstrap-new-worker --dry-run`
  online. If the config declares `secrets.required`, as both `luyentap-teacher-schedule`
  and `luyentap-teacher-schedule-spare` do, append `--secrets-file <outside-checkout-path>`
  for both the dry run and the authorized first deploy. Use a JSON object or dotenv
  `KEY=value` lines with a nonempty string for each required key. Bootstrap verifies
  the deployed `secret_text` bindings. Omit this flag on subsequent releases.
  Require consistent Cloudflare absence across script, deployments, settings,
  schedules, subdomain and service. An existing Worker uses the standard version path.
  For an authorized launch, omit `--dry-run`. Absence is checked again immediately
  before deployment. No prior version exists. Roll forward from a fixed commit with
  `npm run deploy:worker -- <service>`. Taking the script offline or deleting it
  requires explicit owner authorization.
- For a new Durable Object class, append `--apply-do-migration <latest-tag>` to the
  service command, including during bootstrap when applicable. Dry-run first.
  Verify the binding and migration tag, record `rollbackFloorVersionId` and never
  roll back past that floor. Use standard version promotion for later releases.

Both paths retain live account checks, 100% traffic verification, module SHA-256
readback and the `OPTIONS` probe.

### Firebase rules and indexes

`npm run deploy:rules` calls `scripts/deploy-firebase-rules.mjs`. It accepts
`--only database`, `--only firestore:rules`, `--only firestore:indexes`, or `--all`,
with `--dry-run` (restricting `--skip-tests`, `--allow-dirty`, and `--offline` to
`--dry-run`). The script verifies `HEAD` matches protected `origin/main` on live non-`--dry-run`
deploys (with `--allow-non-main` for intentional hotfixes, while keeping `--dry-run`
allowed on feature branches), validates local schemas (rejecting non-empty `fieldOverrides`),
runs both `database` and `firestore:rules` suites inside Firebase emulators (`emulators:exec`)
with strict zero-skip Vitest JSON report validation, captures and re-verifies live state
against concurrent drift before deploy, deploys to `temp-a1437`, and polls readback.
RTDB and Firestore rules use SHA-256 comparison. Composite indexes require `READY` state
with `__name__` normalization.

## Local and spare qualification

Use the spare Firebase project `luyentap-pdf-qa-20261021`, the matching spare Workers above, and the localhost commands in the
[qualification foundation runbook](../system/qualification-foundation-runbook.md).
Parallel worktrees use `npm.cmd run dev -- --port auto` and
`npm.cmd run preview:spare -- --port auto`, which select the first free port from the
whitelisted `5173–5182` localhost pool. The spare
`luyentap-qualification-upload-signer` CORS policy supports that pool while production
`r2-upload-signer` remains restricted. `npm.cmd run dev` serves
`/__spare-dev-identity.json` for live worktree/port/project inspection, while clean
`npm.cmd run preview:spare` builds serve `/__spare-preview-identity.json` verified with
`scripts/release-spare-readback.mjs`.

`npm.cmd run spare:sync-from-live -- [--dry-run | --confirm-spare-overwrite]` is the
explicit RTDB, Firestore, and optional Auth refresh from `temp-a1437` to the spare.
It is dry-run by default, reads and validates all selected scopes before any spare write,
enforces HTTP request timeouts, reports completed/remaining scopes on partial write
failure, forbids R2 and B2 object copy, and keeps existing shared media URLs read-only.
See the [native development guide](../system/native-development.md). See [release safety](../system/release-safety.md#cloudflare-read-only-token-luyentap_release_cloudflare_read_token)
for `LUYENTAP_RELEASE_CLOUDFLARE_READ_TOKEN` scoping and rotation.

## Boundaries and evidence

Hosting checks probe only backend services whose files changed in `live_sha..HEAD`.
A local test, build, screenshot, or dry-run cannot establish deployed state. Each
mutating service release records its prior state and independently reads back the
published version. Production authorization remains the repository owner's boundary.
Published state must be verified by direct provider readback and captured in PR/workflow outputs rather than appended as dated logs to this active plan.

For the operating recipes, see [release safety](../system/release-safety.md) and
[integration and normal release selection](../system/integration-releases.md).
