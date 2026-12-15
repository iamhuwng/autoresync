# Student View Pages & Journeys

Surface-by-surface architectural and behavioral contracts for every page in the PRD 0064 student workspace.

---

## 1. Home (`/student`, `/student/dashboard`)

- **Owner:** [`src/pages/StudentDashboardPage.jsx`](../../src/pages/StudentDashboardPage.jsx) + [`src/components/student/home/`](../../src/components/student/home/)
- **Desktop Layout Modes (`>= 768px`, `studentHomeLayoutPreference.service.ts`):**
  - Supports **both** approved desktop compositions: **Beside Agenda** (Study agenda left, Attention pyramid centered right) and **Above Agenda** (centered Attention pyramid with flanking quiet SVG flourishes above a full-width Study agenda).
  - Defaults to **`Surprise me (Random)`** (picks Beside Agenda or Above Agenda once per Home visit and stays stable during the visit) and can be explicitly pinned to `Beside Agenda`, `Above Agenda`, or `Surprise me (Random)` in `/student/settings`.
  - Phone (`< 768px`) always keeps situational ordering (`HM-5`: Attention first when urgent/live, Today first otherwise).
- **Key Modules:**
  - **Attention Pyramid (`HomeAttentionPyramid`):** Prioritizes active live sessions (`Live now`) and urgent/overdue homework above secondary items; caps visible tiles cleanly with an overflow sheet.
  - **Home Agenda Module (`HomeAgendaModule`):**
    - Desktop: interactive compact **Week Board** (`07:00`–`22:00` default, dynamically expanding for early/late/overnight events with aligned `--home-board-intervals` gridlines, `skipped` status styling, and midnight Vietnam rollover). Clicking an event or deadline opens detail/edit sheets; `Full agenda` navigates to `/student/agenda`.
    - Phone: compact day strip + day items list (`0px` overflow at `320px`).
    - Rules-of-Hooks invariant: all `useMemo` / hook calls MUST remain above early loading/error/mobile returns.
  - **Assigned Work (`HomeAssignedWorkModule`):** Upcoming/due homework rows opening quick inspect or direct launch with `returnContext`.
  - **Independent Learning (`HomeIndependentLearningModule`) & Review/Improve (`HomeReviewImproveModule`):** Quick return to Library, Books, Courses, and recent results (opens `ResultSlidePanel`).
  - **Cold-start Resume Recovery (`StudentResumeBootstrap`):** Runs once per page load on `/student` / `/student/dashboard` unless `intentionalHomeVisit` is set (`HM-9`). Voluntary exits from practice set `voluntaryExit: true` in `studentResumeService` so students are never trapped in an auto-redirect loop, while preserving recent crash recovery (`isRecentPractice`) for genuine unexpected reloads.

---

## 2. Homework (`/student/homework`, `/student/homework/:homeworkId`)

- **Owners:** [`src/pages/StudentHomeworkListPage.tsx`](../../src/pages/StudentHomeworkListPage.tsx), [`src/pages/StudentHomeworkDetailPage.tsx`](../../src/pages/StudentHomeworkDetailPage.tsx), [`src/components/student/homework/`](../../src/components/student/homework/)
- **List Experience:**
  - Timeline grouping by urgency/status tabs (`Outstanding`, `To do`, `In progress`, `Awaiting grading`, `Graded`, `All`) including Book homework summary projections.
  - Filter overlay (`HomeworkFilterOverlay`) with persisted lightweight view state (`studentViewState.service.ts`, scope `'homework'`).
  - Quick inspect drawer (`HomeworkInspectOverlay`) for rapid resume, attempt inspection, or opening graded results in `ResultSlidePanel`; `Full details` routes to `/student/homework/:homeworkId?detail=full`.
- **Detail Experience:**
  - Displays assignment header, effective due date (respecting per-student extensions/exemptions), `ObligationReminderControl` (gated fail-closed on `agendaCapability.remindersEnabled`), attempt history, feedback timing, Book/Reading V2/Listening/Writing/THCS launch actions, and `DeferredResultSlidePanel` for completed attempts.
  - Every launch passes explicit `returnContext` so exiting practice returns cleanly to the originating student surface.

