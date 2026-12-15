# Homework Solo Practice Architecture

Canonical visibility governance for homework and solo-practice results lives in:
- `documentation/architecture/result-visibility-ownership-governance.md`
- `documentation/result-visibility-producer-consumer-contract.md`

## Homework Ownership

- Homework result ownership resolves from `homework_assignments/{homeworkId}`.
- The authoritative owner field is `createdBy`.
- Homework ownership overrides weaker session, course, class, or producer-local fields.
- Homework attempt identifiers under `context.source.submissionId` are not Writing submission identifiers.
- Normal homework Reading/Listening result rows must resolve visibility as `sourceType: "homework"`, not `sourceType: "writing_submission"`.

## Solo Practice Ownership

- Solo practice is student-owned, not teacher-owned.
- Solo-practice rows are visible to teachers only after the outer assignment gate passes.
- Solo-practice rows are never written to `teacher_result_keys/*` (or retired `test_results_by_teacher/*`).
- Solo-practice rows are always excluded from teacher-owned analytics.
- Teacher detail view for solo practice is view-only.

## Shared Contract

- Producers must persist the canonical `result.visibility` snapshot.
- Consumers must not promote `selectedTeacherId`, `assigningTeacherId`, or assignment status into ownership.
- Homework and solo-practice material selection launches only supported Reading V2, Listening, Writing, THCS, and book activity projections.

## 2026-05-10 Amendment - Homework Result Access Revoked Repair

Teacher homework detail access failures with `permission_denied` at `/test_results/{resultId}` are governed by:
- `documentation/architecture/result-visibility-ownership-governance.md`
- `documentation/architecture/result-view/visibility-policy.md`

Rules:
- `ResultDetailModal` is a consumer shell and must not invent fallback ownership.
- `resultOwnershipResolver` owns classification of homework vs Writing-linked results.
- Existing unresolved homework rows must be healed by the result-visibility reindex path, not by one-off modal handling.

## Administrative External Writing Import Contract

Teacher-initiated off-app IELTS Writing imports are allowed only when the teacher owns the homework and the target student is assigned to it.

Import writes must:
- create a real `writing_submissions/{submissionId}` row
- create or update the matching `homework_submissions/{submissionId}` row to `submitted`
- set `resultId`, `attemptNumber`, `submittedAt`, `timeSpent`, and late-state fields for Homework Detail consumers
- preserve administrative audit metadata under `administrativeImport`
- keep the Writing submission in `pending-review` until grading is published
- block duplicate imports when latest homework work is already `submitted` or `graded`

## Student Shell Homework Summary Contract

Homework summary groups that are reused across student shell pages belong to the shared `StudentShellDataProvider` documented in [`documentation/student-view/data-loading-caching-and-security.md`](../student-view/data-loading-caching-and-security.md) (see also [`documentation/student-view/README.md`](../student-view/README.md) and `documentation/rules/student-data-loading.md`).

Required rules:
- shell-level homework summaries are loaded once for the `StudentShellRoute` tree and reused by shell consumers (`StudentLayout`, Global Search, live-session bar) and page consumers (Home, Homework, Agenda, Library, Academic Record)
- Home, Homework (`/student/homework`, `/student/homework/:homeworkId` via `StudentHomeworkRouteGate`), Agenda (`/student/agenda`), Courses, and Library may derive urgency selectors, deadline markers, and release allowlists from that shared summary owner
- dedicated homework detail (`/student/homework/:homeworkId?detail=full`) or submission surfaces may own additional page-specific detail loads when those loads are not shell-global
- student shell navigation must not recreate overlapping homework summary loaders when only the page host changes

## Teacher Class-Scoped Homework Surface Contract

Teacher class management now exposes homework as a first-class class-scoped surface rather than a placeholder redirect.

Required rules:
- class detail homework tabs must read from the same homework source of truth as the teacher homework dashboard by passing the active `classId` into the shared homework hook
- class detail homework fetches must stay gated behind the homework tab selection to avoid hidden background loading
- homework creation launched from a class page passes a locked preselected class target (`{ type: 'class', classId, className }`) via `HomeworkAssignmentFlow` (wrapping `HomeworkCreateModal`)
- successful create and reset flows from the class page must refetch the class-scoped homework list so the tab stays current without a full-page navigation
- class homework cards must open the teacher homework detail route for the selected row

