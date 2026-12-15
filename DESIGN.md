# DESIGN.md

Canonical app-level design system index, visual standard, and conflict hierarchy for **LuyenTap**.

> **Current Living Hubs (post-PRD-0064 Student Workspace, post-PR `#405`–`#426`/`#447` Teacher Workspace Overhaul, post-PR `#443` Full Mantine Retirement):**
> - **Unified Foundations:** [`documentation/design/luyentap-unified-design-system.md`](documentation/design/luyentap-unified-design-system.md)
> - **Teacher Workspace:** [`documentation/teacher-view/README.md`](documentation/teacher-view/README.md) · [`documentation/teacher-view/design-system-and-principles.md`](documentation/teacher-view/design-system-and-principles.md)
> - **Student Workspace:** [`documentation/student-view/README.md`](documentation/student-view/README.md) · [`documentation/student-view/design-system-and-tokens.md`](documentation/student-view/design-system-and-tokens.md)
> - **UI Standards & Hygiene:** [`documentation/architecture/ui-design-standards.md`](documentation/architecture/ui-design-standards.md) · [`documentation/rules/codebase-hygiene.md`](documentation/rules/codebase-hygiene.md)

---

## Product Design Thesis

LuyenTap is a calm, warm, operationally sharp academic workspace for teachers and students. Teachers author, organize, schedule, assign, grade, and review study materials. Students study, manage their personal agenda, complete assigned work, review results, and track academic progress.

The design promise is **Warm Ambient Editorial Minimalism**: paper warmth, regular-weight serif headings, whisper hairlines, floating navigation chrome, and progressive disclosure. It is text-led, source-grounded, and operational — never a marketing site, social feed clone, KPI dashboard, retail storefront, or glass/gradient SaaS template.

### Scope

In scope:
- **Teacher Workspace:** Persistent `TeacherShellRoute` (`TeacherWorkspaceShell` + `TeacherWorkspaceHeader`), 4 Page Archetypes, Home, Schedule, Global Search, Materials (Lobby), Homework, Courses, Classes, Students, Grading Queue, Student History & Full Report (`/result/:resultId`), Notifications, and Profile & Settings.
- **Student Workspace:** Persistent `StudentShellRoute` (`StudentLayout` + floating desktop bar + mobile bottom dock/sheets), Home, Personal Agenda, Homework, Library & All Books, Academic Record & `ResultSlidePanel`, Courses & Classes, Profile, and Settings.
- **Authoring Studios & Assessment Runtimes:** Reading V2 Studio, Listening V2 Studio, THCS/Writing Editors, and Book Activity Runtime retain their focused studio/runtime chrome as defined by their owning architecture docs.

Out of scope:
- Admin visual identity beyond shared native warm-matte accessibility and zero-Mantine hygiene.
- Live exam/test-taking runtime layouts (governed by their owning assessment architecture docs).

---

## Audience And Jobs

| Audience | Primary jobs | UI implication |
| --- | --- | --- |
| **Teacher** | Triage daily tasks, manage schedule, search across records, author/publish materials, assign homework, grade work, review student history. | Persistent floating shell, 4 predictable page archetypes, compact warm-matte ledgers, native `<dialog>` modals, slide-over inspectors, deterministic return state. |
| **Student** | Resume study, act on urgent attention items, plan study in Agenda, complete homework, explore Library/Books, review results in `ResultSlidePanel`. | Scoped `.student-view-root` warm ivory canvas, floating top bar + mobile bottom dock, zero-overflow mobile sheets, clear native-scale outcomes. |
| **Authoring Teacher** | Build IELTS Reading V2 / Listening V2 / THCS / Writing assessments with validation, preview, and publish workflows. | Full-bleed `FocusedStudioLayout` omitting workspace nav chrome; capability-gated controls with zero fake affordances. |
| **Engineer / AI Agent** | Ship UI changes without reintroducing retired patterns or averaging conflicting docs. | Follow the Source Hierarchy below, reuse shared primitives, enforce `npm run lint` (`eslint` + `check:teacher-legacy`). |

