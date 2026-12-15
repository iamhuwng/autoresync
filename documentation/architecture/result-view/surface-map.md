# Result View Surface Map

## 2026-12-16 THCS Practice Writing-Grade Persistence & Teacher Formative Feedback Write-Back

`THCSPracticeView` (`/student/practice/:materialId` and `/student/homework/:homeworkId/test`) now runs two-tier THCS sentence-rewriting grading (`gradePendingWritingResultsInMemory`) before calling `saveTestResult()` / `submitHomework()`, persisting optional `originalSentence`, `modelAnswers`, `writingResult`, and `feedback` directly onto canonical `test_results/{resultId}/questionResults[]` on initial create and reusing the committed canonical grading snapshot on in-session or post-reload homework retries (eliminating the broken post-submit write to `game_sessions/practice_*`). No new result shell, route, or entry owner is added; `ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`, `ResultDetailPage`, and live-session `THCSTestLayout` keep their existing ownership.

## 2026-12-16 Teacher Workspace Findings Sweep — Writing Grading Studio Sync (F20)

`WritingGradingPage` (`/teacher/grading/writing/:submissionId`, writing `editor` lifecycle role) retires legacy `TeacherHeader` and aligns onto Teacher View Warm-Matte Focused Studio styling (`.teacher-workspace-viewport`, full-bleed sticky studio bar, `TeacherStateBlock`, `useTeacherNavigationGuard`, `TeacherOriginState` back navigation, shared `toast` announcements, and `NativeDialog` for leave/takeover/regrade/suggestions dialogs) across `WritingGradingPage.tsx` and its mounted `src/components/writing-grading/*` sub-surfaces. No saved-result shell (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), `ResultDetailPage` dispatch, `AcademicRecordPage`, `TeacherStudentHistoryPage`, or `test_results/{resultId}` storage path changes.

## 2026-12-14 Teacher Classes & Class Detail Tier 2 Overhaul

`TeacherClassesPage` (`/teacher/classes`) and `TeacherClassDetailPage` (`/teacher/classes/:classId`) migrate onto persistent `TeacherShellRoute`, `WorkspaceLedgerLayout`, and `RecordDetailLayout` with warm native `CreateClassDialog`, `LinkCourseModal`, and `ExtendCourseModal`, and register new `FEATURE_IDS.classes` observability actions in `src/config/featureRegistry.ts`. Active roster rows wire `History` to `TEACHER_STUDENT_HISTORY` with `TeacherOriginState`, and Class Tests preserves `TEACHER_TEST_RESULTS` (`sessionCode: classData.id`). No saved-result shell (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), `ResultDetailPage` dispatch, `TeacherStudentHistoryPage`, or `test_results/{resultId}` storage path changes.

## 2026-12-14 Teacher Grading Queue Tier 2 Overhaul

`TeacherGradingPage` (`/teacher/grading` and `/teacher/grading/writing`) migrates onto persistent `TeacherShellRoute` and `WorkspaceLedgerLayout` with a read-only Quick-Preview `TeacherContextualInspector`, `NativeDialog` `ImportWritingSubmissionModal`, and warm-matte `GradingTestCard`, and registers its `importSubmission*` and queue observability actions under `FEATURE_IDS.grading` in `src/config/featureRegistry.ts`. THCS Grading remains an unlocked first-class tab (`T-Q36`) opening `TEACHER_TEST_MONITOR`, and IELTS Writing continues handing off to `TEACHER_GRADING_DETAIL` (`WritingGradingPage`) with `TeacherOriginState`. No saved-result shell (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), `ResultDetailPage` dispatch, `AcademicRecordPage`, `TeacherStudentHistoryPage`, or `test_results/{resultId}` storage path changes.

## 2026-12-09 Result governance documentation migration

Use this checked-in inventory as the authority for result surfaces. Migrated reference material can provide history, but it does not establish that a route or host is reachable. This cleanup changes no route, host, or runtime entry.
## 2026-12-10 AI Gateway admin controls

`AdminSettingsPage` hosts `AiGatewayControlsPanel` at `/admin/settings`. The five
new `adminPanel` actions in `src/config/featureRegistry.ts` cover model switches,
gateway health refresh, and the key reconciliation confirmation flow. The
result-view hosts and entry points are listed below.

