# Teacher View Data Visibility & Cross-Feature Contracts

Canonical contract of **behavioral invariants, security/visibility boundaries, failure modes, and cross-feature connections** for the LuyenTap Teacher Workspace. Future AI agents MUST preserve these invariants even when rewriting UI, services, Cloudflare Workers, or database rules.

---

## 1. Ownership & Result Visibility Invariants

### 1.1 Teacher–Student & Class Ownership Containment (PRD-0016)
- **Strict tenant isolation:** Teachers may only read, manage, and mutate students, join requests (`student_requests`), assignments (`student_teacher_assignments`), and classes (`classes`) they own or are explicitly assigned to. Cross-teacher private data MUST never leak through list queries, search indexes, inspectors, or realtime subscriptions.
- **Live-subscription re-verification:** Owner/`super_admin` access checks MUST run on both initial load and live RTDB updates (e.g., `subscribeToClass`), never trusting stale mount-time state.
- **Role nuance for `super_admin`:** Archived classes are strictly read-only for all roles, and owner-only class join approvals MUST remain disabled for non-owner `super_admin` viewers.
- **Global Search boundary:** The Teacher Global Search index stores metadata only — it never exposes result bodies and never bypasses the destination surface's ownership or visibility checks.

### 1.2 Two-Step Result Visibility Gate (PRD-0040 / PRD-0041)
- **Single visibility authority:** `classifyTeacherResultVisibility` (`src/services/resultVisibility.service.ts`) is the sole teacher-facing visibility classifier across Student History, Result Detail, `ResultDetailModal`, Class Tests (`TeacherTestResultsPage`), and `TeacherResultsDashboard`.
- **Fail-closed deny verdicts:** Every teacher result read MUST pass both the student-assignment gate (`hasAssignmentAccess`) and ownership resolution (`visibility.ownershipResolved && visibilityOwnerTeacherId === teacherId`). Any failure returns an explicit deny verdict (`assignment_gate_denied`, `missing_visibility`, `unresolved`, `teacher_not_owner`) — never falling back to browser context or projection owner snapshots.
- **Solo practice containment:** Solo practice attempts are excluded from teacher analytics and grant zero extra access or grading rights unless explicitly resolved as teacher-owned class-scoped solo practice (`sharedSoloOwner`). Deleted or archived source metadata is preserved read-only via `buildDeletedSourceDisplayMetadata`.
- **Teacher vs. student release separation:** Inside `ResultDetailModal`, an authorized teacher ALWAYS sees full answers and question review — even when homework `feedbackTiming === 'never'` — paired with a student-visibility indicator badge so the teacher knows what the student can see.
- **No stale cache on permission loss:** On `401`, `403`, `PERMISSION_DENIED`, or logout, immediately clear cached teacher rows (e.g., Writing/THCS grading queues, detail inspectors) and close overlays referencing stale data. Preserve retryable cached rows only for transient network/5xx errors.

### 1.3 Authority Receipts & Preventing False `Access Revoked`
Server-issued `result_notification_authority` receipts guarantee authorized teachers never hit false `Access Revoked` on 1-click homework review while keeping `test_results` locked against foreign teachers:

| Receipt / Branch | Producer / Anchor | What It Authorizes |
|---|---|---|
| `schemaVersion: 2` | `cloudflare/homework-result-authority.ts` | Writing homework targeting `students`, `class`, or `group` audiences. |
| `schemaVersion: 3` / `4` | `cloudflare/homework-notification.ts` | THCS (`thcs-test`) and Listening homework results. |
| `schemaVersion: 5` | `cloudflare/homework-notification.ts`, `database.rules.json` | `studentPrivateHomework` non-Writing, non-Listening results (IELTS Reading, Quiz, generic Test). |
| `teacher_result_keys` | RTDB non-writing homework index | Legacy/direct teacher-keyed non-writing homework results. |
| `listening` / `thcs-course` | Active class & course enrollment rules | Authorized teacher access to course-material practice results. |

