# Result View FR Closure Matrix

## 2026-12-09 Result governance documentation migration

No PRD-0040 or PRD-0041 closure status changed. The migration removes retired documentation references without changing result behavior or existing verification evidence.
## 2026-12-10 AI Gateway admin controls

PR #386 adds AI gateway actions under `FEATURE_IDS.adminPanel` in the shared
registry. The action registration is covered by `featureRegistry.test.ts` and the
settings integration by `AdminSettingsPage.test.tsx`. The PRD-0040 and PRD-0041
result requirements retain their recorded status.

## 2026-12-10 AI Gateway admin controls

PR #386 adds AI gateway actions under `FEATURE_IDS.adminPanel` in the shared
registry. The action registration is covered by `featureRegistry.test.ts` and the
settings integration by `AdminSettingsPage.test.tsx`. The PRD-0040 and PRD-0041
result requirements retain their recorded status.

## 2026-12-07 IELTS Listening V2 Master-as-Collection Editor

The Listening V2 Master Collection Editor changes teacher authoring. Existing PRD-0040/PRD-0041 result rows retain their recorded status. Coverage includes `ListeningV2MasterEditModal.test.tsx` for validation, repair, refresh, discard, and numbering, `useListeningV2MasterModal.test.ts` for editor sessions and retries, `ListeningV2StudioPage.test.tsx` for Master handoffs, and `ListeningPartsPanel.m5a.test.tsx` for creation from selected Parts.

## 2026-11-27 Teacher Lobby Students Post-Merge Audit Hardening

Follow-up audit fixes to PR #344 add `clearStudentSearch` and `clearStudentFilters` to `FEATURE_IDS.teacherStudents` (`/teacher/students`) in `src/config/featureRegistry.ts` and harden RTDB teacher isolation rules on `student_teacher_assignments`, `student_requests`, and `classes`. No PRD-0040/PRD-0041 FR closure status changes; all verified rows below remain verified. Coverage anchors include `TeacherStudentsPage.test.tsx`, `useTeacherStudentRoster.test.ts`, `assignmentManager.test.ts`, `assignmentManager.release.test.ts`, `ReleaseStudentModal.test.tsx`, `TeacherRequestModal.test.tsx`, `NativeDialog.test.tsx`, and `teacherRosterIsolation.emulator.test.ts`; result-view surface tests are N/A because no result surface or visibility policy changes.

## 2026-11-27 Teacher Lobby Students Roster & Student Card Fixes

PR #344 registers `FEATURE_IDS.teacherStudents` (`/teacher/students`) actions in `src/config/featureRegistry.ts`. No PRD-0040/PRD-0041 FR closure status changes; all verified rows below remain verified. Coverage anchors for the Teacher Students roster and card fixes include `TeacherStudentsPage.test.tsx`, `assignmentManager.test.ts`, `assignmentManager.release.test.ts`, `ReleaseStudentModal.test.tsx`, `TeacherRequestModal.test.tsx`, `AdminUserManagementPage.test.tsx`, and `AdminUserManagementPage.decisions.test.tsx`; result-view surface tests are N/A because no result surface or visibility policy changes.

## 2026-11-26 Book PDF Unified Multi-Unit Authoring & Incremental Publication

PR #336 registers Book PDF authoring and reconciliation actions in `src/config/featureRegistry.ts`. No PRD-0040/PRD-0041 FR closure status changes; all verified rows below remain verified. Coverage anchors for the Book PDF redesign include `BookPdfFlowWorkspace.test.tsx`, `BookAssemblyWorkspace.test.tsx`, `BookMode2EditorShell.test.tsx`, `bookStructureImport.service.test.ts`, `fullPdfPublication.adapter.test.ts`, `BookRuntimeShell.test.tsx`, `cloudflare/test/book-assembly-worker.test.ts`, and `cloudflare/test/book-assembly-production-composition.test.ts`; result-specific tests are N/A because no result surface or policy changes.

## 2026-11-25 Book PDF (PRD0062) V1 Academic Record & Homework Visibility

PR #331 adds student Book activity result listing to `AcademicRecordPage.tsx` (`academicRecordBookResults.service.ts`), includes Book homework projections in `StudentHomeworkListPage.tsx` counters (`studentBookHomeworkSummary.service.ts`), and registers Book actions in `src/config/featureRegistry.ts`. No PRD-0040/PRD-0041 FR closure status changes; all verified rows below remain verified. Coverage anchors include `AcademicRecordPage.test.tsx`, `academicRecordBookResults.service.test.ts`, `StudentHomeworkListPage.test.tsx`, `studentBookHomeworkSummaryRules.test.ts`, and `cloudflare/test/student-book-homework-summary.test.ts`.

