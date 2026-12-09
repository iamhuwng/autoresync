# UI Design Standards

## Reading V2 Studio Shell

Reading V2 Studio omits the shared teacher top navigation. Its own workspace toolbar provides Exit, Save Draft, Preview and Publish. Teacher Lobby and other teacher pages retain their shared header.

## Teacher Mantine Replacement Standard

Teacher-facing UI follows the same no-Mantine rule as student-facing UI.

Required behavior:

- do not add new `@mantine/*` imports in teacher pages, shells, modals, forms, or cards
- when editing a teacher component or route region that already uses Mantine, replace the Mantine component/hook in the touched area with native HTML/CSS, shared repo primitives, or approved platform helpers
- treat remaining Mantine on teacher routes as transitional residue, not a design-system option
- if replacement would expand beyond the touched teacher surface, document the deferred residue with file path, component name, and reason

Forbidden patterns:

- using Mantine as the default implementation for new teacher UI
- adding nested Mantine providers to make a teacher surface work
- preserving touched Mantine wrappers in a teacher UI rewrite without a documented deferral

## Teacher Full-Page Result Standard

Teacher-facing result history and result detail pages opened from Teacher view must render as teacher pages, not detached standalone screens.

Required layout:

- teacher shell wrapper or native AppShell-equivalent container; legacy Mantine `AppShell` is transitional only
- `TeacherHeader`
- teacher page title/introduction block
- teacher page content container for analytics, filters, history, and detail content

Required behavior:

- access-lost states render inside the teacher shell
- loading and error states render inside the teacher shell
- detail pages opened from teacher history keep teacher navigation chrome

Forbidden patterns:

- full-screen gradient wrappers with no teacher shell
- standalone generic result screens opened from teacher workflows
- detached access-denied replacements that throw the user out of the teacher surface when mid-view access is revoked

## Teacher Lobby Shell And Material Card Standard

Teacher Lobby pages must keep teacher chrome stable across desktop, narrow desktop/tablet, and phone widths.

Required layout:

- `TeacherHeader`
- full inline teacher navigation only when there is room for the tab row
- compact teacher-navigation hamburger dropdown before tab text collides with notification/profile controls
- mobile drawer only for phone-sized layouts
- summary material cards in the existing lobby grid/list pattern

Required behavior:

- the compact teacher-navigation hamburger is valid for narrow desktop/tablet overflow, not only mobile
- compacting `TeacherHeader` is a density change only: preserve the existing white/glass header chrome, navigation order, active/inactive variants, and profile/notification placement
- header tab corners may be sharper, around the 3px-5px range, but must remain recognizably the same shared header buttons
- `SearchFilterBar` search inputs use the shared SVG `SearchIcon`
- long material-card titles clamp to two visible lines and expose the full title through tooltip/title text
- leading material icons and accents use the semantic taxonomy in `documentation/architecture/teacher-material-visual-taxonomy.md`
- Teacher Lobby card chrome remains summary-level and does not hydrate canonical Reading V2 drafts or student-safe/runtime payloads just to render cards

Forbidden patterns:

- full teacher tab rows that wrap, squeeze, or overlap user controls on narrow screens
- shared `TeacherHeader` visual redesigns bundled into page-tab, search-bar, or content-area polish without an explicit header-branding request
- emoji-only input icons where a shared SVG icon exists
- card titles expanding past two lines and pushing action controls down
- nested modal/card chrome inside the shared `TestCreationModal` setup step

Current Teacher Lobby authoring and responsive navigation details live in `documentation/architecture/teacher-lobby-authoring-and-navigation.md`.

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

- zero `@mantine/*` imports across the student workspace (enforced by `scripts/check-mantine-boundary.mjs`)
- use shared student primitives under `src/components/student/ui/` and the shared bottom-right announcement system (`toast` in `src/components/modern/`) for all durable create/save/update/enroll/delete outcomes — never `alert()` or silent success states
- consult [`documentation/architecture/tavrixui.md`](./tavrixui.md) selectively for nontrivial new UI patterns and adapt them to `.student-view-root` tokens and accessibility rules

Forbidden patterns:

- reintroducing the retired fixed sidebar, `StudentRightRail`, `StudentHeader`, or `studentLayoutStyles.ts` (`#4d44e3` indigo / `#f8f9fa` cool-gray v2.0 tokens) in student workspace pages
- creating phone-only routes or a second student shell
- using color alone for status cues (always pair status tones with text or SVG icon cues)
- shipping stub or nonfunctional controls when a backend capability probe (such as `useStudentAgenda`'s `agendaAvailable` / `remindersEnabled`) is `false`

Companion student rules: [`documentation/rules/student-mobile-design.md`](../rules/student-mobile-design.md) and [`documentation/rules/student-data-loading.md`](../rules/student-data-loading.md).
