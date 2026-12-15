# Teacher View Design System & Principles

Canonical, intent-driven design authority for the **LuyenTap Teacher Workspace**, written for future AI agents. This document captures *why* the Teacher View looks and behaves the way it does, the user's taste boundaries, and how to self-correct before shipping UI changes.

**Authority Hierarchy (resolve conflicts in this order):**
1. [`DESIGN.md`](../../DESIGN.md) — app-level index, global rules, and conflict hierarchy.
2. [`documentation/design/luyentap-unified-design-system.md`](../design/luyentap-unified-design-system.md) — cross-role token & interaction grammar.
3. This document & [`documentation/teacher-view/README.md`](./README.md) — Teacher aesthetic intent, 4 Page Archetypes, Transformation Tiers, and 6-Gate SOP.
4. Live code on `origin/main` (`src/styles/teacher-workspace.css`, `src/components/teacher-ui/*`) — proves current state, never permission to copy legacy residue.

**Scope Boundary:** Governs all Teacher Workspace pages (`TeacherShellRoute`), Teacher Profile/Result/Material views, and token harmony with Focused Studios. Does **not** govern Student Workspace (`.student-view-root`), live student exam runtimes, Admin panels, or locked Live Delivery sessions (`/sessions`, `/teacher-test/:sessionCode`).

---

## 1. Aesthetic Synthesis: One Product, Role-Tuned Ergonomics

The Teacher View is **not** an isolated redesign and **not** a mechanical copy of Student View. It synthesizes three approved product anchors into **Brighter Warm Sage-Eucalyptus Editorial Minimalism**:

- **From Student View:** Warm paper canvas, floating navigation chrome, regular-weight serif display headings, whisper hairlines, and progressive disclosure.
- **From Listening V2 & Reading V2 Studios (North Stars):** Crisp matte editorial sheets, calm academic contrast, modality-true split workspaces, and zero decorative clutter.
- **Tuned for Teachers:** Slightly brighter luminous paper (`#FAF8F3`) and crisper matte work sheets (`#FFFEFA`) with higher natural desktop information density for repeated daily authoring, triage, scheduling, and grading.

### Semantic Token Intent (`src/styles/teacher-workspace.css`)

| Semantic Role | Teacher Value | Intent (Do Not Deviate) |
|---|---|---|
| **Canvas** | `#FAF8F3` + subtle sage/sand radial washes | Warm, airy paper backdrop — never cold sterile white or dark SaaS gray. |
| **Work Sheet** | `#FFFEFA` / `#FFFFFF` + `1px` `#E7E3D8` border | Crisp, **opaque** matte surface for ledgers, forms, and calendars. |
| **Primary Accent** | `#3F6A58` Sage-Eucalyptus (`#E7F0E4` soft wash) | Calm operational authority for primary actions and active states. |
| **Display Serif** | `Georgia, 'Iowan Old Style', 'New York', serif` | Always **`font-weight: 400`** (regular) in `#384A3B` Botanical Charcoal — airy, never bold. |
| **Functional Sans** | System SF Pro / Inter (`tabular-nums` required) | Crisp scannable UI copy (`#2F3831` ink, `#63685E` muted); aligned counts, scores, and dates. |
| **Status Signals** | Warm amber `#8C4A2F` (`#F4E4D8`), Muted red `#9A3D34` (`#F5E2DF`) | Always paired with concise text or icon — never color-only or neon/solid-red blocks. |

### Container-Responsive Density Intent (`src/styles/teacher-workspace.css`)
- **Single density owner:** Desktop fine-pointer viewports (`min-width: 768px` & `pointer: fine`) apply a scoped `:root:has(.teacher-workspace-viewport) { font-size: 75%; }` baseline (`zoom: 1`) so typography and controls sit naturally compact while browser zoom and user font preferences keep working.
- **3 container tiers (`@container teacher-workspace`):** Instead of brittle viewport hacks, the shell steps spacing, clearance, and editorial scale smoothly across **Compact** (narrow/short windows), **Standard** (laptop/tablet landscape & tall portrait), and **Spacious** (large desktop `>= 1280×850`). Fixed-pixel widgets (shelves, ledger rows, icon rails) must align with this compact scale rather than fighting it.