---

## Brand Personality

| Attribute | Meaning in UI | Source anchors |
| --- | --- | --- |
| **Academic** | Layout prioritizes reading, study, grading, and structured evidence. | `documentation/student-view/design-system-and-tokens.md`; `documentation/teacher-view/README.md` |
| **Composed** | Warm paper surfaces, whisper hairlines, restrained sage accents; zero rainbow gradients or glass cards. | `documentation/design/luyentap-unified-design-system.md`; `documentation/architecture/ui-design-standards.md` |
| **Precise** | Labels, columns, native scores, and routes map directly to real product workflows. | `GLOSSARY.md`; owning surface architecture docs |
| **Scan-friendly** | Ledgers, tabs, filter bars, and timelines expose status cleanly without visual noise. | `documentation/teacher-view/materials-courses-and-classes.md`; `documentation/student-view/pages-and-journeys.md` |
| **Durable** | Shared routed shells own shared chrome; pages never fork shell navigation or dialogs. | `TeacherShellRoute.tsx`; `StudentShellRoute.tsx` |
| **Source-led** | Live code is evidence, not permission to copy residue; architecture docs define the contract. | `Implementation Sources`; `Known Drift` |

---

## Design Principles

**Self-evident interfaces:** Explanatory page subtitles, orientation paragraphs, and descriptions teaching users what a page or control is are banned in product UI. Communicate purpose through layout, hierarchy, concise labels, and familiar affordances. Keep empty, loading, and error states concise and factual.

### Global Design Rules

| Principle | Use this when... | Do not... |
| --- | --- | --- |
| **Shell ownership wins** | Changing shared teacher or student chrome. | Wrap `TeacherHeader` / `TeacherWorkspaceHeader` in page padding, fork `StudentLayout`, or create detached pages when a shared shell applies. |
| **Zero Mantine (Rule 15)** | Writing or modifying any UI file. | Import or install any `@mantine/*` package (`@mantine/*` is fully uninstalled and banned repo-wide). |
| **Native semantics first** | Building modals, popovers, disclosures, and notifications. | Use `window.alert()`, `window.confirm()`, `window.prompt()`, or one-off page banners instead of `NativeDialog`, `TeacherConfirmDialog`, `StudentOverlaySurface`, or shared `toast`. |
| **Scanning beats spectacle** | Designing lists, hubs, homework, history, or authoring tools. | Add decorative hero banners, marketing copy, shimmer cards, glass cards, or purple/indigo gradients. |
| **Actions stay near work** | Adding create, filter, assign, preview, publish, or review controls. | Move page-specific workflow controls into shared shell headers or hide state inside color alone. |
| **Mobile keeps same IA** | Adapting surfaces for tablet and phone widths. | Introduce horizontal overflow, sub-44px coarse-pointer touch targets, or unrelated mobile-only hierarchies. |
| **Capability before control** | Exposing editor, filter, or workflow controls. | Ship stub/nonfunctional controls without real persistence, validation, and runtime support. |

---

## Design Tokens

Tokens are role-tuned siblings sharing one semantic vocabulary (full table in [`documentation/design/luyentap-unified-design-system.md`](documentation/design/luyentap-unified-design-system.md)).

### Color

