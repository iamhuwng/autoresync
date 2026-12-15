# Teacher View Documentation Hub

Canonical living hub for the overhauled **LuyenTap Teacher Workspace** (PRs `#405`–`#426`: persistent `TeacherShellRoute`, Warm-Matte UI Kit & `NativeDialog`, 4 Page Archetypes, Teacher Schedule, Global Workspace Search, and full surface migration).

> **Scope boundary:** This hub governs all **Teacher Workspace** pages, persistent shell chrome, warm-matte UI primitives, native dialogs/inspectors, teacher schedule & global search, and teacher-owned result/history/profile views. It does **not** govern Student Workspace ([`documentation/student-view/README.md`](../student-view/README.md)), Admin panels, live student exam/test-taking runtimes, or locked Live Delivery sessions (`/sessions`, `/teacher-test/:sessionCode`, `/teacher-test-results/:sessionCode`, `/teacher/results`).

---

## Reading Order (Entry → Architecture → Rules → Verification)

| # | Document | What it owns |
|---|---|---|
| 1 | [`DESIGN.md`](../../DESIGN.md) & [Unified Design System](../design/luyentap-unified-design-system.md) | App-level design authority, conflict hierarchy, and Warm-Matte palette/typography foundations |
| 2 | [Teacher View Overhaul Playbook](../design/teacher-overhaul-playbook.md) | 1 Persistent Shell (`TeacherShellRoute`), 4 Page Archetypes, Transformation Tiers, Shared Primitive Kit, and 6-Gate Overhaul SOP |
| 3 | [Teacher Experience Checkpoint](../design/teacher-experience.md) | Active slice status, implementation handoff contracts, and settled product decisions |
| 4 | [UI Design Standards](../architecture/ui-design-standards.md) & [Teacher Lobby Authoring & Navigation](../architecture/teacher-lobby-authoring-and-navigation.md) | Global UI safety rules, `TeacherHeader` top-edge boundary, Lobby creation, and Reading/Listening V2 master contracts |
| 5 | [Announcements Rule](../rules/announcements.md) & [Codebase Hygiene (Rule 15)](../rules/codebase-hygiene.md) | Shared `toast` announcements (`role="status"` / `role="alert"`), No-Mantine import ban, and zero-legacy discipline |

---

## Architecture: 1 Persistent Shell + 4 Page Archetypes + Warm-Matte Kit

### Persistent Shell & Tokens
- **Shell & Context:** `src/routes/TeacherShellRoute.tsx`, `src/context/TeacherShellContext.tsx`, `src/components/teacher-ui/TeacherWorkspaceShell.tsx`, `src/components/navigation/TeacherWorkspaceHeader.tsx` (preserving the top-edge `TeacherHeader` shell boundary — page padding/max-width live strictly inside `main`).
- **Tokens (`src/styles/teacher-workspace.css`):** Warm luminous canvas (`#FAF8F3`), crisp matte sheets (`#FFFEFA`), Forest Sage accent (`#3F6A58`), Botanical Charcoal Georgia headings (`#384A3B`), natural `75%` desktop density (`zoom: 1`, never CSS `zoom:`), and `>= 44px` touch targets.
- **Navigation & Origin Transport:** `useTeacherShellHeader()`, `useTeacherNavigationGuard()` (unsaved-work protection), and `TeacherOriginState` (`src/utils/teacherOriginState.ts`) for deterministic back-navigation restoring tab, search, filters, and scroll position.

### 4 Page Archetypes (`src/components/teacher-ui/TeacherPageArchetypes.tsx`)
1. **`OperationalHubLayout`** — Daily triage & overview (Teacher Home).
2. **`WorkspaceLedgerLayout`** — Catalogs, rosters, queues, schedule, and search (Materials, Schedule, Global Search, Students, Homework List, Classes, Courses, Grading Queue).
3. **`RecordDetailLayout`** — Single-entity management, history, settings, and full report (Homework Detail, Class Detail, Course Profile, Material Profile, Student History, Student HW Profile, Teacher Profile & Settings, Teacher `/result/:resultId`).
4. **`FocusedStudioLayout`** — Full-bleed authoring and grading desks omitting the floating shell (Reading V2 Studio, Listening V2 Studio, THCS Test Editor, Writing Test Builder, Writing Grading Desk).