---

## 2. The 6 Teacher Craft Rules

Alongside the 6 Universal Product & UX Principles in [`README.md`](./README.md), every Teacher Workspace surface enforces these craft rules:

1. **Shared DNA, Role-Appropriate Ergonomics:** Teacher and Student views must feel unmistakably like one product, but teachers perform dense, repetitive operational work. Never slow down frequent teacher workflows in pursuit of empty-space minimalism.
2. **Self-Evident Interfaces (Zero Instructional Filler):** Explanatory page subtitles, orientation paragraphs, and copy teaching users how to click standard controls are **banned**. Communicate purpose through layout, hierarchy, concise canonical labels (`GLOSSARY.md`), and unmistakable affordances.
3. **100% Capability Honesty & Progressive Disclosure:** Never drop or hide real teacher features to make a page look cleaner, and never ship stub controls without real persistence and runtime support. Tame complexity with inline `<details>`, anchored `popover="auto"`, native `<dialog>` modals, and right-side slide-over inspectors (`TeacherContextualInspector`).
4. **Preserve Meaningful Visual Distinctions:** Unifying the design system does **not** mean flattening every surface into monotone sage boxes. Preserve category recognition and successful domain identities: Materials' hardcover book cover flow, raised attached folder tabs, semantic left accent stripes with matching icons, and book cover hover previews (`F12`).
5. **Natural Compact Density & Glass Restraint:** Achieve compact desktop/tablet ergonomics naturally through scoped root/container tokens (`zoom: 1`), never CSS `zoom:` hacks. Keep data tables, ledgers, and forms opaque matte; restrict frosted glass (`backdrop-filter`) strictly to genuinely floating chrome (floating control box, anchored popovers, floating toolbars).
6. **Zero Legacy Residue & Native Semantics First:** Use semantic HTML (`<dialog>`, `<details>`, `popover="auto"`, `<button type="button">`), Tabler/SVG icons, and shared `toast` announcements (`role="status"` / `role="alert"`). Legacy chrome, Mantine, and browser blocking dialogs are permanently prohibited.

---

## 3. Taste Guardrails & Anti-Slop Standard

Derived directly from user critiques across the Teacher View overhaul and PR `#447` (`F01`–`F23`):

- **Reject "AI-Slop" Box-and-Pill Soup:** Do not default to uniform grids of flat white cards stuffed with rounded status pills and 1-item previews. Present operational data through **real-life, domain-true tactile metaphors**: interactive month/week calendars, fanning schedule decks, ruled hairline ledgers, self-folding decision inboxes, and sliding pocket folders (`F23` Tactile Desk).
- **Use Real Density:** At desktop `75%` natural density, a module should surface **4–6 actionable items** immediately instead of wasting space on a 1-item placeholder card.
- **Adapt UI Libraries Functionally, Never as Props:** Consult `@tavrixui` ([`documentation/architecture/tavrixui.md`](../architecture/tavrixui.md)) and creative UI patterns, and repurpose components for real teacher jobs — **only** when they operate as live functional UI (middle-folding breadcrumbs, facet filter menus `F03`, class settings overhaul `F22`, interactive folders/decks, isometric layer switcher), never as decorative ornament sitting next to text.
- **Every Modal & Sub-Surface Gets Full Craft:** Never ship an unstyled secondary modal (`F14` THCS creation modal) or leave a sibling surface un-synced (`F20` Writing Grading desk). Secondary dialogs and studios must match the exact Warm-Matte typography, spacing, and token scale of primary pages.
- **Tighten Chrome Ruthlessly:** Prefer auto-load on scroll over `"Load 10 more"` buttons (`F05`); collapse secondary footer actions into same-line icon buttons with tooltips (`F06`); place view toggles (`All | Unread`) inline next to panel titles (`F07`); drop noisy metadata like `GMT+7` badges (`F08`), redundant `"Notification history"` account links (`F09`), or repetitive `"Student"` tab qualifiers (`F19`).

