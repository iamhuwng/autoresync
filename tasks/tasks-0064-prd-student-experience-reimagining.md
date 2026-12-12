# Implementation Plan & Task List — PRD 0064: Student Experience Reimagining

Status: Complete — Phases 0–6 & Stream P implemented and verified; production-candidate screenshot set ready for Product-Owner visual sign-off (`Q158`, `Q159`).
Master PRD: [0064-prd-student-experience-reimagining.md](0064-prd-student-experience-reimagining.md)
Technical Requirements & Readiness Audit: [technical-requirements-and-readiness-audit.md](../documentation/tasks/PRD0064/technical-requirements-and-readiness-audit.md)
Journey Acceptance Criteria: [acceptance-criteria-and-verification-matrix.md](../documentation/tasks/PRD0064/acceptance-criteria-and-verification-matrix.md)
Design Authority: [student-experience-design-system.md](../documentation/design/student-experience-design-system.md) · [student-design-lab.html](../documentation/mockups/student-design-lab.html)

## Relevant Files

### Core Shell, Routing, Auth & Observability
- `src/constants/routes.ts` - Add shared student routes (`STUDENT_AGENDA`, `STUDENT_LIBRARY_BOOKS`, `STUDENT_ACADEMIC_RECORD_HISTORY`, `STUDENT_SETTINGS`).
- `src/config/routeSecurity.ts` - Register security policies for the four new shared student routes.
- `src/config/featureRegistry.ts` - Register `studentAgenda`, `studentSettings`, and updated student page actions (`observability.md`).
- `src/routes/studentRoutes.tsx` - Mount the four new shared routes inside `StudentShellRoute`.
- `src/routes/AuthenticatedRoutes.tsx` - Preserve multi-role `/profile` and `/result/:resultId` entry boundaries while connecting student `/profile` to `StudentShellDataProvider`.
- `src/routes/StudentResumeBootstrap.tsx` - Preserve cold-start interrupted-session recovery while preventing repeated auto-redirects on intentional Home visits (`HM-9`).
- `src/components/PrivateRoute.jsx` - Preserve full `pathname + search + hash` in redirect state (`CJ-3`).
- `src/pages/LoginPage.jsx` - Honor validated same-origin post-login redirect target including query strings (`CJ-3`).
- `src/core/platform/hooks/useScreenSize.ts` - Enforce single canonical `768px` breakpoint (`< 768` phone, `>= 768` desktop; `SH-9`).
- `src/components/layout/StudentLayout.tsx` & `studentLayoutStyles.ts` - Replace fixed three-column/right-rail shell and `<= 1024px` drawer branch with adaptable floating desktop shell + compact phone header & temporary bottom dock (`SH-1`–`SH-9`).
- `src/components/notifications/NotificationBell.tsx` - Mount shared inbox controller in `StudentLayout`; suppress legacy `NotificationSettingsModal` for students and route settings to `/student/settings` (`NT-1`, `ST-2`).

### Home, Homework & Delegated Surfaces
- `src/pages/StudentDashboardPage.jsx` - Convert to approved Beside-agenda desktop Home & situational phone Home (`HM-1`–`HM-9`), protecting Attention pyramid geometry (`HM-3`).
- `src/pages/StudentHomeworkListPage.tsx` & `StudentHomeworkDetailPage.tsx` - Convert to deadline timeline, contextual detail panel/sheet, desktop distinct-tone vs phone neutral attempt segments (`HW-5`), safe retry reconciliation (`HW-4`), return-state persistence (`HW-9`), and shared announcements replacing `alert()` (`NT-3`).
- `src/pages/StudentCoursesPage.tsx`, `src/pages/CourseCatalogPage.tsx`, `src/pages/StudentCourseDetailPage.tsx`, `src/pages/StudentClassDetailPage.jsx` - Delegated visual conversion preserving all enrollment/class workflows (`DL-1`, `DL-2`).
- `src/pages/RetiredMaterialNoticePage.tsx` - Delegated visual conversion (`DL-1`).
- `src/pages/SubmissionCompletePage.tsx` - Keep layout visually unchanged (`Q184`); add origin return-context handling (`CJ-1`).