## 2026-11-25 Shared external audio (BYO Backblaze B2) rollout

PR #326 adds `SavedSectionAudio.tsx` inside `SharedSavedResultCore.tsx` and registers external-audio actions in `src/config/featureRegistry.ts`. No PRD-0040/PRD-0041 FR closure status changes; all verified rows below remain verified. Coverage anchors include `SharedSavedResultCore.test.tsx`, `externalAudioClient.test.ts`, `cloudflare/test/external-audio.test.ts`, and `r2-backup-worker/src/homework/assignments.test.ts`.

## 2026-11-04 Writing homework access correction

No parent PRD-0040/0041 milestone or FR closure status changes. The existing
teacher homework shell now recovers an initial missing-authority read through
the shared authorizer and resumes realtime updates; FR-035 mid-view revocation
continues clearing private data immediately. Deferred repair tests verify that
closing, switching results or revoking access cannot restore stale state.

`ResultDetailModal.test.tsx`, `WritingPracticeView.test.tsx`, the shared feedback
authorizer/client tests, the retained notification Worker regression and
`teacher-writing-homework-access.emulator.test.ts` cover the correction. The
exact-current RTDB emulator test executed and passed with no skipped branch.
Hosting/Worker publication and the exact two-record repair passed provider and
live owner/unrelated-UID rule checks, recorded in the
[release record](../../release-audits/2026-11-04-teacher-writing-homework-access.md).
The user explicitly waived browser verification. REST rule checks are separate
from browser/Firebase Auth login proof; no browser flow or wider FR closure is claimed.

## 2026-10-30 Listening Classic observability

Draft PR #196 changes shared-registry playback action names and the player UI.
No PRD-0040/PRD-0041 FR is newly closed or reopened. Player/host/mobile regression
tests pass; result-specific tests are N/A because no result implementation or
policy changes. Required real-browser playback and saved-result acceptance
remain blocked, as recorded in the [Classic audit](../../release-audits/2026-10-30-listening-classic-player.md).

## 2026-10-29 Homework retake follow-up

No PRD-0040 FR closure status changes. Focused homework regressions cover an
eligible retake entering practice and an exhausted attempt opening the existing
result panel. Private Listening metadata coverage includes zero questions,
missing metadata, and retaining the last count after a failed refresh.

## 2026-10-28 Listening acceptance correction

Recording-status and generated-feedback permission repairs do not change FR
status or close parent milestones. Focused regressions cover the existing
shared player/core and actual RTDB write boundaries. Final deployment and
browser acceptance remain pending in the October 28 Listening release audit.

## 2026-10-28 Listening completion candidate

PR #183 changes Listening result persistence and recording delivery while keeping
all existing PRD-0040/0041 FR closure statuses unchanged. New anchors are
`SharedSavedResultCore.test.tsx` (recording notes and retained result body),
`useTestSubmission.test.ts` (trusted completion and attendance),
`listening-delivery-worker.test.ts` (current result-view permission and range
playback), and `listeningTrustedSubmitFirebaseRules.emulator.test.ts` (forged
totals, owner discovery, ancestor writes and teacher reset). No new FR is marked
verified by these local checks; ordered deployment and live result acceptance
are still pending.

Changelog ID: `CL-20260325-RESULT-VIEW-FR-CLOSURE-MATRIX`
Moved from: `documentation/architecture/result-view-fr-closure-matrix.md`
Master entry: [`documentation/architecture/master_changelog.md`](../master_changelog.md)

Unified result-view closure mapping for the PRD-0040 architecture baseline and the currently active PRD-0041 Phase 1 visibility policy.

Scope note:
- PRD-0040 owns the cross-surface result-view architecture, shell boundaries, and reuse law.
- PRD-0041 currently supplies the teacher-visibility and unresolved-reporting policy tracked in this matrix.
- Closure updates must preserve both layers rather than replacing the broader PRD-0040 governance pack with phase-local wording.

Companion docs:
- `documentation/tasks/0041-prd-result-visibility-ownership-governance.md`
- `documentation/tasks/tasks-0041-prd-result-visibility-ownership-governance.md`
- `documentation/architecture/result-visibility-ownership-governance.md`
- `documentation/architecture/changelog/homework-result-visibility-repair.md`

## PRD-0049 Reconciliation Note