## 2026-12-10 AI Gateway admin controls

`AdminSettingsPage` hosts `AiGatewayControlsPanel` at `/admin/settings`. The five
new `adminPanel` actions in `src/config/featureRegistry.ts` cover model switches,
gateway health refresh, and the key reconciliation confirmation flow. The
result-view hosts and entry points are listed below.

## 2026-12-07 IELTS Listening V2 Master-as-Collection Editor

Teacher Lobby hosts `ListeningV2MasterEditModal` for published Listening V2 Masters and collection drafts. Studio's /revise and /drafts routes hand off editing to Lobby. `ListeningV2StudioPage.test.tsx`, `TeacherLobbyPage.test.jsx`, and `ListeningV2CrossBrowserCss.test.ts` cover the authoring routes, Lobby integration baseline, and modal stylesheet. The saved-result surface inventory below describes the result routes.

## 2026-11-27 Teacher Lobby Students Post-Merge Audit Hardening

Follow-up audit fixes to PR #344 add `clearStudentSearch` and `clearStudentFilters` to `FEATURE_IDS.teacherStudents` (`/teacher/students`) in `src/config/featureRegistry.ts`. No saved-result shell (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), `TeacherStudentHistoryPage`, `ResultDetailPage` dispatch, `AcademicRecordPage`, result route, or `test_results/{resultId}` data path changes.

## 2026-11-27 Teacher Lobby Students Roster & Student Card Fixes

PR #344 registers `FEATURE_IDS.teacherStudents` (`/teacher/students`) and its student-management observability actions in `src/config/featureRegistry.ts` (including `openStudentAnalytics`, which continues navigating to the existing `TEACHER_STUDENT_HISTORY` route `/teacher/student/:studentId/history`). No saved-result shell (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), `TeacherStudentHistoryPage`, `ResultDetailPage` dispatch, `AcademicRecordPage`, result route, or `test_results/{resultId}` data path changes.

## 2026-11-26 Book PDF Unified Multi-Unit Authoring & Incremental Publication

PR #336 registers Book PDF authoring and reconciliation observability actions in `src/config/featureRegistry.ts` alongside the unified multi-unit Book PDF authoring workspace, textbook-native outline import, and incremental unit publication flow. No saved-result shell (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), `ResultDetailPage` dispatch, `AcademicRecordPage`, result route, or `test_results/{resultId}` data path changes.

## 2026-11-25 Book PDF (PRD0062) V1 Academic Record & Homework Visibility

PR #331 updates `AcademicRecordPage.tsx` (via `academicRecordBookResults.service.ts`) to list a student's own submitted Book activity results in a dedicated `BOOK ACTIVITY RESULTS` section and updates `StudentHomeworkListPage.tsx` to include Book homework summary projections in student homework tab counts, plus registers Book homework actions in `src/config/featureRegistry.ts`. The three canonical saved-result shells (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), `ResultDetailPage` routing to `BookResultAdapter`, and `test_results/{resultId}` canonical storage remain unchanged. No new saved-result shell, route, or ownership boundary is added.

## 2026-11-25 Shared external audio (BYO Backblaze B2) saved-result playback

PR #326 adds `SavedSectionAudio.tsx` inside `SharedSavedResultCore` so THCS and Listening saved results can replay retained BYO Backblaze B2 section recordings through the existing authorized Worker routes (`/listening-delivery/result-review` and `/external-audio/read-thcs` / `/external-audio/play-thcs`). The three canonical saved-result shells (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), `StudentHomeworkDetailPage` entry ownership, `testResults.service.ts` canonical storage, and `featureRegistry.ts` action tracking remain intact. No new result shell, route, or ownership boundary is added.

## Homework Writing authority recovery

`TeacherHomeworkDetailPage` opens the existing `ResultDetailModal` on
`/teacher/homework/:homeworkId`. Its primary data remains
`test_results/{resultId}`. On an initial denied subscription, the modal may
invoke `getAuthorizedTeacherResult` once and restart the subscription after
trusted authority succeeds. A denied subscription after a received snapshot
clears data immediately. Async ownership repair never replaces result state;
realtime snapshots remain its owner, including after close, result switch or
revocation.

