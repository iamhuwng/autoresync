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

**Authority:** This playbook is the operational standard for all Teacher Workspace architecture, archetypes, shared primitives, and verification gates. It pairs with [LuyenTap Unified Product Design System](luyentap-unified-design-system.md), [Teacher View Hub](../teacher-view/README.md), and [DESIGN.md](../../DESIGN.md).

**Background & Current State (reconciled 2026-12-16):** The initial overhaul wave (PRs `#405`–`#426`, `#443`, `#447`) shipped the unified persistent `TeacherShellRoute`, all 4 Page Archetypes, the Warm-Matte UI Kit & `NativeDialog`, Teacher Schedule, Global Workspace Search, full `@mantine/*` retirement, and the `check:teacher-legacy` guardrail. Every future Teacher View change **must** preserve these contracts and follow the 6-gate SOP below.

---

## 1. Transformation Tiers (Stop Calling Everything a "Redesign")

Every teacher surface is assigned one explicit tier before work begins. The tier dictates whether legacy JSX/CSS is preserved, restructured, or retired outright.

| Tier | Meaning | Rule for Legacy View JSX/CSS |
|---|---|---|
| **Tier 1 — Refine** | IA, layout, and user journey already work well. | Preserve composition; plug into the unified Shell, tokens, and shared primitives. |
| **Tier 2 — Overhaul** | Core domain workflow is sound, but chrome, hierarchy, density, or direct lifecycle controls are poor. | Keep existing data/service owners; rebuild the page layout onto its assigned Archetype and shared primitives. |
| **Tier 3 — Reimagine** | Current interaction journey is fundamentally broken. Patching legacy markup is forbidden. | **Retire old page JSX/CSS completely** and build fresh onto its assigned Archetype + approved visual reference, preserving 100% of required capabilities via a mandatory **Action & State Parity Map** (Gate 1). |

### Complete Teacher Surface Map (All Live Routes)

