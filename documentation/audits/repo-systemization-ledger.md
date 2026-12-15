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

Phase 0.1 execution results below come from the pilot brief. The inventory and configuration checks above are local. Reproduce historical failures before classifying current behavior. The program descriptions group the supplied findings for triage.

| Work | State | Evidence and next check |
| --- | --- | --- |
| Representative Pilot | Audited · Ready to merge | Independent read-only audit verified Rule 19 parity against `temporary-prd0055-authority-sync-closure-lessons.md` and caught 3 issues (root-relative/traversal bounds and CommonMark titles in `scripts/check-doc-links.mjs`, Mantine scope in `README.md`), all fixed and verified (`check:doc-links` 34/34 files 0 broken; `test:scripts:node` 353/353 passed, 0 skipped). Retain temporary bridge until Program 3 retirement PR. |
| 1 · Documentation | Open | Verify living instructions against commands and surface owners. Check links from `student-mobile-design.md` and `stable-clone-reproducibility-20261018.md` against current student and native development guidance. |
| 2 · Repository artifacts | Open | Classify root candidates and historical material separately from active contracts. Preserve protected book work and dated evidence. |
| 3 · Reproducibility | Open | Root `tsc` baseline recorded an 8 GB heap OOM and a separate 19-error result. Capture exact heap settings and diagnostics on repeat. Check `ListeningPartsPanel.css` against its import and build output. |
| 4 · Test ownership | Open | `git grep -l 'node:test' HEAD -- 'scripts/__tests__/*.test.mjs'` yields 49. Seven exclusions in `vitest.scripts.config.ts` leave 42 Node files matched by Vitest. The pilot adds another Node test under that glob. Reconcile discovery before trusting aggregate results. |
| 5 · Worker harness | Open | `cloudflare/vitest.security.config.mjs` lacks `THCS_GEMMA`. Verify the intended binding and actual test execution per config before attributing failures to a Worker. |
| 6A · Behavior coverage | Open | Reproduce the `routes.test.ts` `/__smoke/` mismatch and `notificationProducerInventory.test.ts` count discrepancy (23 vs 25). Compare actual routes and producer identities before changing assertions. |
| 6B · Legacy surfaces | Open | `src/components/admin/AdminCourseManagement.tsx` imports legacy Mantine. Investigate the reported silent failure against the load catch and visible feedback in a real flow. Preserve `book-pdf-preview/` and `feat/phase-b-book-recovery-store-cleanup` unchanged. |