PRD-0049 is a branch/source-of-truth reconciliation, not a new result-view feature phase. The result-related history entering `origin/main` keeps the closure statuses below at `verified`; the required PRD-0040 governance docs are updated in the same changeset so reviewers can see that no FR closure status changed.

## PRD-0043 External Writing Import Note

PRD-0043 adds a Writing queue intake, not a new result-view closure phase. The Writing linked-source ownership and grading-surface row remains `passing`; added verification anchors are `writingExternalSubmissionImport.service.test.ts`, `TeacherGradingPage.test.tsx`, `ImportWritingSubmissionModal.test.tsx`, `writingSubmissionService.test.ts`, and live browser verification of the existing queue/editor path.

## 2026-07-05 Retired Source Material Note

The retired-material cleanup does not reopen or change PRD-0040/PRD-0041 FR closure status. It preserves completed results and indexes while allowing result consumers to render saved answers/scores when retired source material is unavailable. Regression anchors added or reused for this cleanup include `resultSourceMaterialRemoval.test.ts`, `resultFeedbackPayload.service.test.ts`, `ReviewTab.test.tsx`, `SharedSavedResultCore.test.tsx`, `StudentTestResultsPage.test.tsx`, `TeacherTestResultsPage.test.tsx`, `ResultDetailModal.test.tsx`, and `AcademicRecordPage.test.tsx`.

## 2026-07-07 Teacher Materials Bulk Library Note

The teacher-materials bulk-library branch keeps every PRD-0040/PRD-0041 FR closure row at its prior status. The branch registers Teacher Materials bulk action telemetry and changes the failed canonical persistence announcement in `useTestSubmission` from `alert()` to `toast.error()`. The canonical writer-normalization row remains verified by `src/hooks/test/useTestSubmission.test.ts`; no result-view FR is reopened or newly closed.

## 2026-07-08 Session Lifecycle Recovery Note

The session lifecycle recovery branch keeps every PRD-0040/PRD-0041 FR closure row at its prior status. It restores admin session action telemetry and adds expired-session failure handling to `useTestSubmission`, but does not change saved-result shell reuse, result visibility policy, teacher ownership, guest-result claim behavior, Writing lifecycle ownership, or release-state visibility. No result-view FR is reopened or newly closed.

## 2026-08-09 PRD0062 #104 Book Runtime Launch Note

PRD0062 #104 registers Book runtime launch, blocked-launch, and return telemetry
in `src/config/featureRegistry.ts`. The feature does not add a result-view
surface, change result storage or visibility, or modify saved-result ownership.
Every PRD-0040/PRD-0041 FR closure row remains at its prior status.

## 2026-10-20 Reading V2 multiple-slot review note

Reading V2 review now labels one multi-slot interaction with its full question-number range while keeping one saved score row per answer slot. This changes neither result ownership/visibility nor any PRD-0040/PRD-0041 closure status. Regression anchors are `src/components/results/ReadingV2ReviewContentAdapter.test.tsx` and `src/services/reading-v2/readingV2ResultAdapter.service.test.ts`.

Status keys:
- `planned`
- `in-progress`
- `verified`

