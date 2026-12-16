# Non-Lintable Traps & Invariants

Irreducible domain traps and "why" decisions that TypeScript and ESLint (`scripts/eslint-plugin-luyentap.mjs`) cannot verify statically.

## 1. Live Session Navigation Handshake

- **Pre-navigation liveness check:** Before routing a student to `STUDENT_TEST` or `STUDENT_WAITING` from any cached card, notification, or stored link (anything other than an active `onValue` listener), call `verifyLiveSessionActive(sessionCode)` (`src/services/liveSessionVerification.ts`) to confirm `game_sessions/{code}` exists and has status `'waiting'` or `'in-progress'`. Abort and show `toast.error(...)` if deleted or ended.
- **Prerequisite player identity:** Always call `sessionService.setPlayerData(user.uid, displayName, sessionCode)` **before** navigating to `STUDENT_TEST` or `STUDENT_WAITING`. `StudentTestPage` reads player identity from session storage on mount and fails silently if missing. Canonical examples: `StudentDashboardPage.jsx` (`handleActivateAttentionItem`) and `StudentLayout.tsx` (`handleJoinLiveSession`).

## 2. React Timers, State & Intent Handoffs

- **Hot values in intervals (`useRef`):** Never place frequently mutating state (`answers`, `currentQuestion`, `timeElapsed`) in a `useEffect` dependency array that registers `setInterval`/`setTimeout`—every keystroke tears down and resets the timer (`src/hooks/solo/useSoloAutoSave.ts`). Mirror hot values into refs and depend only on stable IDs.
- **Resolve intermediate `'pending'`/`'loading'` states on every branch:** Every `'pending'`/`'loading'` state must explicitly resolve even on the empty/null branch (`savedProgress === null -> 'fresh'`), or gated hooks stay permanently disabled (`src/pages/StudentPracticePage.tsx`).
- **Post-hydration effects & repeat intents:** Trigger post-hydration effects from React state (never silent `useRef` mutations); pass `force: true` on same-URL intent handoffs and preserve `returnContext`.
- **Context setter referential stability:** Shell context state setters called from child `useEffect`s (such as `AdminShellContext.setBadges`) must return the existing state reference (`changed ? next : current`) when values are unchanged, or child effects enter an infinite render-loop freeze.
- **Sentry v11 `traceLifecycle: 'static'`:** `@sentry/react@11+` defaults `traceLifecycle` to `'stream'`, which silently ignores `beforeSendTransaction` PII scrubbing and mode gating unless `traceLifecycle: 'static'` is set in `src/services/sentryClient.ts`.

## 3. Database, Restore Guard & RTDB Security Traps

- **Restore Guard middleware:** Wrap every service that writes to RTDB/Firestore as a side effect of data events with `withRestoreGuard(label, fallback)` (`src/services/restoreGuard.ts`, canonical example `src/services/badgeService.ts`), or backup restores trigger cascading corrupt writes.
- **Shared ID immutability:** Once an ID (backup job, submission, session, upload) is shared with a client, DB node, or webhook, treat it as immutable—never regenerate it downstream.
- **RTDB ancestor `.write` trap:** A child `.write: false` NEVER revokes an allowed ancestor `.write` (nor does child `.read: false` revoke ancestor `.read`). Always inspect parent rules, narrow the allowed ancestor boundary, and test malicious ancestor-shaped `update(ref(db, 'parent'), { protectedChild: ... })` payloads in the RTDB emulator.
- **Class lifecycle vs projections:** `classes/{classId}` is authority; `student_classes/{studentId}/{classId}` and `game_sessions/{classId}` are separate best-effort projections/shadows. Never bundle optional projection cleanup into a must-succeed write with canonical class updates; student class readers must verify `classes/{classId}` exists and `status !== 'deleted'`.
- **Dedicated append-only & notification ports:**
  - Reading V2 archive/restore/repair/duplicate-decision audit events go exclusively to append-only `reading_v2/audit_events/{eventId}` (never legacy `audit_logs`).
  - Persistent user notifications go ONLY through `notifyCommittedEvent()` (`src/services/notificationProducerClient.ts`) passing only event kind + record identity—copy is rendered server-side in `NotificationBridgeObject` via `src/services/notificationTemplates.ts`. Never author title/message/audience in browser callers.
- **New RTDB/Firestore paths:** Any new collection/node requires rules (`database.rules.json` / `firestore.rules`—use `request.resource.data` on Firestore `create`, never `resource.data`) AND backup/restore coverage in `r2-backup-worker/src/backup/data-backup.ts` and `restore/restore-execute.ts`.

## 4. Result Visibility & Ownership

