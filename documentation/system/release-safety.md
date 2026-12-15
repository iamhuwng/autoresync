# Release safety workflow

This document describes the active LuyenTap release-safety workflow. The executable
scripts and workflows are authoritative. The root [AGENTS.md](../../AGENTS.md) is
the single canonical instruction file for every agent. Dated evidence and historical
measurements live in [`documentation/release-audits/`](../release-audits/), and do not
replace current provider readback.

## Operating rules

- Use a clean checkout and the exact protected `main` revision for production work.
- Observe the live provider state before selecting a release base. Local tests, builds,
  dry-runs, and screenshots do not prove deployed state.
- Keep production, qualification, and local credentials separate. OIDC credentials
  and temporary environment files stay outside the checkout.
- Record the prior provider version or verified first-deploy absence before mutation. A rollback is a
  provider operation and does not undo data migrations or object changes.
- Scope checks to the changed service. A Hosting observation does not qualify a Worker,
  Firebase rules, storage, Functions, or data migration change.

See [integration and normal release selection](integration-releases.md) for source
selection and change-impact routing.

The active implementation map is scripts/release-check.mjs for assessment,
scripts/release-plan.mjs for read-only planning, and
scripts/release-hosting-dependencies.mjs for changed-backend observations.
scripts/deploy-live.mjs owns Hosting build, publication, and recovery.
scripts/release-evidence.mjs and scripts/release-provider-readback.mjs own
artifact validation, manifest polling, and Firebase or Cloudflare readback.

### Provider checks and credentials

Use the repository-owned Firebase and Cloudflare readback tools with the scoped OIDC
identities. Keep tokens, service-account files, and generated environment files outside
the checkout. A provider readback is required before claiming current state, and a
local or dry-run result cannot substitute for it.

#### Cloudflare read-only token (`LUYENTAP_RELEASE_CLOUDFLARE_READ_TOKEN`)

`LUYENTAP_RELEASE_CLOUDFLARE_READ_TOKEN` must be a tightly scoped **read-only**
Cloudflare Custom API Token. Never use a Global API Key or write/edit permissions.
Do not add CI auto-rotation because storing token-edit plus GitHub secrets-write
credentials expands the blast radius.

The exact minimum scopes required by `scripts/release-provider-readback.mjs` are:

- Account `e41db829dabe9993f03674afdfd56510` only: `Workers Scripts: Read`,
  `Workers R2 Storage: Read`, and `Account Settings: Read`.
- Zone `1aae6fb9889672cf695927eb575a5bbe` only: `Zone: Read` and
  `Workers Routes: Read`.

Use a **90–365 day** TTL. A 90-day TTL with an 80-day reminder cadence is a practical
choice. To rotate, update the repository secret and dispatch read-only `operation=health`
on `.github/workflows/release-promotion-phase3.yml` from `main` to confirm provider
readback:

```powershell
gh secret set LUYENTAP_RELEASE_CLOUDFLARE_READ_TOKEN --repo iamhuwng/autoresync
gh workflow run release-promotion-phase3.yml --repo iamhuwng/autoresync --ref main -f operation=health
```

## Routine Hosting release

The manual `workflow_dispatch` entry point is
`.github/workflows/release-promotion-phase3.yml`. It accepts `publish`, `health`,
`plan`, and `verify-existing` operations and runs only for protected
`refs/heads/main`.

### Read-only preflight

`health` and `plan` run the read-only `preflight` job under concurrency group
`luyentap-hosting-read-only`. It uses read-only OIDC federation configured by
`LUYENTAP_RELEASE_GOOGLE_WORKLOAD_IDENTITY_PROVIDER` and
`LUYENTAP_RELEASE_GOOGLE_SERVICE_ACCOUNT`, plus
`LUYENTAP_RELEASE_CLOUDFLARE_READ_TOKEN`. The job verifies the exact remote `main`,
checks the Firebase identity, and observes Hosting and any dependencies without
mutation. `plan` writes a read-only release plan. `health` checks provider access.
Only `health` tolerates confirmed absence of `luyentap-teacher-schedule` before its
first deploy. It reports the pending bootstrap and validates the Worker as soon as
it exists. Ambiguous reads fail closed. When schedule files change, `plan` and
`publish` require a verified deployment.
RTDB rules readback at `/.settings/rules.json` requires operator credentials and is
owned by `npm run deploy:rules`. System-flag readback is a separate operator-
credentialed operation, decoupled from the federated Hosting probes used by
`health`, `plan`, and `publish`.
RTDB rules use `/.settings/rules.json`, while system flags use
`/system_flags/listening_authoring_writes_enabled.json` and
`/system_flags/restore_in_progress.json`. The rules readback is owned by
`npm run deploy:rules`; `scripts/release-provider-readback.mjs` performs the
operator-credentialed system-flag reads when `rtdbFlags` is requested.
The `publish` path performs one full live Hosting manifest observation during
preflight and carries that receipt into serialized publication.