### Shared Teacher UI Kit & Native Dialogs
- **Barrel (`src/components/teacher-ui/index.ts`):** `TeacherWorkspaceShell`, `TeacherPageArchetypes`, `TeacherMetricStrip`, `TeacherUnderlineTabs`, `TeacherEditorialTabs`, `TeacherFilterBar`, `TeacherEditorialLedger`, `TeacherBulkDock`, `TeacherSelectionDock`, `TeacherFloatingAction`, `TeacherContextualInspector`, `TeacherStateBlock`, `TeacherConfirmDialog`, `toast`.
- **Warm-Matte Native Dialogs (`src/components/assignment/NativeDialog.tsx`):** Shared `<dialog>` foundation unifying Materials creation, Books, session launch, quick-edit, student/global, and homework action modals — zero `window.alert/confirm/prompt` and zero legacy glass cards.

---

## Surface-to-Code Ownership Map

| Surface | Route(s) | Archetype | Primary Page / Modules |
|---|---|---|---|
| **Home** | `/teacher/home` | `OperationalHubLayout` | `src/pages/TeacherHomePage.tsx` |
| **Schedule** | `/teacher/schedule` | `WorkspaceLedgerLayout` | `src/pages/TeacherSchedulePage.tsx`, `src/components/teacher-schedule/*`, `cloudflare/teacher-schedule-worker.ts`, `cloudflare/wrangler.teacher-schedule.jsonc` (`luyentap-teacher-schedule` Worker projecting read-only events to Student Agenda) |
| **Global Search** | `/teacher/search` | `WorkspaceLedgerLayout` | `src/pages/TeacherSearchPage.tsx`, `src/components/navigation/TeacherGlobalSearch.tsx`, `TeacherQuickFinder.tsx`, `TeacherSearchResults.tsx` |
| **Materials (Lobby)** | `/lobby`, `/teacher-lobby/:sessionCode`, `/material/:materialId` | `WorkspaceLedgerLayout` / `RecordDetailLayout` | `src/pages/TeacherLobbyPage.jsx`, `src/pages/teacher-materials/*`, `src/pages/MaterialProfilePage.tsx`, `src/components/test-creation/TestCreationModal.tsx` |
| **Homework** | `/teacher/homework`, `/teacher/homework/:homeworkId`, `/teacher/homework/student/:studentId` | `WorkspaceLedgerLayout` / `RecordDetailLayout` | `src/pages/TeacherHomeworkListPage.tsx`, `src/pages/TeacherHomeworkDetailPage.tsx`, `src/pages/StudentHomeworkProfile.tsx`, `src/pages/teacher-homework/*`, `src/components/results/ResultDetailModal.tsx` |
| **Courses** | `/teacher/courses`, `/teacher/courses/:courseId` | `WorkspaceLedgerLayout` / `RecordDetailLayout` | `src/pages/TeacherCoursesPage.tsx`, `src/pages/TeacherCourseProfilePage.tsx`, `src/pages/teacher-courses/*`, `src/components/course/*` |
| **Classes** | `/teacher/classes`, `/teacher/classes/:classId` | `WorkspaceLedgerLayout` / `RecordDetailLayout` | `src/pages/TeacherClassesPage.tsx`, `src/pages/TeacherClassDetailPage.tsx`, `src/pages/teacher-classes/*` |
| **Students & My Requests** | `/teacher/students` | `WorkspaceLedgerLayout` + Inspector | `src/pages/TeacherStudentsPage.tsx`, `src/pages/teacher-students/*`; Done classification isolated in teacher-private RTDB node `teacher_student_done/{teacherId}` with strict rules & `r2-backup-worker` coverage |
| **Grading Queue** | `/teacher/grading`, `/teacher/grading/writing`, `/teacher/grading/writing/:submissionId` | `WorkspaceLedgerLayout` / `FocusedStudioLayout` | `src/pages/TeacherGradingPage.tsx`, `src/pages/teacher-grading/*`, `src/pages/WritingGradingPage.tsx` |
| **Student History & Full Report** | `/teacher/student/:studentId/history`, `/result/:resultId` | `RecordDetailLayout` | `src/pages/TeacherStudentHistoryPage.tsx`, `src/pages/teacher-student-history/*`, `src/pages/ResultDetailPage.tsx`, `src/components/results/LegacyResultDetailView.tsx` |
| **Notifications** | Shell `NotificationBell` + Profile handoff | Persistent Shell | `src/components/notifications/*` (warm-matte LisV2 palette & Profile Settings handoff) |
| **Profile & Settings** | `/profile` (teacher / admin) | `RecordDetailLayout` | `src/components/profile/ProfilePage.tsx`, `src/components/profile/TeacherProfileView.tsx`, `src/components/profile/teacher-profile/*` |
| **Focused Studios** | `/teacher/reading-v2/*`, `/teacher/listening-v2/*`, `/teacher/thcs-test/*`, `/teacher/writing-test/*` | `FocusedStudioLayout` | `ReadingV2StudioPage.tsx`, `ListeningV2StudioPage.tsx`, `THCSTestEditorPage.tsx`, `WritingTestBuilder.tsx` |
| **Live Delivery (Locked)** | `/sessions`, `/teacher-test/:sessionCode`, `/teacher-test-results/:sessionCode`, `/teacher/results` | Locked (Excluded) | `SessionManagementPage.tsx`, `TeacherTestMonitorPage.tsx`, `TeacherTestResultsPage.tsx`, `TeacherResultsDashboard.jsx` |