- **Mandatory await before navigation:** `submitHomework` MUST `await notifyCommittedEvent({ eventKind: 'homework-submitted' })` before completing client navigation so receipt issuance is never aborted mid-flight.

### 1.4 Teacher Formative Feedback Write-Back (PR `#450`)
- **Narrow field-level write rule:** In `database.rules.json`, `test_results/$resultId/$resultField/.write` permits non-null teacher updates strictly to `formativeFeedback` and `feedbackGenerationMeta` across the six teacher read-authorized homework/course branches (`teacher_result_keys` non-writing homework, `schemaVersion` 3/4/5 authority-backed homework, and `listening`/`thcs-course` course materials).
- **Immutable core invariants:** Student post-submit immutability (`test_results/$resultId/.write` SHA-256) remains intact. Deletions, foreign teachers, unresolved results without valid receipts, and writes to any other field (`overallFeedback`, `visibility`, `studentName`, `questionResults`, scores) MUST remain denied.

---

## 2. Confidentiality & Backup/Restore Invariants

### 2.1 Teacher-Private "Done" Classification (`teacher_student_done/{teacherId}`)
- **Strict RTDB isolation (`database.rules.json`):** Root `.read` is `super_admin`-only and root `.write` is `false`. Under `$teacherId`, `.read` and `.write` allow only the owning `teacher`/`super_admin` (`$teacherId === auth.uid`) or `super_admin`; `$studentId` validates a positive numeric timestamp (`newData.isNumber() && newData.val() > 0`).
- **Confidentiality contract:** Students can NEVER read or write `teacher_student_done`; teachers cannot inspect or mutate another teacher's Done classifications.

### 2.2 Authoritative Teacher Schedule (`teacher_schedules/{teacherId}`)
- **Client read-only RTDB rules:** Root `.read: false`, `.write: false`; `$teacherId` allows `.read` strictly for `$teacherId === auth.uid` or `super_admin`, with `.write: false` for **all** client roles (including `super_admin`).
- **Worker write authority & Restore Guard:** All schedule mutations and scheduled ticks run exclusively through `luyentap-teacher-schedule` (`cloudflare/teacher-schedule-worker.ts`), which MUST check `system_flags/restore_in_progress` and abort writes/ticks whenever a restore is active.

### 2.3 Backup & Restore Ordering (`r2-backup-worker`)
- **Mandatory coverage:** Both `'teacher_student_done'` and `'teacher_schedules'` MUST stay registered in `RTDB_REQUIRED_NODES` (`r2-backup-worker/src/backup/data-backup.ts`) and `RTDB_REQUIRED_SNAPSHOT_NODES` (`r2-backup-worker/src/restore/restore-execute.ts`) so pre-restore safety snapshots always capture them even if absent from shallow root listings.
- **Deterministic restore order:** Both nodes MUST restore **after** `'users'` and **before** unknown/misc nodes so user-keyed and rule-dependent teacher state remains consistent across disaster recovery.
- **Scoped catalog rule changes:** Teacher book-archiving rule updates (PR `#447`) are confined to `material_catalog/books` and `material_summary_indexes/v1/*` and MUST NOT widen saved-result or cross-teacher permissions.

---

## 3. Teacher ↔ Student Cross-Role Connections

### 3.1 Teacher Schedule → Student Study Agenda Projection
- **Live read-time projection:** `luyentap-teacher-schedule` projects non-private teacher events (`target.kind !== 'private'`) onto each student's Study Agenda at read time. Private teacher blocks NEVER enter student projections or student notifications.
- **Live future, frozen past:** Future occurrences always resolve live class/group/student membership. Past occurrences (`isPast`) resolve exclusively from the frozen roster snapshot in `teacher_schedules/history/{occurrenceId}` (captured only after an occurrence starts), ensuring later roster edits never rewrite student history.
- **View-only student display & named conflict warnings:** Students view projected events read-only alongside personal agenda blocks and homework deadlines (only per-student `reminderLeadMinutes` is customizable). Cross-teacher overlaps on a student's agenda MUST annotate `conflictTeacherName` and `conflictTitle`; teacher-side schedule writes reject same-teacher overlaps with `409 OVERLAP_CONFLICT`.
- **Zero result-visibility spillover:** Schedule targeting/membership governs calendar display only — it grants zero access to homework submissions, scores, or feedback.