### Library, All Books & Global Search
- `src/services/studentMaterialSearch.service.ts` *(new)* & `.test.ts` - Shared lexical/Vietnamese-diacritic-insensitive material search contract with deduplication, full-dataset OR/AND facet counts, and fail-closed access handling (`LB-2`–`LB-6`, `GS-2`).
- `src/hooks/useMaterialLibrary.ts` - Connect to shared material search contract with stale-request guards and view-state restoration (`LB-10`).
- `src/pages/StudentLibraryPage.tsx` & `src/pages/StudentAllBooksPage.tsx` *(new)* - Search-first Library, preview panel/sheet with fixed action footer (`LB-7`), Bookshelf, and shared All Books catalogue (`LB-8`).
- `src/components/student/GlobalSearchOverlay.tsx` *(new)* & `.test.tsx` - Lightweight cross-domain navigation overlay (`GS-1`–`GS-3`).

### Academic Record, Result History & Result Panel Fixes
- `src/pages/AcademicRecordPage.tsx` & `src/pages/AcademicRecordHistoryPage.tsx` *(new)* - Track-neutral Overview, Lenses, direct IELTS list + skill filter tiles, compact Progressive Feedback with full narrative access, and month-grouped Result History (`AR-1`–`AR-8`).
- `src/components/results/ResultSlidePanel.tsx`, `ResultSlidePanel.css`, `ResultSlidePanel.test.tsx` - Repair test mock baseline (`OQ 8`), fix `100dvh` mobile height, decouple `--sidebar-w`, add `prefers-reduced-motion`, sync `?result=` on attempt change (`AR-7`), and wire Reading V2 grouped answer-map jump (`RP-1`–`RP-4`).
- `src/components/writing-results/WritingStudentResultSurface.tsx` - Add phone single-column phrase↔comment bidirectional navigation after live anchor verification (`RP-7`).
- `src/pages/ResultDetailPage.tsx` & `BookResultAdapter` - Preserve role/Book split and return-to-origin fallback; apply phone chrome alignment (`RP-8`).

### Profile & Settings
- `src/components/profile/ProfilePage.tsx` - Student branch refactored to identity-only with in-place field-group editing (no `ProfileCompletionForm` replacement, no learning goals field per amended Q182); `TeacherProfileView` untouched (`PF-1`–`PF-3`).
- `src/pages/StudentSettingsPage.tsx` *(new)* & `.test.tsx` - Grouped Settings (Sign-in & copyable Student ID, Teacher invitation role upgrade, Notifications & reminders with existing `StudentExternalNotificationCard` + gated study reminders, Account with repeated Sign out + 30-day Delete account & cancel; `ST-1`–`ST-5`).

### Parallel Stream P: Personal Agenda & Study Reminders
- `src/services/studentAgenda.service.ts` *(new)* & `.test.ts` - Client contract for personal events, finite recurrence (`Asia/Ho_Chi_Minh`), upcoming-only series edits, and authoritative overlap rejection (`AG-1`–`AG-8`).
- `src/pages/StudentAgendaPage.tsx` *(new)* & `.test.tsx` - Shared Day/Week Agenda (desktop time grid / phone chronological day-grouped list) (`AG-2`).
- Authoritative write boundary & scheduled reminder dispatcher (Worker/Durable Object or Firestore/RTDB transaction + security rules + backup manifest entry in `database.rules.json` / `firestore.rules` / `r2-backup-worker` per `infrastructure.md`, finalized in Phase 0).