| FR IDs | Phase 1 contract | Primary code targets | Primary test anchors | Status |
|---|---|---|---|---|
| `FR-001` to `FR-010` | One shared visibility policy, outer assignment gate only, unresolved excluded from teacher-owned surfaces | `src/services/resultOwnershipResolver.ts`, `src/services/resultVisibility.service.ts`, `src/services/securityMiddleware.ts`, `src/services/testResults.service.ts` | `src/services/resultOwnershipResolver.test.ts`, `src/services/resultVisibility.service.test.ts`, `src/services/securityMiddleware.test.ts`, `src/__tests__/security/ownership.test.ts` | verified |
| `FR-011` to `FR-016` | Canonical precedence: homework -> class session -> class-linked course material -> standalone course material -> solo practice | `src/services/resultOwnershipResolver.ts` | `src/services/resultOwnershipResolver.test.ts` | verified |
| `FR-017` to `FR-022` | Authoritative source rules, including writing linkage and ban on weak teacher fields | `src/services/resultOwnershipResolver.ts`, `src/services/writingSubmissionService.ts`, `src/types/session.types.ts`, `src/types/ielts-writing.types.ts` | `src/services/resultOwnershipResolver.test.ts`, `src/services/writingSubmissionService.test.ts` | verified |
| `FR-023` to `FR-031` | Submission-time snapshot drives history, deleted-source behavior, and teacher list/detail labeling | `src/types/results.types.ts`, `src/services/resultVisibility.service.ts`, `src/pages/TeacherStudentHistoryPage.tsx`, `src/components/results/LegacyResultDetailView.tsx` | `src/services/resultVisibility.service.test.ts`, `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/components/results/LegacyResultDetailView.test.tsx` | verified |
| `FR-032` to `FR-037` | Solo practice visible after outer gate, tagged, view-only, excluded from analytics | `src/services/resultVisibility.service.ts`, `src/services/testResults.service.ts`, `src/pages/TeacherStudentHistoryPage.tsx`, `src/components/results/LegacyResultDetailView.tsx` | `src/services/resultVisibility.service.test.ts`, `src/services/testResults.service.test.ts`, `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/components/results/LegacyResultDetailView.test.tsx` | verified |
| `FR-038` to `FR-041` | Immediate access revocation and reassignment restoration | `src/components/access/AccessControlWrapper.tsx`, `src/hooks/useOwnershipCheck.ts`, `src/services/securityMiddleware.ts`, `src/pages/TeacherStudentHistoryPage.tsx`, `src/pages/ResultDetailPage.tsx` | `src/components/access/AccessControlWrapper.test.tsx`, `src/hooks/useOwnershipCheck.test.ts`, `src/services/securityMiddleware.test.ts`, `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/pages/ResultDetailPage.test.tsx` | verified |
| `FR-042` to `FR-052` | New-write normalization contract across canonical writers, including the ban on treating generic homework `context.source.submissionId` as a Writing submission id | `src/types/results.types.ts`, `src/services/testResults.service.ts`, `src/hooks/test/useTestSubmission.ts`, `src/hooks/solo/useSoloSubmission.ts`, `src/components/practice/THCSPracticeView.tsx`, `src/components/thcs-student/THCSTestLayout.tsx`, `src/services/writingSubmissionService.ts`, `src/components/writing-practice/WritingPracticeView.tsx` | `src/services/testResults.service.test.ts`, `src/hooks/test/useTestSubmission.test.ts`, `src/hooks/solo/useSoloSubmission.test.ts`, `src/services/writingSubmissionService.test.ts` | verified |
| `FR-053` to `FR-059` | Shared read-time enrichment and safe legacy handling | `src/services/testResults.service.ts`, `src/services/resultsService.ts`, `src/services/guestResultsService.ts`, `src/services/resultVisibilityReindex.service.ts` | `src/services/testResults.service.test.ts`, `src/services/resultsService.test.ts`, `src/services/guestResultsService.test.ts`, `src/services/resultVisibilityReindex.service.test.ts` | verified |
| `FR-060` to `FR-063` | Admin-only unresolved reconciliation and reporting | `src/services/resultVisibilityReporting.service.ts`, `src/services/reportingService.ts`, `src/pages/AdminReportsPage.tsx`, `database.rules.json` | `src/services/resultVisibilityReporting.service.test.ts`, `src/services/reportingService.test.ts`, `src/pages/AdminReportsPage.test.tsx`, `src/__tests__/security/firebaseRules.test.ts` | verified |
| `FR-064` to `FR-067` | Live quiz canonical persistence and teacher-history completeness | `src/pages/StudentQuizPageNew.jsx`, `src/services/testResults.service.ts`, `src/services/resultOwnershipResolver.ts` | `src/pages/StudentQuizPageNew.test.jsx`, `src/services/testResults.service.test.ts`, `src/services/resultOwnershipResolver.test.ts` | verified |
| `FR-068` to `FR-074` | Shared consumer adoption, teacher shell, result-detail shell, filter derivation, and solo-practice analytics exclusion | `src/pages/TeacherStudentHistoryPage.tsx`, `src/pages/ResultDetailPage.tsx`, `src/components/results/LegacyResultDetailView.tsx`, `src/components/results/ResultFilters.tsx`, `src/pages/TeacherStudentsPage.tsx` | `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/pages/ResultDetailPage.test.tsx`, `src/components/results/LegacyResultDetailView.test.tsx`, `src/components/results/ResultFilters.test.tsx` | verified |
| `FR-075` to `FR-080` | Governance deliverables and review law | `documentation/architecture/result-visibility-ownership-governance.md`, `documentation/result-visibility-producer-consumer-contract.md`, `documentation/rules/result-visibility-review-checklist.md`, `documentation/architecture/changelog/result-view-permission-matrix.md` | doc review plus task-list completion | verified |

## 2026-11-16 Authentication route retirement

The Google-student password setup correction adds profile tracking only and changes no PRD-0040 FR status or closure evidence.

The login expansion removed the retired `/profile/complete` route from authentication tracking. PRD-0040 closure status and all result-view contracts remain unchanged.

