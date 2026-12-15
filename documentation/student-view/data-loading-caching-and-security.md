# Student View Data Loading, Caching, Security & Verification

Canonical operational contract for student-shell data loading, cache invalidation, storage hygiene, timezone handling, backend authority, and verification.

---

## 1. Shared Shell Data & Per-Page Loading

- **Single shell data owner:** `StudentShellRoute` mounts `StudentShellDataProvider` (`src/context/StudentShellDataContext.tsx`) backed by `useStudentShellData` (`src/hooks/useStudentShellData.ts`), sharing enrolled classes, live sessions, and sorted homework assignments across `StudentLayout` and child routes without redundant mount-time fan-out.
- **Class-membership & pending-join discipline (carried from retired `student-shell-data-loading.md`):**
  - Filter out `pending_approval` and deleted/missing classes from active shell membership; a `pending_approval` class-code join MUST NOT force a coursework/homework refresh or tear down active session listeners.
  - Enrollment-oriented pages (such as `StudentCoursesPage` and `CourseCatalogPage`) MUST pass shell-owned class summaries into `getEnrollmentsByStudent(studentId, { studentClasses })` instead of triggering duplicate `getStudentClasses()` RTDB reads.
- **No silent stale cache on permission loss:**
  - On `401`, `403`, `PERMISSION_DENIED`, or auth logout, immediately **clear** cached student rows and close any open detail/preview overlay referencing stale data (`CJ-5`).
  - On transient network/5xx errors, preserve already-rendered rows and surface an inline error banner with an explicit **Retry** action (never blank out usable cached data for transient failures).
- **Fail-closed positive allowlists:** Material discovery, All Books, and Homework access checks MUST enforce `ready && allowedIds.has(id)` inside shared service/selector boundaries before rendering or opening previews.
- **Period-independent state:** Period filters (e.g., on Academic Record) MUST NOT corrupt or hide period-independent features such as active live sessions or full-history navigation.

---

## 2. View State & Mobile Portability Hygiene

- **Allowed client persistence (`studentViewState.service.ts`):**
  - Stores only lightweight UI state (`query`, `filters`, `sort`, `expandedGroups`, `scrollY`, `lens`, `period`, `loadedCount`, `updatedAt`) keyed per `studentId` and scope (`homework`, `library`, `library-books`, `academic-record`, `academic-record-history`, `agenda`, `courses`) through `sessionStore` (`src/core/platform/storage.ts`).
  - Explicitly rejects (`throw`) forbidden academic fields (`answers`, `score`, `band`, `grade`, `feedback`, `essay`, `submission`, `transcript`, `protectedTitle`) per `CJ-6`.
- **Platform abstractions (`documentation/rules/mobile-portability.md`):**
  - Use `storage` / `sessionStore` (never raw `localStorage` / `sessionStorage`).
  - Use `useScreenSize()` (never raw `window.innerWidth` / `window.matchMedia()`).
  - Use `useNavigation()` / `buildRoute()` (never direct `useNavigate()`).
  - Use `useDocumentTitle()` for page titles.
  - Never use `dangerouslySetInnerHTML` in student workspace surfaces.

---

## 3. Timezone Authority (`Asia/Ho_Chi_Minh`)

- All student agenda, day/week grouping, overdue bucketing, and midnight rollover logic MUST use explicit **`Asia/Ho_Chi_Minh` (`UTC+7`, no DST)** helpers (`AGENDA_TIME_ZONE`, `VN_UTC_OFFSET_MS` in `src/services/studentAgenda.service.ts` and `cloudflare/student-agenda-engine.ts`).
- **Never** rely on browser-local `new Date().getHours()`, `.getDate()`, or `.getDay()` for agenda grouping or midnight checks.
- Long-lived agenda pages (`StudentAgendaPage`, `HomeAgendaModule`) track the active Vietnam `todayKey` across midnight via refs/intervals (cleaning up timers on unmount per Rule 6) and roll over selections cleanly when the student was viewing "Today".

---

## 4. Stream P Backend & Security Rules (`StudentAgendaObject`)