### Notes
- **Parallel agent ownership (`Q153`):** Only **one** coordinator owns Phase 1 shared tokens, shell, routes, and overlay primitives. Once Phase 1 lands, independent feature streams (e.g., Phase 3 Library/Search, Phase 4 Academic Record/Result Panel, and Stream P Agenda/Reminders backend) may run in parallel with disjoint file ownership and zero duplicate primitives.
- **Mandatory 5-Stage Zero-Backtrack Slice Protocol (`AGENTS.md`):**
  1. **Contract Lock (Pre-Code):** Enumerate every slice `Q#` user decision + every approved mockup PNG (default, overlays, filters, secondary tabs, `375px`), inspect each mockup PNG, inspect `@tavrixui` source (`https://tavrixui.vercel.app/r/registry.json`), and grep 100% of callers for shared components.
  2. **Invariant-First Build:** Fail-closed positive allowlists inside shared boundaries, `PERMISSION_DENIED` cache clearing, 100% caller updates, explicit `Asia/Ho_Chi_Minh` timezone, React-state hydration, `force: true` repeat handoffs, trigger-anchored scrollable popovers, visibility-filtered focus traps, global `Escape` + focus restore, `>= 44px` touch targets, `PR-4` no stub controls.
  3. **Code & Adversarial Tests:** Adversarial invariant unit tests + `npx tsc --noEmit` + full domain Vitest suite + `npm.cmd run build`.
  4. **Live Visual & Geometry Gate:** `node scripts/spare-dev.mjs dev --port <port>` + `.mjs` Playwright check verifying `0px` overflow, `0px` floating-box collision, `0` page errors across 7 viewports (`1440×900`..`320×812`) + interactions, side-by-side PNG vs mockup inspection for every state, then stop Vite.
  5. **Single-Pass Audit Sign-Off:** Manager verifies live PNGs/tests/collisions + one independent read-only `Q#` traceability audit before checking off taskboxes.
- **No nonfunctional controls (`PR-4`):** Agenda create-event buttons and Study Reminder controls must remain hidden until Stream P's backing endpoints/rules pass verification.

---

## Tasks

- [x] 0.0 Phase 0 — Implementation Readiness Audit, Baseline Repairs & Benchmarks (`Q151`, `OQ 1`–`OQ 9`)
  - [x] 0.1 Repair or isolate the Firebase/AuthContext mock in `src/components/results/ResultSlidePanel.test.tsx` (`OQ 8`) so the Result Panel suite runs cleanly without altering global test harnesses.
  - [x] 0.2 Run a live spare-environment catalogue & metadata audit across `materialSummaryPort`, `publicBookCatalogReadiness`, `MaterialBookPublicProjection`, and legacy public `tests` (`OQ 3`, `OQ 5`); record item counts, cover/facet coverage, and freeze the 30+ query Search Benchmark Corpus (`Q139`).
  - [x] 0.3 Verify live spare/fixture samples of Reading V2 grouped tasks, Listening multi-section audio, THCS `/10`, Writing (pending + published) anchors (`Q111`), Book Activity results (`Q112`), active IELTS skills, and Home `overdue`/`upcoming` & `feedback viewed` fields (`OQ 6`).
  - [x] 0.4 Verify Academic Record rolling-365-day `YTD` logic, raw vs distinct counts, and THCS `.find()` attempt resolution (`OQ 7`) and freeze truthful period labels for `AR-5`.
  - [x] 0.5 Audit `firestore-do` notification producer migration status (`OQ 2`) and select the authoritative backend write boundary (atomic per-student overlap lock + backup manifest) for Stream P Agenda & Study Reminders (`OQ 4`).
  - [x] 0.6 Run WCAG AA contrast validation on all student base tokens and the four additive warm accents (`#DFC2AD`, `#CFADA8`, `#DAC69D`, `#AC8270`) and verify Vietnamese serif/sans glyph rendering (`Q163`, `Q173`).

