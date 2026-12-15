# UI Design Standards

## Reading V2 Studio Shell

Reading V2 Studio omits the shared teacher top navigation. Its own workspace toolbar provides Exit, Save Draft, Preview and Publish. Teacher Lobby and other teacher pages retain their shared header.

## Zero-Mantine Standard (Rule 15)

`@mantine/*`, `postcss-preset-mantine`, and `postcss-simple-vars` are **permanently retired and uninstalled** repo-wide (PR `#443`; Rule 15).

Required behavior:

- never import or install any `@mantine/*` package in Teacher, Student, Admin, or runtime UI
- use native semantic HTML/CSS, shared workspace primitives (`src/components/teacher-ui/`, `src/components/student/ui/`, `src/components/assignment/NativeDialog.tsx`), and shared `toast` announcements

## Teacher Full-Page Result Standard

Teacher-facing result history and result detail pages opened from Teacher view must render inside the shared Teacher Workspace shell, not detached standalone screens.

Required layout:

- `TeacherShellRoute` / `TeacherWorkspaceShell` (`RecordDetailLayout` archetype) with `TeacherWorkspaceHeader`
- page content container inside `main` for analytics, filters, history, and detail content

Required behavior:

- access-lost states render inside the teacher shell
- loading and error states render inside the teacher shell
- detail pages opened from teacher history keep teacher navigation chrome and `TeacherOriginState` back-navigation

Forbidden patterns:

- full-screen gradient wrappers with no teacher shell
- standalone generic result screens opened from teacher workflows
- detached access-denied replacements that throw the user out of the teacher surface when mid-view access is revoked

## Teacher Workspace Shell And Material Card Standard

Teacher Workspace pages mount inside `TeacherShellRoute` (`src/routes/TeacherShellRoute.tsx`, `src/styles/teacher-workspace.css`) and keep chrome stable across desktop, tablet landscape/portrait, and phone widths. See [`documentation/teacher-view/README.md`](../teacher-view/README.md) and [`documentation/teacher-view/design-system-and-principles.md`](../teacher-view/design-system-and-principles.md) for the full shell, 4 Page Archetypes, and Warm-Matte primitive kit.

Required behavior:

- `TeacherWorkspaceHeader` stays attached to the top page/shell edge; page padding and max-width live strictly inside `main`
- no direct legacy `<TeacherHeader>` usage, no `variant="glass"` cards, no CSS `zoom:`, and no `window.alert/confirm/prompt` on migrated teacher surfaces (enforced by `npm run check:teacher-legacy`)
- `SearchFilterBar` search inputs use the shared SVG `SearchIcon`
- long material-card titles clamp to two visible lines and expose the full title through tooltip/title text
- leading material icons and accents use the semantic taxonomy in [`documentation/teacher-view/materials-courses-and-classes.md`](../teacher-view/materials-courses-and-classes.md)
- Teacher Lobby card chrome remains summary-level and does not hydrate canonical Reading V2 drafts or student-safe/runtime payloads just to render cards

Forbidden patterns:

- wrapping shared teacher headers in outer page padding or letting floating header controls overlap page headings/actions
- emoji-only input or primary nav icons where shared SVG/Tabler icons exist
- card titles expanding past two lines and pushing action controls down
- nested modal/card chrome inside the shared `TestCreationModal` setup step

Current Teacher Lobby authoring, materials contracts, and responsive navigation details live in [`documentation/teacher-view/materials-courses-and-classes.md`](../teacher-view/materials-courses-and-classes.md) and [`documentation/teacher-view/shell-navigation-search-and-notifications.md`](../teacher-view/shell-navigation-search-and-notifications.md).

## Student Workspace Design Standard (PRD 0064)

Student-facing workspace pages use the **Warm Ambient Editorial Minimalism** design system delivered in PRD 0064. Full specifications live in the canonical student documentation hub: [`documentation/student-view/README.md`](../student-view/README.md).

### Strict Scoping & Isolation