> **Secret parity note:** `operation=plan` reads the repository secret
> `LUYENTAP_RELEASE_ENV` (outside `environment: production` so read-only planning never
> triggers a post-launch production reviewer gate), while `operation=publish` reads
> `LUYENTAP_PRODUCTION_ENV` on `environments/production`. Whenever you update
> `LUYENTAP_PRODUCTION_ENV`, update `LUYENTAP_RELEASE_ENV` to match so `operation=plan`
> evaluates the exact same environment fingerprint.

### Serialized publish

`publish` runs `operation: publish` under `luyentap-hosting-production` with
`permissions: { contents: read, id-token: write }` and `environment: production`.
The workflow currently has no required reviewer during pre-launch. After launch, the
repository owner can re-attach a human-only required reviewer in GitHub Settings under
**Environments → production**, without changing this YAML.

The job performs these steps in order:

1. Verify `refs/heads/main`, `GITHUB_SHA`, and the remote protected `main` agree.
2. Federate to the production Firebase identity and keep credentials outside the
   checkout.
3. Observe the full live Hosting manifest once during preflight and retain
   `observation.fingerprint`.
4. Run the scoped assessment with the live revision as base.

   ```powershell
   node scripts/release-check.mjs --mode release --target hosting --base <live_sha> --observe-hosting --env-fingerprint <production-env-sha256>
   ```

   For this target, backend probes run only for backend files changed in
   `live_sha..HEAD`.
5. Build exactly once with `npm run build:production`.
6. Serve the resulting `dist/` on `http://localhost:5173`, run
   `node scripts/release-local-readback.mjs http://localhost:5173`, and run
   `assertHostingArtifact` against the same manifest and files.
7. Publish the checked artifact with
   `npm run deploy:hosting -- --deploy-built`. Before mutation, `--deploy-built`
   verifies lightweight provider release identity and manifest-fingerprint drift
   checks, reusing the preflight receipt for frontend-only Hosting changes when live
   state is unchanged. The deployment records the prior live version and polls
   Hosting with bounded exponential backoff for up to 90 seconds.
8. Append the released URL, source SHA, manifest SHA-256, operation ID, prior and live
   versions, and verified file count to `$GITHUB_STEP_SUMMARY`.

The summary includes this exact native rollback command:

```powershell
firebase hosting:clone temp-a1437:kahut1@<prior-version-id> temp-a1437:kahut1:live --project temp-a1437
```

If publication or readback is interrupted, resume the read-only verification with:

```powershell
npm run release:verify-existing -- --operation-id <uuid> --expected-revision <40-hex-sha>
```

The recovery operation verifies the live version and manifest without rebuilding or
redeploying. It accepts optional `operation_id`, `expected_manifest_sha256`, and
`expected_revision` inputs. `expected_revision` binds the readback to a specific
40-hex Git revision, and all three inputs are validated before provider readback.

For `target === 'hosting'` on protected `main`, the protected-main review uses scoped
`observeHostingDependencies()` probes and preserves hotfix comparisons without requiring
a manual review-card JSON file for frontend or Hosting-scoped backend changes.
For `target !== 'hosting'` (including `target === 'all'` and manual or hotfix full-stack
checks), the release checker requires an explicit compatibility review whenever
application frontend files (`src/`, `vite.config*`, or `index.html`) change, alongside
the service-specific evidence selected for the changed surfaces.

The first manifest-bearing bootstrap is build-only:

```powershell
npm run build:production -- --build-only
```

Local mutating `npm run deploy:hosting` runs require `HEAD` to match protected
`origin/main`. Intentional hotfix checkouts must pass `--allow-non-main`.

For an independent live-based correction, prepare a clean checkout with
`scripts/hotfix-prepare.mjs`, then run the hotfix assessment against the observed live
revision. Do not substitute a local parent commit for an unverified live source.