After a student commits ordinary Writing homework, `WritingPracticeView` asks
the notification Worker to create a protected schema-2 authority receipt.
Only that authenticated student may create it; teachers may replay an exact
existing receipt. When the receipt makes an unresolved Writing result readable,
the shared authorizer can normalize its visibility snapshot. There is no
Firestore essay fallback around RTDB read permission and no additional result
shell, route or entry owner. See the
[change record](../changelog/teacher-writing-homework-access-2026-11-04.md).

Published on 2026-11-04; provider readback and the two reported results' owner/foreign-UID rule checks passed. See the [release evidence](../../release-audits/2026-11-04-teacher-writing-homework-access.md). Browser verification was waived.

## 2026-10-30 Listening Classic observability

Draft PR #196 registers Listening playback/volume/options actions in the shared
feature registry. The player remains hosted by `ListeningPracticeView` and
`ListeningTestPage` through their existing header/mobile scaffold. No result
surface, entry owner, route or saved-result data path changes. The existing
saved-result shells and session/post-test map below retain their ownership.

## 2026-10-29 Homework retake navigation

`StudentHomeworkListPage` opens the existing `DeferredResultSlidePanel` from
the score panel, or from a completed assignment when another attempt is not
allowed. An eligible Continue action creates an attempt through the existing
submission service and enters `STUDENT_PRACTICE`. `StudentHomeworkDetailPage`
keeps its existing result entry. No result shell or route is added.

## 2026-10-28 Listening acceptance permissions

The existing saved-result shells and mapped hosts remain unchanged. The shared
recording note reads only `tests/{testId}/audioReplacedAt`, permitted for private
Listening homework through its existing access grant. Generated feedback keeps
its existing `test_results/{resultId}/formativeFeedback` and
`feedbackGenerationMeta` paths and shared service. No new route or action.

## 2026-10-28 Listening completion candidate

PR #183 keeps the three saved-result shells and their existing Academic Record,
dashboard, homework and teacher-history entry owners. `SharedSavedResultCore`
adds a small recording-replacement note; it subscribes only to
`tests/{testId}/audioReplacedAt` through the shared Listening notice. Result
ownership and release-state decisions stay in the shells and Firebase rules.
New Listening result audio uses `/listening-delivery/result-review`, which
checks the caller's canonical `test_results/{resultId}` read permission before
issuing audio. The original result text, answers and scores remain intact.
Session/post-test hosts keep their session lifecycle; trusted submission writes
the canonical result before completion and reload reads that saved result.
No route, fourth shell, Writing surface or guest-claim storage is added.

This file answers one question: which surface owns which part of the result-view runtime.

## PRD0062 #104 Observability Note

PRD0062 #104 registers Book runtime launch, denial, and return telemetry in
`src/config/featureRegistry.ts`. These actions belong to the specialized Book
runtime and do not add or alter a result-view route, host, shell, data path, or
ownership boundary. The canonical result-view surface map below is unchanged.

## Shared Body

- `SharedSavedResultCore` is the canonical saved-result content body.
- It renders score summary, tabs, review content, formative feedback, and teacher feedback sections when the shell enables them.
- Its `ReadingV2ReviewContentAdapter` keeps a multi-slot prompt as one review interaction and displays its full question-number range; the saved `questionResults` rows retain one scored answer slot per number.

## Canonical Saved-Result Shells

| Surface | Audience | Role | Entry Point | Primary Data | Notes |
| --- | --- | --- | --- | --- | --- |
| `ResultSlidePanel` | student | canonical saved-result student shell | slide-out result panel | `test_results/{resultId}` plus live session release state | Owns student chrome, attempt context, and release-state gating for session-scoped results. |
| `ResultDetailModal` | teacher | canonical homework result shell | teacher homework detail flow | `test_results/{resultId}` | Teacher modal shell around the shared body. |
| `LegacyResultDetailView` | teacher/admin | canonical full-page teacher shell | `ResultDetailPage` | `test_results/{resultId}` | Full-page teacher/admin shell that now participates in the shared feedback pipeline. |

## Routing and Entry Surfaces