- [x] 1.0 Phase 1 — Shared Foundations, Student Tokens, Adaptable Shell, Routing & Auth Continuation (`SH-1`–`SH-10`, `CJ-3`, `CJ-4`, `NT-1`, `NT-3`)
  - [x] 1.1 Create student-scoped semantic CSS token layer under `.student-view-root` (foundations + contrast-verified additive warm accents, typography, spacing, sparse SVG heading marks, `prefers-reduced-motion`) without affecting Teacher, Admin, or protected test/book scopes (`Q146`).
  - [x] 1.2 Consult TavrixUI (`documentation/architecture/tavrixui.md`) and build/adapt shared student primitives & overlay contract (anchored popover, focused dialog, desktop slide-over, phone bottom sheet, section skeleton/error-retry states, scrollable tab edge-fade; `SH-8`, `Q147`–`Q149`).
  - [x] 1.3 Enforce single `768px` breakpoint (`< 768px` phone, `>= 768px` desktop) across `useScreenSize`, `StudentLayout`, and student/result CSS media queries, retiring `StudentLayout`'s `<= 1024px` drawer branch (`SH-9`).
  - [x] 1.4 Register shared routes (`/student/agenda`, `/student/library/books`, `/student/academic-record/history`, `/student/settings`) atomically across `routes.ts`, `routeSecurity.ts`, `studentRoutes.tsx`, and `featureRegistry.ts` (`SH-10`, `observability.md`).
  - [x] 1.5 Update `PrivateRoute.jsx` (save `pathname + search + hash`) and `LoginPage.jsx` (validate & honor same-origin student redirect target) with unit + browser tests for signed-out `?result=` continuation (`CJ-3`).
  - [x] 1.6 Rebuild `StudentLayout` as the single adaptable student shell: desktop floating top-left controls (nav + contextual enrolled classes, Avatar menu, inline direct-submit Join Class, scroll-down minimization to single icon), top-center translucent sharp-text search pill (no `Ctrl K`), desktop floating notification bell; phone compact header (hamburger, wordmark/date, Search, Avatar with unread dot) + temporary bottom dock (`~5s` fade, scroll/toggle/selection/Escape dismiss, focus pause, `inert` when closed, reduced motion) + distinct More & Avatar sheets (`SH-1`–`SH-7`).
  - [x] 1.7 Mount shared `NotificationBell` inbox controller in `StudentLayout`, suppress legacy `NotificationSettingsModal` for students (routing settings to `/student/settings`), and add shared view-state persistence helper over `src/core/platform/storage` (`CJ-6`, `NT-1`).
  - [x] 1.8 Verify Phase 1 in real browser across all 6 viewports (`767px`/`768px` boundary, dock lifecycle, signed-out deep-link continuation, Teacher/Admin isolation).

- [x] 2.0 Phase 2 — Home & Homework (`HM-1`–`HM-9`, `HW-1`–`HW-9`, `CJ-1`, `CJ-2`)
  - [x] 2.1 Update `StudentResumeBootstrap.tsx` so validated cold-start interrupted-session recovery is preserved while intentional in-app visits to Home are never auto-redirected (`HM-9`).
  - [x] 2.2 Convert `StudentDashboardPage.jsx` to Beside-agenda desktop Home and situational phone Home (Attention-first when live/overdue/due-today, Today-first otherwise), protecting Attention pyramid styling/geometry (`HM-1`–`HM-5`), adding multi-live-session discoverability, compact caught-up state (`HM-3`, `HM-6`), Q42 unfinished-activity switcher (`HM-7`), and Q37/Q41 native-scale Review & Improve with program switcher (`HM-8`).
  - [x] 2.3 Convert `StudentHomeworkListPage.tsx` and `StudentHomeworkDetailPage.tsx` to deadline timeline (Outstanding default + To do / In progress / Awaiting grading / Graded / All; Class/Course/Material/Deadline filters + local search; collapsed Closed group; progressive later weeks; newest-first history; muted sage graded row background; `HW-1`, `HW-2`, `HW-6`, `HW-7`).
  - [x] 2.4 Implement inspect-without-mutation detail side panel (desktop) / bottom sheet (phone), desktop distinct-tone vs phone neutral attempt segments opening exact attempts (`HW-3`, `HW-5`), timed/attempt-limited start confirmation, Q61 retry submission reconciliation (zero duplicate attempts), return-state restoration (`HW-9`), and shared announcements replacing `alert()` (`NT-3`, `HW-4`, `HW-8`).
  - [x] 2.5 Update `SubmissionCompletePage.tsx` return handler only (visual layout untouched per `Q184`) to honor incoming `returnContext` with Home fallback (`CJ-1`, `DL-1`).
  - [x] 2.6 Verify Journeys `J1` and `J2` in real browser across all 6 viewports with representative lifecycle fixtures and screenshot review.

