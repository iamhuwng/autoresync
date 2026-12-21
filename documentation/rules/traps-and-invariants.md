# Non-Lintable Traps & Invariants

Irreducible domain traps TypeScript and ESLint (`scripts/eslint-plugin-luyentap.mjs`) cannot verify statically.

## 1. React Timers, State & Intent Handoffs

- **Hot values in intervals (`useRef`):** Mirror mutating state (`answers`, `currentQuestion`, `timeElapsed`) into refs instead of putting it in `setInterval`/`setTimeout` `useEffect` deps (`src/hooks/solo/useSoloAutoSave.ts`).
- **Resolve `'pending'`/`'loading'` on every branch:** Explicitly resolve empty/null branches (`savedProgress === null -> 'fresh'`), or gated hooks stay permanently disabled (`src/pages/StudentPracticePage.tsx`).
- **Effects, intents & context setters:** Trigger post-hydration effects from React state (not silent `useRef` writes); pass `force: true` on repeat same-URL intents with `returnContext`; shell setters called from child `useEffect`s (e.g., `AdminShellContext.setBadges`) must return the existing ref when unchanged (`changed ? next : current`) to avoid render loops.
- **Single `<Suspense>` & Sentry v11:** Never stack a second full-screen `<Suspense>` over `RouteLoadingFallback.tsx` (`workspaceNavigation.test.tsx`). Keep `traceLifecycle: 'static'` in `src/services/sentryClient.ts` (`@sentry/react@11+` defaults to `'stream'`, bypassing `beforeSendTransaction`).
- **Settings reads & auth-clear resets:** Return discriminated `{ ok, value | error }` on settings GET (never collapse errors to `null` or Save clobbers data). Reset user-scoped hooks, sub-tab caches, and request-sequence refs when `uid`/`teacherId` clears; persist selection pruning in state; keep active sub-forms mounted across background refreshes; bind destructive revoke/delete actions to snapshotted targets.

## 2. Database, Restore Guard & RTDB Security Traps

- **Restore Guard & immutable IDs:** Wrap side-effect RTDB/Firestore writers in `withRestoreGuard(label, fallback)` (`src/services/badgeService.ts`). Never regenerate IDs already shared with a client, DB node, or webhook.
- **RTDB ancestor `.write`/`.read` trap:** Child `.write: false` / `.read: false` NEVER revokes an allowed ancestor rule. Always inspect parent rules and emulator-test ancestor-shaped `update(ref(db, 'parent'), { protectedChild: ... })` payloads.
- **Class authority vs projections:** `classes/{classId}` is canonical; `student_classes/{studentId}/{classId}` is best-effort—never bundle projection cleanup into canonical class writes, and verify `classes/{classId}` exists with `status !== 'deleted'`.
- **Dedicated ports:** Reading V2 audit events go exclusively to `reading_v2/audit_events/{eventId}` (never `audit_logs`). Persistent notifications go ONLY through `notifyCommittedEvent()` passing event kind + record identity (copy renders server-side in `NotificationBridgeObject`).
- **New paths & external credentials:** Every new RTDB/Firestore path requires security rules (use `request.resource.data` on Firestore `create`, never `resource.data`). Add `r2-backup-worker` coverage strictly for **posture-protected** paths ([`AGENTS.md`](../../AGENTS.md)); put disposable/ephemeral/retired paths in `RTDB_EXCLUDE`/`FIRESTORE_EXCLUDE`. Never store external user/teacher credentials (even encrypted) in `temp-a1437` RTDB (`r2-backup-worker`/`spare:sync-from-live` snapshot root).
- **Canonical writers, URL traversal & DO SQLite:** Never bypass canonical Reading V2, Listening V2, or Books archive/restore/delete services with direct RTDB writes. Relative URL resolvers must reject URI schemes (`https:`) and `%2e%2e`. Cloudflare DO `SqlStorageCursor` has no `.changes`—query `SELECT changes() AS n` inside `transactionSync()`. Never share single-request 10-req/min rate-limit buckets with per-page pipelines (e.g., OCR).

## 3. Result Visibility & Ownership