| Surface | Audience | Role | Notes |
| --- | --- | --- | --- |
| `TeacherStudentHistoryPage` | teacher | teacher history entry | Consumes shared visibility classification and opens result detail routes. |
| `ResultDetailPage` | mixed | route gate | Resolves auth and role, then mounts the correct saved-result shell. |
| `TeacherHomeworkDetailPage` | teacher | homework entry | Opens the teacher modal shell for saved-result detail. |

## Adjacent and Legacy Surfaces

| Surface | Audience | Status | Notes |
| --- | --- | --- | --- |
| `StudentTestResultsPage` | student | legacy runtime | Immediate post-submit page. Still separate from the shared saved-result shell set. It now prefers stored formative feedback when available, but the shell is still not unified. |
| Writing or speaking result views mounted from submission flows | student/teacher | adjacent domain | They can materialize into the same saved-result model, but their workflow contracts remain separate. |

## Canonical Data Paths

- Saved result rows live under `test_results/{resultId}`.
- Canonical teacher feedback for saved-result rendering lives on the saved result row:
  - `overallFeedback`
  - `feedbackUpdatedAt`
  - `feedbackUpdatedBy`
  - `questionResults[].teacherFeedback`
- Legacy feedback nodes still exist for compatibility:
  - `test_results/{resultId}/overallFeedback`
  - `test_results/{resultId}/questionFeedback/{questionKey}`
- Formative feedback lives at `test_results/{resultId}/formativeFeedback`.

## Ownership Boundaries

- Shells decide whether sections are visible and whether teacher actions are allowed.
- Shared services own storage shape, ownership resolution, and feedback generation.
- History pages and analytics consume the shared visibility verdict; they do not redefine it.

## 2026-11-16 Authentication route retirement

The student login expansion removed the retired `/profile/complete` route from authentication route tracking. No result surface, result owner, or saved-result data path changed.

The Google-student password setup correction adds profile action tracking only; the mapped result surfaces and entry owners are unchanged.


## 2026-10-18 Reading backend source reconciliation

Saved-result hosts and shared shells are unchanged. Reading trusted submit now preserves the active Worker contract: saved homework owner plus boolean teacher_result_keys membership, consumed by testResults.service.getTeacherResults. Teacher homework detail and student history remain the existing entry owners.

See [the dated remaining-work record](../../release-audits/2026-10-18-remaining-nonbook-work.md).

## 2026-10-20 Reading V2 multiple-slot review

Reading V2 saved-result review displays one prompt spanning multiple answer slots as one interaction with a number range (for example, `25-26`). Scoring remains represented by one `questionResults` row per answer slot inside the existing saved-result body. The shared shells, entry owners, and stored-result ownership boundaries are unchanged.

## 2026-12-05 Notification content overhaul (StudentDashboardPage feed filters)

`StudentDashboardPage` now classifies metadata-free Worker notifications (homework, tests/results, classes/courses, teacher assignment) using registered destination links and canonical titles (preserving legacy `metadata` fallback), and `notificationDestinationResolver` accepts multi-segment Listening solo `resultId` values up to 280 bytes when opening `ResultSlidePanel`. No result shell, route owner, or result data path changed.

## 2026-12-07 IELTS Listening V2 saved-result review adapter and Studio route registration

