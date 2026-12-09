# Student View Documentation System

Canonical documentation hub for the **LuyenTap / MySTUdent Student Workspace** (PRD 0064 — *Warm Ambient Editorial Minimalism*, merged on `main` at `cb490069`).

> **Scope boundary:** This documentation system governs all **student workspace** pages, shell chrome, overlays, design tokens, personal agenda/reminders, student data loading, and student-side result/profile/settings journeys. It does **not** govern Teacher Lobby, Admin panels, live exam/test-taking runtimes, grading editors, or the Book PDF reader shell (those retain their own domain docs and isolation boundaries).

---

## Reading Order

| # | Document | What it owns |
|---|---|---|
| 1 | [Design System & Tokens](./design-system-and-tokens.md) | `.student-view-root` scoping, Warm Ambient Editorial Minimalism palette, WCAG AA contrast pairs, typography (`Inter` + `Noto Serif`), `768px` breakpoint, touch targets, motion, anti-Mantine rule |
| 2 | [Shell, Navigation & Overlays](./shell-navigation-and-overlays.md) | `StudentLayout`, desktop floating bar + left nav popover + right-side cascading `Classes` flyout, mobile bottom dock + `More`/`Avatar` sheets, `StudentOverlaySurface`, `Ctrl+K` Global Search, Notification Bell, full student route table |
| 3 | [Pages & Journeys](./pages-and-journeys.md) | Surface-by-surface contracts for Home, Homework, Library & All Books, Academic Record & `ResultSlidePanel`, Personal Agenda & Study Reminders, Profile, Settings (including Zalo), Courses & Classes |
| 4 | [Data Loading, Caching & Security](./data-loading-caching-and-security.md) | `StudentShellDataContext`, fail-closed allowlists, `PERMISSION_DENIED` cache invalidation, `studentViewState.service.ts` sanitization, `Asia/Ho_Chi_Minh` time authority, `StudentAgendaObject` Worker & `/student_agenda/$studentId` RTDB rules, testing gates |
| 5 | [Audit & Gap Report (2026-12-09)](./audit-and-gap-report-2026-12-09.md) | Consolidated findings from the post-PRD-0064 documentation swarm: code/doc discrepancies, regressed/missing safeguards, outdated rules, and retirement manifest |

---

## Surface-to-Code Ownership Map

| Surface | Route(s) | Primary Page / Component | Key Supporting Modules |
|---|---|---|---|
| **Shell & Chrome** | `/student/*`, `/profile` | `src/components/layout/StudentLayout.tsx` | `src/components/layout/student-shell/StudentDesktopFloatingBar.tsx`, `StudentMobileChrome.tsx`, `StudentShellOverlays.tsx`, `src/components/student/ui/StudentOverlaySurface.tsx`, `src/routes/StudentShellRoute.tsx` |
| **Design Tokens** | `.student-view-root` | `src/styles/studentWorkspaceTokens.ts` | `src/styles/studentWorkspace.css`, `src/styles/studentWorkspaceTokens.test.ts` |
| **Home** | `/student`, `/student/dashboard` | `src/pages/StudentDashboardPage.jsx` | `src/components/student/home/*`, `src/routes/StudentResumeBootstrap.tsx`, `src/routes/studentHomeVisitState.ts` |
| **Homework** | `/student/homework`, `/student/homework/:homeworkId` | `src/pages/StudentHomeworkListPage.tsx`, `src/pages/StudentHomeworkDetailPage.tsx` | `src/components/student/homework/*`, `src/hooks/useHomeworkSubmission.ts` |
| **Library & All Books** | `/student/library`, `/student/library/books` | `src/pages/StudentLibraryPage.tsx`, `src/pages/StudentAllBooksPage.tsx` | `src/components/student/library/*`, `src/services/studentMaterialSearch.service.ts` |
| **Academic Record & History** | `/student/academic-record`, `/student/academic-record/history` | `src/pages/AcademicRecordPage.tsx`, `src/pages/AcademicRecordHistoryPage.tsx` | `src/components/student/academic-record/*`, `src/services/academicRecordService.ts`, `src/services/academicRecordBookResults.service.ts` |
| **Saved Result Slide Panel** | Overlay on Home, Homework, Academic Record; `/result/:resultId` redirect | `src/components/results/ResultSlidePanel.tsx` | `src/components/results/SharedSavedResultCore.tsx`, `ResultSlidePanel.student.css`, `src/pages/ResultDetailPage.tsx` |
| **Personal Agenda & Reminders** | `/student/agenda` | `src/pages/StudentAgendaPage.tsx` | `src/components/student/agenda/*`, `src/hooks/useStudentAgenda.ts`, `src/services/studentAgenda.service.ts`, `cloudflare/student-agenda-*.ts`, `cloudflare/wrangler.student-agenda.jsonc` |
| **Profile & Settings** | `/profile`, `/student/settings` | `src/components/profile/ProfilePage.tsx`, `src/pages/StudentSettingsPage.tsx` | `src/components/notifications/external/*`, `src/services/badgeService.ts` |
| **Courses & Classes** | `/student/courses`, `/student/courses/catalog`, `/student/courses/:courseId`, `/student/classes/:classId` | `src/pages/StudentCoursesPage.tsx`, `CourseCatalogPage.tsx`, `StudentCourseDetailPage.tsx`, `StudentClassDetailPage.jsx` | `src/services/classManager.ts`, `src/services/courseRequestManager.ts`, `src/services/book-delivery/classBookPlacement.browser.ts` |

