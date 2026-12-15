# Result View Visibility Policy

## 2026-12-16 THCS Practice Writing-Grade Persistence & Teacher Formative Feedback Write-Back

Student post-submit immutability on `test_results/{resultId}` (including `test_results/$resultId/.write` SHA-256 and score/answer write denials) remains unchanged: `THCSPracticeView` computes auto/AI writing grades in memory prior to initial canonical create and reuses the committed RTDB snapshot on homework retries. In `database.rules.json`, `test_results/$resultId/$resultField/.write` extends teacher write access strictly to non-null updates of `formativeFeedback` and `feedbackGenerationMeta` across the six existing teacher read-authorized homework/course branches (`teacher_result_keys` non-writing homework, `schemaVersion` 3/4/5 authority-backed homework, and `listening`/`thcs-course` course material), while continuing to deny deletions, foreign teachers, unresolved results without receipts, and all unrelated fields (`overallFeedback`, `visibility`, `studentName`, `questionResults`, scores, and result removal).

## 2026-12-16 Teacher Workspace Findings Sweep — Writing Grading Studio Sync (F20)

The `WritingGradingPage` Focused Studio design sync (`src/pages/WritingGradingPage.tsx` and `src/components/writing-grading/*`) preserves all existing Firestore `writing_submissions` access checks, grading lock acquisition/takeover/release lifecycle, and completion/regrade boundaries. Saved-result reads/writes, `test_results/{resultId}` RTDB rules, the two-step teacher visibility gate, homework feedback release gating, and student/teacher result ownership rules remain unchanged; companion `database.rules.json` updates in this sweep scope strictly to teacher book archiving under `material_catalog/books` and `material_summary_indexes/v1/*`.

## 2026-12-14 Teacher Classes & Class Detail Tier 2 Overhaul

The Teacher Classes & Class Detail overhaul (`TeacherClassesPage.tsx`, `TeacherClassDetailPage.tsx`, `src/pages/teacher-classes/*`, `LinkCourseModal.tsx`, `ExtendCourseModal.tsx`, and `FEATURE_IDS.classes` telemetry entries in `src/config/featureRegistry.ts`) enforces owner/super-admin access checks on both initial class loads and live `subscribeToClass` updates, enforces read-only archived class controls, and disables owner-only join approvals for non-owner super-admins. Saved-result reads/writes, `test_results/{resultId}` RTDB rules, the two-step teacher visibility gate, homework feedback release gating, and student/teacher result ownership rules remain unchanged.

## 2026-12-14 Teacher Grading Queue Tier 2 Overhaul

The Teacher Grading Queue overhaul (`TeacherGradingPage.tsx`, `src/pages/teacher-grading/*`, and `FEATURE_IDS.grading` telemetry entries in `src/config/featureRegistry.ts`) preserves existing Firestore `writing_submissions`, `game_sessions`, and RTDB `tests` / `game_sessions/{sessionCode}/results` read boundaries and clears cached Writing and THCS queue rows immediately on `PERMISSION_DENIED` responses while retaining retryable cache only for transient errors. Saved-result reads/writes, `test_results/{resultId}` RTDB rules, the two-step teacher visibility gate, homework feedback release gating, and student/teacher result ownership rules remain unchanged.

## 2026-12-09 Result governance documentation migration

The checked-in visibility policy remains authoritative. Moving historical documentation does not alter ownership checks, release gates, or datastore access rules.
## 2026-12-10 AI Gateway admin controls

The Worker authorizes gateway switches, health, and key reconciliation through
its super-admin checks. These controls manage the AI gateway's model and key
metadata. Saved-result access continues to use the ownership and release rules
below.

## 2026-12-10 AI Gateway admin controls

The Worker authorizes gateway switches, health, and key reconciliation through
its super-admin checks. These controls manage the AI gateway's model and key
metadata. Saved-result access continues to use the ownership and release rules
below.

## 2026-12-07 IELTS Listening V2 Master-as-Collection Editor

The Listening V2 Master Editor saves pending visibility with the owner draft. Publishing applies it to the catalog and Master metadata using the existing Worker rules. `listeningV2M4Rules.emulator.test.ts` exercises collection draft writes and verifies pending visibility leaves catalog metadata private. Saved-result visibility continues to use the result ownership and release rules below.