- All student visual tokens (`--student-*`), warm paper canvas (`#F6F2E9`), editorial serif display typography (`Noto Serif`), and workspace layout styles MUST be scoped strictly under `.student-view-root.student-workspace-shell` (`src/styles/studentWorkspaceTokens.ts`, `src/styles/studentWorkspace.css`).
- Never define student workspace overrides on `:root` or global `body`, and never leak student workspace styling into Teacher Lobby (`/lobby`, `/teacher/*`), Admin (`/admin/*`), live exam/test-taking runtimes, grading editors, or Book PDF reader shells.
- All student contrast pairings are enforced at WCAG 2.1 AA via `src/styles/studentWorkspaceTokens.test.ts` (including `--student-ink-secondary-paper: #656056` for normal-sized copy placed directly on warm paper `#F6F2E9` or sage `#DCE5D5`).

### Adaptable Shell, Breakpoint & Overlays

- **Single shared shell:** All student workspace routes (Home, Agenda, Homework, Library, All Books, Academic Record, Result History, Profile, Settings, Courses, Class Detail, Course Detail) share `StudentLayout` and `StudentShellDataProvider`. The legacy fixed 3-column shell, permanent `StudentSidebar`, permanent `StudentRightRail`, and `<= 1024px` drawer branch are retired.
- **Single canonical breakpoint (`STUDENT_MOBILE_BREAKPOINT_PX = 768`):** `< 768px` (`(max-width: 767.98px)`) renders the phone composition; `>= 768px` renders the desktop composition. Read `{ isMobile }` from `useScreenSize()`, never raw `window.innerWidth` or ad-hoc `matchMedia`.
- **Desktop (`>= 768px`):** Floating top-left navigation card (minimizing on downward scroll), centered Search pill (`Ctrl+K` / `Cmd+K`), top-right shared Notification Bell, left nav popover with right-side cascading `Classes` flyout, and `0px` bounding-box overlap over headings or page controls.
- **Phone (`< 768px`):** Compact sticky header (hamburger, wordmark/date, Search, Avatar with unread dot — strictly no third right-side icon), temporary auto-hiding bottom dock (`~5s` inactivity fade, focus-pausing, `inert` when closed, scroll/toggle/selection/`Escape` dismiss), and distinct `More` and `Avatar` bottom sheets.
- **Unified overlay contract:** Dialogs, slide-overs, bottom sheets, and popovers use `StudentOverlaySurface` (`src/components/student/ui/StudentOverlaySurface.tsx`) with `Escape` dismissal, visibility-filtered focus trapping, focus restoration, `100dvh` safe scrolling, `env(safe-area-inset-*)` insets, `prefers-reduced-motion: reduce`, and `>= 44px × 44px` touch targets.
- **Specialized result panels:** Saved assessment results continue to open through `DeferredResultSlidePanel` / `ResultSlidePanel` / `SharedSavedResultCore` (preserving 350ms entrance / 250ms exit slide motion, assessment-specific viewers, and fail-closed homework feedback release gating).

### Primitives, Announcements & Forbidden Patterns

Required behavior:

- zero `@mantine/*` imports across the student workspace (permanently retired under Rule 15)
- use shared student primitives under `src/components/student/ui/` and the shared bottom-right announcement system (`toast` in `src/components/modern/`) for all durable create/save/update/enroll/delete outcomes — never `alert()` or silent success states
- consult [`documentation/architecture/tavrixui.md`](./tavrixui.md) selectively for nontrivial new UI patterns and adapt them to `.student-view-root` tokens and accessibility rules

Forbidden patterns:

- reintroducing the retired fixed sidebar, `StudentRightRail`, `StudentHeader`, or `studentLayoutStyles.ts` (`#4d44e3` indigo / `#f8f9fa` cool-gray v2.0 tokens) in student workspace pages
- creating phone-only routes or a second student shell
- using color alone for status cues (always pair status tones with text or SVG icon cues)
- shipping stub or nonfunctional controls when a backend capability probe (such as `useStudentAgenda`'s `agendaAvailable` / `remindersEnabled`) is `false`

Companion student rules: [`documentation/rules/student-mobile-design.md`](../rules/student-mobile-design.md) and [`documentation/rules/student-data-loading.md`](../rules/student-data-loading.md).