---

## 4. Why Rejected Patterns Failed (Do Not Reintroduce)

| Rejected Pattern | Why It Failed in Practice | Required Replacement |
|---|---|---|
| **CSS `zoom: .75` / `transform: scale()`** | Broke SVG/DOM bounding-box measurements (folder tab colored fills stopped short of their outlines), broke browser zoom & user font preferences, and caused coordinate mismatches in popovers. | Natural density: scoped `:root:has(.teacher-workspace-viewport) { font-size: 75%; }` on `(min-width: 768px) and (pointer: fine)` + `@container teacher-workspace` Spacious/Standard/Compact tokens (`zoom: 1`). |
| **`<Card variant="glass">` on data** | Reduced text legibility on tables, ledgers, and forms and clashed with Warm-Matte paper hierarchy. | Crisp opaque `#FFFEFA` matte sheets with `1px solid var(--teacher-border)`; glass only on floating chrome. |
| **Explanatory subtitles & helper paragraphs** | Added vertical bloat, pushed real work below the fold, and insulted repeat daily users. | Self-evident layout + single editorial Georgia `<h1>` + concise factual empty/error states. |
| **`@mantine/*` imports / `AppShell`** | Permanently retired & uninstalled repo-wide (Rule 15); caused bundle bloat and visual drift. | Native HTML + `src/components/teacher-ui/*` + `src/components/assignment/NativeDialog.tsx`. |
| **`window.alert/confirm/prompt`** | Blocked browser threads, broke keyboard/focus management, and clashed with Warm-Matte UI (`F15`). | `TeacherConfirmDialog` / `NativeDialog` + shared bottom-right `toast`. |
| **Raw DB enums / Firebase IDs in UI** | Leaked internal implementation details (`past_due`, `pending_approval`) into breadcrumbs, rows, and labels. | Resolved human-readable names and `GLOSSARY.md` terms. |
| **Blank holes in icon action rails** | Left uneven gaps in ledger rows when an action didn't apply; solid-red buttons screamed visually. | Packed calm outline SVG icon rails (only render applicable actions); quiet semantic hover tints. |
| **Fixed `block-size: 100cqh` on mobile layouts** | Compressed header grid rows on `375×812`, causing controls to collide with the centered `<h1>` (`F23` QA). | `min-block-size: 100cqh` (or `100%`) so mobile stacks cleanly with `0px` collision. |

---

## 5. Overlay Grammar, Transformation Tiers & 6-Gate Execution Discipline

### Overlay & Progressive Disclosure Grammar
Choose the lightest native overlay that fits the teacher's task — never default every interaction to a full modal:
- **Inline `<details>`:** Secondary history (`Closed & archived`), nested options, or quiet metadata.
- **Anchored `popover="auto"`:** Navigation menu, Notifications, Account menu, Breadcrumb overflow (`···`), Filter menus (`@tavrixui/filter-menu`), and inline search results.
- **Centered `<dialog>` (`NativeDialog` / `TeacherConfirmDialog`):** Focused edits (`Edit profile`, `Schedule event`, Settings modals `F10`) and consequential confirmations.
- **Right-Side Slide-Over (`TeacherContextualInspector`):** Contextual record inspection without losing roster scroll (`>= 1120px` split/push, `700–1119px` slide-over scrim, `< 700px` full-screen sheet).