## 2026-11-27 Teacher Lobby Students Post-Merge Audit Hardening

Follow-up audit fixes to PR #344 add `clearStudentSearch` and `clearStudentFilters` to `FEATURE_IDS.teacherStudents` (`/teacher/students`) in `src/config/featureRegistry.ts` and tighten RTDB teacher isolation rules on `student_teacher_assignments`, `student_requests`, and `classes` only. `TeacherStudentHistoryPage`, saved-result reads/writes, `test_results/{resultId}` RTDB rules, the two-step teacher visibility gate, release-state gating, and student result ownership remain unchanged.

## 2026-11-27 Teacher Lobby Students Roster & Student Card Fixes

PR #344 touches `src/config/featureRegistry.ts` only to register the `teacherStudents` feature (`/teacher/students`) and its teacher student-management observability actions. It does not change `TeacherStudentHistoryPage`, saved-result reads/writes, `test_results/{resultId}` RTDB rules, the two-step teacher visibility gate, release-state gating, student result ownership, or any Firebase security rules.

## 2026-11-26 Book PDF Unified Multi-Unit Authoring & Incremental Publication

PR #336 touches `src/config/featureRegistry.ts` only to register Book PDF authoring and reconciliation observability actions. It does not change saved-result reads/writes, `test_results/{resultId}` RTDB rules, the two-step teacher visibility gate, release-state gating, student result ownership, or any Firebase security rules.

## 2026-11-25 Book PDF (PRD0062) V1 Academic Record & Homework Visibility

PR #331 surfaces a student's own submitted Book activity results on `AcademicRecordPage.tsx` and includes Book homework summary projections in `StudentHomeworkListPage.tsx` status counters. Book activity result reads remain strictly scoped to the authenticated student's own Book result/summary paths under Firebase rules (`studentBookHomeworkSummaryRules.test.ts`); RTDB `test_results/{resultId}` read rules, the two-step teacher visibility gate, release-state gating, and teacher ownership rules remain unchanged.

## 2026-11-25 Shared external audio (BYO Backblaze B2) saved-result playback

PR #326 extends saved-result audio replay in `SharedSavedResultCore` (`SavedSectionAudio.tsx`) to resolve provider-neutral B2 section recordings using the caller's authenticated Firebase ID token and canonical `test_results/{resultId}` read permission. RTDB `test_results/{resultId}` read rules and the two-step teacher visibility gate remain unchanged; short-lived B2 presigned playback URLs are never persisted in `test_results`, student projections, or logs.

## Ordinary Writing homework sharing

The submitting student's authenticated request can authorize sharing their own
exact canonical homework result with the assignment creator. The Worker checks
the Writing source, ordinary submitted homework attempt, assignment target and
material, canonical result identity, roles, cutoff and restore state before a
create-only protected receipt write. Mutable Writing fields alone never let a
teacher mint access: teacher requests may replay only an exact existing receipt.

RTDB `test_results/{resultId}` read rules remain the final data gate. A receipt
does not bypass identity correspondence. Ownership normalization uses the shared
authorizer and enables teacher actions only after the correct owner snapshot is
established. Mid-view denial immediately clears data, and pending repairs cannot
restore stale private state. Unrelated teacher and unauthenticated reads remain
denied.

The separately scoped operator repair for the two owner-reported records is an
administrative permission correction, recorded with exact identities and an
intent/outcome audit. It is not a general teacher issuance path, a historical
authorship claim, or a Firebase rule relaxation. Its limitations are recorded in
the [change record](../changelog/teacher-writing-homework-access-2026-11-04.md).

The exact repair completed on 2026-11-04: live rule evaluation allowed both owner reads and denied both unrelated-user reads. The [release evidence](../../release-audits/2026-11-04-teacher-writing-homework-access.md) distinguishes this permission proof from the waived browser flow.

## 2026-10-30 Listening Classic observability

Draft PR #196 adds playback control telemetry and presentation. It does not
change result reads/writes, answer release, grading, private audio authority,
assignment pins or Firebase rules. Existing replacement notices remain in the
player; moving their presentation does not grant result or recording access.
Actual private playback/submission/reloaded-result browser proof is pending.

## 2026-10-29 Homework retake navigation

