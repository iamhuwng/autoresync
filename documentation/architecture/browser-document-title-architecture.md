# Browser Document Title Architecture

## Purpose

This note defines how browser tab titles are owned in the web app after the `MySTUdent Workspace` branding update and the 2026-04-02 document-title wiring pass.

The goal is to prevent stale titles, duplicated page-specific logic, and shell pages silently drifting away from the visible page title shown inside the app chrome.

## Brand Contract

- App brand title: `MySTUdent Workspace`
- Page format: `{Page Title} | MySTUdent Workspace`
- Fallback format for routes without a page-specific title: `MySTUdent Workspace`

## Ownership Model

Browser tab titles are owned by the same shared surfaces that already own visible page titles or shell chrome.

Current ownership:
- teacher shell pages: `src/components/navigation/TeacherHeader.tsx`
- admin shell pages: `src/components/navigation/AdminTopBar.tsx`
- student workspace shell pages: `src/components/layout/StudentLayout.tsx` (note: legacy `src/components/navigation/StudentHeader.tsx` is retired/unmounted and is not an active student title owner)

Shared implementation:
- formatter: `src/core/platform/documentTitle.ts`
- platform hook: `src/core/platform/hooks/useDocumentTitle.ts`
- app-level fallback reset: `src/App.jsx`

## Routing Contract

The app resets the document title to the brand fallback on route changes before route-specific shells or pages apply their own page title.

This prevents a route that does not explicitly set a title from inheriting the previous route's tab text.

Expected behavior:
- shell/page with explicit title mounts -> tab becomes `{Page Title} | MySTUdent Workspace`
- route without explicit title mounts -> tab remains `MySTUdent Workspace`

## Student Shell Contract

For the shared student workspace (updated in PRD 0064, commit `cb490069`), `StudentLayout` is the browser-title owner for all workspace shell pages via `useDocumentTitle(mobileTitle)`:

- `/student` & `/student/dashboard` → `Home`
- `/student/agenda` → `Agenda`
- `/student/homework` → `Homework`
- `/student/homework/:homeworkId` → `Homework` (drawer) or `Homework Details` (`?detail=full`)
- `/student/library` → `Library`
- `/student/library/books` → `All Books`
- `/student/academic-record` → active lens title (`Overview`, `IELTS`, `THCS`, `More`)
- `/student/academic-record/history` → `Result History`
- `/student/courses` → `My Courses`
- `/student/courses/catalog` → `Course Catalog`
- `/student/courses/:courseId` → course title
- `/student/classes/:classId` → class title
- `/student/settings` → `Settings`
- `/profile` (student role via `StudentProfileView`) → `My profile`
- `/student/results/:sessionCode` & `/student-test-results/:sessionCode` → `Test Results`

> **Post-PRD-0064 prop note:** `StudentMobileChrome` renders the editorial wordmark and formatted date rather than `mobileTitle`. The `mobileTitle` prop on `StudentLayout` is now strictly the shell-level browser document title source (its prop name is preserved for existing callers). Do not set `document.title` ad hoc inside student page bodies; pass the intended page title through `StudentLayout`.

Standalone student/runtime routes outside `StudentLayout` (`StudentPracticePage`, `SubmissionCompletePage`, `StudentWaitingRoomPage`, `TestPageRouter`, `RetiredMaterialNoticePage`) and unauthenticated routes (`LoginPage`, `GuestJoinPage`, `GuestResultsPage`, `AccessDeniedPage`, `BlockedUserPage`) currently keep the brand fallback (`MySTUdent Workspace`) until given an explicit `useDocumentTitle(...)` owner.

## Implementation Rules

- New code should use `useDocumentTitle(...)` from the platform layer instead of writing `document.title` directly.
- Shared shells should own title updates when they already own the visible page title.
- Standalone routes that bypass the shared shells may keep the brand fallback until they get an explicit title owner.
- Do not introduce route-local title strings in multiple places for the same page.

## Related Files

- `index.html`
- `src/App.jsx`
- `src/core/platform/documentTitle.ts`
- `src/core/platform/hooks/useDocumentTitle.ts`
- `src/components/navigation/TeacherHeader.tsx`
- `src/components/navigation/AdminTopBar.tsx`
- `src/components/layout/StudentLayout.tsx`

## Related Docs

- `documentation/student-view/README.md`
- `documentation/student-view/shell-navigation-and-overlays.md`
- `documentation/student-view/pages-and-journeys.md`