## Locked Test Matrix

Later-phase policy-surface changes must update this matrix in the same change set as the governance doc, permission matrix, producer-consumer contract, and reviewer checklist.

| Scenario | Service tests | Writer-flow tests | Page/component tests | Security/rules tests | Analytics tests | Route-entry / navigation anchors | Current status |
|---|---|---|---|---|---|---|---|
| Homework ownership and history visibility | `src/services/resultOwnershipResolver.test.ts`, `src/services/testResults.service.test.ts`, `src/services/resultVisibility.service.test.ts` | `src/hooks/solo/useSoloSubmission.test.ts`, `src/services/writingSubmissionService.test.ts` | `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/components/results/LegacyResultDetailView.test.tsx` | `src/services/securityMiddleware.test.ts`, `src/__tests__/security/ownership.test.ts` | `src/pages/TeacherStudentHistoryPage.test.tsx` | `src/pages/ResultDetailPage.test.tsx` | passing |
| Homework detail Access Revoked from unresolved or misclassified visibility | `src/services/resultOwnershipResolver.test.ts`, `src/services/testResults.service.test.ts` | canonical `saveTestResult(...)` writer coverage in `src/services/testResults.service.test.ts` | `src/components/results/ResultDetailModal.test.tsx`, `src/pages/TeacherHomeworkDetailPage.test.tsx` as host anchors | RTDB read rules depend on canonical `result.visibility`; no modal bypass | none beyond teacher-owned analytics exclusion | `TeacherHomeworkDetailPage` -> `ResultDetailModal` | passing |
| Class-session ownership and live-session teacher visibility | `src/services/resultOwnershipResolver.test.ts`, `src/services/testResults.service.test.ts`, `src/services/resultVisibility.service.test.ts` | `src/hooks/test/useTestSubmission.test.ts`, `src/components/thcs-student/THCSTestLayout.test.tsx`, `src/hooks/monitor/useMonitorControls.test.ts` | `src/pages/TeacherTestResultsPage.test.tsx`, `src/pages/TeacherStudentHistoryPage.test.tsx` | `src/__tests__/security/firebaseRules.test.ts`, `src/services/securityMiddleware.test.ts` | `src/pages/TeacherResultsDashboard.test.jsx`, `src/pages/TeacherTestResultsPage.test.tsx` | `src/pages/TeacherResultsDashboard.test.jsx`, `src/pages/TeacherTestResultsPage.test.tsx` | passing |
| Class-linked course-material ownership | `src/services/resultOwnershipResolver.test.ts`, `src/services/testResults.service.test.ts`, `src/services/resultVisibilityReindex.service.test.ts` | `src/hooks/solo/useSoloSubmission.test.ts`, `src/components/practice/THCSPracticeView.test.tsx` | `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/components/results/LegacyResultDetailView.test.tsx` | `src/__tests__/security/ownership.test.ts` | `src/pages/TeacherTestResultsPage.test.tsx`, `src/services/resultsService.test.ts` | `src/pages/TeacherTestResultsPage.test.tsx` | passing |
| Standalone course-material ownership | `src/services/resultOwnershipResolver.test.ts`, `src/services/testResults.service.test.ts`, `src/services/resultVisibilityReindex.service.test.ts` | `src/hooks/solo/useSoloSubmission.test.ts`, `src/components/practice/THCSPracticeView.test.tsx` | `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/components/results/LegacyResultDetailView.test.tsx` | `src/__tests__/security/ownership.test.ts` | `src/pages/TeacherResultsDashboard.test.jsx`, `src/services/resultsService.test.ts` | `src/pages/TeacherResultsDashboard.test.jsx` | passing |
| Writing linked-source ownership and grading surfaces | `src/services/resultOwnershipResolver.test.ts`, `src/services/writingSubmissionService.test.ts`, `src/services/resultVisibility.service.test.ts` | `src/services/writingSubmissionService.test.ts`, `src/components/writing-practice/WritingPracticeView.test.tsx` | `src/components/writing-results/WritingTestResultsSection.test.tsx`, `src/components/results/LegacyResultDetailView.test.tsx` | `src/__tests__/security/ownership.test.ts` | `src/components/writing-results/WritingTestResultsSection.test.tsx`, `src/pages/TeacherTestResultsPage.test.tsx` | `src/pages/TeacherTestResultsPage.test.tsx`, `src/config/featureRegistry.test.ts` | passing |
| Solo-practice read-time visibility, tags, and view-only detail | `src/services/resultVisibility.service.test.ts`, `src/services/testResults.service.test.ts` | `src/hooks/solo/useSoloSubmission.test.ts`, `src/components/practice/THCSPracticeView.test.tsx` | `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/components/results/LegacyResultDetailView.test.tsx`, `src/pages/ResultDetailPage.test.tsx` | `src/services/securityMiddleware.test.ts`, `src/components/access/AccessControlWrapper.test.tsx` | `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/pages/TeacherResultsDashboard.test.jsx`, `src/pages/TeacherTestResultsPage.test.tsx` | `src/pages/ResultDetailPage.test.tsx` | passing |
| Unresolved exclusion, reporting, and admin diagnostics | `src/services/resultVisibility.service.test.ts`, `src/services/resultVisibilityReporting.service.test.ts`, `src/services/testResults.service.test.ts` | `src/hooks/monitor/useMonitorControls.test.ts` | `src/pages/AdminReportsPage.test.tsx`, `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/components/results/LegacyResultDetailView.test.tsx` | `src/__tests__/security/firebaseRules.test.ts`, `src/__tests__/security/ownership.test.ts` | `src/pages/TeacherResultsDashboard.test.jsx`, `src/pages/TeacherTestResultsPage.test.tsx` | `src/pages/AdminReportsPage.test.tsx` | passing |
| Deleted-source historical display and hidden unresolved rows | `src/services/resultVisibility.service.test.ts` | none beyond canonical result writers | `src/components/results/LegacyResultDetailView.test.tsx`, `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/pages/ResultDetailPage.test.tsx` | `src/__tests__/security/ownership.test.ts` | `src/pages/TeacherResultsDashboard.test.jsx` | `src/pages/ResultDetailPage.test.tsx` | passing |
| Access revocation and reassignment restoration | `src/services/resultVisibility.service.test.ts`, `src/services/securityMiddleware.test.ts` | none | `src/pages/TeacherStudentHistoryPage.test.tsx`, `src/pages/ResultDetailPage.test.tsx`, `src/components/access/AccessControlWrapper.test.tsx` | `src/hooks/useOwnershipCheck.test.ts`, `src/__tests__/security/firebaseRules.test.ts` | `src/pages/TeacherStudentHistoryPage.test.tsx` | `src/pages/ResultDetailPage.test.tsx` | passing |
| Canonical writer normalization across quiz, test, THCS, writing, and monitor auto-submit | `src/services/testResults.service.test.ts`, `src/services/writingSubmissionService.test.ts` | `src/hooks/test/useTestSubmission.test.ts`, `src/hooks/solo/useSoloSubmission.test.ts`, `src/components/practice/THCSPracticeView.test.tsx`, `src/components/thcs-student/THCSTestLayout.test.tsx`, `src/components/writing-practice/WritingPracticeView.test.tsx`, `src/pages/StudentQuizPageNew.test.jsx`, `src/hooks/monitor/useMonitorControls.test.ts` | teacher-facing consumers covered by the route/page anchors above | `src/__tests__/security/ownership.test.ts` | analytics exclusion verified downstream in teacher surfaces | `src/pages/TeacherResultsDashboard.test.jsx`, `src/pages/TeacherTestResultsPage.test.tsx` | passing |
| Legacy enrichment, safe backfill, and stale index repair | `src/services/testResults.service.test.ts`, `src/services/resultsService.test.ts`, `src/services/guestResultsService.test.ts`, `src/services/resultVisibilityReindex.service.test.ts`, `src/services/academicRecordService.test.ts`, `src/services/materialDiscoveryService.test.ts`, `src/services/badgeService.test.ts` | none | admin and teacher surfaces consume the repaired indexes through `src/pages/TeacherStudentHistoryPage.test.tsx` and `src/pages/TeacherTestResultsPage.test.tsx` | `src/__tests__/security/firebaseRules.test.ts` | `src/services/resultsService.test.ts`, `src/pages/TeacherResultsDashboard.test.jsx` | `src/pages/TeacherResultsDashboard.test.jsx`, `src/pages/TeacherTestResultsPage.test.tsx` | passing |
| Route-entry parity and teacher-surface navigation | service ownership covered by the rows above | `src/hooks/monitor/useMonitorControls.test.ts` for monitor-triggered result routes | `src/pages/ResultDetailPage.test.tsx`, `src/pages/TeacherResultsDashboard.test.jsx`, `src/pages/TeacherTestResultsPage.test.tsx`, `src/components/writing-results/WritingTestResultsSection.test.tsx` | route permissions enforced by `src/__tests__/security/firebaseRules.test.ts` | analytics-bearing route surfaces covered by `src/pages/TeacherResultsDashboard.test.jsx` and `src/pages/TeacherTestResultsPage.test.tsx` | `src/config/featureRegistry.test.ts`, `src/pages/TeacherResultsDashboard.test.jsx`, `src/pages/TeacherTestResultsPage.test.tsx`, `src/pages/ResultDetailPage.test.tsx` | passing |