Retake navigation uses the existing `canSubmit` eligibility and canonical
submission creation. It does not change saved-result ownership, answer release,
grading, or version pins. Listening detail counts read only the existing
authenticated student-safe `questionCount` and `updatedAt` leaves; the teacher
test record is not needed to display them. Result access rules are unchanged.

## 2026-10-28 Listening acceptance permissions

Listening browser writes cannot replace a result or change its grading, answers
or pinned version. Existing authorized metadata and canonical teacher feedback
remain writable; the result's student may save generated feedback and status.
A homework grant exposes only the recording timestamp. Private source questions,
result read authority, release timing and teacher ownership remain unchanged.

## 2026-10-28 Listening completion candidate

Listening grades and completion are trusted Worker writes. RTDB rules deny
browser creation or mutation of canonical Listening totals and score indexes,
including writes through allowed ancestors. Homework teacher discovery uses
the schema-4 trusted result authority; course/session ownership still resolves
from the current canonical owner. Result audio reads the canonical result using
the caller's Firebase ID token, so current Firebase read rules also gate playback;
stale asset viewer arrays cannot grant access. Only after this check does the
Worker authorize the original version/asset and resolve a replacement recording.
Historical answers, keys and scores remain unchanged. A small replacement note
does not grant result access or alter review/feedback release timing. Existing
saved-result shells, Writing and guest-claim policies remain in force. These are
candidate semantics; deployment and live verification remain release gates.

This file is the canonical policy for who can see a result, who owns it, and when teacher actions are allowed.

## PRD0062 #104 Observability Note

The Book runtime action names added to `src/config/featureRegistry.ts` are
observability metadata for launch, denial, and return behavior. They do not
read or write result records, grant result visibility, or change any student,
teacher, or administrator ownership rule in this policy.

## Two-Step Gate

A teacher can access a result only when both conditions are true:

1. The teacher has the required outer student-assignment relationship.
2. The individual result row can prove authoritative context through source linkage or submission snapshot.

Raw `teacherId`, `assigningTeacherId`, or `selectedTeacherId` values are not authoritative ownership proofs on their own.

For homework detail result modals, RTDB read access to `test_results/{resultId}` is also part of this gate. A `permission_denied` read is usually a canonical visibility/ownership failure, not proof that the modal shell needs a local fallback.

## Canonical Contexts

| Context | Meaning | Teacher-Owned |
| --- | --- | --- |
| `homework` | result tied to a homework assignment | yes |
| `class_session` | result tied to a governed class session | yes |
| `course_material` | result tied to course-owned material | yes |
| `solo_practice` | self-directed student work | no |
| `unresolved` | row saved without enough proof to classify teacher ownership | no |

## Ownership Rules

- Homework, class-session, and course-material rows use authoritative ownership resolution.
- Submission snapshots are the historical truth for later reads.
- If a source row is deleted later, the saved submission snapshot remains the proof of past ownership.
- Solo practice is student-owned. Assigned teachers may have read-only visibility, but that does not convert the row into teacher-owned work.
- Unresolved rows stay visible to the student but are excluded from teacher-owned surfaces and analytics until reconciled.

## Teacher Actions

- Teacher feedback, review actions, and teacher-owned workflow controls are allowed only on teacher-owned rows.
- Solo-practice rows may be visible to an assigned teacher, but teacher-write actions must stay disabled there unless product policy explicitly changes.
- Admin or reconciliation tools may inspect unresolved rows for diagnosis, but they do not redefine ownership.

## Producer Rules

- Result writers must store enough context or snapshot evidence for later ownership resolution.
- Saved-result writers must keep the canonical teacher feedback shape on the saved result row in sync with any legacy compatibility nodes.
- Visibility classifiers must prefer authoritative context and snapshots over convenience fields.
- Generic `context.source.submissionId` must remain a generic attempt id; only explicit Writing identifiers may trigger `writing_submission` ownership lookup.

## Consumer Rules

- Student surfaces may render the result when the student is entitled to it.
- Teacher history surfaces may list only rows that pass the shared visibility classifier.
- Teacher detail shells must use the shared ownership verdict before exposing teacher actions.
- Analytics and teacher-owned reporting must exclude solo-practice and unresolved rows.
- If teacher result detail loses access mid-view, clear sensitive data and show access-lost UI; repair belongs in canonical visibility/reindex code, not shell-local fallback logic.

