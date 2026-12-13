---
title: Teacher View Overhaul Playbook — Shell, Page Archetypes & Standard Procedure
status: active
createdAt: '2026-12-13'
updatedAt: '2026-12-13'
labels:
  - teacher-overhaul
  - architecture
  - design-system
  - sop
---

# Teacher View Overhaul Playbook — Shell, Page Archetypes & Standard Procedure

**Authority:** This playbook is the single operational standard for every remaining Teacher View slice. It pairs with [LuyenTap Unified Product Design System](luyentap-unified-design-system.md), [Active Teacher Experience Checkpoint](teacher-experience.md), and [DESIGN.md](../../DESIGN.md).

**Why this document exists:** Our first three slices exposed predictable failure modes when pages were handed off as generic "redesigns":
1. **Timid legacy patching ("redesign" trap):** On `/teacher/students`, the implementor shipped strong backend callables but left `TeacherStudentsPage.tsx` mounted on legacy `<TeacherHeader>` (without workspace chrome), a duplicate `<h1>`, a banned explanatory subtitle, legacy stat badges, and `<Card variant="glass">`.
2. **No shared shell or page templates in code:** `TeacherWorkspaceHeader.tsx` is still an opt-in 128-line branch inside legacy `TeacherHeader.tsx` with hardcoded 2-level breadcrumbs, manually wrapped per page, and diverged across two unmerged worktrees (`C:\repos\hocthem` vs. `C:\repos\hocthem-wt-teacher-materials`).
3. **Mixed mega-turns & unverified visual completion:** Bundling backend state machines with UI reimagination and accepting unit tests without populated live-browser sign-off allowed visual regressions and legacy residue to pass as "done."

Every future Teacher View implementation and review agent **must** follow the contracts and 6-gate SOP below.

---

## 1. Transformation Tiers (Stop Calling Everything a "Redesign")

Every teacher surface is assigned one explicit tier before work begins. The tier dictates whether legacy JSX/CSS is preserved, restructured, or retired outright.

| Tier | Meaning | Rule for Legacy View JSX/CSS |
|---|---|---|
| **Tier 1 — Refine** | IA, layout, and user journey already work well. | Preserve composition; plug into the unified Shell, tokens, and shared primitives. |
| **Tier 2 — Overhaul** | Core domain workflow is sound, but chrome, hierarchy, density, or direct lifecycle controls are poor. | Keep existing data/service owners; rebuild the page layout onto its assigned Archetype and shared primitives. |
| **Tier 3 — Reimagine** | Current interaction journey is fundamentally broken. Patching legacy markup is forbidden. | **Retire old page JSX/CSS completely** and build fresh onto its assigned Archetype + approved visual reference, preserving 100% of required capabilities via a mandatory **Action & State Parity Map** (Gate 1). |

### Complete Teacher Surface Map (All Live Routes)

