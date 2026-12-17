# DESIGN.md

Unlintable visual taste, design tokens, and copy standards for LuyenTap. Code (`src/styles/`, `src/components/teacher-ui/`, `src/components/student/`) owns component structure; `check:teacher-legacy` and `repo-policy-guardrails.test.mjs` enforce the No-Mantine, No-glass, and input-mode bans.

## Product Aesthetic & Copy Taste

- **Calm academic precision:** Text-led, scan-friendly, restrained surfaces for sustained teaching and study. Never build marketing heroes, decorative KPI cards, shimmer effects, hover-lift spectacle, or toy-app styling.
- **Self-evident UI (no orientation prose):** Explanatory page subtitles, helper paragraphs, or descriptions teaching users what a page or control is are banned. Communicate purpose through layout hierarchy, concise data labels, and standard affordances. Empty/error/unavailable states report actual state, not UI tutorials.
- **Honest outcome announcements:** Use `toast` from `src/components/modern/ToastNotification.tsx` (`role="status"` polite for success/info/warning; `role="alert"` assertive for failures; bottom-right rectangular card, `<= 8px` radius, close button labeled `Dismiss announcement`). Message wording must match real storage/permission outcomes—never say "deleted" when archiving, hiding, soft-removing, or removing a reference, and never leave state-changing actions silent.
- **No stub controls:** Hide or gate unsupported capabilities (`agendaAvailable`, `remindersEnabled`, etc.) instead of rendering nonfunctional buttons.
- **Never color-only status:** Always pair status color fills with explicit text labels or icons.
- **Settings-once & clean happy paths:** Configure reusable credentials once in Settings (never per-action), hide raw intermediate pipeline dumps on the happy path, and show inline visual mockups/comparisons (not text-only pixel math) when proposing spatial/layout options.
- **Honest dark-launch copy, recovery & placeholders:** Reflect live enforcement flags in admin mutation dialogs/toasts (never claim access is disabled when enforcement is `false`), flag failed post-mutation refreshes as stale with Retry, surface plain-English recovery briefings (never raw parser/Worker errors) while disabling target controls during busy pipelines, and prefix cross-branch temporary UI with `Placeholder*` + `TODO(#issue)`.

## Student Workspace (`.student-view-root`)

**Style:** Warm Ambient Editorial Minimalism. Canonical token module: `src/styles/studentWorkspaceTokens.ts` (scoped strictly to `.student-view-root`, never `:root`, Teacher, Admin, or exam/book runtimes).

| Token | Value | Use |
|---|---|---|
| `paper` | `#F6F2E9` | Page canvas |
| `surface` | `#FFFDF7` | Primary content cards/panels |
| `sage` | `#DCE5D5` | Quiet tinted surfaces & graded status |
| `accent` / `accentInkOnAccent` | `#4C6547` / `#FFFDF7` | Active controls, primary CTAs |
| `ink` / `inkHeading` | `#333C32` / `#3F523A` | Primary body & `Noto Serif` / `Inter` headings |
| `inkSecondary` / `inkSecondaryOnPaper` | `#756F64` / `#656056` | Secondary copy (`#656056` required directly on `paper`/`sage` for WCAG AA >= 4.5:1) |
| `borderQuiet` / `borderControl` | `#E1DBCF` / `#858074` | Dividers & >= 3:1 control borders |
| `errorSurface` / `errorInk` | `#E9D3C7` / `#6E3524` | Urgent & error states |

- **Breakpoint:** `< 768px` phone (`isStudentMobileViewport`) vs `>= 768px` desktop (`StudentLayout` floating top bar + mobile bottom dock + sheets). Never reintroduce the retired 3-column right rail or `#4d44e3` / `#f8f9fa` palette.
- **Native scales:** Keep IELTS band, THCS `/10`, and Book numeric scores visually distinct; never merge into a universal average.

## Teacher Workspace (`TeacherShellRoute`)

**Style:** Warm-Matte Operational Workspace (`src/styles/teacher-workspace.css`, `src/components/teacher-ui/`).