- **Single authority (`src/services/resultVisibility.service.ts`):** Evaluate teacher visibility ONLY via `result.visibility` (`classifyTeacherResultVisibility()` / `isStrictTeacherVisibleResult()`)—never filter locally by raw `teacherId`, original authorship, or `assigningTeacherId`. Resolve homework ownership via `context.assignment.homeworkId` → `homework_assignments/{homeworkId}.createdBy` (never `context.source.submissionId`).
- **Strict indexes & fail-closed access loss:** Never write solo-practice or unresolved rows into `test_results_by_teacher/*` (Reading V2 uses `teacher_result_keys/{teacherId}/{resultId}: true`). Never catch `isPermissionDeniedError` on `/test_results/{resultId}` to query a homework fallback—clear sensitive state immediately.
- **Authority receipts & viewers:** `studentPrivateHomework` writers must preserve server-verified receipts across `students`/`class`/`group` targets, and `submitHomework` must `await notifyCommittedEvent({ eventKind: 'homework-submitted' })` before client navigation. Reuse `SharedSavedResultCore`/`ResultSlidePanel` and `ResultDetailModal`/`ResultDetailPage`.

## 4. Student Data Loading, Caches & Timezone

- **Single owner, fail-closed allowlists & zero write-on-read:** Shell datasets belong to `StudentShellDataProvider` and `useStudentAgenda(studentId)`—never re-fetch in child tabs, query per-card (`array.map(async ...)`), scan top-level `classes`/`tests`, or backfill on mount. Gate shared selectors with `ready && allowedIds.has(id)`.
- **Access loss vs transient errors:** On `401`/`403`/`PERMISSION_DENIED` (`isPermissionDeniedError`), immediately clear student module caches, reset state, and close preview overlays. Preserve cache + Retry ONLY on transient network/`5xx` errors.
- **View state & timezone:** Persist only non-sensitive UI state (`query`, `filters`, `sort`, `scrollY`, `lens`, `period`) via `studentViewState.service.ts` (never scores, answers, feedback, or protected titles). Student Agenda day/week grouping and rollovers must use explicit `Asia/Ho_Chi_Minh` helpers (`src/services/studentAgenda.service.ts`).

## 5. Reading V2 & Listening Boundaries

- **RTDB strips empty containers (including `reviewLabel`):** Normalize via `readingV2FirebaseDocument.service.ts` before validation without fabricating keys/marks. Share `readingV2AnswerScoring.ts` + `calculateIELTSReadingBandScore` (explicit zero-total guard; never `percentage / 10`).

## 6. Retired Feature Deletion Boundaries

- **Retired families:** Google Drive upload/playback/import, Reading V1, Quiz (`/quizzes`), dedicated Live Sessions (`/sessions`, `/teacher-test/*`, `/teacher-test-results/*`), and Legacy Listening Text Mode are permanently retired—never re-enable creation, assignment, launch, fallback, or retired-root reads.
- **Deletion vs retention:** Follow [`AGENTS.md`](../../AGENTS.md). Hard-delete dead code, routes, rules, and app-owned retired roots (keeping them in `r2-backup-worker` exclude/skip lists so restores never resurrect them). Retain completed Academic Results / Answer Review snapshots only when the active posture or owner requires it. User-owned Google Drive files remain outside LuyenTap deletion authority.

## 7. Class Schedule, Attendance & Term Authority

- **Worker-owned forgery, roster & route-order traps (`cloudflare/teacher-schedule-worker.ts`):** Worker-owned fields under `classes/$classId/*` keep `".validate": false` in `database.rules.json` to close RTDB's `!data.exists()` ancestor `.write` bypass; Rule 9 completed-class predicates require `status === 'completed' && term.exists()` (never matching legacy rows without `term`). Student routes `GET /attendance/classes/:classId/me` and `GET /schedule/classes/:classId/lesson-notes` MUST stay registered **before** the student deny block and expose zero sibling records. Started/past attendance docs persist `{ id, name }` in `rosterSnapshot` for removed students; strip RTDB's `'!'` empty-array sentinel in `teacher_schedules/history/*`.
- **Restore fencing & order:** `restore-execute.ts` must set `restore_in_progress` **before** incrementing `restore_epoch`, and restore `class_attendance` **after** `teacher_schedules` and `classes` (keeping both in required backup/snapshot node lists). Worker writes re-check unchanged `epoch` and `!restoring` immediately before final PATCH/CAS (`503 RESTORING`).
- **`linkCourseToClass` duration (`src/services/enrollmentManager.ts`):** Pass `duration: null` for explicit `"No expiry"` (`expiresAt = 0`), `{ expiresAtMs }` for `Asia/Ho_Chi_Minh` `term.endAtMs`, or `undefined` only for fallback to `originalCourse.duration`.