| Surface | Route(s) | Tier | Archetype | Current Status (2026-12-13) |
|---|---|---|---|---|
| **Teacher Home** | `/teacher/home` | Tier 2 — Overhaul | **1. Operational Hub** | Implemented locally in root checkout; needs alignment onto unified `TeacherShellRoute`. |
| **Materials (Lobby)** | `/lobby`, `/teacher-lobby/:sessionCode` | Tier 1 — Refine | **2. Workspace Ledger** | Almost done in `hocthem-wt-teacher-materials` (`TeacherLobbyPage` 832 lines, 6 unified ledger tabs, Cover Flow, Layered Paper Stack); needs clean shell unification & PR scoping. |
| **Students & My Requests** | `/teacher/students` | **Tier 3 — Reimagine** | **2. Workspace Ledger + Inspector** | Discovery settled (`T-Q125`); backend callables exist in root checkout; **UI view layer must be reimagined cleanly** onto Archetype 2 + `teacher-students-design-lab.html`. |
| **Homework List** | `/teacher/homework` | **Tier 3 — Reimagine** | **2. Workspace Ledger** | Approved prototype (`teacher-homework-exploration.html`); keep `HomeworkAssignmentFlow` wizard logic (restyle only). |
| **Homework Detail** | `/teacher/homework/:homeworkId` | **Tier 3 — Reimagine** | **3. Record Detail + Inspector** | Approved prototype (`teacher-homework-exploration.html`); add direct lifecycle toolbar + slide-over student inspector. |
| **Teacher Profile & Settings** | `/profile` (teacher role in `AuthenticatedRoutes`) | **Tier 3 — Reimagine** | **3. Record Detail (2-Tab Settings)** | Approved prototype (`teacher-profile-exploration.html`); decouple from Student `ProfilePage` and Mantine onboarding form. |
| **Classes & Class Detail** | `/teacher/classes`, `/teacher/classes/:classId` | Tier 2 — Overhaul | **2. Ledger** / **3. Record Detail** | Queued after Foundation + Tier 3 priorities. |
| **Courses & Course Profile** | `/teacher/courses`, `/teacher/courses/:courseId` | Tier 2 — Overhaul | **2. Ledger** / **3. Record Detail** | Queued; retire `@mantine/notifications` & native dialogs. |
| **Grading Queue** | `/teacher/grading` | Tier 2 — Overhaul | **2. Workspace Ledger** | Queued; keep THCS grading decoupled from locked Live Sessions (`T-Q36`). |
| **Student History & HW Profile** | `/teacher/student/:studentId/history`, `/teacher/homework/student/:studentId`, `/result/:resultId` (teacher role) | Tier 2 — Overhaul | **3. Record Detail** | Queued; enforce exact origin-state restoration (`T-Q37`) and Teacher Full-Page Result Standard. |
| **Material Profile** | `/material/:materialId` | Tier 2 — Overhaul | **3. Record Detail** | Queued. |
| **Reading V2 & Listening V2 Studios** | `/teacher/reading-v2/*`, Listening V2 Studio routes | Tier 1 — Refine (North Stars) | **4. Focused Studio Desk** | Existing visual north stars; preserve studio chrome and explicit return contract. |
| **THCS / Writing / Book Editors & Writing Grading Desk** | `/teacher/thcs-test/*`, `/teacher/writing-test/*`, `/teacher/writing-grading/*`, `/teacher/materials/books/:bookId` | Tier 2 — Overhaul | **4. Focused Studio Desk** | Keep full-bleed split-desk ergonomics; harmonize tokens and wire `UnsavedChangesGuard`. |
| **Live Delivery (Locked)** | `/sessions`, `/teacher-test/:sessionCode`, `/teacher-test-results/:sessionCode`, `/teacher/results` | **Locked (Excluded)** | N/A | Single visible `Sessions · Locked` entry in nav popover (`T-Q9`); do not redesign or silently delete. |
| **Test-Taking Runtime** | Student exam/practice runtime | **Out of Scope** | N/A | Never modified by Teacher View overhaul. |

---

## 2. The Inevitable Shared Shell (`TeacherShellRoute`)

Every non-studio teacher route (Archetypes 1, 2, and 3) renders inside **one persistent `TeacherShellRoute`** (`<Outlet />`). Cross-role routes (`/profile` and `/result/:resultId` in `AuthenticatedRoutes.tsx`) render inside the same `TeacherWorkspaceShell` component when `profile.role` is `teacher` (or `super_admin` in teacher context).

No individual page may re-implement header layout, floating controls, scroll-collapse, global search placement, top clearance, density tokens, or notification bell mounting.

### Non-Negotiable Shell Invariants

1. **Warm Luminous Canvas & Natural Compact Density (`src/styles/teacher-workspace.css`):**
   - Canvas `#FAF8F3` with ambient sage/sand radial washes; crisp matte `#FFFEFA` work sheets; Forest Sage-Eucalyptus accent `#3F6A58`; Botanical Charcoal headings `#384A3B`.
   - **Natural ~75% desktop density (`zoom: 1`):** Scoped `:root:has(.teacher-workspace-viewport) { font-size: 75%; }` on `(min-width: 768px) and (pointer: fine)` + `@container teacher-workspace` Spacious / Standard / Compact spacing & typography tokens. Never use CSS `zoom` or `transform: scale()` on the workspace.
   - Touch/coarse-pointer controls keep a `44px` minimum hit target.