---

## 3. Library & All Books (`/student/library`, `/student/library/books`)

- **Owners:** [`src/pages/StudentLibraryPage.tsx`](../../src/pages/StudentLibraryPage.tsx), [`src/pages/StudentAllBooksPage.tsx`](../../src/pages/StudentAllBooksPage.tsx), [`src/components/student/library/`](../../src/components/student/library/), [`src/services/studentMaterialSearch.service.ts`](../../src/services/studentMaterialSearch.service.ts)
- **Key Contracts:**
  - Unified search & filtering across public/authorized Reading V2, Listening (Classic & V2), Writing, THCS, and Books (`LibraryFilterOverlay`, `LibraryResultRow`, `LibraryBookCard`).
  - Clicking any item opens `LibraryMaterialPreviewOverlay` first before launching practice or the Book reader (preserving `returnContext`).
  - **Fail-closed book visibility (`LB-8`, `LB-9`):** Only authorized books appear; missing `coverUrl` renders an editorial title-card fallback rather than a broken image.
  - View state (`query`, `filters`, `sort`) persists via `studentViewState.service.ts` (`'library'`, `'library-books'`) with zero sensitive academic data stored.

---

## 4. Academic Record, History & Result Slide Panel

- **Owners:** [`src/pages/AcademicRecordPage.tsx`](../../src/pages/AcademicRecordPage.tsx), [`src/pages/AcademicRecordHistoryPage.tsx`](../../src/pages/AcademicRecordHistoryPage.tsx), [`src/components/student/academic-record/`](../../src/components/student/academic-record/), [`src/components/results/ResultSlidePanel.tsx`](../../src/components/results/ResultSlidePanel.tsx)
- **Academic Record & History:**
  - Overview shows the record ledger, recent results, progressive feedback, program trends, and Book Activities. The lens controls open Overview, THCS, IELTS, Book activities, and More (By course and Full History).
  - At 900×600 and larger, the result paper scrolls inside the viewport while the active filters and context stay in place. Narrow or short screens use document scrolling and compact controls. See the [Academic Record workspace contract](../architecture/academic-record/page-architecture.md).
  - Deep-link `?result={resultId}` opens `ResultSlidePanel` directly and stays URL-synchronized when switching attempts (`onResultIdChange`).
- **Saved Result Slide Panel (`ResultSlidePanel`):**
  - Remains one of the **exactly three canonical PRD-0040 saved-result shells** (alongside teacher-only `ResultDetailModal` and teacher/admin `LegacyResultDetailView` — never introduce a fourth shell).
  - Student chrome (`ResultSlidePanel.student.css`): full-height `100dvh` mobile drawer, `Overview` / `Review` / `Feedback` tabs, URL-synced `AttemptHistory` switcher, Reading V2 grouped answer-map range jump, Writing mobile phrase↔comment sync, live-session `reviewState` release gating, and separate `BookResultAdapter` boundary for Book activity results.

---

## 5. Personal Agenda & Study Reminders (`/student/agenda`)