| Semantic Role | Student Workspace (`.student-view-root`) | Teacher Workspace (`teacher-workspace.css`) | Reading V2 & Listening V2 Studios |
| --- | --- | --- | --- |
| **Page Canvas** | `#F6F2E9` Warm Ivory | `#FAF8F3` Luminous Paper | `#F4F3EF` Warm Alabaster (+ `#181A1B` dark opt-in) |
| **Primary Surface** | `#FFFDF7` Warm White | `#FFFEFA` / `#FFFFFF` Matte Sheet | `rgba(255,255,255,0.95)` Editorial Sheet |
| **Soft Tonal Wash** | `#DCE5D5` Sage Soft | `#E7F0E4` / `#F2F7F0` Sage Wash | `rgba(15,118,110,0.085)` Accent Wash |
| **Primary Accent** | `#4C6547` Forest Sage | `#3F6A58` Sage-Eucalyptus (hover `#345849`) | `#0F766E` Deep Academic Teal |
| **Heading Ink** | `#41543B` Forest Editorial | `#384A3B` Botanical Charcoal | `#1E2522` Editorial Ink |
| **Body / Secondary** | `#333C32` / `#756F64` | `#2F3831` / `#63685E` / `#858278` | `#1E2522` / `#48524D` / `#626E68` |
| **Quiet Hairline** | `#E1DBCF` | `#E7E3D8` / `#EFECE3` | `rgba(28,36,33,0.08–0.14)` |
| **Warning / Blocker** | `#E9D3C7` / `#783E31` / `#9E3F4E` | `#F4E4D8` / `#8C4A2F` / `#9A3D34` | `#946200` / `#B83227` |

### Typography

- **Editorial Display Serif:** `Georgia, 'Iowan Old Style', 'New York', serif` (Student also pairs `'Noto Serif'`) — always **`font-weight: 400`** (regular weight) on page titles, section titles, and dialog headings.
- **Functional UI Sans:** `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', system-ui, sans-serif` — enforce **`font-variant-numeric: tabular-nums`** on scores, counts, dates, and timers.
- **Natural Compact Teacher Density:** Scoped `:root:has(.teacher-workspace-viewport) { font-size: 75%; }` on desktop fine-pointer viewports (`zoom: 1`, never CSS `zoom:`).

### Spacing, Radius, Elevation & Motion

- **Spacing & Clearance:** Owned by `src/styles/teacher-workspace.css` and `src/styles/studentWorkspace.css` / `studentWorkspaceTokens.ts` with `ResizeObserver`-measured floating-chrome clearance so floating bars never collide with content.
- **Radius:** Calm editorial rounding (`6px–12px` controls/cards, pill search triggers, crisp matte sheets).
- **Elevation & Glass Restraint:** Keep lists, tables, and forms crisp and opaque (`1px` quiet hairlines). Reserve subtle frosted glass (`backdrop-filter`) strictly for floating navigation bars and anchored popovers.
- **Motion:** Gate spatial motion inside `@media (prefers-reduced-motion: no-preference)`; keep instant state clarity under `prefers-reduced-motion: reduce`.

---

## Layout System

### Teacher Workspace (`TeacherShellRoute`)

All migrated teacher surfaces mount inside `TeacherShellRoute` (`src/routes/TeacherShellRoute.tsx`) using one of 4 archetypes from `src/components/teacher-ui/TeacherPageArchetypes.tsx`:
1. **`OperationalHubLayout`** — Daily triage (Home).
2. **`WorkspaceLedgerLayout`** — Ledgers, queues, rosters, schedule, search (Materials, Schedule, Search, Students, Homework List, Classes, Courses, Grading Queue).
3. **`RecordDetailLayout`** — Single-entity management, history, settings, full report (Homework Detail, Class Detail, Course Profile, Material Profile, Student History, Student HW Profile, Teacher Profile, Teacher `/result/:resultId`).
4. **`FocusedStudioLayout`** — Full-bleed authoring/grading desks without shared top nav (Reading V2 Studio, Listening V2 Studio, THCS Editor, Writing Builder, Writing Grading Desk).

### Student Workspace (`StudentShellRoute`)

All student workspace pages mount inside `StudentShellRoute` (`src/routes/StudentShellRoute.tsx`) and `StudentLayout.tsx`:
- **Desktop (`> 768px`):** Top floating bar (Navigation popover + cascading `Classes` flyout, Avatar, `Ctrl+K` Global Search pill, Notification Bell) over a centered single-column editorial canvas.
- **Mobile (`<= 768px`):** Compact top trigger + auto-fading temporary bottom dock and `More` / `Avatar` sheets via `StudentOverlaySurface`.