### 3.2 Homework Assignment & Submission Lifecycle
- **Multi-target assignment:** Teachers assign homework to individual students, classes, or groups; access checks and authority receipts MUST honor all three target kinds.
- **Pre-commit grading & retry idempotency (PR `#450`):** For THCS practice/homework with auto-graded writing items, `THCSPracticeView` computes grades in memory before committing immutable `test_results/{resultId}` and `homework_submissions`, and reuses the committed canonical snapshot on in-session or post-reload retries so non-deterministic AI verdicts never diverge from RTDB.

### 3.3 Course Enrollment & Linked-Class Lifecycle (PR `#428`)
- **Atomic `hardDeleteCourse` ordering:** `hardDeleteCourse` (`src/services/courseManager.ts`) MUST fetch child module/material IDs first and execute a **single atomic root `update()`** nulling `courses/{courseId}`, `modules/*`, and `course_materials/*` together. Deleting the parent course first breaks RTDB rule evaluation for protected `course_materials` links (which check the existing course owner).
- **Required usage indexes:** `/course_materials` MUST retain `.indexOn: ["courseId", "moduleId", "materialId", "originalMaterialId"]` so material-usage queries and safe archive/delete checks remain indexed.

### 3.4 Notification Delivery (In-App + External Zalo/Email)
- **Canonical in-app pipeline (PR `#429`):** Worker-emitted notifications (homework events, schedule `created`/`updated`/`canceled`/`reminder` templates synced in `cloudflare/notification-command-active.mjs`) MUST use `buildCanonicalNotification`, respect active student status and `preferences.notifications.teacherAlerts`, honor Restore Guard, and enforce `412` replay idempotency.
- **External Zalo/Email channels:** Class-level Zalo/Email connections and teacher default preferences flow through `externalNotificationClient` (gated by `isEnabled()`). Teacher/Admin notification settings route to `/profile#alert-preferences`. Result notification links MUST pass `resolveNotificationDestination` authorization before opening a result.

---

## 4. Navigation, Origin-State & Route Resilience Contracts

- **Multi-hop `TeacherOriginState` (`src/utils/teacherOriginState.ts`):** Route transitions carry `originRoute`, `originLabel`, `originParams`, `tab`, `search`, `filters`, `grouping`, `layout`, `showDone`, `scrollTop`, and recursive `parentOrigin` (validated and cloned up to depth 4). Nested paths (e.g., Search → Classes/Courses → Detail → Student History → Result Detail → Back) MUST forward `parentOrigin` downward and unwrap one hop per Back click so upstream filters, search limits, tabs, and scroll position restore deterministically.
- **Unsaved-work navigation guard (`useTeacherNavigationGuard`):** Pages and Focused Studios with dirty state register a guard via `TeacherShellContext`; returning `false` blocks shell navigation until the teacher confirms via a native dialog (`NativeDialog` / `TeacherConfirmDialog`).
- **Route runtime resilience:**
  - `AuthenticatedChrome` (`src/routes/AuthenticatedChrome.tsx`) stays lightweight and provider-free (no legacy `ThemeContext` / `AuroraThemeProvider` bootstrap gate; renders only `RestoreBanner` and route children with native Warm-Matte CSS stylesheets).
  - Profile-gated teacher routes (`src/routes/teacherRoutes.tsx`) render inside `ErrorBoundary` so a route crash or exhausted `lazyWithRetry` degrades to a controlled fallback rather than a blank screen.
  - Action-gated heavy modals and editors not needed for first paint (`THCSHomeworkAssignDialog`, `TestEditor`, `TestCreationModal`, `THCSTestEditorModal`, `WritingTestEditModal`) MUST lazy-load behind `Suspense` rather than sitting in initial route chunks (preventing stale optimize-dep crashes from taking down `/lobby`).