## 2026-11-16 Authentication route retirement

The Google-student password setup correction changes profile credentials and tracking only; result visibility and ownership checks are unchanged.

Removing `/profile/complete` from route security does not change result visibility, ownership, or teacher/student access policy.


## 2026-10-18 Reading backend source reconciliation

Reading homework ownership is derived from the saved assignment createdBy field after assignment ID and material binding checks, including public material authored by another teacher. Teacher discovery uses teacher_result_keys/{teacherId}/{resultId}: true. This reconciles source with the active Worker; it grants no new browser permissions.

See [the dated remaining-work record](../../release-audits/2026-10-18-remaining-nonbook-work.md).

## 2026-10-20 Reading V2 multiple-slot review

Rendering a multi-slot Reading V2 result as one prompt with a question-number range does not change student or teacher access. The existing `reviewState` release gate still controls correct-answer visibility, and the existing shared ownership verdict still controls teacher access and actions.

## 2026-12-05 Notification content overhaul (StudentDashboardPage & `/events` result notices)

Server-owned `result-completed`, `result-reviewed`, and `feedback-saved` notifications preserve the exact existing student-self and 3-branch teacher result authority rules without exposing scores, answers, or feedback bodies in inbox copy. `StudentDashboardPage` feed classification and `RESULT_DETAIL` destination resolution do not change any result visibility or ownership rule.

## 2026-12-07 IELTS Listening V2 saved-result review adapter and RTDB result rules

`ListeningV2ReviewContentAdapter` honors the existing `reviewState` release gate (withholding correct answers and grading explanations until released) and shared teacher/student ownership verdicts inside `SharedSavedResultCore`. Listening V2 RTDB rules (`database.rules.json`) preserve existing `test_results` and `test_results_by_student` ownership and teacher-discovery clauses verbatim while restricting `deliveryEngine === 'listening-v2'` result writes to Worker-minted custom-claim tokens (`auth.token.lcs_op`).

## 2026-12-07 IELTS Listening V2 Studio action registration

`src/config/featureRegistry.ts` registers two Studio authoring observability actions (`listeningV2StudioClearAudioSetting`, `listeningV2StudioTranscriptScopeChange`); no result visibility, ownership, or release-gate policy changed.

## 2026-12-08 Zalo external homework notifications action registration

`src/config/featureRegistry.ts` registers feature-flagged Zalo external notification observability actions and `database.rules.json` adds a separate deny-by-default `/external_notifications` subtree; no result visibility, ownership, or release-gate policy changed.

## 2026-12-08 Reading V2 Slice A3 internal copy/paste action registration

`src/config/featureRegistry.ts` registers `internalCopy` and `internalPaste` under `FEATURE_IDS.testTaking`; no result visibility, ownership, or release-gate policy changed.

## 2026-12-08 Reading V2 Modernization Phase 0c orphan Studio cleanup

`src/config/featureRegistry.ts` removes the dead `toolbarMoreMenu` Studio action; no result visibility, ownership, or release-gate policy changed.

## 2026-12-09 PRD 0064 Student Experience Reimagining

PRD 0064 (`feat/student-view-overhaul`) updates student-shell saved-result presentation (`ResultSlidePanel`, `SharedSavedResultCore`, `OverviewTab`, `AttemptHistory`, `BookResultAdapter`, `AcademicRecordPage`, `AcademicRecordHistoryPage`, `StudentDashboardPage`, `StudentHomeworkListPage`, `StudentHomeworkDetailPage`) and adds an isolated, Worker-written `/student_agenda/$studentId` subtree (`.write: false`, owner-only `.read`) in `database.rules.json`. RTDB `test_results/{resultId}` rules, the two-step teacher visibility gate, live-session `reviewState` release gating, `ResultDetailPage` student redirect + teacher/admin `LegacyResultDetailView` ownership checks, solo-practice analytics exclusion, and Book Public vs Homework visibility rules remain unchanged.

## 2026-12-09 Student View Documentation System Consolidation

Documentation-only update (`docs/student-view-documentation-system`) lists existing host `AcademicRecordHistoryPage` in `documentation/rules/result-view-reuse.md` and consolidates student docs under `documentation/student-view/`. No result visibility, ownership, release-gate, or Firebase rule policy changed.