---

## Component Patterns

- **Buttons & Controls:** Native `<button>` with explicit `type`, visible `:focus-visible` `2px` ring, and `>= 44px` coarse-pointer targets. Zero emoji icons in primary navigation (use Tabler / SVG icons).
- **Navigation:** Persistent routed shells (`TeacherWorkspaceHeader` with TavrixUI middle-folding breadcrumbs; `StudentDesktopFloatingBar` + `StudentMobileChrome`).
- **Forms:** Native semantic `<input>`, `<select>`, `<textarea>`, `<label>`, inline validation, and `useTeacherNavigationGuard()` on dirty forms.
- **Modals, Drawers & Overlays:** Native `<dialog>` via `NativeDialog.tsx`, `TeacherConfirmDialog`, `TeacherContextualInspector`, `StudentOverlaySurface`, and `ResultSlidePanel`. Enforce `Escape` close, Tab focus trapping over visible controls only, focus restoration on close, and `max-height: calc(100dvh - ...)` scrollable bodies.
- **Announcements:** Shared bottom-right rectangular toast (`src/components/modern/ToastNotification.tsx`, `role="status"` for success/info/warning and `role="alert"` for failures) per [`documentation/rules/announcements.md`](documentation/rules/announcements.md).
- **Loading, Empty & Error States:** Concise, role-appropriate state blocks (`TeacherStateBlock`, student empty/retry states) that preserve cached views on transient errors and fail closed + clear rows on `PERMISSION_DENIED`.

---

## Responsive And Mobile Rules

- **Zero horizontal overflow (`0px`)** and **zero floating-box collision (`0px`)** verified across `1440×900`, `1366×768`, `1366×650`, `1024×768`, `768×1024`, `375×812`, and `320×812`.
- **Teacher breakpoints:** Desktop `>= 1000px` 3-zone top band; Tablet Landscape `861–999px` compact 3-zone; Tablet Portrait `700–860px` title drops cleanly to row 2; Phone `<= 699px` minimal-safe stacked layout.
- **Student breakpoint:** `768px` switches cleanly between floating top bar and mobile bottom dock/sheets (full rules in [`documentation/rules/student-mobile-design.md`](documentation/rules/student-mobile-design.md)).

---

## Accessibility And Interaction Standards

- **Contrast:** WCAG AA (`>= 4.5:1` body text, `>= 3:1` large text and UI boundaries) across all warm paper and sage token pairs.
- **Keyboard & Focus:** Every interactive element is keyboard-reachable with visible `:focus-visible` rings; overlays trap focus across visible elements, close on `Escape`, blur before applying `inert`, and restore focus to the opener.
- **Touch targets:** Minimum `44×44px` interactive targets on touch/coarse-pointer viewports.
- **Reduced motion:** All spatial transitions respect `prefers-reduced-motion: reduce`.

---

## Content And Tone

- Concise, direct academic copy using canonical product terms in [`GLOSSARY.md`](GLOSSARY.md).
- Zero explanatory subtitles or instructional filler explaining how to click standard UI.
- Preserve native assessment scales (IELTS Band, THCS `/10`, Book numeric score, or non-numeric `Pending review`); never merge incompatible scales into one synthetic score.

---

## Surface Guidance

### Teacher View

See [`documentation/teacher-view/README.md`](documentation/teacher-view/README.md) for the complete surface-to-code ownership table covering Home (`/teacher/home`), Schedule (`/teacher/schedule`), Global Search (`/teacher/search`), Materials (`/lobby`), Homework, Courses, Classes, Students, Grading Queue, Student History & Full Report (`/result/:resultId`), Test Results (`/teacher-test-results/:sessionCode`, `/teacher/results`), Notifications, Profile, Focused Studios, and Locked Live Delivery (`/sessions`, `/teacher-test/:sessionCode`).

### Student View