- **Authoritative state:** Cloudflare Durable Object `StudentAgendaObject` (`cloudflare/student-agenda-object.ts`, config `cloudflare/wrangler.student-agenda.jsonc`) serializes per-student writes, enforces overlap conflicts (`409 OVERLAP_CONFLICT`), preserves historical occurrences on series edits, and manages Durable Object alarms for study reminders.
- **RTDB mirror & security rules (`database.rules.json`):**
  - Path: `/student_agenda/$studentId`
  - `.write: false` for **all** client roles (including `super_admin` and pending-deletion students); only the Worker's Google service account mirrors snapshots.
  - `.read`: strictly owner-only (`auth.uid === $studentId` for active student; cross-student, teacher, root, and unauthenticated reads denied; verified against live RTDB emulator in `cloudflare/test/student-agenda-rules.emulator.test.ts`).
- **Backup & Restore Guard:**
  - `r2-backup-worker/src/backup/data-backup.ts` includes `'student_agenda'` in `RTDB_REQUIRED_NODES`.
  - `StudentAgendaObject` honors the live RTDB Restore Guard flag (`{ active: true, ... }`) and rehydrates from restored RTDB snapshots when mirror revision tokens diverge, preventing stale DO memory from overwriting restored backups.
- **Read-only Teacher Schedule projection (PR `#426`):** `useStudentAgenda.ts` also fetches assigned teacher schedule events read-only from `luyentap-teacher-schedule` (`cloudflare/teacher-schedule-worker.ts`, `cloudflare/wrangler.teacher-schedule.jsonc`) and renders them alongside personal events and homework deadline markers without allowing student mutation.
- **Study reminder delivery:**
  - Dispatches exclusively through the shared **`NotificationBridgeObject`** (`/internal/study-reminder`, authenticated with `STUDY_REMINDER_BRIDGE_SECRET`, honoring Restore Guard and `412` replay idempotency) rather than writing directly to RTDB.
  - Re-checks live Firestore homework deadlines & course enrollments (`course_enrollments`) at alarm fire time and fails closed on transient Firestore `503` errors.

---

## 5. Observability & Announcements

- **Feature registry (`src/config/featureRegistry.ts`):** Every student route (`/student/agenda`, `/student/settings`, `/student/academic-record/history`, `/student/library/books`, etc.) and user-facing action MUST be registered in `featureRegistry.ts` and tracked via `useFeatureTracking` (`documentation/rules/observability.md`).
- **User action announcements (`documentation/rules/announcements.md`):** Create, update, delete, enroll, unenroll, profile-save, and agenda mutations MUST announce outcomes via the shared bottom-right `toast` system (`role="status"` / `role="alert"`), never `alert()`, one-off banners, or silent success states.

---

## 6. Verification & Release Checklist for Student View Changes

Before merging any student workspace change:

1. **Static & Boundary Guardrails:**
   - `node scripts/check-mantine-boundary.mjs` (`0` `@mantine/*` imports)
   - `node scripts/check-assessment-unification-guardrails.mjs`
   - `node scripts/pre-commit-enforcement.js --check` (update `surface-map.md` and `visibility-policy.md` whenever touching result-related files)
   - `node scripts/check-prd0062-activity-coverage.mjs`
2. **Unit & Security Suites:**
   - Student workspace Vitest suites (`StudentLayout`, `StudentShellOverlays`, `StudentAgendaPage`, `StudentDashboardPage*`, `StudentHomework*`, `StudentLibrary*`, `StudentAllBooksPage`, `AcademicRecord*`, `ResultSlidePanel`, `ProfilePage`, `StudentSettingsPage`, `StudentClassDetailPage`, `StudentCourses*`, `studentWorkspaceTokens`, `studentAgenda.service`, `studentViewState.service`, `studentResume.service`)
   - Cloudflare suites (`cloudflare-vitest` for `vitest.notifications.config.mjs` and `vitest.student-agenda.config.mjs`) and `r2-backup-worker` tests
   - Live RTDB emulator security suites (`vitest.security-emulator.config.ts` and `cloudflare/test/student-agenda-rules.emulator.test.ts` under JDK 21)
3. **Build & Spare Live QA:**
   - `npm.cmd run build:spare` + `npm.cmd run preview:spare -- --port 5174` + `node scripts/release-spare-readback.mjs http://localhost:5174`
   - `vite build --mode acceptance` + `node scripts/check-bundle-budget.mjs`
   - Real browser verification at `1366×768`, `375×812`, and `320×812` (`0` `pageerror`s, `0px` horizontal overflow, visual inspection, and Teacher Lobby isolation check).