2. **Locked 3-Zone Top Band (`TeacherWorkspaceHeader`, attached directly to top edge — zero outer page padding):**
   - **Left Zone:** Single editorial regular-weight (`font-weight: 400`) `Georgia` `<h1>`. Pages **never** render a second `<h1>` or an explanatory subtitle underneath.
   - **Center Zone:** Translucent global Search pill reservation (`Coming later` until the Global Search slice) + optional short contextual line (e.g., Home date).
   - **Right Zone:** Persistent frosted Floating Control Box (`Menu` popover with `Your workspace` links + `Sessions · Locked` | persistent `NotificationBell` | `Avatar ▾` account menu with `Profile`, `Notification history`, `Sign out`) + Row 2 centered **Breadcrumb** supporting 2+ levels with automatic middle-folding (`…`) and resolved human-readable entity labels (never raw Firebase IDs).
   - **Scroll-Collapse:** Collapses smoothly on downward scroll past `64px`, expands on upward scroll, and stays locked open whenever `:focus-within`, `:popover-open`, `[role="dialog"]`, or `details[open]` is active.
3. **Responsive Shell Breakpoints (Desktop & Tablet First-Class, Phone Minimal-Safe):**
   - **Desktop (`>= 1000px`):** 3-zone top band (`Title | Search | Floating Box`).
   - **Tablet Landscape (`861px–999px`):** Retains 3-zone top band with compact avatar trigger (hides text name below `900px`).
   - **Tablet Portrait (`700px–860px`):** Floating controls and Search occupy row 1; page `<h1>` drops cleanly to row 2 with zero collision.
   - **Phone (`<= 699px`):** Safe minimal stacked layout, zero horizontal overflow, `44px` touch targets.
4. **Global Shell Seams:**
   - **Announcements:** All create/save/update/publish/assign/enroll/cancel/restore/archive/remove/delete outcomes emit through shared `toast` (`role="status"` / `role="alert"` per `documentation/rules/announcements.md`).
   - **Confirmations:** Shared native `<dialog>` `ConfirmDialog` (zero `window.confirm`, `window.alert`, `window.prompt`).
   - **Unsaved-Work Guard:** `useTeacherNavigationGuard(guardFn)` intercepts shell navigation and logout before discarding dirty edits (fixing the legacy ignored props on grading/editor pages).
   - **Origin-State Transport:** Standardized route-state helper (`TeacherOriginState`) carries `{ originRoute, tab, search, filters, grouping, layout, showDone, scrollTop }` across deep navigation and restores it deterministically on return.

### Target Shell TypeScript Interface (Foundation Slice Contract)

```ts
export interface TeacherBreadcrumbItem {
  readonly label: string;
  readonly route?: RouteName;
  readonly params?: RouteParams;
}

export interface TeacherShellHeaderConfig {
  readonly route: RouteName;
  readonly pageTitle: string;
  readonly documentTitle?: string;
  readonly dateLabel?: string;
  readonly breadcrumbs: readonly TeacherBreadcrumbItem[]; // 1..N items; shell folds >=4 items
  readonly onWorkspaceAction?: (action: string, metadata?: Record<string, unknown>) => void;
}

// Pages declare their header metadata once; the persistent shell owns rendering & Bell lifecycle.
export function useTeacherShellHeader(config: TeacherShellHeaderConfig): void;
export function useTeacherNavigationGuard(guard: (() => boolean | Promise<boolean>) | null): void;
```

---

## 3. The 4 Page Archetype Templates

Not every teacher surface serves the same purpose. Rather than forcing one rigid page layout or letting each page invent its own CSS from scratch, every page adopts **one of four purpose-built Archetypes**:

### Archetype 1 — `OperationalHubLayout` (Daily Triage & Overview)
- **Used by:** Teacher Home (`/teacher/home`).
- **Structure:** Viewport-budgeted multi-region grid fitting the first screen at default text size, with `Overview` / `Your work` local toggle on narrow/short viewports, pencil-underline `<h2>` headings (`HomeSectionHeading`), `Ink Trail` decorative separators (`pointer-events: none`, reduced-motion static fallback), and honest real-data modules with independent loading/error/retry.
- **Rules:** Zero fabricated counts or vanity KPI charts; Schedule stays an honest `Coming later` reservation until its dedicated spec.

### Archetype 2 — `WorkspaceLedgerLayout` (Catalogs, Rosters & Queues)
- **Used by:** Materials, Students, Homework List, Classes, Courses, Grading Queue.
- **Structure (top to bottom inside `<main>`):**
  1. **Optional Top Context Band:** Either a visual category selector (Materials' Direct-Click Hardcover Book Cover Flow, unboxed) or a restrained inline metric/attention strip (Students' compact Active / Total / New strip + conditional join-request alert). Never bloated KPI cards.
  2. **Navigation & Matte Editorial Sheet:** Attached **Layered Paper Stack** folder tabs (`My Content`, `Public Library`, etc.) *or* clean segmented/folder view switcher (`Students` / `My Requests`, `All` / `By Class`) joined seamlessly to a crisp matte `#FFFEFA` sheet (`1px solid var(--teacher-border)`).
  3. **Pinned Sheet Toolbar:** Single compact control row on `#FFFEFA` (`32px` desktop / `44px` touch): inline Search with SVG icon (contextual clear button only when non-empty), framed single-value selects or anchored Filter popover, optional layout switcher, and right-aligned primary Forest Sage action button. Never wrapped in a legacy glass card.
  4. **Scannable Content Pane (Independent Scroll Owner):**
     - Default representation is the **Editorial Ledger** (`MaterialListView` / `TeacherEditorialLedger`): sticky column header on `#FFFEFA`, semantic left accent stripe + tinted icon squircle, title + concise middot metadata (zero noisy internal IDs), tabular-nums counts/dates, and **calm packed outline icon actions** (zero blank placeholder holes, zero harsh solid-red fills, zero oversized text-pill rails).
     - Optional card/grid toggle only where the approved design specifies it (e.g. Students card mode).
     - Pagination uses **auto-load on scroll** (no redundant `"Load more"` / `"N loaded"` footer clutter). Extended 2-column split (like Materials `@container (min-width: 860px) and (min-height: 541px)`) is opt-in per page.
  5. **Zero-Space Floating Bulk Selection Dock:** Checkbox-free row selection (expanding sage dash + icon-to-checkmark morph) triggers a compact translucent dark-sage floating pill (`rgba(31, 47, 39, 0.92)`) with `pointer-events: none` outer wrapper so uncovered rows stay clickable and zero vertical space is reserved. Always includes an explicit `Clear` button with focus restoration.
  6. **Optional Contextual Right-Side Inspector:** Opens beside the ledger without losing roster scroll:
     - `>= 1120px`: push/split layout beside the ledger
     - `700px–1119px`: right-side slide-over overlay with scrim
     - `< 700px`: full-screen sheet
     - Always supports `Escape`, backdrop click, focus return to invoking control, and bounded data loading.
  7. **Unified State Blocks:** Warm-token compact Loading, Empty, Partial-Read Warning, and Error-with-Retry blocks inside the sheet geometry (never replacing the sheet with a giant purple spinner).

### Archetype 3 — `RecordDetailLayout` (Single-Entity Management, History & Settings)
- **Used by:** Homework Detail, Class Detail, Course Profile, Student History, Student Homework Profile, Material Profile, Teacher Profile & Settings, Teacher Result Detail (`/result/:resultId`).
- **Structure:**
  1. **Contextual Origin Return:** Compact `← Back to {Origin}` button directly above the record header inside `<main>` (restoring originating tab/search/filters/scroll via `TeacherOriginState`, with deterministic parent fallback on direct URL entry). Distinct from the floating box's hierarchical breadcrumb.
  2. **Record Masthead & Direct Lifecycle Toolbar:** Entity title/status metadata + direct primary/secondary lifecycle actions (`Edit`, `Extend deadline`, `Remind`, `Close`, `Archive`, etc.) right in view — never buried in parent modals or `window.prompt()`.
  3. **Working Body:** Clean 2-tab or 2-column matte `#FFFEFA` surface (e.g., Profile / Settings; Submissions / Overview) using inline `<details>` disclosures for secondary/archived history and an optional slide-over `<dialog>` inspector for row-level detail (such as Homework student submissions).
  4. **Access-Lost & Error Containment:** Loading, error, and permission-lost states render inside the Teacher Shell — never throwing the teacher onto a detached full-screen gradient error page.