- [x] 3.0 Phase 3 — Library, All Books & Global Search (`LB-1`–`LB-10`, `GS-1`–`GS-3`)
  - [x] 3.1 Implement shared `studentMaterialSearch.service.ts` (authorized catalogue coverage, `(materialKind, materialId)` deduplication, Vietnamese diacritic-insensitive + lexical + alias + non-numeric 1-edit typo ranking, full-dataset OR/AND facet counts, monotonic request-ID stale-response guard, fail-closed access loss; `LB-2`–`LB-6`, `GS-2`, `GS-3`).
  - [x] 3.2 Run automated Search Benchmark Corpus suite (`Q139`) against the frozen real-catalogue corpus and confirm relevance, numeric-edition integrity, latency, and zero unauthorized leakage across titles, previews, and counts.
  - [x] 3.3 Convert `StudentLibraryPage.tsx` to search-first layout (search + optional suggestions, type row, desktop filter popover / phone filter sheet with live count & removable chips, Continue learning, Recent, horizontal Bookshelf, Explore backed by existing recommendation service; preview panel/sheet with fixed Practice/Resume/Open Book footer; preserved Resume/Start New modal; view-state restoration; `LB-1`, `LB-4`–`LB-10`).
  - [x] 3.4 Build shared `/student/library/books` (`StudentAllBooksPage.tsx`) with 3-column phone grid, real authorized covers where available, and clean title-card fallback (`LB-8`, `LB-9`).
  - [x] 3.5 Implement `GlobalSearchOverlay.tsx` (empty-query shortcuts & authorized recents, grouped cross-domain hits across pages, own homework, enrolled classes/courses, shared material search + Library handoff, and permitted record summaries; contextual navigation without auto-launch; fail-closed; `GS-1`–`GS-3`).
  - [x] 3.6 Verify Journeys `J3` and `J8` in real browser across all 6 viewports with screenshot review.

- [x] 4.0 Phase 4 — Academic Record, Result History & Targeted Result Panel Fixes (`AR-1`–`AR-8`, `RP-1`–`RP-9`)
  - [x] 4.1 Convert `AcademicRecordPage.tsx` to track-neutral Overview (three totals, three recent results, compact non-dominant Progressive Feedback excerpt with full-narrative access, Book activity preview, History link), Lenses (`Overview`, `THCS`, `IELTS`, `More` → Course progress & Book activities), direct IELTS rows + skill summary filter tiles (no accordion), truthful period control (`OQ 7`), and native scales strictly separated from non-numeric statuses (`AR-1`–`AR-5`, `AR-8`).
  - [x] 4.2 Build shared `/student/academic-record/history` (`AcademicRecordHistoryPage.tsx`) grouped by month with track/skill filters and preserved return position (`AR-6`, `AR-7`).
  - [x] 4.3 Apply targeted `ResultSlidePanel` fixes: `100dvh` phone height, decoupled desktop width (no `--sidebar-w`), `prefers-reduced-motion`, focus management & close-animation completion, `?result=` URL sync on `handleAttemptChange` with clean list-opened vs direct-link Back/Close behavior, and Reading V2 grouped answer-map scroll + highlight (`RP-1`–`RP-6`, `AR-7`).
  - [x] 4.4 Implement phone single-column Writing phrase↔comment bidirectional navigation in `WritingStudentResultSurface.tsx` (preserving desktop alignment and release locks) and phone chrome alignment + origin/fallback return on `BookResultAdapter` / `ResultDetailPage.tsx` (`RP-7`–`RP-9`).
  - [x] 4.5 Verify Journeys `J4` and `J5` in real browser across Reading V2, Listening, THCS, Writing (published + pending/restricted), and Book Activity (public + homework) on desktop and phone.