See [`documentation/student-view/README.md`](documentation/student-view/README.md) and [`documentation/student-view/pages-and-journeys.md`](documentation/student-view/pages-and-journeys.md) for Home, Personal Agenda (including read-only Teacher Schedule events from `luyentap-teacher-schedule`), Homework, Library & All Books, Academic Record & `ResultSlidePanel`, Courses & Classes, Profile, and Settings (including Zalo opt-in/opt-out).

### Authoring Studios & Book Runtime

- **Reading V2 Studio (`ReadingV2StudioShell.tsx`):** Focused workspace without shared teacher top navigation; owns Exit, Save Draft, Preview, and Publish. `Add Passage` is capability-gated to multi-passage full tests.
- **Listening V2 Studio (`ListeningV2StudioPage.tsx`):** Focused Master/Part workspace governed by [`documentation/architecture/listening-v2-architecture.md`](documentation/architecture/listening-v2-architecture.md).
- **Book Activity Runtime:** Governed by [`documentation/architecture/book-activity-runtime-and-assembly.md`](documentation/architecture/book-activity-runtime-and-assembly.md).

---

## Do And Do Not

| Do | Do not |
| --- | --- |
| Start from `DESIGN.md`, then read the owning workspace hub and architecture docs before editing UI. | Average superseded habits or standalone delivery chrome into shared workspace design. |
| Keep `TeacherShellRoute` and `StudentShellRoute` as single shared chrome owners. | Fork shell navigation, add page padding around headers, or reintroduce legacy `<TeacherHeader>` on migrated pages. |
| Use warm-matte tokens, native `<dialog>` / `popover`, Tabler/SVG icons, and shared `toast`. | Import `@mantine/*`, use CSS `zoom:`, use `variant="glass"` cards, use `window.alert/confirm/prompt`, or use emoji primary nav icons. |
| Keep focused Studio and exam runtime boundaries isolated. | Bleed workspace chrome into Studios or bleed Studio layouts into Lobby/Student Home. |
| Verify visual and geometry invariants in a real browser across desktop, tablet, and phone viewports. | Rely solely on unit tests or mockups to claim visual completion. |

---

## Implementation Sources

### Source Hierarchy

When design sources conflict, resolve in this exact order:
1. Root `DESIGN.md` — app-level index, principles, and conflict hierarchy.
2. [`documentation/design/luyentap-unified-design-system.md`](documentation/design/luyentap-unified-design-system.md) — unified token and interaction grammar.
3. Workspace hubs: [`documentation/teacher-view/README.md`](documentation/teacher-view/README.md) + its 7 domain guides (Teacher) and [`documentation/student-view/README.md`](documentation/student-view/README.md) + its 4 specs (Student).
4. Global UI and domain architecture docs under `documentation/architecture/` and `documentation/rules/`.
5. Live code — proves current state, never permission to copy legacy residue.

### Canonical Source Packet