### Archetype 4 — `FocusedStudioLayout` (Full-Bleed Authoring & Grading Desks)
- **Used by:** Reading V2 Studio, Listening V2 Studio, THCS Test Editor, Writing Test Builder, Writing Grading Desk, Book Editor.
- **Structure:** Intentionally **omits** the floating-box shell to maximize authoring/grading canvas. Uses a slim top studio bar (`← Return to {Materials|Grading}`, document title/status, save/preview/publish controls, and mandatory `UnsavedChangesGuard`) over modality-true split panes (collapsible audio/transcript rail, passage/question split, essay/rubric split).
- **Token Harmony:** Shares the Warm Alabaster/Paper canvas, quiet hairlines, Georgia editorial prose, tabular numbers, and Deep Academic Teal / Forest Sage accents.

---

## 4. Shared Teacher UI Primitive Kit (`src/components/teacher-ui/`)

Before reimagining Students, Homework, or Profile, extract and standardize these **8 shared primitives** from the working Home & Materials code (plus selective MIT `@tavrixui` patterns where noted):

| Primitive | Source / Reference | Responsibility |
|---|---|---|
| **`TeacherWorkspaceShell` + `TeacherWorkspaceHeader`** | Unify `TeacherWorkspaceHeader.tsx` (Home + Materials) + `@tavrixui/breadcrumb` folding | Persistent shell route, 3-zone top band, multi-level breadcrumb, scroll-collapse, clearance, locked Sessions, nav guard. |
| **`TeacherPageArchetypes`** | `OperationalHubLayout`, `WorkspaceLedgerLayout`, `RecordDetailLayout`, `FocusedStudioLayout` | Enforce consistent container widths, top/bottom clearance, sheet framing, studio canvas, and responsive breakpoints. |
| **`TeacherMetricStrip` + `TeacherUnderlineTabs`** | Domain-agnostic editorial metric strip & underline section tabs (`src/components/teacher-ui/`) | Compact 2–4 column summary strips and horizontal editorial section tabs with count pills across Students, Homework, Classes, Courses, and Profile. |
| **`TeacherBulkDock` + `TeacherFloatingAction`** | Domain-agnostic dark-sage bulk dock & warm-sage floating action pill (`src/components/teacher-ui/`) | Zero-space floating bulk actions (`Clear` + primary/danger buttons) and responsive primary FAB (pill on desktop, 46px circle on phone, lifts above bulk dock). |
| **`TeacherEditorialTabs`** | Materials `ContentTabs` (Layered Paper Stack) + segmented tab variant | Single-row horizontally scrollable tabs with edge fades, roving arrow keys, and seam-free sheet join. |
| **`TeacherFilterBar`** | Materials `SearchFilterBar` + `@tavrixui/filter-menu` popover pattern | Compact `32px`/`44px` search input (SVG icon, contextual clear), framed filters, removable chips, primary sage CTA. |
| **`TeacherEditorialLedger`** | Materials `MaterialListView` / `MaterialListRow` | Unified matte `#FFFEFA` grid rows, semantic accent stripe + squircle, tabular metadata, packed outline icon rail, checkbox-free selection. |
| **`TeacherSelectionDock`** | Materials `MaterialSelectionToolbar` | Translucent dark-sage floating pill (`pointer-events: none` container), selected count, actions, explicit `Clear` + focus return. |
| **`TeacherContextualInspector`** | Students / Homework inspector contract | Responsive push / overlay / full-screen `<dialog>` with `Escape`, backdrop, focus restoration, and bounded async states. |
| **`TeacherStateBlock` + `TeacherConfirmDialog`** | Materials `CollectionLoading`/`CollectionMessage` + native `<dialog>` + `toast` | Warm-token loading/empty/partial/retry blocks, native confirmation modal, and shared announcement adapter. |