## 2026-12-09 Student Home Layout Preference (`Beside Agenda` + `Above Agenda` + `Random`)

`feat/student-home-layout-preference` persists only a client-side desktop Home layout preference (`random` | `beside` | `above`) via `src/core/platform/storage.ts` and updates `StudentDashboardPage.jsx` / `StudentSettingsPage.tsx` / `featureRegistry.ts`. No result visibility, ownership, release-gate, or Firebase rule policy changed.

## 2026-12-09 Result score display rounding

`fix/score-display-rounding` is a display-only formatting change (2-decimal rounding of points in `OverviewTab.tsx` and `StudentTestResultsPage.tsx`). No result visibility, ownership, release-gate, or Firebase rule policy changed.

## 2026-12-10 Student Library On-Focus Search Workspace

`feat/student-view-design` updates client-side Student Library search workspace transitions and `src/config/featureRegistry.ts` action IDs only. No result visibility, ownership, release-gate, or Firebase rule policy changed.

## 2026-12-11 Student Academic Record Redesign & Student Home Polish

`feat/student-academic-record-redesign` updates client-side Academic Record / Result History and Student Home layout and presentation (`AcademicRecordPage.tsx`, `AcademicRecordHistoryPage.tsx`, `StudentDashboardPage.jsx`) and registers Academic Record telemetry actions in `src/config/featureRegistry.ts`. Existing homework release gating (`filterAuthorizedAcademicResults`), THCS locked-homework skill hiding, `DeferredResultSlidePanel` ownership/release checks, and Firebase rules remain unchanged.

## 2026-12-13 Teacher Overhaul Foundation (Persistent Shell, Home & Materials)

`feat/teacher-overhaul-foundation` adds client-side Teacher Home (`/teacher/home`), persistent `TeacherShellRoute`, shared `src/components/teacher-ui/` primitives, and the refactored Teacher Materials workspace (`/lobby`), updating `src/config/featureRegistry.ts` and `src/config/routeSecurity.ts` for `/teacher/home`. No result visibility, ownership, release-gate, or Firebase rule policy changed.

## 2026-12-13 Teacher Students Tier 3 Reimagination

`feat/teacher-students-reimagine` rebuilds `/teacher/students` onto `WorkspaceLedgerLayout` + `TeacherContextualInspector`, preserves `classifyTeacherResultVisibility` filtering for bounded recent results in the inspector, adds `TeacherOriginState` back navigation in `TeacherStudentHistoryPage.tsx`, and registers new Students telemetry actions in `src/config/featureRegistry.ts`. No result visibility, ownership, release-gate, or Firebase rule policy changed.

## 2026-12-14 Teacher Student History Tier 2 Overhaul

`feat/teacher-student-history-overhaul` migrates `TeacherStudentHistoryPage.tsx` and its exclusive history widgets onto `RecordDetailLayout` + persistent `TeacherShellRoute`, preserves `useStudentDataAccessCheck`, `getTeacherStudentResults`, `classifyTeacherResultVisibility`, solo-practice analytics exclusion, and immediate mid-view revocation clearing (plus full state reset on `studentId` route switch). No result visibility, ownership, release-gate, or Firebase rule policy changed.

## 2026-12-14 Teacher Student History Progressive Depth & Full Report (`/result/:resultId`) Overhaul

`feat/teacher-student-history-depth-and-report` updates `TeacherStudentHistoryPage.tsx`, `ResultDetailPage.tsx`, and `LegacyResultDetailView.tsx` presentation and analytics only while preserving the two-step teacher visibility gate, `classifyTeacherResultVisibility`, mid-view access revocation clearing, `studentId` switch reset, and student `/result/:resultId` redirect. Solo-practice rows (including selected-teacher shared solo Writing) are explicitly excluded from teacher-assigned progression analytics and Certificate/Print actions while preserving the established selected-teacher Writing grading workflow (`shouldAllowTeacherActions`). No result visibility, ownership, release-gate, or Firebase rule policy changed. All and Assigned work exclude solo attempts from teacher analytics. Solo practice summarizes only already-visible solo attempts in a separate view. It grants no additional result access or grading rights.

## Documentation maintenance boundary

