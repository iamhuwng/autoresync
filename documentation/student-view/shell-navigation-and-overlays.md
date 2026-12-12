# Student View Shell, Navigation & Overlays

Canonical architecture of the unified student workspace shell (`StudentLayout`), desktop and mobile navigation surfaces, overlay accessibility contract, and registered student routes.

**Primary code owners:**
- [`src/routes/StudentShellRoute.tsx`](../../src/routes/StudentShellRoute.tsx)
- [`src/components/layout/StudentLayout.tsx`](../../src/components/layout/StudentLayout.tsx)
- [`src/components/layout/student-shell/StudentDesktopFloatingBar.tsx`](../../src/components/layout/student-shell/StudentDesktopFloatingBar.tsx)
- [`src/components/layout/student-shell/StudentMobileChrome.tsx`](../../src/components/layout/student-shell/StudentMobileChrome.tsx)
- [`src/components/layout/student-shell/StudentShellOverlays.tsx`](../../src/components/layout/student-shell/StudentShellOverlays.tsx)
- [`src/components/student/ui/StudentOverlaySurface.tsx`](../../src/components/student/ui/StudentOverlaySurface.tsx)
- [`src/components/student/ui/useAnchoredPopoverPosition.ts`](../../src/components/student/ui/useAnchoredPopoverPosition.ts)
- [`src/routes/studentRoutes.tsx`](../../src/routes/studentRoutes.tsx)

---

## 1. Shell Retirement & Composition

PRD 0064 **retired** the permanent left sidebar and fixed right rail (`SH-1`). `StudentLayout` accepts legacy `sidebar` and `rightPanel` props only as no-op compatibility signatures; all student pages render inside a single calm, responsive `.student-view-root` workspace backed by `StudentShellDataContext` (mounted once in `StudentShellRoute` across `/student/*` routes).

- **Document title:** `StudentLayout` calls `useDocumentTitle(mobileTitle)` so every page sets an explicit browser title (`<Title> | MySTUdent Workspace`).
- **Home visit state:** Clicking Home inside the shell attaches `buildIntentionalHomeVisitState()` (`src/routes/studentHomeVisitState.ts`) so `StudentResumeBootstrap` does not auto-redirect intentional in-app visits to Home (`HM-9`).

---

## 2. Desktop Chrome (`>= 768px`)

Hosted by `StudentDesktopFloatingBar` + `StudentShellOverlays`:

1. **Top-left identity & navigation pill:**
   - Hamburger nav trigger (`aria-expanded`, `aria-controls`) opens the **left navigation popover** (`left: 20px, width: 256px`) containing primary destinations (`Home`, `Homework`, `Library`, `Academic Record`, `Your agenda`, `Courses`) and a **`Classes`** trigger.
   - **Right-side cascading `Classes` flyout (`[data-testid="student-desktop-classes-flyout"]`):** Clicking or pressing `Enter`/`ArrowRight` on `Classes` opens a secondary popover to the **right** of the nav panel, top-aligned with it (both are anchored to the measured `.student-float-card` bottom edge, not fixed pixel offsets), listing enrolled classes while keeping the main nav popover open on the left. `Escape` closes the topmost flyout first and restores focus symmetrically to the `Classes` button; a second `Escape` closes the main nav popover and restores focus to the shell trigger.
   - **Avatar trigger:** Opens the personal menu popover (`Profile`, `Settings`, `Sign out`).
   - **Inline Join Class input:** Compact class-code form directly beneath the top-left pill (`enrollStudent()` + `refreshClasses()` + shared toast announcement).
2. **Center Search pill:** Translucent sharp-text `Search` button (also triggered globally by `Ctrl+K` / `Cmd+K`) opening the Global Search overlay.
3. **Top-right Notification Bell:** Shared `NotificationBell` component with unread badge, filterable notification inbox, and `Settings` jump to `/student/settings`.
4. **Scroll minimization:** Cumulative downward scroll (`>= 28px` or `scrollY >= 56px` while no overlay is open) collapses the top-left bar into a compact floating trigger; scrolling up or returning to `scrollY <= 8px` restores it.

---

## 3. Phone Chrome (`< 768px`)

Hosted by `StudentMobileChrome` + `StudentShellOverlays`:

1. **Compact top header:** Hamburger trigger (toggles the temporary bottom dock), calm wordmark/date, Search trigger, and Avatar trigger (with unread notification indicator dot).
2. **Temporary floating bottom dock:**
   - Destinations (`>= 44px` touch targets, `0px` overflow at `320px` and `375px`): **`Home`**, **`Homework`**, **`Library`**, **`Record`**, **`More`**.
   - Auto-dismisses after ~5s of inactivity, on scroll, or on `Escape`; applies `inert` when hidden (always blurring any focused descendant before setting `inert`).