- **Frontend Owners:** [`src/pages/StudentAgendaPage.tsx`](../../src/pages/StudentAgendaPage.tsx), [`src/components/student/agenda/`](../../src/components/student/agenda/), [`src/hooks/useStudentAgenda.ts`](../../src/hooks/useStudentAgenda.ts), [`src/services/studentAgenda.service.ts`](../../src/services/studentAgenda.service.ts)
- **Backend Owners:** [`cloudflare/student-agenda-worker.ts`](../../cloudflare/student-agenda-worker.ts), [`cloudflare/student-agenda-object.ts`](../../cloudflare/student-agenda-object.ts), [`cloudflare/student-agenda-engine.ts`](../../cloudflare/student-agenda-engine.ts), [`cloudflare/teacher-schedule-worker.ts`](../../cloudflare/teacher-schedule-worker.ts) (read-only Teacher Schedule events projected via `fetchAssignedSchedule` in `useStudentAgenda.ts`), [`cloudflare/notification-firestore-bridge.ts`](../../cloudflare/notification-firestore-bridge.ts) (`/internal/study-reminder`)
- **UI & Interaction Contract:**
  - No redundant `< Home` back link in the page header (navigation is owned by the shared shell).
  - **Desktop (`>= 768px`):** Defaults to wide (`1120px`) hourly **Week** calendar (`07:00`–`22:00`, auto-expanding for early/late/overnight events, `48px/hr`), click-any-slot ghost preview (`+ HH:MM`, clamped inside track), overnight next-day continuation blocks, non-overlapping lanes for adjacent short events, side-by-side clickable hairlines for close deadlines (`< 16px`), WAI-ARIA `tablist` (`ArrowLeft`/`ArrowRight`/`Home`/`End`) with persistent `#agenda-tabpanel` across loading/error/ready states, and 2-column **Day** split.
  - **Phone (`< 768px`):** Defaults to **Day** view with week day strip (`>= 44px` buttons, `0px` overflow at `320px`) and **Week** list.
  - **Forms & Draft Safety (`PersonalEventFormSheet`):** Supports single and recurring events (`none`, `daily`, `weekly`, `weekdays`, max 180 occurrences, 1–720 min duration, conflict check with authoritative `409 OVERLAP_CONFLICT`, scope edits `this_occurrence` / `this_and_future` / `all_upcoming` that never rewrite historical occurrences). Keyed by `sessionKey` so background preference refreshes never wipe unsaved drafts.
  - **Fail-closed capability gating (`PR-4`, `ST-4`):** `checkAgendaCapability()` probes `GET ${VITE_STUDENT_AGENDA_WORKER_URL}/health`. When the Worker URL is unset or unhealthy, `agendaAvailable = false` and `remindersEnabled = false`: all personal-event creation/edit/delete and study-reminder controls stay hidden (zero dead controls), while read-only homework deadlines remain visible and clickable.

---

## 6. Profile, Settings, Courses & Classes

- **Profile (`/profile`):** [`src/components/profile/ProfilePage.tsx`](../../src/components/profile/ProfilePage.tsx) — Student identity header, avatar upload/preview, contextual native edit dialogs (identity, school/personal info, private contact details with unsaved-discard confirmation), and earned badges/achievements (`badgeService.ts`).
- **Settings (`/student/settings`):** [`src/pages/StudentSettingsPage.tsx`](../../src/pages/StudentSettingsPage.tsx) — Dedicated account settings route (entered via Avatar personal menu, not top-level nav): login credentials / Google-student password setup, Teacher invitation upgrade, Notifications & reminders (personal study-reminder defaults gated on `remindersEnabled` + Zalo external homework notification connection panel gated by `VITE_EXTERNAL_NOTIFICATIONS_ENABLED`), desktop **Home layout** preference (`Surprise me (Random)` default, `Beside Agenda`, `Above Agenda`), and Account (Sign out + 30-day Delete account last).
- **Courses & Classes (`/student/courses`, `/student/courses/catalog`, `/student/courses/:courseId`, `/student/classes/:classId`):**
  - Enrolled course tabs (`Active`, `Expired`, `Pending`, `All Courses`), protected-course unenrollment confirmation, and public course catalog.
  - Class detail (`StudentClassDetailPage.tsx`) renders class assignments (canonical `RESULT_DETAIL` links with fail-closed pending state when `resultId` is unresolved) and class book placements (`createClassBookPlacementBrowserClient()` with safe default options resolving worker origin and Firebase ID token lazily).

---

## 7. Protected Non-Student Boundaries

Changes to the student workspace MUST NEVER alter:
- Teacher Lobby (`/lobby`, `/teacher/*`, `TeacherHeader` top-edge shell boundary)
- Teacher saved-result shells (`ResultDetailModal`, `LegacyResultDetailView`)
- Admin pages (`/admin/*`)
- Live exam/test-taking & Book PDF reader runtimes (except explicit `returnContext` / `voluntaryExit` handoffs back to the student shell)