---

## 5. Standard 6-Gate Overhaul Procedure (Mandatory SOP)

Every Teacher View slice (and every delegated implementor/reviewer prompt) must run through all 6 gates in order. **Skipping a gate or declaring completion with legacy residue on screen is a blocking review failure.**

### Gate 0 — Baseline & Scope Separation
- Branch cleanly from the **unified Foundation baseline** (never from a stale checkout or dirty multi-feature worktree).
- **Separate Backend/Data-Contract slices from UI/UX Reimagination slices.** If a page needs new Firebase callables, RTDB rules, or schema migrations (like Students requests), land or verify the backend contract as its own bounded slice — never bury the UI overhaul as the last 10% of a backend turn.

### Gate 1 — Tier, Archetype & Action/State Parity Map
Before editing or deleting legacy UI code, declare in the slice brief:
1. **Transformation Tier** (`Refine` / `Overhaul` / `Reimagine`) and **Archetype** (`1`–`4`).
2. **Action & State Parity Map** (1 compact table mapping every existing button, filter, tab, modal, permission rule, empty/error/partial state, and deep-link to its exact owner in the new UI).
3. **Explicit Out-of-Scope & Locked Boundaries** (test runtime untouched; `Sessions` stays locked; no speculative global search/schedule writes).

### Gate 2 — Visual Reference Lock
- For **Tier 2 (Overhaul)** and **Tier 3 (Reimagine)**, confirm an approved HTML/visual reference exists (e.g., `teacher-students-design-lab.html`, `teacher-homework-exploration.html`, `teacher-profile-exploration.html`) *before* writing production TSX/CSS.
- Do not invent a disconnected visual style or regress to pre-overhaul card/toolbar styling.

### Gate 3 — Clean Implementation on Shell & Primitives
- For **Tier 3 (Reimagine)**, replace legacy page JSX/CSS cleanly onto the assigned Archetype and `teacher-ui` primitives rather than patching CSS onto legacy DOM.
- Keep page entry files lean (`<= 350–550` lines; compose dedicated hooks/panels) and keep business/service logic in existing domain modules.
- Preserve observability tracking (`FEATURE_IDS` + `useFeatureTracking`) and mobile portability rules (`useScreenSize`, no direct `window.innerWidth` / `localStorage` / `dangerouslySetInnerHTML`).

### Gate 4 — Automated & Zero-Legacy Residue Audit
Run focused Vitest, ESLint, `npm run lint:mantine`, `npm run check:teacher-legacy` (CI-enforced via `scripts/check-teacher-legacy-residue.mjs` — register every newly migrated page in `MIGRATED_TEACHER_TARGETS`), `npm run build` (including bundle budget), and `git diff --check`, **plus** verify every item on the **Zero-Legacy Checklist**:
- [ ] Renders inside `TeacherShellRoute` / `TeacherWorkspaceShell` (no legacy `TeacherHeader` bar).
- [ ] Single editorial Georgia `<h1>` in Shell top-left (zero duplicate `<h1>`, zero banned explanatory subtitle).
- [ ] Natural compact desktop density (`zoom: 1`; zero CSS `zoom` hacks).
- [ ] Zero `@mantine/*` imports, zero `<Card variant="glass">`, zero purple spinners, zero emoji icons where SVG icons exist.
- [ ] Zero `window.confirm()`, `window.alert()`, or `window.prompt()`; all mutating outcomes emit shared `toast` announcements (`role="status"` / `role="alert"`).
- [ ] Zero blank placeholder holes in action rails; calm outline icons only.
- [ ] Zero UTF-8 mojibake (e.g., `Â·`).