- **Single authority:** Result visibility derives exclusively from `result.visibility` written by the shared ownership resolver (`ensureResultVisibility()`, `rebuildTeacherResultIndexes()`) and evaluated by `classifyTeacherResultVisibility()` + `isStrictTeacherVisibleResult()` (`src/services/resultVisibility.service.ts`).
- **Forbidden shortcuts:**
  - Never filter teacher visibility locally by raw `result.teacherId`, `session.teacherId`, original test authorship, `selectedTeacherId`, or `assigningTeacherId`.
  - Homework result ownership resolves via `context.assignment.homeworkId` -> `homework_assignments/{homeworkId}.createdBy` (never generic `context.source.submissionId`, which is NOT a Writing submission ID).
  - Never write solo-practice or unresolved rows into `test_results_by_teacher/*`; Reading V2 teacher discovery writes `teacher_result_keys/{teacherId}/{resultId}: true`.
  - Never catch `isPermissionDeniedError` (`src/utils/rtdbAccessLost.ts`) on `/test_results/{resultId}` to query a separate homework fallback; clear sensitive state immediately on access loss.
  - Every `studentPrivateHomework` writer (`THCSPracticeView`, `useSoloSubmission`, `WritingPracticeView`) must preserve server-verified authority receipts across `students`, `class`, and `group` target types, and `submitHomework` must `await notifyCommittedEvent({ eventKind: 'homework-submitted' })` before completing client navigation so receipt issuance is never aborted mid-flight.
- **Reuse saved result viewers:** Reuse `SharedSavedResultCore` / `ResultSlidePanel` (student) and `ResultDetailModal` / `ResultDetailPage` (teacher); do not build parallel result renderers.

## 5. Student Data Loading, Caches & Timezone

- **Single owner, zero N+1, zero write-on-read:** Shell datasets belong to `StudentShellDataProvider` (`useResolvedStudentShellData()`, `useResolvedStudentHomeworkList()`) and `useStudentAgenda(studentId)`. Never re-fetch shell data in child pages/tabs, never query per-card (`array.map(async ...)`), never scan top-level `classes`/`tests`, and never repair/backfill persistent projections during page mount or tab switch.
- **Fail-closed allowlists:** Enforce `ready && allowedIds.has(id)` inside shared selectors (`filterAuthorizedAcademicResults`, `buildReviewAndImprovePrograms`, `DeferredResultSlidePanel`) so unreleased homework scores or revoked materials never leak via counts, previews, or deep links.
- **`PERMISSION_DENIED` vs transient errors:** On `401`/`403`/`PERMISSION_DENIED` (`isPermissionDeniedError`), **immediately clear** module caches (`clearAcademicRecordCachesForStudent`, `clearStudentMaterialSearchCache`, `clearStudentAgendaCache`), reset state to empty, and close open preview overlays. Preserve cached rows + inline Retry ONLY on transient network/`5xx` errors.
- **Period filters & view-state hygiene:** Keep period filters (`3m`/`12m`/`All`) independent of period-independent features (Progressive Feedback, live sessions). Persist only non-sensitive UI view state (`query`, `filters`, `sort`, `scrollY`, `lens`, `period`) via `studentViewState.service.ts`—never persist scores, answers, feedback, or protected titles.
- **Vietnam timezone authority:** All Student Agenda day/week grouping and midnight rollovers must use explicit `Asia/Ho_Chi_Minh` helpers in `src/services/studentAgenda.service.ts`.

## 6. Reading V2 & Listening Boundaries

- **RTDB empty-container omission:** Firebase RTDB strips empty objects/arrays (including empty `reviewLabel`). Canonical snapshot readers in Studio and the trusted submission Worker must normalize via `src/services/reading-v2/readingV2FirebaseDocument.service.ts` before validation without fabricating answer keys or marks.
- **Scoring authority:** Trusted submit and local scoring share `src/services/reading-v2/readingV2AnswerScoring.ts` and `calculateIELTSReadingBandScore` (explicit zero-total guard; never derive IELTS bands as `percentage / 10`).

## 7. Retired Material Purge Boundary (ADR)

- **Retired families:** Google Drive upload/playback/import, Reading V1, Quiz (`/quizzes`), and Legacy Listening Text Mode are permanently retired—never re-enable creation, assignment, launch, fallback, or `/quizzes` reads.
- **Purge vs Academic Result retention:** Application Purge removes app-owned retired material records, drafts, assignments, and catalog rows, while **retaining completed Academic Results** (and saved Answer Review snapshots). Dedicated Quiz routes render a static Retirement Notice; shared purged-material links fail closed with a generic unavailable-source state (no database tombstones). User-owned Google Drive files are outside LuyenTap deletion authority.
