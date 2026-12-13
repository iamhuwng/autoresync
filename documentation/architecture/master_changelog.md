# Master Changelog

This file is the chronological index for durable change history. Detailed records live in `documentation/architecture/changelog/` and carry stable `CL-*` IDs.

The changelog process is retired. This index is read-only historical context. Do not add entries, assign IDs, or update it during implementation, review, release, or handoff work.

Order: newest first. Architecture docs stay focused on current contracts, authority, policies, and system shape.

## Unreleased

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-12-05 | [`CL-20261205-NOTIFICATION-CONTENT-OVERHAUL`](changelog/notification-content-overhaul-2026-12-05.md) | Notifications / Worker / Rules | Changed | Moved all active ordinary RTDB notifications onto the server-owned `/events` pipeline in `NotificationBridgeObject`, centralized personalized copy in `src/services/notificationTemplates.ts`, aligned 280-byte Listening solo `resultId` resolution and `StudentDashboardPage` metadata-free feed classification, removed legacy duplicate templates (completing PR #303 Phase 4), and replaced the 87.7 KB RTDB browser-write rule with a recipient-read-only lockdown. Local branch changes only — not yet deployed. |
| 2026-11-20 | [`CL-20261120-PROVIDER-HEALTH-READBACK`](changelog/provider-health-readback-2026-11-20.md) | Development / Release | Changed | Aggregate read-only provider diagnostics, add a protected-main dependency health operation, detect local readiness blockers, and bind Worker module evidence to the active version. This release-tooling change requires no website deployment. |
| 2026-11-19 | [`CL-20261119-TEACHER-HOMEWORK-SUBMISSION-NOTIFICATIONS`](changelog/teacher-homework-submission-notifications-2026-11-19.md) | Homework / Teacher Notifications | Fixed | Added the student name and homework title to new submission notices. Deployed Worker version `c7ddf424-1874-4b0d-bd56-1e56d6542cbb` at 100% after exact-candidate pre/post readback. Browser delivery remains unverified. |
| 2026-11-19 | [`CL-20261119-RELEASE-EVIDENCE-REVIEW`](changelog/release-evidence-review-2026-11-19.md) | Development / Release | Changed | Require current candidate readbacks, visual evidence for browser checks, and a passing review against the requested outcome before guarded Hosting approval. |
| 2026-11-19 | [`CL-20261119-LOCALHOST-HOSTING-PROMOTION`](changelog/localhost-hosting-promotion-2026-11-19.md) | Development / Release | Changed | Made localhost the default for spare-service checks and bound the tested Hosting files to promotion. This release-tooling change requires no website deployment. |
| 2026-11-16 | [`CL-20261116-STUDENT-LOGIN-EXPANSION`](changelog/student-login-expansion-2026-11-16.md) | Authentication / Student Access | Changed | Added student email/password and student-ID/password login, student-only registration with verification, Google-student credential setup, password visibility controls, and removed the retired profile-completion flow; committed and merged locally, awaiting release qualification.  [Release outcomes](changelog/student-login-expansion-2026-11-16.md#recorded-release-outcomes). |
| 2026-11-12 | [`CL-20261112-RELEASE-CHANGE-TRACEABILITY`](changelog/release-change-traceability-2026-11-12.md) | Development / Release | Changed | Connect reviewed, target-scoped change IDs to operation intent, retained archives, recovery and resumable historical references; local implementation, not a production release. |
| 2026-07-08 | [`CL-20260708-DOCS-CHANGELOG-ARCHITECTURE-SPLIT`](changelog/docs-changelog-architecture-split-2026-07-08.md) | Documentation | Changed | Split primary repair, audit, ledger, and closure-history docs out of `documentation/architecture/`; added changelog rules and master index. |
| 2026-07-08 | [`CL-20260708-ARCHITECTURE-FOLDER-REVIEW`](changelog/architecture-folder-review-2026-07-08.md) | Documentation | Audit | Reviewed remaining architecture docs, moved clear non-architecture files, and recorded split backlog for mixed files. |
| 2026-07-08 | [`CL-20260708-CHANGELOG-SYSTEM-RESEARCH`](changelog/changelog-system-research.md) | Documentation | Research | Researched professional changelog and documentation maintenance patterns and adapted them to this repo. |

## 2026-12-07 — Released

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-12-07 | [`CL-20261207-LISTENING-V2-PRODUCTION-RELEASE`](changelog/listening-v2-production-release-2026-12-07.md) | IELTS Listening V2 / Studio / Runtime / Worker / Rules | Added / Changed / Removed | Shipped IELTS Listening V2 (Studio, 13 task-type editors, Master-as-Collection Editor `ListeningV2MasterEditModal` with Reading V2 parity, Listening Parts library, External & In-App Workers AI import, Inspera Student Runtime, Worker custom-claim endpoints, RTDB rules, `r2-backup-worker` coverage, and `ListeningV2ReviewContentAdapter`) to production via PRs #363, #365, #366, #367, #368, and #369 (live Hosting `main` `e6f5b9ef`, version `16b8d4360926f2ee`; live `r2-upload-signer` Worker `82e7f50e`), retired legacy Listening text-mode authoring/parser while preserving image-mode, and published canonical `listening-v2-architecture.md`. |

## 2026-11-19 — Released

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-11-19 | [`CL-20261119-GOOGLE-RETURNING-SIGN-IN`](changelog/google-returning-sign-in-2026-11-19.md) | Authentication | Fixed | Waited for the profile read before routing a returning Google user and kept registration passwords out of browser drafts. Published to Firebase Hosting from protected main `bd77e100` in version `619a464adb5d2638`. Spare teacher verification reached `/lobby` without the registration form flash. [Release outcomes](changelog/google-returning-sign-in-2026-11-19.md#recorded-release-outcomes). |
| 2026-11-19 | [`CL-20261119-NATIVE-X64-DEVELOPMENT`](changelog/native-x64-development-2026-11-19.md) | Development / Release | Changed | Rebuilt local development for native Windows x64 and made spare Firebase and upload services the default. Firebase Hosting published protected main `696a0f36` in version `7837f61bba14f975` on 2026-11-19. The live source, all 438 manifest assets, and the login route were independently verified. [Release outcomes](changelog/native-x64-development-2026-11-19.md#recorded-release-outcomes). |

## 2026-11-12 — Released

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-11-12 | [`CL-20261112-MATERIAL-PROFILE-EDIT`](changelog/material-profile-edit-routing-2026-11-12.md) | Teacher Materials / Release Qualification | Fixed | Published from protected main `147b264f` in Hosting version `e897b078505d3df2`; the exact source/tree and all 443 manifest assets were independently verified, and verification resumed without republishing. [Release outcomes](changelog/material-profile-edit-routing-2026-11-12.md#recorded-release-outcomes). |
| 2026-11-12 | [`CL-20261112-NORMAL-MAIN-RELEASE-ONE`](changelog/normal-main-release-one-2026-11-12.md) | Development / Release / Reading V2 / Listening | Changed | Published qualified protected main `5981a4da` through the guarded Hosting workflow; retained source/build/evidence, verified all 443 asset hashes, and resumed verification without republishing. Phase 2 is 1/2 real normal releases. |
| 2026-11-09 | [`CL-20261109-HOSTING-VERIFIER-OPTIMIZATION`](changelog/hosting-verifier-optimization-2026-11-09.md) | Hosting Release Safety | Fixed | Bound Hosting asset readback, stopped queued work after failure, classified permanent failures ahead of retryable ones, and preserved complete source/hash verification; executed in the first normal main release. |
| 2026-11-09 | [`CL-20261109-READING-V2-STUDENT-RUNTIME-PROGRESS`](changelog/reading-v2-student-runtime-progress-2026-11-09.md) | Reading V2 Student Runtime | Fixed | Persist unfinished progress and anchored highlights, repair table and splitter geometry, and tighten numeric answer matching. |
| 2026-11-09 | [`CL-20261109-READING-V2-ANSWER-FORMAT-NORMALIZATION`](changelog/reading-v2-answer-format-normalization-2026-11-09.md) | Reading V2 / Auto V4 | Fixed | Normalize AI and raw answer keys into Studio accepted-answer pools, including one-to-one grouped multiple-answer scoring while preserving literal slash answers. |
| 2026-11-09 | [`CL-20261109-LEGACY-READING-REMOVAL`](changelog/legacy-reading-removal-2026-11-09.md) | Reading V1 retirement | Removed | Removed the retired Reading V1 runtime, authoring/parser stack, routes, scripts, tests, and obsolete documentation while preserving Reading V2 contracts and results. |
| 2026-11-09 | [`CL-20261109-LISTENING-FACADE-REMOVAL`](changelog/listening-facade-removal-2026-11-09.md) | Listening | Removed | Removed the unused Listening storage facade and deprecated control/parser residue, fixed four baseline diagnostics, and retained only explicit historical-record compatibility boundaries. |
| 2026-11-01 | [`CL-20261101-READING-V2-PASSAGE-STRUCTURE`](changelog/reading-v2-passage-structure-2026-11-01.md) | Reading V2 | Fixed | Preserve structured passage blocks and question anchors through rich editing, validation, publication and runtime. |

## 2026-11-11 — Released

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-11-11 | [`CL-20261111-READING-V2-COMPLETED-RUNTIME-LAYOUT`](changelog/reading-v2-completed-runtime-layout-2026-11-11.md) | Reading V2 Student Runtime | Fixed | Deployed the finished table-input/underline and splitter work as `64e2bd69`, including navigation-focus correction; verified 458 manifest hashes, real student runtime interaction, responsive containment, and all 77 candidate and 78 main focused tests. |
| 2026-11-11 | [`CL-20261110-READING-V2-SPLITTER-DRAG`](changelog/reading-v2-splitter-drag-2026-11-10.md) | Reading V2 Student Runtime | Fixed | Released the completed accessible splitter repair with the table-field fixes in Hosting version `28efb1bb7cbc15ac`; preserved the 50/50 default and 30%–70% limits and verified pointer and keyboard resizing. |

## 2026-11-10 — Released

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-11-10 | [`CL-20261110-READING-V2-TABLE-ANSWER-FIELD-WIDTH`](changelog/reading-v2-table-answer-field-width-2026-11-10.md) | Reading V2 Student Runtime | Fixed | Deployed isolated hotfix `b550a600` from observed production base `12567749`; live manifest, full Hosting hash readback, compatibility review, guarded release evidence, and real student-runtime table typing passed. |

## 2026-11-06 — Released

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-11-06 | [`CL-20261106-HOMEWORK-RESULT-ACCESS-ALL-MATERIALS`](changelog/homework-result-access-all-materials-2026-11-06.md) | Homework Results | Fixed | Deployed the shared RTDB read authorization for resolved non-Writing homework results; preserved unresolved and unrelated-teacher denial and verified the reported Reading V2 result live. |

## 2026-11-09 — Released

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-11-09 | [`CL-20261109-READING-V2-ANSWER-CORRECTNESS-CLOSEOUT`](changelog/reading-v2-answer-correctness-closeout-2026-11-09.md) | Reading V2 / Listening | Fixed | Deployed the scoped Hosting hotfix `23ae29a7…` from observed baseline `66d111a8…`; verified the live manifest and retained the historical hotfix ledger. Broader `main` service qualification remains separate. |
| 2026-11-09 | [`CL-20261109-READING-V2-STUDIO-REVIEW-CORRECTION`](changelog/reading-v2-studio-review-correction-2026-11-09.md) | Reading V2 | Fixed | Made answer-bank review actionable per question, allowed approval of valid authored banks, and blocked publish after save errors; Hosting revision `66d111a8` verified live. |
| 2026-11-09 | [`CL-20261108-READING-V2-AUTHORING-QUALITY`](changelog/reading-v2-authoring-quality-2026-11-08.md) | Reading V2 | Fixed | Deployed corrective source-backed review, durable Studio drafts, exact publication recovery and the focused Teacher Studio shell; Hosting manifest and 459 asset hashes verified. |

## 2026-11-05 — Released

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-11-05 | [`CL-20261105-MULTI-MATERIAL-HOMEWORK`](changelog/multi-material-homework-2026-11-05.md) | Teacher Materials / Homework | Fixed | Deployed separate homework for mixed material selections, shared recipients and individual settings; fixed THCS configuration, partial retries and notification overlap. Native Hosting and asset readback verified; browser verification unavailable. |

## 2026-11-04 — Released

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-11-04 | [`CL-20261104-READING-V2-TABLE-CELL-WRAP`](changelog/reading-v2-table-cell-wrap-2026-11-04.md) | Reading V2 | Fixed | Keep table-completion answers inline with authored cell text, wrap long answers inside the cell, and keep the question badge on the first answer line. |
| 2026-11-04 | [`CL-20261104-READING-V2-AUTO-V4-PUBLISH`](changelog/reading-v2-auto-v4-publish-2026-11-04.md) | Reading V2 | Fixed | Deployed Auto V4 publication and multi-answer passage counting fixes; preserve Studio edits and genuine source blockers across save/resume. Native publication verified; browser verification waived. |
| 2026-11-04 | [`CL-20261104-TEACHER-WRITING-HOMEWORK-ACCESS`](changelog/teacher-writing-homework-access-2026-11-04.md) | Homework / Writing Results | Fixed | Deployed student-authorized sharing and teacher realtime recovery; repaired the two reported submissions and verified owner access plus unrelated-user denial. Browser verification was waived. |

## 2026-10-29 — Released

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-10-29 | [`CL-20261029-LISTENING-NARROW-DESKTOP`](changelog/listening-narrow-desktop-2026-10-29.md) | Listening | Fixed | Removed narrow desktop header overflow while preserving wide geometry, uninterrupted audio and the phone workflow; verified saved desktop/phone results and recorded the remaining floating-arrow overlap. |
| 2026-10-29 | [`CL-20261029-LISTENING-HOMEWORK-UI-FIXES`](changelog/listening-homework-ui-fixes-2026-10-29.md) | Listening / Homework | Fixed | Restored eligible retakes, loaded private homework question counts, and prevented the recording notice from clipping; verified desktop and phone submission and saved-result access. |

## Historical Records

| Date | ID | Area | Type | Summary |
| --- | --- | --- | --- | --- |
| 2026-07-08 | [`CL-20260708-THCS-RUNTIME-BRIDGE-REPAIR`](changelog/thcs-runtime-bridge-repair.md) | Teacher Materials / THCS | Fixed | Recorded THCS runtime bridge repair, owned-only My Content correction, tombstone guard, and live verification evidence. |
| 2026-06-15 | [`CL-20260615-READING-V2-MATERIAL-REMOVAL-LIFECYCLE`](changelog/reading-v2-material-removal-lifecycle.md) | Reading V2 | Changed | Preserved material removal lifecycle notes, retired interpretations, audit/diagnostic expectations, and verification anchors. |
| 2026-06-15 | [`CL-20260615-READING-V2-RUNTIME-INTEGRATIONS`](changelog/reading-v2-runtime-integrations.md) | Reading V2 | Changed | Preserved runtime integration notes for host launch, anti-cheat, trusted submit, feedback, and monitor behavior. |
| 2026-06-08 | [`CL-20260608-READING-V2-STUDIO-REVIEW-ISSUES-CONTRACT`](changelog/reading-v2-studio-review-issues-contract.md) | Reading V2 | Changed | Preserved Studio review issue notes, Auto V4 handoff boundary, deprecated behavior, and regression evidence. |
| 2026-06-03 | [`CL-20260603-READING-V2-MATERIAL-PUBLISH-PASSAGE-LIBRARY`](changelog/reading-v2-material-publish-and-passage-library.md) | Reading V2 | Changed | Preserved material publish and passage-library notes, obsolete interpretations, runtime contract, and verification anchors. |
| 2026-05-24 | [`CL-20260524-READING-V2-AUDIT-TRAIL-CONTRACT`](changelog/reading-v2-audit-trail.md) | Reading V2 | Changed | Preserved audit-trail implementation contract notes, required event shape, registration rules, and rule interaction. |
| 2026-05-24 | [`CL-20260524-READING-V2-AUTO-V4-PROVIDER-REVIEW-CONTRACT`](changelog/reading-v2-auto-v4-provider-review-contract.md) | Reading V2 Auto | Changed | Preserved Auto V4 provider review notes, historical provider split, backend boundary, and historical evidence. |
| 2026-05-16 | [`CL-20260516-LOCAL-MAIN-WORKSPACE-SAFETY-PLAN`](changelog/local-main-workspace-safety-plan.md) | Repo Operations | Governance | Preserved local-main workspace safety plan, live evidence, deploy invariant, and recovery/deploy proof procedure outside the architecture root. |
| 2026-05-14 | [`CL-20260514-READING-V2-AUTO-SOURCE-LEDGER-REPAIR`](changelog/reading-v2-auto-source-ledger-and-repair.md) | Reading V2 Auto | Changed | Preserved historical source-ledger, verifier, and bounded repair companion for the Auto import pipeline. |
| 2026-05-12 | [`CL-20260512-HOMEWORK-RESULT-VISIBILITY-REPAIR`](changelog/homework-result-visibility-repair.md) | Homework Results | Fixed | Recorded teacher homework detail `Access Revoked` failure class and canonical visibility repair contract. |
| 2026-04-06 | [`CL-20260406-IELTS-WRITING-FAMILY-STABILITY-AUDIT`](changelog/ielts-writing-feature-family-stability-audit-2026-04-06.md) | IELTS Writing | Audit | Preserved feature-family stability audit, findings, test-harness blocker, and stabilization backlog. |
| 2026-03-25 | [`CL-20260325-RESULT-VIEW-FR-CLOSURE-MATRIX`](changelog/result-view-fr-closure-matrix.md) | Result View | Governance | Preserved PRD-0040/PRD-0041 FR closure matrix and later closure notes outside the architecture folder. |
| 2026-03-25 | [`CL-20260325-RESULT-VIEW-MAP`](changelog/result-view-map.md) | Result View | Governance | Preserved the older PRD-0040 surface map, phase notes, stale producer inventory, and migration history after concise current maps moved under `result-view/`. |
| 2026-03-25 | [`CL-20260325-RESULT-VIEW-PERMISSION-MATRIX`](changelog/result-view-permission-matrix.md) | Result View | Governance | Preserved the older unified permission matrix and reconciliation notes after concise current policy moved under `result-view/visibility-policy.md`. |
| 2026-03-25 | [`CL-20260325-RESULT-VIEW-VERIFICATION-MATRIX`](changelog/result-view-verification-matrix.md) | Result View | Traceability | Preserved result-view verification traceability outside the current architecture pack. |
| 2026-03-25 | [`CL-20260325-PRD0040-PREFLIGHT-LEDGER`](changelog/prd0040-preflight-ledger.md) | Result View | Ledger | Preserved PRD-0040 preflight ledger, frozen baseline, reassessment corrections, and verification notes. |

## Maintenance Rules

- New change-detail docs must start with a stable `Changelog ID`.
- Use date form `YYYY-MM-DD`; keep IDs immutable after publishing.
- Keep architecture docs current-state only. Move incident notes, repair evidence, audits, preflight ledgers, task closure notes, implementation logs, and migration histories here.
- Cross-link architecture docs to changelog details when history explains why a current contract exists.