### Gate 5 — Live Populated Browser Visual Sign-Off
- Confirm the **exact worktree and localhost port** (`http://localhost:<port>/login`) before inspecting.
- Sign in via `/login` with the mandated spare teacher account (and student account in a separate browser context for cross-role flows like Students requests or Homework delivery).
- Verify **populated real data** (not empty states or unauthenticated shells) across:
  - Desktop (`1440×900` and `1280×768` / `1024×768`)
  - Tablet Portrait (`768×1024`)
  - Minimal-safe Phone (`390×844`, zero horizontal overflow, `44px` touch targets)
- Exercise real interactions (tab switches, search/filter clear, row selection + floating dock `Clear`, inspector open/Escape/focus-return, deep navigation + origin restoration) and confirm visually with the user. **If browser automation is unavailable, explicitly mark Gate 5 as `PENDING` — never claim visual completion.**

### Gate 6 — Clean Scoped Diff & Checkpoint Update
- Diff contains strictly files belonging to the slice (zero unrelated Cloudflare, admin, or cross-feature spillover).
- Update [teacher-experience.md](teacher-experience.md) only after Gates 4 & 5 pass. Never commit, push, or deploy without explicit user authorization.

---

## 6. Foundation-First Execution Roadmap

To eliminate current worktree fragmentation before tackling more pages, execute in this exact order:

1. **Foundation Consolidation & Shared Shell Build (Next Slice — High Leverage):**
   - Start one clean integration worktree branched from current `origin/main` (`ee16fc54`).
   - Bring over cleanly (scoped, zero unrelated spillover):
     - Completed **Teacher Home** (`/teacher/home` + attention readers + Ink Trail assets) from root checkout.
     - Completed **Materials** (`/lobby` 832-line refactor + Layered Paper Stack + Cover Flow + 6 unified Editorial Ledger tabs) from `hocthem-wt-teacher-materials` (excluding unrelated Cloudflare/DB/book files unless separately scoped).
   - Upgrade `TeacherWorkspaceHeader` into the real persistent **`TeacherShellRoute` + `TeacherWorkspaceShell`** (multi-level folding breadcrumbs, `useTeacherShellHeader`, `useTeacherNavigationGuard`, `TeacherOriginState`) and extract the **`teacher-ui` Primitive Kit** (`Archetype` wrappers, `TeacherEditorialTabs`, `TeacherFilterBar`, `TeacherEditorialLedger`, `TeacherSelectionDock`, `TeacherContextualInspector`, `TeacherStateBlock`, `TeacherConfirmDialog`).
   - Verify **Home** and **Materials** running together on that single unified Shell (Gates 4 & 5).
2. **Tier 3 Reimagination #1 — Students & My Requests (`/teacher/students`):**
   - Port the verified server-authoritative request/inspector backend from root checkout cleanly onto the Foundation branch.
   - **Retire legacy `TeacherStudentsPage.tsx` / `TeacherStudentsPage.css` UI** and rebuild cleanly onto **Archetype 2 (`WorkspaceLedgerLayout`) + `TeacherContextualInspector`** matching `teacher-students-design-lab.html` (`T-Q125`), passing all 6 gates.
3. **Tier 3 Reimagination #2 — Homework (List + Detail):**
   - Rebuild `/teacher/homework` (Archetype 2) and `/teacher/homework/:homeworkId` (Archetype 3 + slide-over student inspector) from `teacher-homework-exploration.html`; restyle `HomeworkAssignmentFlow` without changing wizard logic.
4. **Tier 3 Reimagination #3 — Teacher Profile & Settings (`/profile`):**
   - Decouple teacher `/profile` from Student `ProfilePage`, rebuild onto Archetype 3 (2-tab Profile / Settings) from `teacher-profile-exploration.html` with staged avatar upload, Pinned Test Types, teacher-accurate alert preferences, and native account-deletion dialog.
5. **Tier 2 Overhauls (One Bounded Slice Each):**
   - Grading Queue → Classes & Class Detail → Courses & Course Profile → Student History & Result Detail → Material Profile → Studio desk token/guard alignment.
6. **Deferred Capabilities (Last, Only When Prioritized):**
   - Global Workspace Search (`T-Q40`–`T-Q45`) and Teacher-to-Student Schedule Projection (`ADR 0002`).