This policy is the living source for current result visibility and ownership rules.
Archived change records provide historical context and do not require updates during
routine implementation, review, release, or handoff work.

## 2026-12-14 Teacher Homework UX-First Reimagination — ResultDetailModal In-Place Rebuild

The teacher-only `ResultDetailModal` always renders answers and question review for an authorized teacher, including when homework `feedbackTiming === 'never'`. It shows a student-visibility indicator badge so the teacher can distinguish student release timing. The student `ResultSlidePanel`, RTDB rules, and two-step teacher visibility gate remain unchanged.

## 2026-12-14 Teacher Notification System Overhaul

`feat/teacher-notifications-overhaul` updates Teacher notification UI chrome, adds `All | Unread` inbox triage, routes Teacher/Admin Notification Settings to `/profile#alert-preferences`, and registers notification telemetry actions in `src/config/featureRegistry.ts`. Result destination authorization (`resolveNotificationDestination`), student/teacher visibility rules, release gates, and Firebase RTDB/Firestore rules remain unchanged.

## 2026-12-14 Teacher Courses, Course Profile & Option 2 Material Inspection Overhaul

`feat/teacher-courses-overhaul` overhauls Teacher Courses, Course Profile, course/session sub-surfaces, and `/material/:materialId` onto the shared Teacher Workspace shell and registers course/material telemetry actions in `src/config/featureRegistry.ts`. Result visibility, ownership, release gates, and Firebase RTDB/Firestore rules remain unchanged.

## 2026-12-14 Homework Result Authority Coverage & 1-Click Teacher Review

- Extends `cloudflare/homework-result-authority.ts` (`schemaVersion: 2`) to verify `class` and `group` targets in addition to `students` targets for Writing homework.
- Adds `schemaVersion: 5` server-issued `result_notification_authority` receipts in `cloudflare/homework-notification.ts` and `database.rules.json` for `studentPrivateHomework` non-Writing, non-Listening homework results (IELTS Reading, Quiz, generic Test), and awaits `notifyCommittedEvent({ eventKind: 'homework-submitted' })` inside `submitHomework` so student navigation does not abort receipt issuance.
- Adds 1-click teacher submission review from `StudentHomeworkInspector` and `HomeworkDetailSubmissions` without altering `ResultDetailModal` ownership or access-loss gates.

## 2026-12-15 Teacher session result cleanup

The session result cleanup keeps `classifyTeacherResultVisibility` as the sole teacher-facing visibility classifier for both `TeacherTestResultsPage` and `TeacherResultsDashboard`. No result ownership field, RTDB rule, index, or release gate changes. Re-marking, feedback, integrity, and export actions operate only on rows that passed the existing visibility classification.

## Teacher global search boundary
Search result navigation preserves the destination surface's existing ownership and visibility checks. The search index contains metadata only and does not expose result bodies.

## Teacher schedule and result visibility

Class, group or individual targeting determines which assigned events a student sees. It grants no access to submissions, scores or feedback. The `teacher_schedules` rules govern schedule data only. Homework detail continues to enforce the existing result ownership and feedback release checks independently of event membership.

## 2026-12-16 Mantine Full-Retirement — M0 Dead Result/Guest Component Cleanup

PR #437 (`refactor/mantine-m0-dead-retirement`) removes only zero-caller dead Mantine components (`src/components/results/StudentFeedbackViewer.tsx`, `src/components/guest/ClaimResultsModal.tsx`, and the unused `StudentFeedbackViewer` barrel export in `src/components/results/index.ts`). Saved-result reads/writes, `test_results/{resultId}` RTDB rules, the two-step teacher visibility gate, homework/session release gating, guest result visibility, and student/teacher result ownership rules remain unchanged.

## 2026-12-16 Mantine Full-Retirement — M3b Waiting Room & Live-Session Result Modal Migration

PR #442 (`refactor/mantine-m3b-live-sessions`) replaces Mantine UI chrome in `StudentWaitingRoomPage.jsx` and `TestResultsModal.tsx` with native `NativeDialog` and scoped Warm-Matte CSS only. Fail-closed live-session `reviewReleaseState` gating (`locked-review` / `review-released` / `feedback-released`, defaulting to `locked-review` on listener error), retry timer cleanup on close, `test_results/{resultId}` RTDB rules, and all student/teacher result ownership policies remain unchanged.