| Surface | Route(s) | Tier | Archetype | Current Status (2026-12-16) |
|---|---|---|---|---|
| **Teacher Home** | `/teacher/home` | Tier 2 — Overhaul | **1. Operational Hub** | Live on `TeacherShellRoute`. |
| **Teacher Schedule** | `/teacher/schedule` | Tier 2 — Overhaul | **2. Workspace Ledger** | Live on `TeacherShellRoute` (`luyentap-teacher-schedule` Worker, `#426`). |
| **Global Workspace Search** | `/teacher/search` | Tier 2 — Overhaul | **2. Workspace Ledger** | Live on `TeacherShellRoute` (`TeacherGlobalSearch` + `TeacherQuickFinder`, `#425`). |
| **Materials (Lobby)** | `/lobby`, `/teacher-lobby/:sessionCode` | Tier 1 — Refine | **2. Workspace Ledger** | Live on `TeacherShellRoute` with unified tabs, Cover Flow, and `NativeDialog` flows. |
| **Students & My Requests** | `/teacher/students` | **Tier 3 — Reimagine** | **2. Workspace Ledger + Inspector** | Live on `TeacherShellRoute` with `teacher_student_done` isolation. |
| **Homework List & Detail** | `/teacher/homework`, `/teacher/homework/:homeworkId` | **Tier 3 — Reimagine** | **2. Ledger** / **3. Record Detail + Inspector** | Live on `TeacherShellRoute` with slide-over inspector and `NativeDialog` modals. |
| **Teacher Profile & Settings** | `/profile` (teacher role) | **Tier 3 — Reimagine** | **3. Record Detail** | Live on `TeacherWorkspaceShell` (`TeacherProfileView`). |
| **Classes & Class Detail** | `/teacher/classes`, `/teacher/classes/:classId` | Tier 2 — Overhaul | **2. Ledger** / **3. Record Detail** | Live on `TeacherShellRoute`. |
| **Courses & Course Profile** | `/teacher/courses`, `/teacher/courses/:courseId` | Tier 2 — Overhaul | **2. Ledger** / **3. Record Detail** | Live on `TeacherShellRoute` with Option 2 Material Inspector. |
| **Grading Queue** | `/teacher/grading` | Tier 2 — Overhaul | **2. Workspace Ledger** | Live on `TeacherShellRoute`; THCS grading stays decoupled from locked Live Sessions. |
| **Student History, HW Profile & Full Report** | `/teacher/student/:studentId/history`, `/teacher/homework/student/:studentId`, `/result/:resultId` | Tier 2 — Overhaul | **3. Record Detail** | Live on `TeacherShellRoute` / `TeacherWorkspaceShell` with `TeacherOriginState` restoration. |
| **Material Profile** | `/material/:materialId` | Tier 2 — Overhaul | **3. Record Detail** | Live on `TeacherShellRoute`. |
| **Reading V2 & Listening V2 Studios** | `/teacher/reading-v2/*`, `/teacher/listening-v2/*` | Tier 1 — Refine (North Stars) | **4. Focused Studio Desk** | Existing visual north stars; preserve studio chrome and explicit return contract. |
| **THCS / Writing / Book Editors & Writing Grading Desk** | `/teacher/thcs-test/*`, `/teacher/writing-test/*`, `/teacher/writing-grading/*`, `/teacher/materials/books/:bookId` | Tier 2 — Overhaul | **4. Focused Studio Desk** | Full-bleed split-desk ergonomics with zero Mantine (`#443`) and `UnsavedChangesGuard`. |
| **Live Delivery (Locked)** | `/sessions`, `/teacher-test/:sessionCode`, `/teacher-test-results/:sessionCode`, `/teacher/results` | **Locked (Excluded)** | N/A | Visible `Sessions · Locked` entry in nav popover; excluded from workspace shell. |
| **Test-Taking Runtime** | Student exam/practice runtime | **Out of Scope** | N/A | Never modified by Teacher View changes. |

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
   - **Center Zone:** Translucent global Search pill (`TeacherGlobalSearch` / `TeacherQuickFinder`, `Ctrl/Cmd+K`) + optional short contextual line (e.g., Home date).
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
- For **Tier 2 (Overhaul)** and **Tier 3 (Reimagine)**, verify against [`DESIGN.md`](../../DESIGN.md), [LuyenTap Unified Product Design System](luyentap-unified-design-system.md), and [Teacher View Hub](../teacher-view/README.md) *before* writing production TSX/CSS.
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

### Gate 6 — Clean Scoped Diff & Hub Reconciliation
- Diff contains strictly files belonging to the slice (zero unrelated Cloudflare, admin, or cross-feature spillover).
- Update [Teacher View Hub](../teacher-view/README.md) and [`DESIGN.md`](../../DESIGN.md) when surface ownership, routes, or shared shell invariants change. Never commit, push, or deploy without explicit user authorization.

---

## 6. Post-Overhaul Maintenance Rules

All slices in the initial overhaul wave (Foundation Shell + Home + Materials + Students + Homework + Profile + Classes + Courses + Grading + Student History + Full Report + Global Search + Teacher Schedule + Mantine Full Retirement) are merged on `main`. Future Teacher Workspace work must:

1. Mount new workspace pages inside `TeacherShellRoute` using the assigned Page Archetype (`OperationalHubLayout`, `WorkspaceLedgerLayout`, `RecordDetailLayout`, or `FocusedStudioLayout`).
2. Reuse `src/components/teacher-ui/*` and `src/components/assignment/NativeDialog.tsx`; register every new or touched teacher target in `MIGRATED_TEACHER_TARGETS` (`scripts/check-teacher-legacy-residue.mjs`).
3. Keep `Sessions` and live-delivery routes isolated unless explicitly authorized to redesign them.
4. Keep `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and live browser checks green before handoff.