## 2026-10-18 Reading backend source reconciliation

The Reading backend source reconciliation preserves already-deployed assignment ownership and teacher discovery. No FR status, parent checkbox, result shell, or visibility rollout is closed or expanded by this correction. Production service deployment and authenticated workflow acceptance remain unverified for the candidate.

See [the dated remaining-work record](../../release-audits/2026-10-18-remaining-nonbook-work.md).

## 2026-12-05 Notification content overhaul (StudentDashboardPage feed filters)

`StudentDashboardPage` feed filter classification and `RESULT_DETAIL` multi-segment Listening solo `resultId` resolution preserve the existing `ResultSlidePanel` entry owner and access gates (`src/pages/StudentDashboardPage.feedFilters.test.jsx`, `src/services/notificationDestinationResolver.test.ts`). No PRD-0040 FR closure status changed.

## 2026-12-07 IELTS Listening V2 saved-result review adapter

`ListeningV2ReviewContentAdapter` integrates Listening V2 saved-result review into `SharedSavedResultCore` while preserving shared shells, release-gate answer withholding, and teacher/student ownership boundaries (`src/components/results/ListeningV2ReviewContentAdapter.test.tsx`, `src/services/listening-v2/listeningV2M6.test.tsx`, `src/__tests__/security/listeningV2M5BRules.emulator.test.ts`, `src/__tests__/security/student-private-thcs-homework-current-rules.emulator.test.ts`). No PRD-0040 FR closure status changed.