- [x] 5.0 Phase 5 — Profile, Settings & Delegated Surfaces (`PF-1`–`PF-3`, `ST-1`–`ST-5`, `DL-1`, `DL-2`)
  - [x] 5.1 Refactor student branch of `ProfilePage.tsx` (`/profile`) to integrate into `StudentShellDataProvider` + `StudentLayout` while keeping Teacher/Admin `TeacherProfileView` completely untouched; show personal identity & badges only (no learning goals per amended Q182, no account controls, no stats) with in-place field-group edit dialogs/sheets (`PF-1`–`PF-3`).
  - [x] 5.2 Build `/student/settings` (`StudentSettingsPage.tsx`) in strict group order: Sign-in (copyable Student ID, eligible student login setup, linked Google account), Teacher invitation (role upgrade distinct from Join Class), Notifications & reminders (`StudentExternalNotificationCard` live immediately; study-reminder defaults gated behind Stream P per `ST-4`/`PR-4`), Account (repeated Sign out + Delete account confirmation, 30-day countdown & cancel; `ST-1`–`ST-5`).
  - [x] 5.3 Convert delegated student surfaces using the shared design system while preserving all existing states/actions and shared announcements: `StudentCoursesPage`, `CourseCatalogPage`, `StudentCourseDetailPage`, `StudentClassDetailPage`, and `RetiredMaterialNoticePage` (`DL-1`, `DL-2`).
  - [x] 5.4 Verify Journeys `J9` and `J11` (including Teacher/Admin `/profile` isolation) in real browser across all 6 viewports.

- [x] 6.0 Parallel Stream P — Personal Agenda, Atomic Conflict Enforcement & Optional Study Reminders (`AG-1`–`AG-8`, `NT-2`, `ST-4`, `PR-4`)
  - [x] 6.1 Implement authoritative Personal Agenda storage, security rules (strict `auth.uid === studentId`), backup-manifest registration (`infrastructure.md`), and atomic per-student write boundary rejecting overlapping/duplicate intervals across finite recurrence (`Asia/Ho_Chi_Minh`) and concurrent multi-device writes while allowing adjacent intervals (`AG-3`–`AG-6`).
  - [x] 6.2 Build `studentAgenda.service.ts` and shared `/student/agenda` (`StudentAgendaPage.tsx`) + Home Today/Week integration: read-only homework deadline markers, student personal events (no "manually added" label), Day/Week desktop grid & phone chronological list, `this_occurrence`/`this_and_future`/`all_upcoming` scope edits (past unchanged), optional planning-only done/skipped state, and revoked linked-material safe handling (`AG-1`–`AG-8`).
  - [x] 6.3 Implement scheduled in-app Study Reminder backend reusing the shared notification producer/inbox (`notifyCommittedEvent` / trusted command pipeline): browser-independent delivery, deterministic `operationKey` retry idempotency, recipient authorization, suppression of canceled/edited/stale/completed personal events & academic obligations, distinct from teacher 24h Deadline reminders (`NT-2`).
  - [x] 6.4 Enable Study Reminder controls in Agenda, Homework obligations, and Settings > Notifications & reminders only after 6.3 passes automated idempotency and suppression tests (`ST-4`, `PR-4`).
  - [x] 6.5 Verify Journeys `J6` and `J7` (including simulated concurrent two-device overlap conflict and closed-browser reminder delivery) in real browser across desktop and phone.

- [x] 7.0 Phase 6 — Integrated Verification, Documentation Reconciliation & PO Visual Sign-Off (`Q155`–`Q159`)
  - [x] 7.1 Execute full end-to-end Journey Acceptance Matrix (`J1`–`J12`) in real browser on desktop (`1440×900`, `1366×768`, `1366×650`), tablet (`768×1024`), and phone (`375×812`, `320×812`) with authorized & unauthorized test accounts.
  - [x] 7.2 Run full student unit/integration/security test suites, static `@mantine/*` & `alert()` audits, observability `featureRegistry` check, and bounded-read network audit (`student-data-loading.md`).
  - [x] 7.3 Reconcile `documentation/rules/student-mobile-design.md`, `documentation/design/student-view-design-standard.md`, `documentation/rules/student-data-loading.md` §2, older `documentation/architecture/student-shell-*` docs, and `documentation/mockups/student-design-lab.html` (updating swatches & production screenshots per `Q150`).
  - [x] 7.4 Present complete rendered production-candidate screenshot set and disclosure of any remaining pre-existing defects for product-owner visual sign-off before release (`Q158`, `Q159`).