<a id="agent-verification-handoff"></a>
## Adaptive verification and self-judgment

Select tests proportionate to the changed surface. Focused tests, emulator checks, a
browser journey, provider readback, and a spare deployed origin apply when their
invariants are relevant. Verify localhost identity with `/__spare-dev-identity.json`
from `npm run dev`, or use
`node scripts/release-spare-readback.mjs http://localhost:<port>` for
`preview:spare`. For a built-site check, use a clean candidate,
`npm run build:production`, and `node scripts/release-local-readback.mjs
http://localhost:<port>`.

Capture a screenshot or short video for UI, layout, or transition flows when browser
automation can drive them. When third-party OAuth such as Google Sign-In blocks a
headless browser, record an explicit operator-confirmed verification note. Make an
explicit self-judgment or peer-agent judgment pass comparing actual behavior and
presentation with user expectations. Fix any mismatch and repeat verification before
deployment. Retain the source, manifest, environment fingerprint, test output, and
browser evidence with the review record. Check the same candidate again if source,
configuration, or live state changes. Dated evidence belongs in
`documentation/release-audits/`.

A release check can return `PASS`, `NOT_APPLICABLE`, `REVIEW_REQUIRED`, `UNVERIFIED`,
or `BLOCKED`. The latter three require the missing evidence or preparation to be
resolved before publication. Never replace provider readback with a caller-supplied
JSON assertion.

## Cloudflare Worker releases

Run `npm run deploy:worker -- <service>` (or `npm run deploy:worker -- --list` to list registered services), implemented by `scripts/deploy-worker.mjs`. The first eight rows are production Workers and the last three are spare Workers.

| Service | Wrangler configuration |
| --- | --- |
| `luyentap-book-pdf-prod` | `cloudflare/wrangler.book-pdf.jsonc` |
| `r2-upload-signer` | `cloudflare/wrangler.jsonc` |
| `r2-backup-worker` | `r2-backup-worker/wrangler.toml` |
| `luyentap-notification-command` | `cloudflare/wrangler.notifications.jsonc` |
| `thcs-gemma` | `cloudflare/wrangler.thcs-gemma.jsonc` |
| `luyentap-external-notifications` | `cloudflare/wrangler.external-notifications.jsonc` |
| `luyentap-student-agenda` | `cloudflare/wrangler.student-agenda.jsonc` |
| `luyentap-teacher-schedule` | `cloudflare/wrangler.teacher-schedule.jsonc` |
| `luyentap-qualification-upload-signer` | `cloudflare/wrangler.qualification.jsonc` |
| `luyentap-student-agenda-spare` | `cloudflare/wrangler.student-agenda-spare.jsonc` |
| `luyentap-teacher-schedule-spare` | `cloudflare/wrangler.teacher-schedule-spare.jsonc` |

`luyentap-notification-firestore-qa` has `deployable: false`. It is an external-DO
public-entry proxy and is intentionally blocked from generic overwrite.

The Worker lifecycle restricts `--skip-tests`, `--allow-dirty`, and `--offline` to
`--dry-run`. Live production Worker deploys (`environment: production`) verify that
`HEAD` matches protected `origin/main` (unless `--allow-non-main` is passed for an
authorized exception), while `--dry-run` and all spare Workers
remain allowed on feature branches. Standard live deploys require a clean Git tree,
run targeted Vitest tests, run
`wrangler deploy --dry-run` with `CLOUDFLARE_ACCOUNT_ID` pinned, capture and re-verify
the prior live version with `readProviderState`, verify the authenticated Wrangler
account with `wrangler whoami --json`, upload with `wrangler versions upload`, re-check
live state for concurrent drift, and promote with `wrangler versions deploy <id>@100%`.
Read back the version-addressed `/versions/:id?include=modules` response and hash every
returned module. Run a safe no-write `OPTIONS` smoke probe after promotion. Roll back
from the repository root with:

```powershell
node scripts/tooling-where.mjs --exec <wrangler-tool> versions deploy <priorVersion>@100% --config <package>/<config> --message rollback:<priorVersion> --yes
```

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

Local Worker tests and a Wrangler dry-run are not deployed-state proof.

## Firebase rules and indexes releases