Current repo anchors:
- `src/pages/TeacherClassDetailPage.tsx`
- `src/hooks/useHomeworkList.ts`
- `src/components/homework/HomeworkCard.tsx`
- `src/components/homework/HomeworkAssignmentFlow.tsx`
- `src/components/homework/HomeworkCreateModal.tsx`

## 2026-04-01 Amendment - IELTS Writing Homework Timer And Resume Contract

IELTS Writing homework currently reuses the student practice route and the `WritingPracticeView` delivery surface. That route handoff now has an explicit contract.

Required route state from homework entry points:
- `homeworkId`
- `submissionId`
- `teacherId`
- `dueDate`
- `lateSubmissionAllowed`
- `timerMinutes`
- `maxAttempts`
- `startedAt`

Timer rules:
- homework timer override wins over solo/default Writing timing when `timerMinutes` is present
- `timerMinutes === undefined` means "fallback to the Writing test duration if one exists"
- `timerMinutes === null` or `<= 0` means "no timer"
- `startedAt` from the homework attempt is the canonical timer anchor and must survive close-tab / back / resume flows

Resume rules:
- saved local Writing progress may show a resume decision only when homework policy still permits a fresh attempt
- single-attempt homework (`maxAttempts === 1`) must auto-resume and must not offer restart
- while a resume decision is pending, countdown time must not continue burning in the background

Timeout rule:
- when a homework Writing timer expires, the attempt should auto-submit the homework payload instead of leaving a stranded local draft

## 2026-04-05 Amendment - IELTS Writing Homework Copy Paste Toggle And Persistence Contract

IELTS Writing homework now honors the homework anti-cheat copy/paste flag instead of running as an always-on exception.

Homework Writing rules:
- `WritingPracticeView` must load `homework_assignments/{homeworkId}` and derive the enable flag from `homework.antiCheatConfig?.detectCopyPaste`.
- missing homework anti-cheat config means copy/paste prevention is off for homework Writing.
- the homework delivery surface owns the shared writing paste-prevention hook and passes its attachment callback into `WritingEditor`.
- homework saved local progress must persist `pasteAttemptCount` together with essays, active task, and timer anchor state.
- homework resume must restore that persisted `pasteAttemptCount` before the submission flow materializes the Writing payload.

Scope boundary:
- this contract changes homework Writing only; solo Writing behavior remains unchanged in the same implementation pass.

Detailed reference:
- `ielts-writing/copy-paste-toggle-and-attempt-persistence.md`

## 2026-05-10 Amendment - Student Test Delivery Projection Contract

Listening solo and homework delivery must read student-safe projections, not answer-bearing canonical test rows.

Required rules:
- teacher edit saves and `testStorage.ts` update paths (`updateTestInFirebase()`, `persistIELTSCanonicalQuestionGroupsToFirebase()`, and Listening V2 publish via `TestEditor`) must keep student-safe projections synchronized with canonical writes
- `questionImages` and per-image `questionRange` data are student-visible render metadata and must survive projection
- restore-guarded read-time backfill (`backfillStudentSafeTestData`) is repair-only for old/missing legacy projection incidents

Detailed reference:
- `documentation/architecture/student-test-delivery-projections.md`

## 2026-06-03 Amendment - Reading V2 Homework Completion Contract

Reading V2 homework has a two-store completion contract:

- trusted Reading V2 submit writes/scored the namespaced Reading V2 result
- the student practice page completes the linked Firestore `homework_submissions/{submissionId}` row through `submitHomework(...)`

Both writes are required. The trusted Reading V2 result alone is not enough for Student Homework rows, Teacher Homework Detail counts, completion-rate summaries, or homework result review entry points.