## 2026-12-07 IELTS Listening V2 Studio action registration

`src/config/featureRegistry.ts` adds `listeningV2StudioClearAudioSetting` and `listeningV2StudioTranscriptScopeChange` under Teacher Listening V2 Studio observability. No result shell or PRD-0040 FR closure status changed.

## 2026-12-08 Zalo external homework notifications action registration

`src/config/featureRegistry.ts` registers feature-flagged Zalo external notification actions under `homework`, `classes`, `admin`, and `profile`. No result shell or PRD-0040 FR closure status changed.

## 2026-12-08 Reading V2 Slice A3 internal copy/paste action registration

`src/config/featureRegistry.ts` registers `internalCopy` and `internalPaste` under `FEATURE_IDS.testTaking`. No result shell or PRD-0040 FR closure status changed.

## 2026-12-08 Reading V2 Modernization Phase 0c orphan Studio cleanup

`src/config/featureRegistry.ts` removes the unused `toolbarMoreMenu` action under Teacher Reading V2 Studio observability. No result shell or PRD-0040 FR closure status changed.

## 2026-12-09 PRD 0064 Student Experience Reimagining

PRD 0064 (`feat/student-view-overhaul`) updates the student saved-result shell (`ResultSlidePanel`, `SharedSavedResultCore`, `OverviewTab`, `AttemptHistory`, `BookResultAdapter`) and student entry hosts (`AcademicRecordPage`, `AcademicRecordHistoryPage`, `ResultDetailPage`, `StudentDashboardPage`, `StudentHomeworkListPage`, `StudentHomeworkDetailPage`, `SubmissionCompletePage`) while preserving all three canonical saved-result shells, release-state gating, teacher/admin shell isolation, and `test_results/{resultId}` ownership rules. Every PRD-0040/PRD-0041 FR closure row remains at its recorded `verified` status; no FR is reopened or newly closed. Regression anchors include `ResultSlidePanel.test.tsx`, `SharedSavedResultCore.test.tsx`, `LegacyResultDetailView.test.tsx`, `ResultDetailModal.test.tsx`, `AcademicRecordPage.test.tsx`, `AcademicRecordHistoryPage.test.tsx`, `ResultDetailPage.test.tsx`, `StudentDashboardPage.teachers.test.jsx`, `StudentDashboardPage.feedFilters.test.jsx`, `StudentHomeworkListPage.test.tsx`, `StudentHomeworkDetailPage.test.tsx`, `StudentClassDetailPage.test.tsx`, `featureRegistry.test.ts`, and `cloudflare/test/student-agenda-rules.test.ts`.

## 2026-12-09 Student View Documentation System Consolidation