---

## Companion Active Rules & Cross-Domain Docs

These active repository documents complement (and remain enforced alongside) `documentation/student-view/`:

- **Design & Mobile Rules:** [`DESIGN.md`](../../DESIGN.md), [`documentation/rules/student-mobile-design.md`](../rules/student-mobile-design.md), [`documentation/rules/student-data-loading.md`](../rules/student-data-loading.md), [`documentation/architecture/ui-design-standards.md`](../architecture/ui-design-standards.md), [`documentation/architecture/tavrixui.md`](../architecture/tavrixui.md)
- **Cross-Cutting Rules:** [`documentation/rules/navigation.md`](../rules/navigation.md), [`documentation/rules/observability.md`](../rules/observability.md), [`documentation/rules/announcements.md`](../rules/announcements.md), [`documentation/rules/mobile-portability.md`](../rules/mobile-portability.md), [`documentation/rules/codebase-hygiene.md`](../rules/codebase-hygiene.md), [`documentation/rules/shared-feature-integration.md`](../rules/shared-feature-integration.md)
- **Result View Governance (PRD-0040):** [`documentation/rules/result-view-reuse.md`](../rules/result-view-reuse.md), [`documentation/architecture/result-view/surface-map.md`](../architecture/result-view/surface-map.md), [`documentation/architecture/result-view/visibility-policy.md`](../architecture/result-view/visibility-policy.md)
- **Domain Architecture:** [`documentation/architecture/student-startup-bundle-segmentation.md`](../architecture/student-startup-bundle-segmentation.md), [`documentation/architecture/student-test-delivery-projections.md`](../architecture/student-test-delivery-projections.md), [`documentation/architecture/results-academic-record.md`](../architecture/results-academic-record.md), [`documentation/architecture/homework-solo-practice-architecture.md`](../architecture/homework-solo-practice-architecture.md), [`documentation/architecture/course-class-management.md`](../architecture/course-class-management.md)
- **PRD 0064 Contract & Acceptance Records:** [`tasks/0064-prd-student-experience-reimagining.md`](../../tasks/0064-prd-student-experience-reimagining.md), [`documentation/tasks/PRD0064/acceptance-criteria-and-verification-matrix.md`](../tasks/PRD0064/acceptance-criteria-and-verification-matrix.md), [`documentation/tasks/PRD0064/technical-requirements-and-readiness-audit.md`](../tasks/PRD0064/technical-requirements-and-readiness-audit.md)

---

## Historical & Retired Documentation

Superseded pre-PRD-0064 student shell architecture docs (fixed 3-column layout, retired right rail, legacy blue/indigo student visual standard), working PRD 0064 discovery/grilling handoffs, exploration mockups, and historical logs live in the central historical archive:

- [`documentation/legacy-reference/RETIREMENT.md`](../legacy-reference/RETIREMENT.md) — **Historical records only; never active instructions.**