3. **`More` bottom sheet:**
   - Contains `Your agenda`, `Classes` (drills into enrolled classes with `< Back to More`, supporting `Enter`, `ArrowRight`/`ArrowLeft`, and symmetric focus restoration), `Courses`, and `Join a class` (inline class-code flow).
4. **Avatar bottom sheet:**
   - Distinct personal menu containing `Notifications` (opens shared notification drawer), `Profile`, `Settings`, and `Sign out` (never mixes `Join a class` into the personal menu).

---

## 4. `StudentOverlaySurface` Accessibility & Geometry Contract

Every student popover, dialog, and bottom sheet uses `StudentOverlaySurface` (`src/components/student/ui/StudentOverlaySurface.tsx`):

- **Focus management:** Traps `Tab` / `Shift+Tab` across visible, non-hidden focusable elements only; moves focus into the surface on open; restores focus to the triggering element on close.
- **Dismissal stack:** Global `Escape` closes only the topmost open surface (preventing a cascading child flyout from unintentionally closing its parent popover). Supports `ignoreOutsideSelectors` so interacting with a paired cascading flyout does not prematurely dismiss its parent popover.
- **Viewport clamping:** Desktop popovers anchor to trigger `getBoundingClientRect()` via `useAnchoredPopoverPosition` with `max-height: calc(100dvh - ...)` scrollable bodies so overlays never clip on short `1366×650` viewports.
- **Scroll lock:** Modal sheets lock background body scroll cleanly and restore it on unmount.

---

## 5. Canonical Student Route Map

Defined in [`src/routes/studentRoutes.tsx`](../../src/routes/studentRoutes.tsx), [`src/constants/routes.ts`](../../src/constants/routes.ts), and [`src/config/routeSecurity.ts`](../../src/config/routeSecurity.ts):

| Route Path | Route Name (`ROUTES`) | Page Component | Shell |
|---|---|---|---|
| `/student` | `STUDENT_DASHBOARD` | `StudentDashboardPage` | `StudentShellRoute` |
| `/student/dashboard` | `STUDENT_DASHBOARD` alias | `StudentDashboardPage` | `StudentShellRoute` |
| `/student/agenda` | `STUDENT_AGENDA` | `StudentAgendaPage` | `StudentShellRoute` |
| `/student/homework` | `STUDENT_HOMEWORK` | `StudentHomeworkListPage` | `StudentShellRoute` |
| `/student/homework/:homeworkId` | `STUDENT_HOMEWORK_DETAIL` | `StudentHomeworkRouteGate` (`?detail=full` or `state.fullDetail` → `StudentHomeworkDetailPage`, else drawer over `StudentHomeworkListPage`) | `StudentShellRoute` |
| `/student/library` | `STUDENT_LIBRARY` | `StudentLibraryPage` | `StudentShellRoute` |
| `/student/library/books` | `STUDENT_LIBRARY_BOOKS` | `StudentAllBooksPage` | `StudentShellRoute` |
| `/student/academic-record` | `STUDENT_ACADEMIC_RECORD` | `AcademicRecordPage` | `StudentShellRoute` |
| `/student/academic-record/history` | `STUDENT_ACADEMIC_RECORD_HISTORY` | `AcademicRecordHistoryPage` | `StudentShellRoute` |
| `/student/courses` | `STUDENT_COURSES` | `StudentCoursesPage` | `StudentShellRoute` |
| `/student/courses/catalog` | `STUDENT_COURSE_CATALOG` | `CourseCatalogPage` | `StudentShellRoute` |
| `/student/courses/:courseId` | `STUDENT_COURSE_DETAIL` | `StudentCourseDetailPage` | `StudentShellRoute` |
| `/student/classes/:classId` | `STUDENT_CLASS_DETAIL` | `StudentClassDetailPage` | `StudentShellRoute` |
| `/student/settings` | `STUDENT_SETTINGS` | `StudentSettingsPage` | `StudentShellRoute` |
| `/profile` | `PROFILE` | `ProfilePage` (mounts `StudentLayout` when `role === 'student'`) | Role-aware |
| `/result/:resultId` | `RESULT_DETAIL` | `ResultDetailPage` (redirects students to `/student/academic-record?result={resultId}`) | Route gate |
| `/student/practice/:materialId`, `/student/solo-test/:materialId`, `/student/homework/:homeworkId/test` | `STUDENT_PRACTICE` | `StudentPracticePage` (exam/practice runtime; preserves `returnContext`) | Runtime (outside student workspace shell) |
| `/student-wait/:gameSessionId`, `/student-test/:sessionCode`, `/student-test-results/:sessionCode`, `/student/results/:sessionCode`, `/submission-complete` | Live session & post-submit routes | Session/runtime pages | Runtime |

*Note:* Always navigate using `useNavigation()` / `buildRoute()` with registered `ROUTES` keys rather than raw string paths or direct `useNavigate()` calls (Rule 1 & Rule 21).