Required rules:
- Reading Passage homework launch must use assignment-pinned `reading_v2/projections/student_safe_tests/{materialId}:{snapshotVersionId}` payloads.
- Reading Passage set homework must compose only the assignment-pinned passage snapshots into the runtime payload.
- submit payloads must stay projection-bound and must not carry answer keys from the browser.
- `submitHomework(...)` receives the trusted result id plus score fields returned by the Reading V2 submit endpoint.
- an idempotent already-submitted response can be treated as soft success when retrying a completed Reading V2 homework submission.

Detailed reference:
- `documentation/architecture/reading-v2-material-publish-and-passage-library.md`

## 2026-06-15 Amendment - Reading V2 Homework Anti-Cheat And Integrity Submit

Reading V2 homework now participates in the existing PRD-0036 anti-cheat pipeline.

Required rules:
- `StudentPracticePage.tsx` must read `homework_assignments/{homeworkId}.antiCheatConfig` for Reading V2 homework launches.
- Missing homework anti-cheat config means Reading V2 homework integrity protection is off.
- The full Reading V2 runtime shell must be wrapped by the anti-copy/paste container when copy/paste protection is enabled.
- Fullscreen and shortcut detection must reuse the existing test integrity hooks.
- Integrity-triggered auto-submit must flow through the runtime `forceSubmitToken`, not through a separate V2-only submit path.
- Reading V2 homework submit must flush integrity events and attach `integrityReport` to the trusted Reading V2 submit payload.
- The trusted submit backend persists integrity telemetry, but scoring remains canonical-snapshot based and must not trust browser integrity data.

Scope boundary:
- This amendment changes Reading V2 homework runtime and submit telemetry.
- It does not enable anti-cheat for solo, public-library, or course-material Reading V2 launches unless a future platform owner provides an explicit config.
- It does not change Writing or Listening anti-cheat behavior.

Detailed reference:
- `documentation/architecture/reading-v2-runtime-integrations.md`

## 2026-06-15 Amendment - Reading V2 Return Path Contract

Reading V2 solo-practice and homework launches now require an explicit in-runtime exit path instead of relying on browser history.

Required rules:
- `StudentPracticePage.tsx` remains the owner of launch-context-to-destination mapping for non-live Reading V2 exits.
- the rendered `ReadingV2RuntimeShell` must expose a visible top-right `X` control through host wiring
- when explicit `returnContext` is supplied by the launching PRD 0064 student surface (`Home`, `Homework`, `Homework Detail`, `Library`, `All Books`, `Courses`, `Course Detail`, `Class Detail`, `Academic Record`), exit honors that validated `returnContext` first
- fallback defaults when `returnContext` is absent: homework exits return to `STUDENT_HOMEWORK`, course-material exits return to `STUDENT_COURSE_DETAIL` for the active `courseId`, and solo/library exits return to `STUDENT_LIBRARY`
- voluntary exits record `voluntaryExit: true` in `studentResumeService` so Home cold-start resume (`StudentResumeBootstrap`) does not bounce the student back into practice
- exit routing must preserve the existing student shell entry semantics instead of inventing a standalone Reading V2 landing page

Scope boundary:
- this amendment covers non-live Reading V2 launches from homework and student practice entry points
- it does not change live-session Reading V2 routing in `TestPageRouter.tsx`
- it does not change Writing or Listening exit behavior in the same pass

Obsolete as of 2026-06-15:
- expecting students to use browser back because Reading V2 runtime has no explicit return affordance
- treating public/private solo practice as context-free launches that can safely strand the student inside the runtime shell

Detailed reference:
- `documentation/architecture/reading-v2-runtime-integrations.md`

## 2026-05-12 Amendment - Mobile Listening Section Audio Navigation

Solo and homework IELTS Listening use the same mobile section-audio navigation contract as live mobile Listening when a student actively changes section context.

Required rules:
- explicit mobile part-tab navigation changes viewed part, destination question, destination audio section, and playback intent together
- cross-section image swipes in image mode carry the destination section audio with the image
- section completion advances to the next section audio instead of replaying the completed section
- old Standard/live audio-lock wording does not apply to mobile student Listening section navigation

Detailed reference:
- `documentation/architecture/mobile-ielts-listening-audio-navigation.md`