Documentation-only update (`docs/student-view-documentation-system`) records `AcademicRecordHistoryPage` and `AcademicRecordHistoryPage.test.tsx` in `documentation/rules/result-view-reuse.md` alongside the new `documentation/student-view/` documentation hub. No PRD-0040/PRD-0041 FR closure status changed.

## 2026-12-09 Student Home Layout Preference (`Beside Agenda` + `Above Agenda` + `Random`)

`feat/student-home-layout-preference` updates `StudentDashboardPage.jsx` and `src/config/featureRegistry.ts` (`updateHomeLayoutPreference`) with regression tests in `studentHomeLayoutPreference.service.test.ts`, `StudentSettingsPage.test.tsx`, and `StudentDashboardPage.teachers.test.jsx`. No PRD-0040/PRD-0041 FR closure status changed.

## 2026-12-09 Result score display rounding

`fix/score-display-rounding` changes `OverviewTab.tsx`, `OverviewTab.css`, and `StudentTestResultsPage.tsx` with a regression test in `OverviewTab.test.tsx`. No PRD-0040/PRD-0041 FR closure status changed.

## 2026-12-10 Student Library On-Focus Search Workspace

`feat/student-view-design` updates `StudentLibraryPage.tsx`, `useMaterialLibrary.ts`, `useLibraryWorkspaceMotion.ts`, `studentLibrary.css`, and `src/config/featureRegistry.ts` (`openLibrarySearchOnFocus`, `returnToLibraryBrowse`, `clearLibraryQuery`, `resetLibrarySearch`) with regression tests in `StudentLibraryPage.test.tsx` and `featureRegistry.test.ts`. No PRD-0040/PRD-0041 FR closure status changed.

## 2026-12-11 Student Academic Record Redesign & Student Home Polish

`feat/student-academic-record-redesign` updates `AcademicRecordPage.tsx`, `AcademicRecordHistoryPage.tsx`, `src/components/student/academic-record/*`, `StudentDashboardPage.jsx`, `StudentLayout.tsx`, and `src/config/featureRegistry.ts` with regression tests in `AcademicRecordPage.test.tsx`, `AcademicRecordHistoryPage.test.tsx`, `academicRecordSelectors.test.ts`, `academicRecordBookResults.service.test.ts`, `StudentLayout.test.tsx`, and `StudentDashboardPage.navigation.test.jsx`. No PRD-0040/PRD-0041 FR closure status changed.

## 2026-12-13 Teacher Overhaul Foundation (Persistent Shell, Home & Materials)

`feat/teacher-overhaul-foundation` adds persistent `TeacherShellRoute`, `src/components/teacher-ui/` primitives, `TeacherHomePage.tsx`, refactored `TeacherLobbyPage.jsx`, and updates `src/config/featureRegistry.ts` and `src/config/routeSecurity.ts` with regression coverage in `TeacherFoundation.test.tsx`, `TeacherHomePage.test.tsx`, `TeacherLobbyPage.test.jsx`, `teacherRoutes.test.tsx`, and `featureRegistry.test.ts`. No PRD-0040/PRD-0041 FR closure status changed.

## 2026-12-13 Non-Impact Record — Teacher Students Tier 3 Reimagination

`feat/teacher-students-reimagine` updates `/teacher/students`, adds `TeacherOriginState` return handling in `TeacherStudentHistoryPage.tsx`, and adds Students telemetry actions in `src/config/featureRegistry.ts`. No PRD-0040 functional requirement closure state changed; all existing saved-result visibility and history tests remain green.

## 2026-12-14 Non-Impact Record — Teacher Student History Tier 2 Overhaul

`feat/teacher-student-history-overhaul` migrates `TeacherStudentHistoryPage.tsx` and its 4 exclusive widgets (`ResultFilters.tsx`, `BandScoreProgress.tsx`, `ProgressLineChart.tsx`, `SkillRadarChart.tsx`) onto `RecordDetailLayout` + persistent `TeacherShellRoute` with regression anchors in `TeacherStudentHistoryPage.test.tsx`, `ResultFilters.test.tsx`, `ChartComponents.test.tsx`, and `TeacherFoundation.test.tsx`. No PRD-0040/PRD-0041 FR closure status changed.

## 2026-12-14 Teacher Homework UX-First Reimagination — ResultDetailModal In-Place Rebuild

FR closure statuses remain unchanged. Coverage for the rebuilt native dialog, access recovery, teacher visibility override, and preserved writing paths is tracked in `src/components/results/ResultDetailModal.test.tsx`.
