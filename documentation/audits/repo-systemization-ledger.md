# Track B · Repository systemization ledger

Baseline on 2026-12-15 at `6287be48647c5518647613be333c0bdc3c8bad2f`. The [Track A rollout record](../release-audits/2026-12-15-teacher-overhaul-and-ai-gateway-production-rollout.md) owns production evidence and open stabilization checks.

## Resuming after interruption

1. Record date, `git rev-parse HEAD`, `git status --short --branch`, `git status --short --untracked-files=all` and both staged and unstaged diffs. Identify owners before editing. Preserve parallel work. Keep `book-pdf-preview/` and `feat/phase-b-book-recovery-store-cleanup` outside this program.
2. Repeat the inventory below at the current revision. Compare each row with source, callers, scripts, CI configuration and fresh execution where relevant. Distinguish tracked, untracked, generated and ignored files. Record differences and unclear ownership before acting.
3. Append dated observations with revision, scope, command, runtime, discovery, passes, failures, skips, exit status and evidence location. Keep earlier baselines intact. Mark stale claims unverified until reconciled. Update status and next action only for supported rows.
4. Recheck [Rule 19](../rules/infrastructure.md#rule-19) before closure. Review evidence and dependencies independently. An open row never grants deletion, deployment, staging or permission to start another program.

## Measures of success

Track unresolved links and inaccurate instructions, whether a new contributor can find the right authority, clean-checkout command reproducibility, expected versus executed tests per runner, current behavior covered by assertions and representative flows, and recurring failures caught by automated checks. File counts describe scope. There are no arbitrary file-count targets.

## Mechanical baseline

Count tracked paths with `git ls-tree -r --name-only HEAD -- documentation scripts cloudflare`. Group documentation recursively by first directory, retaining direct files separately. Match only direct children for Cloudflare config globs. Exclude pilot additions from this baseline.

| Documentation area | Files | Documentation area | Files |
| --- | ---: | --- | ---: |
| Direct files | 3 | SOP | 1 |
| architecture | 122 | design | 6 |
| legacy-reference | 527 | mockups | 60 |
| prd | 1 | release-audits | 56 |
| research | 1 | rules | 15 |
| samples | 3 | student-view | 5 |
| system | 9 | tasks | 484 |

Total documentation files **1,293**. Under `scripts/` there are **206**, including **57** in `scripts/__tests__/` (53 MJS, 3 TS, 1 JSON). Direct Cloudflare matches total **33** `wrangler*.jsonc` and **16** `vitest*.mjs`. Recursive disk scans can include dependencies.

Inspect `git ls-tree --name-only HEAD` for root candidates. Nine PNGs include `login-page.png` and `teacher-monitor-audio-proof.png`. Other candidates include `build_error.txt`, `build_log.txt`, `build_output.txt`, `eslint_output.txt`, `admin-vitest.json`, `output-tests.json`, `test_results_utf8.txt`, `commit_msg.txt`, `conversation-export-2026-04-07.md`, `old-dashboard.jsx` and `database.rules.backup-2026-02-02.json`. Check references, evidence retention, ownership and recovery use individually before proposing disposition.

## Live status

Baseline mechanical counts above are preserved at `6287be48647c5518647613be333c0bdc3c8bad2f`. Track B execution through `bf19d794039d9b3727f31d7307cc18ca5a8ecad4` (2026-12-15) landed six independently audited PRs (`#430`–`#435`).

| Work | State | Evidence and next check |
| --- | --- | --- |
| Representative Pilot | **Done** (`#430` · `65802853`) | Track A rollout record, ledger, [Infrastructure Rule 19](../rules/infrastructure.md#rule-19), [Teacher Workspace hub](../teacher-view/README.md), and `scripts/check-doc-links.mjs` merged (7/7 CI checks). |
| Program 1 · Root scratch & sensitive artifacts | **Done** (`#434` · `b675d170`) | Backed up (33/33 Git-blob SHA-256 verified at `C:\Users\Sanctuary\.luyentap\track-b-backups\program1-root-artifacts-2026-12-15\`) and removed 33 zero-caller root scratch/sensitive files including `mcp.json` and RTDB JSON exports; added root-anchored `.gitignore` rules (5/5 CI checks). **Follow-up:** operator should rotate `NEO4J_PASSWORD` from Git history. |
| Programs 2 & 3 · Living hubs, skills & rule retirement | **Done** (`#432` · `3066d648`) | Backed up (`C:\Users\Sanctuary\.luyentap\track-b-backups\program3-retired-rules-2026-12-15\`) and retired `temporary-prd0055-authority-sync-closure-lessons.md`; updated all active references to Rule 19 while preserving append-only historical read lists; aligned living hubs & two-root skill inventory in [documentation/README.md](../README.md); expanded `check:doc-links` to 39 files (6/6 CI checks). |
| Program 5A · Test ownership, Worker security & assertions | **Done** (`#431` · `80f1b804`) | Scoped `vitest.scripts.config.ts` strictly to 5 Vitest script files; wired 46 passing `node:test` files into `test:scripts:node` (`test:scripts` 483/483); fixed `cloudflare/vitest.security.config.mjs` (`THCS_GEMMA`) and pointed `deploy-worker.mjs` `r2-upload-signer` deploys at all 6 hardened `__tests__/*.test.js` suites (10/10 files, 194/194 tests); reconciled `notification-producer-inventory.md`, `__smoke` routes, and `ListeningPartsPanel.css`; wired `check:doc-links` into CI guardrails (10/10 CI checks). |
| Program 5B · Root `tsc` OOM & harness `EISDIR` | **Done** (`#435` · `bf19d794`) | Resolved dual-Zod expansion + unused declaration emit OOM in `tsconfig.json`, added `npm run typecheck` (**3,547 files, 0 errors**, ~1.87 GB), fixed 12 TS diagnostics cleanly without editing Mantine files, and fixed `scripts/harness/run-isolated.mjs` nested-repo `EISDIR` (`test:harness` **39/39**; 10/10 CI checks). |
| Program 6A · Orphan Wrangler configs & dead scripts | **Done** (`#433` · `adce4412`) | Live Cloudflare readback preserved all 12 protected configs, 6 still-live Workers, and `wrangler.ticket87-preview.jsonc` (19 retained total, down from 33). Backed up (32/32 binary-exact Git-blob SHA-256 verified at `C:\Users\Sanctuary\.luyentap\track-b-backups\program6a-wrangler-scripts-2026-12-15\`) and removed 14 absent `wrangler.ticket*` configs + 18 dead `scripts/` scratch files (`scripts/` reduced from 206 to 190; 7/7 CI checks). |
| Program 6B · Local/remote Git housekeeping | **Deferred (non-destructive)** | Read-only inventory confirmed 40+ local worktrees/branches exist on disk. `C:\repos\hocthem` (`feat/phase-b-book-recovery-store-cleanup`) and `C:\repos\hocthem\book-pdf-preview` remain completely untouched. Perform any branch/worktree pruning only in a separate explicitly approved pass with backups. |

## Post-Track-B snapshot (`bf19d794` · 2026-12-15)

- **Tracked counts:** `documentation/` **1,295** files, `scripts/` **190** files (down from 206), direct `cloudflare/wrangler*.jsonc` **19** files (down from 33), root directory entries **112** (33 root scratch/sensitive artifacts removed).
- **Verified gates on `main`:** `npm run check:doc-links` (39/39 files, 0 broken, enforced in CI), `npm run typecheck` (3,547 files, 0 errors), `npm run test:scripts` (483/483), `npm run test:harness` (39/39), `r2-upload-signer` hardened security suite (10/10 files, 194/194 tests).

## Remaining open follow-ups (explicitly deferred)

1. **Operator credential rotation:** Rotate `NEO4J_PASSWORD` (previously tracked in historical `mcp.json`, now removed from `HEAD` and ignored by `.gitignore`).
2. **Track A production bake checks (gates #6–#7):** Run authenticated live `POST /ai/run` smoke on `https://kahut1.web.app` and Reading V2 max-size `cpuTime <= 10ms` check before retiring legacy direct-provider callers (tracked in the [Track A rollout record](../release-audits/2026-12-15-teacher-overhaul-and-ai-gateway-production-rollout.md)).
3. **Legacy Mantine & super-admin deletion policy (Resolved 2026-12-16):** Mantine (`@mantine/*`, `postcss-preset-mantine`, `postcss-simple-vars`) has been fully retired and uninstalled across the repository with repo-wide zero-tolerance enforcement (`scripts/check-mantine-boundary.mjs`), and `src/components/admin/AdminCourseManagement.tsx` now handles `{ success: false }` errors from `archiveCourse`, `hardDeleteCourse`, and `restoreCourse` via the shared `toast` system. (RTDB super-admin deletion policy for archived courses containing protected Listening V2 links at `database.rules.json:470-476` remains a deliberate database-rule guardrail.)
4. **PRD-0062 pinned activation hashes:** `cloudflare/test/prd0062-m1-rule-enforced-composition.emulator.test.ts:259` (pinned historical rules hash) is an intentional activation-integrity pin; reconcile in a dedicated PRD-0062 activation PR after remote readback rather than relaxing assertions.
5. **Pre-existing `homeworkSubmissionService.test.ts` failures (3 tests):** Pending post-commit notification timeout, trusted Book progress projection read, and teacher Book progress bounded request (observed unchanged before and after Program 5B).

## Wave 4 full stale-repo cleanup (`chore/remove-stale-repo-artifacts` off `1498ae0b` · 2026-12-16)

- **External SHA-256 verified backups:** **3,737** removed files (**241.70 MB**) backed up before deletion with 100% SHA-256 manifests at `E:\T3-worktrees\hocthem-backups\wave4-stale-artifacts-20261216\` across three waves:
  - `wave-a-artifacts-root-and-build-outputs` (2,284 files · 189.28 MB): tracked scratch/dump directories (`output/`, `tmp/`, `artifacts/`, `.backup/`, `.playwright-mcp/`, `.stitch/`, `.superpowers/`, `conductor/`, `test-results.json/`), committed `functions/lib/` build outputs (preserving active `functions/src/`), 18 zero-caller root clutter files, and `public/plant-cell.png`.
  - `wave-b-stale-tests-scripts-cloudflare-src` (225 files · 1.53 MB): 37 one-off PRD-0055/0062 Playwright configs, 92 stale/broken `e2e/` files & committed JSON dumps (retaining active external-audio, release-promotion, and THCS-performance harnesses), 51 dormant PRD-0062/0062b/0048/0055 scripts/harnesses/tests, 25 redundant Cloudflare Vitest configs & unused ticket preview workers/tests (preserving helpers imported by active Cloudflare tests), and 20 zero-caller dead legacy `src/` files.
  - `wave-c-historical-docs-and-mockups` (1,228 files · 50.89 MB): `documentation/legacy-reference/`, `documentation/tasks/`, `documentation/mockups/`, `documentation/architecture/changelog/` + 15 superseded/duplicate architecture docs, 56 historical `documentation/release-audits/` snapshots (retaining `2026-12-15-teacher-overhaul-and-ai-gateway-production-rollout.md`), obsolete `documentation/design/` slices, `documentation/system/stable-clone-reproducibility-20261018.md`, `documentation/ielts-reading-v2-listening-unification-implementation-log.md`, top-level `docs/` & `tasks/`, and redundant `cloudflare/vitest.listening.config.mjs`.
- **Relocated live anchors & test coverage improvements:** Moved 3 active PRD-0062 test fixtures into `cloudflare/test/fixtures/`, moved `notification-producer-inventory.md` to `documentation/architecture/notification-producer-inventory.md`, moved the 4 active assessment line-budget exceptions into `documentation/architecture/ielts-reading-v2-listening-unification.md`, wired 6 previously orphaned `cloudflare/src/upload-worker/**/*.test.ts` suites (51 tests) into `cloudflare/vitest.config.mjs` while excluding `*.emulator.test.ts` from default non-emulator runs, and expanded `check:doc-links` from 39 to **100** living Markdown files (0 broken).
- **Reconciled living docs:** Updated `DESIGN.md`, `GLOSSARY.md`, `README.md`, `AGENTS.md`, `documentation/README.md`, `documentation/teacher-view/README.md`, `documentation/student-view/*`, `documentation/design/*`, `documentation/rules/*`, `documentation/architecture/*`, `documentation/system/navigation-ux-guide.md`, and `documentation/SOP/file-upload-patterns-r2-storage.md` to match post-Mantine / post-Hosting / post-Teacher-Redesign `1498ae0b`.