| Area | Sources |
| --- | --- |
| **Root & rules** | [`AGENTS.md`](AGENTS.md); [`GLOSSARY.md`](GLOSSARY.md); [`documentation/architecture/ui-design-standards.md`](documentation/architecture/ui-design-standards.md); [`documentation/rules/codebase-hygiene.md`](documentation/rules/codebase-hygiene.md); [`documentation/rules/announcements.md`](documentation/rules/announcements.md); [`documentation/rules/student-mobile-design.md`](documentation/rules/student-mobile-design.md); [`documentation/rules/student-data-loading.md`](documentation/rules/student-data-loading.md); [`documentation/rules/mobile-portability.md`](documentation/rules/mobile-portability.md); [`documentation/rules/observability.md`](documentation/rules/observability.md) |
| **Teacher docs & code** | [`documentation/teacher-view/README.md`](documentation/teacher-view/README.md); [`documentation/teacher-view/design-system-and-principles.md`](documentation/teacher-view/design-system-and-principles.md); [`documentation/teacher-view/shell-navigation-search-and-notifications.md`](documentation/teacher-view/shell-navigation-search-and-notifications.md); [`documentation/teacher-view/home-schedule-and-students.md`](documentation/teacher-view/home-schedule-and-students.md); [`documentation/teacher-view/materials-courses-and-classes.md`](documentation/teacher-view/materials-courses-and-classes.md); [`documentation/teacher-view/homework-grading-and-results.md`](documentation/teacher-view/homework-grading-and-results.md); [`documentation/teacher-view/modals-dialogs-and-profile.md`](documentation/teacher-view/modals-dialogs-and-profile.md); [`documentation/teacher-view/data-visibility-and-cross-feature-contracts.md`](documentation/teacher-view/data-visibility-and-cross-feature-contracts.md); `src/routes/TeacherShellRoute.tsx`; `src/styles/teacher-workspace.css`; `src/components/teacher-ui/*`; `src/components/assignment/NativeDialog.tsx` |
| **Student docs & code** | [`documentation/student-view/README.md`](documentation/student-view/README.md); [`documentation/student-view/design-system-and-tokens.md`](documentation/student-view/design-system-and-tokens.md); [`documentation/student-view/shell-navigation-and-overlays.md`](documentation/student-view/shell-navigation-and-overlays.md); [`documentation/student-view/pages-and-journeys.md`](documentation/student-view/pages-and-journeys.md); [`documentation/student-view/data-loading-caching-and-security.md`](documentation/student-view/data-loading-caching-and-security.md); `src/components/layout/StudentLayout.tsx`; `src/styles/studentWorkspace.css`; `src/styles/studentWorkspaceTokens.ts` |
| **Assessment & Books** | [`documentation/architecture/ielts-reading-v2-listening-unification.md`](documentation/architecture/ielts-reading-v2-listening-unification.md); [`documentation/architecture/reading-v2-runtime-integrations.md`](documentation/architecture/reading-v2-runtime-integrations.md); [`documentation/architecture/listening-v2-architecture.md`](documentation/architecture/listening-v2-architecture.md); [`documentation/architecture/book-activity-runtime-and-assembly.md`](documentation/architecture/book-activity-runtime-and-assembly.md); [`documentation/rules/mobile-ielts-listening-runtime-diagnostics.md`](documentation/rules/mobile-ielts-listening-runtime-diagnostics.md) |

---

## Known Drift

All `@mantine/*` packages and Mantine `AppShell` usages across Teacher, Student, Admin, and live-session pages were permanently retired and uninstalled in PR `#443`. Remaining scoped visual divergence:

| Surface | Design says | Code does now | Status |
| --- | --- | --- | --- |
| **Locked Live Delivery routes** (`/sessions`, `/teacher-test/:sessionCode`, `/student-wait/:gameSessionId`, `/student-test/:sessionCode`) | Standalone delivery chrome is explicitly isolated from shared workspace shells. | Retains dedicated live-session UI outside `TeacherShellRoute` / `StudentShellRoute`. | intentionally isolated (not workspace baseline) |
| **Legacy Image-Mode Listening Builder** (`ListeningTestBuilder.tsx`) | Listening V2 Studio is the active Listening authoring north star; Image-Mode Listening is a preserved legacy authoring boundary. | Uses native shell without Mantine while retaining legacy step wizard layout. | preserved legacy boundary (not approved baseline for new features) |

---

## Verification Contract

Run these automated gates before claiming design-system compliance:

```powershell
npm.cmd run check:doc-links
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
```

For user-facing UI slices, also verify live rendered pages in a real browser across desktop (`1440×900`, `1366×768`, `1366×650`), tablet (`1024×768`, `768×1024`), and phone (`375×812`, `320×812`) viewports for zero horizontal overflow, zero floating-box collision, and zero console/page errors.

---

## Update Rules

- Update `DESIGN.md` and the owning workspace hub atomically whenever a shared shell, token, archetype, or global rule changes.
- Record verified contradictions in `Known Drift`; remove drift entries only after live code and automated checks prove the drift is gone.
- Never promote historical screenshots, retired patterns, or unapproved local experiments into root design authority.