- **Zero-Mantine permanence & legacy-residue guardrail:** `@mantine/*` is permanently retired and uninstalled repo-wide (PRs `#443`/`#444`/`#453`; legacy Mantine CI scripts removed, Rule 15 zero-tolerance ban remains permanent). Every migrated Teacher Workspace file/folder MUST be registered in `MIGRATED_TEACHER_TARGETS` in `scripts/check-teacher-legacy-residue.mjs` (`npm.cmd run check:teacher-legacy`), which enforces zero direct `<TeacherHeader>`, zero `variant="glass"` cards, zero `window.alert/confirm/prompt`, zero CSS `zoom:`, and zero UTF-8 mojibake.

---

## 5. Explicit Scope Boundaries (Do NOT Blur)

Teacher Workspace links to and exchanges origin state or data with these adjacent domains, but **does NOT own** their internals or shells:

| Adjacent Domain | Routes / Anchors | Ownership Boundary (Keep Separate) |
|---|---|---|
| **Focused Authoring & Grading Studios** | `/teacher/reading-v2/*`, `/teacher/listening-v2/*`, `/teacher/thcs-test/*`, `/teacher/writing-test/*`, `/teacher/grading/writing/:submissionId`, Book Editor | Full-bleed `FocusedStudioLayout` omitting the persistent floating shell; owns authoring schemas, publish pipelines, and Firestore `writing_submissions` grading lock/takeover/regrade lifecycles. |
| **Locked Live Delivery Sessions** | `/sessions`, `/teacher-test/:sessionCode` | Locked outside the Teacher Shell overhaul; owns live session orchestration, real-time monitoring, and fail-closed `reviewReleaseState` gating (`locked-review` / `review-released` / `feedback-released`). *(Post-session result review routes `/teacher-test-results/:sessionCode` and `/teacher/results` ARE overhauled Teacher Workspace surfaces — see [`homework-grading-and-results.md`](./homework-grading-and-results.md).)* |
| **Student Workspace** | `/student/*`, [`../student-view/README.md`](../student-view/README.md) | Owns student shell, `StudentAgendaObject` personal schedule, student library/courses/homework views, and `ResultSlidePanel`. |
| **Student Test-Taking Runtime** | `/student/practice/*`, `/student/homework/*/test`, `/student-wait/:gameSessionId` | Owns exam delivery, timers/autosave, waiting rooms, and canonical submission commit. |
| **Admin View** | `/admin/*` | Owns `super_admin` platform configuration, AI Gateway controls, backup/restore execution, and cross-tenant administration. |

---

## 6. Verification Gates for Cross-Feature & Rule Changes

Before merging changes that touch visibility, rules, Workers, backups, or Teacher Workspace navigation:
1. **Static & governance guardrails:** `npm.cmd run check:teacher-legacy`, `node scripts/pre-commit-enforcement.js --check` (update `surface-map.md` and `visibility-policy.md` whenever touching result-related files).
2. **Security & emulator suites:** RTDB emulator tests covering `teacher_student_done`, `teacher_schedules`, `schemaVersion: 5` receipts, and `formativeFeedback` write-back (`vitest.security-emulator.config.ts`).
3. **Worker & backup tests:** Cloudflare Worker Vitest suites (`teacher-schedule`, `notifications`) and `r2-backup-worker` backup/restore ordering tests (`data-backup.test.ts`, `restore-execute.test.ts`).
4. **Origin-state & resilience tests:** Verify multi-hop `parentOrigin` unwrapping, `useTeacherNavigationGuard` blocking, and lazy modal chunk isolation in unit tests and real browser QA.