### Transformation Tiers (Stop Calling Everything a "Redesign")
Before modifying any existing surface, classify the scope explicitly:
- **Tier 1 — Refine:** IA and journey already work (e.g., Materials, V2 Studios); preserve composition and polish tokens/primitives.
- **Tier 2 — Overhaul:** Workflow is sound, chrome/hierarchy is weak; rebuild layout onto the assigned Page Archetype while keeping domain data owners.
- **Tier 3 — Reimagine:** Journey is fundamentally broken; retire legacy JSX/CSS cleanly onto the Archetype rather than patching CSS over broken DOM, preserving 100% of capabilities via a pre-code **Action & State Parity Map** (actions, filters, dialogs, loading, empty, error, partial-data, permission, keyboard, focus, recovery, cancellation).

### 6-Gate Maintenance Standard
1. **Gate 0 — Baseline & Ownership Lock:** Verify live `origin/main` behavior, callers, and data boundaries before editing.
2. **Gate 1 — Action & State Parity + Archetype Lock:** Lock the Page Archetype, capability map, and UX intent before coding.
3. **Gate 2 — Shared Primitives & Tokens First:** Mount inside `TeacherShellRoute`, reuse `src/components/teacher-ui/*` + `NativeDialog`, and register every new/touched Teacher file in `MIGRATED_TEACHER_TARGETS` in `scripts/check-teacher-legacy-residue.mjs`.
4. **Gate 3 — Adversarial Unit & Contract Tests:** Cover auth/permission loss, timezone (`Asia/Ho_Chi_Minh`), focus/Escape, and origin-state return.
5. **Gate 4 — Automated Guardrails:** Pass `npm.cmd run check:teacher-legacy`, `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run check:doc-links`, and `npm.cmd run build` (including bundle budget).
6. **Gate 5 — Live Populated Browser Proof:** Verify populated real data in a real browser across desktop (`1440×900`, `1366×768`), tablet (`1024×768`, `768×1024`), and phone (`375×812`, `320×812`) with `0` page errors, `0px` horizontal overflow, and `0px` floating-box collision.

### Viewport Priorities, Accessibility & Motion
- **Device Priority:** **Desktop (`>= 1000px`)** and **Tablet (`700–999px`)** are first-class; **Phone (`<= 699px`)** is minimal-safe (zero breakage, zero horizontal overflow, clean vertical stack).
- **Touch & Focus:** `>= 44×44px` hit targets on coarse pointers / `< 700px`; visible `2px` `:focus-visible` rings; `Escape` closes every popover/dialog/inspector and restores focus to the trigger.
- **Contrast & Motion:** WCAG 2.1 AA (`>= 4.5:1` body, `>= 3:1` UI borders); gate spatial transitions inside `@media (prefers-reduced-motion: no-preference)`.

---

## 6. Agent Self-Correction Checklist (Run Before Claiming Done)

1. **Shell & Archetype:** Does the page mount inside `TeacherShellRoute` using its assigned Archetype (`OperationalHubLayout`, `WorkspaceLedgerLayout`, `RecordDetailLayout`, or `FocusedStudioLayout`) with zero legacy `<TeacherHeader>`?
2. **Anti-Slop Taste Check:** If you designed a hub, panel, or widget, did you reach for generic cards-and-pills, or does it use a genuine domain-appropriate visual structure with real desktop density?
3. **Chrome & Copy Hygiene:** Are there any explanatory subtitles, `"Load more"` buttons where scroll auto-load fits, `GMT+7` noise, emoji icons, raw IDs/enums, or blank action-rail holes?
4. **Automated Guardrails:** Do `npm.cmd run check:teacher-legacy`, `npm.cmd run lint`, `npm.cmd run typecheck`, `npm.cmd run check:doc-links`, and `npm.cmd run build` all pass?
5. **Live Populated Browser Proof:** Verified populated flows across desktop, tablet, and phone with `0` page errors, `0px` overflow, and `0px` floating-box collision? If browser QA could not run, mark it `PENDING` — never claim visual sign-off from unit tests alone.