- **Palette, typography & density:** Luminous warm canvas `#FAF8F3`, matte sheets `#FFFEFA`, Forest Sage `#3F6A58`, regular-weight (`font-weight: 400`) Botanical Charcoal Georgia headings `#384A3B`, `tabular-nums` sans, and natural `75%` desktop density (`zoom: 1`, zero CSS `zoom:`). Prefer domain-true tactile metaphors (calendars, fanning decks, hairline ledgers, pocket folders) over uniform card-and-pill grids.
- **Breadcrumbs:** Each primary menu page is its own breadcrumb root.
- **4 Page Archetypes (`TeacherPageArchetypes.tsx`):** `OperationalHubLayout` (Home), `WorkspaceLedgerLayout` (Catalogs/Rosters/Queues/Schedule/Search), `RecordDetailLayout` (Entity Details/History/Profile/Full Report), `FocusedStudioLayout` (Full-bleed Reading V2, Listening V2, THCS, Writing studios).
- **Dialogs & chrome:** Use `NativeDialog` (`<dialog>`) and opaque matte sheets—zero glass cards (`variant="glass"`, restrict frosted blur strictly to floating chrome), zero CSS `zoom:`, zero emoji navigation icons (use Tabler Icons). Locked Live Delivery routes (`/sessions`, `/teacher-test/:sessionCode`) stay outside the overhaul shell; post-session result routes (`/teacher-test-results/:sessionCode`, `/teacher/results`) belong inside it.
- **Reading V2 Studio:** Authoring accent `#0F766E` stays scoped strictly to Reading V2 authoring surfaces.

## Admin Workspace (`AdminShellRoute`)

**Style:** Warm-Matte Operational Workspace (`src/styles/admin-workspace.css`, `src/components/admin/shell/`, `src/config/adminCapabilityRegistry.ts`), sharing the Teacher Warm-Matte tokens and `check:teacher-legacy` guardrails.

- **8 explicit `super_admin` workspaces:** `Overview`, `People`, `Academics`, `Materials`, `Sessions`, `Health`, `Backups`, and `Settings` (every route explicitly registered in `routeSecurity.ts`, `featureRegistry.ts`, and `adminCapabilityRegistry.ts`—never `/admin/*` wildcards).
- **Row actions, bulk docks & inspector:** Use native `<dialog>` slide-over inspectors (`AdminContextualInspector`), inline row quick actions paired with viewport-aware `...` menus (`AdminRowActionMenu`), and `TeacherBulkDock` for multi-select operations.

## Responsive & Overlay Craft

- **Zero geometry defects:** `0px` horizontal overflow and `0px` floating-box collision across `1440×900`, `1366×768`, `1366×650`, `1024×768`, `768×1024`, `375×812`, and `320×812`.
- **Touch targets & input mode:** Every interactive control meets `>= 44×44px` on both axes (`min-block-size` and `min-inline-size`) on mobile/touch viewports. Never use spoofable `@media (hover: ...)` or `(pointer: ...)` CSS queries (`repo-policy-guardrails.test.mjs` bans them); use `@media (max-width: ...)` and `:where(:root[data-input-mode='touch'])` driven by `useDocumentInputMode`.
- **Overlays & popovers:** Anchor desktop popovers to trigger `getBoundingClientRect()` with `max-height: calc(100dvh - ...)` scrollable body; filter CSS-hidden elements out of Tab/Shift+Tab traps; bind global `Escape` with focus return to trigger; blur focus before applying `inert`; close parent overlays before opening sibling panels.
- **Dialog, container & pointer traps:** Preserve `margin: auto` on native `<dialog>` against global resets and use `NativeDialog`'s pinned `footer`; sync JS container breakpoints via `ResizeObserver` against `@container` CSS; never unconditionally `preventDefault()` vertical `wheel` events at slide boundaries; use `data-locked` instead of `aria-disabled` when a locked control intentionally triggers a status toast.
- **No nested cards:** Prefer tonal grouping, rows, and quiet separators over nested bordered card stacks.