---

## Verification, Guardrails & Release Journey

Every change to a migrated Teacher Workspace surface must pass these gates before handoff:

1. **Zero-Legacy Residue Guardrail ([`scripts/check-teacher-legacy-residue.mjs`](../../scripts/check-teacher-legacy-residue.mjs)):**
   ```powershell
   npm.cmd run check:teacher-legacy
   ```
   Enforces zero `@mantine/*` imports, zero direct legacy `<TeacherHeader>` usage, zero `variant="glass"` cards, zero `window.alert/confirm/prompt`, zero CSS `zoom:`, and zero UTF-8 mojibake across all `MIGRATED_TEACHER_TARGETS`. Register every newly migrated page or subfolder in `MIGRATED_TEACHER_TARGETS`.
2. **Lint, Unit Tests & Bundle Budget:**
   ```powershell
   npm.cmd run lint
   npm.cmd test
   npm.cmd run build
   ```
3. **Live Populated Browser QA (Spare):**
   - Start Spare Vite with `npm.cmd run dev` (teacher default: `http://localhost:5173/login`).
   - Sign in via the localhost **Teacher** Dev Quick Login button (`teacher@test.com`) and verify populated data, zero console/page errors, zero horizontal overflow, and keyboard/Escape/focus-return behavior across desktop, tablet, and phone viewports.
4. **Release Gates (When Backend/Rules/Workers Change):**
   - Teacher Schedule Worker: `npm.cmd run deploy:worker -- luyentap-teacher-schedule` (or `luyentap-teacher-schedule-spare` for Spare QA).
   - RTDB rules (e.g., `teacher_student_done`): `npm.cmd run deploy:rules`.
   - Frontend Hosting: promoted from protected `main` per [`documentation/architecture/luyentap-release-architecture-plan.md`](../architecture/luyentap-release-architecture-plan.md) and [`documentation/system/release-safety.md`](../system/release-safety.md).

---

## Companion Active Rules & Architecture Docs

- **Teacher Material & Route Architecture:** [Materials Listing & Diagnostics](../architecture/teacher-materials-listing-and-diagnostics.md) · [Materials List View Contract](../architecture/teacher-materials-list-view-contract.md) · [Bulk Selection Actions](../architecture/teacher-materials-bulk-selection-actions.md) · [Material Visual Taxonomy](../architecture/teacher-material-visual-taxonomy.md) · [Teacher Route Runtime Resilience](../architecture/teacher-route-runtime-resilience.md) · [Teacher Class Management Lifecycle](../architecture/teacher-class-management-lifecycle.md)
- **Cross-Cutting Rules:** [Navigation](../rules/navigation.md) · [Observability](../rules/observability.md) · [Announcements](../rules/announcements.md) · [Mobile Portability](../rules/mobile-portability.md) · [React Patterns](../rules/react-patterns.md) · [Shared Feature Integration](../rules/shared-feature-integration.md) · [Infrastructure](../rules/infrastructure.md)
- **Results Governance:** [Result View Reuse](../rules/result-view-reuse.md) · [Result Visibility Review Checklist](../rules/result-visibility-review-checklist.md) · [Result Surface Map](../architecture/result-view/surface-map.md) · [Result Visibility Policy](../architecture/result-view/visibility-policy.md)
- **Historical Archive:** [`documentation/legacy-reference/RETIREMENT.md`](../legacy-reference/RETIREMENT.md) — *Historical records only; never active instructions.*