Run `npm run deploy:rules`, implemented by `scripts/deploy-firebase-rules.mjs`.
Choose one target, `--only database`, `--only firestore:rules`,
`--only firestore:indexes`, or `--all`. Every target supports `--dry-run`; `--skip-tests`,
`--allow-dirty`, and `--offline` are restricted to `--dry-run`.

The lifecycle checks for a clean tree, verifies `HEAD` matches protected `origin/main`
on live non-`--dry-run` deploys (unless `--allow-non-main` is passed for an intentional
hotfix; `--dry-run` stays allowed on feature branches), validates local JSON, rules, and index schemas
(rejecting non-empty `fieldOverrides` until automated readback supports them), captures
and re-verifies prior live state against concurrent drift, runs scoped emulator security
tests with strict Vitest JSON report validation (zero skipped tests allowed), and
publishes with the repository Firebase CLI:

```powershell
firebase deploy --only <target> --project temp-a1437 --non-interactive
```

`database` runs `vitest.security-emulator.config.ts` inside `firebase emulators:exec --only database`,
and `firestore:rules` runs `homeworkFirestoreRules.test.ts` inside `firebase emulators:exec --only firestore`.
Post-deploy readback is bounded and polled. RTDB rules and Firestore rulesets are
compared by SHA-256. Firestore composite indexes must be `READY`, with `__name__`
normalized before comparison. Record the prior ruleset or index state. To restore a
known-good checked-out rules revision, pass the explicit non-main opt-in because the
guard otherwise requires protected `origin/main`:

```powershell
git checkout <known-good-revision>
node scripts/deploy-firebase-rules.mjs --only <target> --allow-non-main
```

## Parallel-worktree localhost and spare workflow

The spare project is `luyentap-pdf-qa-20261021` and the spare upload Worker is
`luyentap-qualification-upload-signer`. Use the native commands below:

```powershell
npm.cmd run dev
npm.cmd run dev -- --port 5174
npm.cmd run dev -- --port auto
npm.cmd run build:spare
npm.cmd run preview:spare -- --port auto
node scripts/release-spare-readback.mjs http://localhost:<port>
```

Teacher checks conventionally use `http://localhost:5173/login` and student checks
use `http://localhost:5174/login`. `--port auto` selects the first free port from the
whitelisted `5173–5182` localhost pool for concurrent worktrees. The spare
`luyentap-qualification-upload-signer` CORS policy matches `SPARE_ALLOWED_LOCALHOST_PORTS`,
while production `r2-upload-signer` remains restricted. `npm.cmd run dev` exposes
`/__spare-dev-identity.json`
for live worktree/port/project inspection, while clean `npm.cmd run preview:spare` builds
expose `/__spare-preview-identity.json` verified by
`node scripts/release-spare-readback.mjs http://localhost:<port>` across any valid
`http://localhost:<port>` origin.

Use `npm.cmd run spare:sync-from-live -- [--dry-run | --confirm-spare-overwrite]` for
an explicit refresh from `temp-a1437` to the spare project. It is dry-run by default,
reads and validates selected RTDB and Firestore scopes before any spare write,
synchronizes RTDB and Firestore with bounded HTTP request timeouts for Firestore
synchronization, and supports an explicitly confirmed Auth sync with `--only auth`.
A confirmed Auth sync exports Auth through the Firebase CLI before writing, while
dry-run Auth does not export. The command reports completed/remaining scopes on
partial write failures, hard-forbids R2 or B2 object copy, and preserves existing
shared media URLs as read-only references.
`spare:sync-from-live` uses Firebase CLI `database:get` and `database:set` for RTDB,
strips `passwordHash` and `salt` before `auth:import`, and performs upsert-only
Firestore writes that preserve existing spare-only documents.

Because a confirmed RTDB sync replaces the spare root, restore the disposable Dev
Quick Login identities and profiles afterward with:

```powershell
npm.cmd run spare:provision-dev-accounts
```

The helper hard-refuses `temp-a1437` and every project other than
`luyentap-pdf-qa-20261021`.

Related procedures are in the [qualification foundation runbook](qualification-foundation-runbook.md)
and [native development guide](native-development.md).

## Recovery and escalation

A deployment failure must leave an operation record, prior provider version, exact
source revision, and the readback result. Verify live state before retrying. Use the
Hosting clone, Worker version promotion, or Firebase provider recovery appropriate to
the service. A recovery readback confirms provider state and does not authorize a new
release.