`SharedSavedResultCore` now dispatches `deliveryEngine === 'listening-v2'` saved results to the additive `ListeningV2ReviewContentAdapter` (`src/components/results/ListeningV2ReviewContentAdapter.tsx`) inside the existing shared result shells (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`, `TeacherStudentHistoryPage`, `TeacherHomeworkDetailPage`). `src/config/featureRegistry.ts` and `src/config/routeSecurity.ts` register the teacher Listening V2 Studio routes (`/teacher/listening-v2/create`, `/teacher/listening-v2/:testId/edit`) without changing result shell entry owners or stored-result paths.

## 2026-12-07 IELTS Listening V2 Studio action registration

`src/config/featureRegistry.ts` registers `listeningV2StudioClearAudioSetting` and `listeningV2StudioTranscriptScopeChange` for Teacher Listening V2 Studio audio settings and multi-part transcript import. No result surface, shell owner, or result data path changed.

## 2026-12-08 Zalo external homework notifications action registration

`src/config/featureRegistry.ts` registers feature-flagged Zalo external notification actions under `homework`, `classes`, `admin`, and `profile`. No result surface, shell owner, or result data path changed.

## 2026-12-08 Reading V2 Slice A3 internal copy/paste action registration

`src/config/featureRegistry.ts` registers `internalCopy` and `internalPaste` under `FEATURE_IDS.testTaking` for Reading V2's attempt-local <= 5-word passage transfer telemetry. No result surface, shell owner, or result data path changed.

## 2026-12-08 Reading V2 Modernization Phase 0c orphan Studio cleanup

`src/config/featureRegistry.ts` removes the dead `toolbarMoreMenu` action from Teacher Reading V2 Studio observability. No result surface, shell owner, or result data path changed.

## 2026-12-09 PRD 0064 Student Experience Reimagining

PRD 0064 (`feat/student-view-overhaul`) refreshes the student workspace chrome across `ResultSlidePanel`, `SharedSavedResultCore`, `OverviewTab`, `AttemptHistory`, `BookResultAdapter`, `AcademicRecordPage`, `AcademicRecordHistoryPage`, `ResultDetailPage`, `StudentDashboardPage`, `StudentHomeworkListPage`, `StudentHomeworkDetailPage`, and `SubmissionCompletePage`, and registers `/student/agenda` and `/student/settings` plus student-shell actions in `src/config/featureRegistry.ts` and `src/config/routeSecurity.ts`. The three canonical saved-result shells (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), their entry owners, and canonical `test_results/{resultId}` storage remain intact; `ResultSlidePanel` gains `100dvh` mobile height, URL-synced attempt switching, Reading V2 grouped answer-map jump, and Writing mobile phrase-comment sync without creating a fourth shell or altering teacher/admin shells (`ResultDetailModal`, `LegacyResultDetailView`).

## 2026-12-09 Student View Documentation System Consolidation

Documentation-only update (`docs/student-view-documentation-system`) adds `documentation/student-view/` and lists existing host `AcademicRecordHistoryPage` in `documentation/rules/result-view-reuse.md`. No saved-result shell, route, runtime code, or data path changed.

## 2026-12-09 Student Home Layout Preference (`Beside Agenda` + `Above Agenda` + `Random`)

`feat/student-home-layout-preference` adds desktop Home layout selection (`random` default, `beside`, `above`) in `StudentDashboardPage.jsx`, `HomeAttentionPyramid.tsx`, `StudentSettingsPage.tsx`, and registers `updateHomeLayoutPreference` in `src/config/featureRegistry.ts`. No saved-result shell, result route, or `test_results/{resultId}` path changed.

## 2026-12-09 Result score display rounding

`fix/score-display-rounding` rounds displayed points to at most 2 decimals in `OverviewTab.tsx` (shared by `ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`) and `StudentTestResultsPage.tsx`, and lets Overview stat cards shrink/wrap. No result surface, shell owner, or result data path changed; stored `totalScore`/`maxScore` are untouched.

## 2026-12-10 Student Library On-Focus Search Workspace

`feat/student-view-design` transitions `/student/library` into an anchored search workspace on focus/typing (`StudentLibraryPage.tsx`, `useLibraryWorkspaceMotion.ts`, `useMaterialLibrary.ts`), drops the redundant suggestions popover, and updates Library action IDs in `src/config/featureRegistry.ts`. No saved-result shell, result route, or `test_results/{resultId}` path changed.

## 2026-12-11 Student Academic Record Redesign & Student Home Polish

`feat/student-academic-record-redesign` updates the presentation and one-screen layout of `AcademicRecordPage.tsx`, `AcademicRecordHistoryPage.tsx`, `src/components/student/academic-record/*`, and `StudentDashboardPage.jsx` / Home polish components, and registers Academic Record interaction actions (`openPendingHistory`, `openProgramTrend`, `filterAcademicRecord`, `jumpToRecordMonth`, `toggleThcsSkillSummary`) in `src/config/featureRegistry.ts`. All three canonical saved-result shells (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), their entry owners (`DeferredResultSlidePanel` with `?result=<resultId>`), and `test_results/{resultId}` storage remain unchanged.

## 2026-12-13 Teacher Overhaul Foundation (Persistent Shell, Home & Materials)

`feat/teacher-overhaul-foundation` adds persistent `TeacherShellRoute`, `TeacherWorkspaceShell`, Page Archetype wrappers (`src/components/teacher-ui/`), Teacher Home (`/teacher/home`), and the refactored Teacher Materials workspace (`/lobby`), registering `teacherHome` and Materials actions in `src/config/featureRegistry.ts` and `/teacher/home` in `src/config/routeSecurity.ts`. No saved-result shell, result route, or `test_results/{resultId}` path changed.

## 2026-12-13 Teacher Students Tier 3 Reimagination

`feat/teacher-students-reimagine` rebuilds `/teacher/students` (`TeacherStudentsPage.tsx`, `src/pages/teacher-students/*`) onto `WorkspaceLedgerLayout` + `TeacherContextualInspector`, adds bounded 5-result preview reads via the existing `getTeacherStudentResults` + `classifyTeacherResultVisibility` pipeline, adds `TeacherOriginState` return support in `TeacherStudentHistoryPage.tsx`, and registers Students actions (`inspectStudent`, `removeStudentFromClass`, `markStudentsDone`, `restoreStudentsActive`) in `src/config/featureRegistry.ts`. No saved-result shell, result route, or `test_results/{resultId}` storage path changed.

## 2026-12-14 Teacher Student History Tier 2 Overhaul

`feat/teacher-student-history-overhaul` migrates `TeacherStudentHistoryPage.tsx` (`/teacher/student/:studentId/history`) onto `RecordDetailLayout` (Archetype 3) inside the persistent `TeacherShellRoute`, extracts `StudentHistoryRow.tsx`, harmonizes its 4 exclusive widgets (`ResultFilters.tsx`, `BandScoreProgress.tsx`, `ProgressLineChart.tsx`, `SkillRadarChart.tsx`) onto warm matte `--teacher-*` tokens with explicit `Asia/Ho_Chi_Minh` date boundaries and per-chart `ErrorBoundary` containment, fixes `.teacher-workspace-header` scroll overlap in `TeacherWorkspaceHeader.css`, and registers all migrated files in `scripts/check-teacher-legacy-residue.mjs`. No saved-result shell (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), `ResultDetailPage` dispatch, result route, or `test_results/{resultId}` storage path changed.

## 2026-12-14 Teacher Student History Progressive Depth & Full Report (`/result/:resultId`) Overhaul

`feat/teacher-student-history-depth-and-report` restructures `TeacherStudentHistoryPage.tsx` (`/teacher/student/:studentId/history`) into a progressive two-tab workspace (`Overview & History` | `Progression & Skills`) with `StudentSnapshotStrip`, `StudentProgressionTab`, `StudentProgressionChart`, `studentHistoryAnalytics.ts`, `historyContextState.ts`, inline same-skill row deltas and teacher-owned review badges, and URI-encoded `RESULT_DETAIL` navigation, and migrates teacher/admin `/result/:resultId` (`ResultDetailPage.tsx` + `LegacyResultDetailView.tsx` + `LegacyResultDetailView.css`) onto `RecordDetailLayout` with warm editorial styling, collapsible `<details data-testid="result-source-metadata">` provenance, and recursive `parentOrigin` return-chain plumbing (`src/utils/teacherOriginState.ts`) back through Student History to Students. All three canonical saved-result shells (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), `ResultDetailPage` role dispatch (student redirect with `%2E` and `returnContext`, `BookResultAdapter`), `SharedSavedResultCore`, `WritingTeacherResultSurface`, and `test_results/{resultId}` storage remain intact. History groups visible attempts by program and work source. Standard Tests and Mixed Materials have separate scores, chart windows and row comparisons. Full Report returns the program and source in the history filters.

## Documentation maintenance boundary

This map is the living source for current result surfaces. Archived change records
provide historical context and do not require updates during routine implementation,
review, release, or handoff work.

## 2026-12-14 Teacher Homework UX-First Reimagination — ResultDetailModal In-Place Rebuild

`ResultDetailModal` was rebuilt in place as a native `<dialog>` and is hosted by both `TeacherHomeworkDetailPage` and the Teacher Homework List Student Inspector. This preserves the three-shell result architecture and creates no fourth saved-result shell. `SharedSavedResultCore` remains the shared body authority and `test_results/{resultId}` remains unchanged.

## 2026-12-14 Teacher Notification System Overhaul

`feat/teacher-notifications-overhaul` overhauls Teacher `NotificationBell`, `NotificationPanel`, `NotificationSettingsModal`, Teacher External Zalo/Email panels, and `ToastNotification.css` onto the warm-matte LisV2 palette, routes Teacher/Admin Bell Settings directly to `/profile#alert-preferences`, and registers `filterInbox` and `openNotificationSettings` in `src/config/featureRegistry.ts`. No saved-result shell, result route, `RESULT_DETAIL` percent-encoding resolution, or `test_results/{resultId}` storage path changed.

## 2026-12-14 Teacher Courses, Course Profile & Option 2 Material Inspection Overhaul

`feat/teacher-courses-overhaul` migrates `/teacher/courses` onto `WorkspaceLedgerLayout`, `/teacher/courses/:courseId` and `/material/:materialId` onto `RecordDetailLayout`, adds the inline Option 2 Course Material Inspector across Course Profile and Class Detail `ModuleList`, retires `@mantine/*` from all course/session modals and sub-surfaces, and registers course/material actions in `src/config/featureRegistry.ts`. No saved-result shell, result route, or `test_results/{resultId}` storage path changed.

## 2026-12-14 Homework Result Authority Coverage & 1-Click Teacher Review

`fix/teacher-homework-access-and-ux-hops` adds direct 1-click `ResultDetailModal` triggers from submitted homework titles in `StudentHomeworkInspector` and submitted rows in `HomeworkDetailSubmissions`, extends `cloudflare/homework-result-authority.ts` to class/group targets, and adds `schemaVersion: 5` server-issued authority receipts in `cloudflare/homework-notification.ts` + `database.rules.json` for `studentPrivateHomework` non-Writing/non-Listening results. The three-shell saved-result architecture, `SharedSavedResultCore`, and `test_results/{resultId}` storage path remain unchanged.

## 2026-12-15 Teacher session result cleanup

`TeacherTestResultsPage` (`/teacher-test-results/:sessionCode`) remains the canonical session/post-test teacher result surface opened from Class Tests. It continues to read `game_sessions/{sessionCode}`, canonical `getSessionResults(sessionCode)`, and source test metadata only when retained results require it. `TeacherResultsDashboard` (`/teacher/results`) remains the aggregate direct-entry session analytics surface. This cleanup changes presentation, confirmation UI, and re-marking dialog implementation while preserving route ownership, visibility classification, feedback, integrity review, and export workflows.

## Teacher global search boundary
Teacher global search may link to existing canonical teacher result and history destinations. It does not introduce a result viewer or duplicate result surface.

## Teacher schedule and student agenda

Teacher Home (`/teacher/home`) opens homework deadlines in `/teacher/homework/:homeworkId`. Teachers manage scheduled events from Home and `/teacher/schedule`. Student Dashboard and `/student/agenda` show read-only assigned events from the Schedule Worker. These surfaces leave saved results and session reviews with their existing viewers.

## 2026-12-16 Mantine Full-Retirement — M0 Dead Result/Guest Component Cleanup

PR #437 (`refactor/mantine-m0-dead-retirement`) retires two unreachable, zero-caller legacy Mantine components — `src/components/results/StudentFeedbackViewer.tsx` (removing its barrel export from `src/components/results/index.ts`) and `src/components/guest/ClaimResultsModal.tsx` — after Gate 0 static caller verification and SHA-256 backup. Live `FeedbackDisplay` (`StudentTestResultsPage`), all three canonical saved-result shells (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), result routes, entry owners, and `test_results/{resultId}` storage paths remain unchanged.

## 2026-12-16 Mantine Full-Retirement — M3b Waiting Room & Live-Session Result Modal Migration

PR #442 (`refactor/mantine-m3b-live-sessions`) migrates `StudentWaitingRoomPage.jsx` (`/student-wait/:gameSessionId`) and `TestResultsModal.tsx` off `@mantine/core` onto Warm-Matte native HTML/CSS and `NativeDialog` (`src/components/test/live-session-surfaces.css`). Waiting-room route ownership, live session listeners, result-lookup fallbacks, all three canonical saved-result shells (`ResultSlidePanel`, `ResultDetailModal`, `LegacyResultDetailView`), and `test_results/{resultId}` storage paths remain unchanged.
