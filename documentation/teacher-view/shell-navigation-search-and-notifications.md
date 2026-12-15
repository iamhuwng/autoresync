# Teacher View: Shell, Navigation, Global Search & Notifications

Canonical intent-driven specification for the **LuyenTap Teacher Workspace** persistent chrome, page archetypes, global search, and notification/announcement system (including PR `#447` findings sweep `F01`–`F23`).

> **Scope boundary:** Governs all migrated Teacher Workspace surfaces inside `TeacherShellRoute` plus cross-role teacher views (`/profile`, `/result/:resultId`, `/material/:materialId`). Excludes Student View, Admin panels, live exam runtimes, and **Locked Live Delivery** sessions (`/sessions`, `/teacher-test/:sessionCode`).

---

## 1. Persistent Teacher Shell & Header

### Persistent Frame & Zero-Remount Contract
- **Intent:** Teachers switch rapidly between Home, Materials, Schedule, Homework, Grading, Classes, Courses, and Students without losing header state, search cache, or live notification subscriptions.
- **Top-Edge Shell Boundary:** The shared workspace header (`TeacherWorkspaceHeader` inside `TeacherShellRoute`) owns top chrome and stays attached to the top edge of the viewport; page padding, max-width, library tabs, and content spacing live strictly inside `main`, never wrapped around the header.
- **How It Stays Mounted:** `TeacherShellRoute` (`src/routes/TeacherShellRoute.tsx`) keeps `<Outlet />` at a constant tree depth and renders `<TeacherHeader presentation="workspace" />` (`TeacherWorkspaceHeader.tsx`) once above it. Pages register metadata via `useTeacherShellHeader()` and unsaved-work guards via `useTeacherNavigationGuard()`.
- **Standalone / Cross-Role Fallback:** `TeacherWorkspaceShell` (`src/components/teacher-ui/TeacherWorkspaceShell.tsx`) registers with the persistent shell when inside `TeacherShellRoute`, and renders the identical viewport + header locally when mounted outside it (e.g., `/profile`, `/result/:resultId`, or unit tests).
- **Post-Overhaul Maintenance Rule:** Every new or touched Teacher Workspace surface MUST mount inside `TeacherShellRoute` with its assigned Page Archetype, reuse `src/components/teacher-ui/*` + `NativeDialog.tsx`, keep locked Live Delivery routes isolated, and register in `MIGRATED_TEACHER_TARGETS` in `scripts/check-teacher-legacy-residue.mjs`.

### Symmetric 3-Zone Header Architecture (PR `#447` `F01`)
On desktop (`>= 861px`), `.teacher-workspace-header` is a symmetric 3-column grid (`minmax(var(--teacher-side-reserve), 1fr) minmax(0, auto) minmax(var(--teacher-side-reserve), 1fr)`):
1. **Left (`grid-column: 1`):** Inline `TeacherGlobalSearch` combobox (`max-inline-size: var(--teacher-side-reserve)`, hidden for `super_admin`).
2. **Center (`grid-column: 2`):** Centered regular-weight Georgia `<h1>` page title (`0–1px` center offset) + optional muted `dateLabel` stacked directly underneath.
3. **Right (`position: fixed`, top-right):** Compact translucent matte floating control box (`.teacher-workspace-floating`) containing:
   - **Row 1 (Controls):** `[ ≡ Menu | 🔔 NotificationBell | Avatar Account ]` separated by `1px` hairlines.
   - **Row 2 (Breadcrumb):** Compact trail directly below the controls inside the same floating box.

### Scroll Behavior — Why `position: relative` Beat Sticky Overlap
- **Rule:** The outer `<header>` uses `position: relative` (never `position: sticky` or `fixed`). The page title and date scroll away naturally with `.teacher-workspace-viewport`, preventing sticky header banners from covering page toolbars, tables, charts, or sticky editors.
- **Floating Control Box Collapse:** Only `.teacher-workspace-floating` is `position: fixed`. Scrolling downward past `64px` (with a `>= 12px` delta threshold) sets `data-collapsed="true"`, hiding secondary controls (Bell, Account, dividers, Breadcrumb) and shrinking the box to a compact menu button. Scrolling upward restores the full box.
- **Collapse Lock-Out:** The header MUST NOT collapse while any of these are true: `:focus-within` inside the header, `[data-search-open="true"]`, or any open `[popover]`, `details[open]`, or `[role="dialog"]`. Pointer-down on a collapsed trigger prevents early focus expansion so the click still lands on the trigger.

### Navigation Menu, Locked `Sessions` & Unsaved-Work Guard
- **Primary Destinations:** `Home`, `Materials`, `Homework`, `Grading`, `Classes`, `Courses`, `Students` (maps to `ADMIN_USERS` for `super_admin`). Uses native Popover API (`popover="auto"`) with `<details>` fallback.
- **Locked `Sessions` Entry:** Shown at the bottom of the nav menu with `data-locked="true"` and a lock icon (`Sessions · Locked`). Clicking it never navigates; it fires `toast.info('Live Sessions are currently paused.')` and tracks `lockedSessionsNotice`.
- **Navigation Guard:** Every header nav link, breadcrumb link, Profile link, Notification Settings handoff, and Sign Out button awaits `beforeNavigate()` (from `useTeacherNavigationGuard`) before leaving, protecting unsaved authoring or grading work.

### Breadcrumbs & Origin-State Back Navigation
- **Breadcrumb Folding:** Defaults to `Home` (on Home) or `Home › {pageTitle}`. When a trail has **4+ segments**, middle segments fold into an ellipsis (`···`) disclosure between the first crumb and the penultimate + current crumbs (`First › ··· › Penultimate › Current`).
- **Deterministic Return (`src/utils/teacherOriginState.ts`):** List/hub pages pass `createTeacherOriginState({ originRoute, originLabel, originParams, tab, search, filters, grouping, layout, showDone, scrollTop, parentOrigin })` in route state (validated up to nesting depth `4`). Detail pages read it via `readTeacherOriginState()` and render `Back to {originLabel}` via `buildOriginBackLabel()`, restoring the exact tab, query, filters, and scroll position on return.

### Responsive Container Rules (`container: teacher-workspace / size`)
| Viewport Tier | Container Query | Header Layout Behavior |
|---|---|---|
| **Desktop** | `>= 1160px` | Symmetric 3-zone (`--teacher-side-reserve: 260px`): Left Search, Center Title, Right Floating Box with full name + chevron. |
| **Compact Desktop / Tablet Landscape** | `861px–1159px` (or height `<= 559px`) | Keeps 3-zone symmetry (`--teacher-side-reserve: 176px`); hides teacher name & chevron to show compact avatar-only trigger. |
| **Tablet Portrait** | `<= 860px` | 2-row header: Row 1 holds Left Search (`max 240px`) + Right Floating Box (`max 240px`); Row 2 holds Centered Title. |
| **Phone** | `<= 699px` | 3-row header: Row 1 full-width Floating Box (`inset-inline: 14px`, `44px` controls, compact truncated breadcrumbs); Row 2 full-width Search; Row 3 Centered Title. On short phones (`<= 699px` height) on `TEACHER_HOME`, the heading is visually hidden (`sr-only` clip-path) to preserve above-the-fold space. |

---

## 2. The 4 Page Archetypes (`src/components/teacher-ui/TeacherPageArchetypes.tsx`)

Every Teacher Workspace page MUST choose exactly one archetype rather than inventing bespoke outer chrome:

| Archetype | Intended User Job | Surfaces | Key Structural Contract |
|---|---|---|---|
| **`OperationalHubLayout`** | Daily triage, briefing, and "what needs attention now?" | Teacher Home (`/teacher/home`) | Viewport-budgeted multi-region canvas with optional compact `viewSwitch`; no ledger sheet wrapper. |
| **`WorkspaceLedgerLayout`** | Browse, filter, triage, and bulk-act on collections | Materials, Schedule, Global Search, Students, Homework List, Classes, Courses, Grading Queue, Cross-Session Results | Optional `topContext`, structured matte editorial sheet when `tabs` or `toolbar` are passed, zero-space floating `selectionDock`, and responsive right-side `inspector`. |
| **`RecordDetailLayout`** | Manage a single entity, its history, settings, or full report | Homework Detail, Class Detail, Course Profile, Material Profile, Student History, Student HW Profile, Teacher Profile & Settings, Teacher `/result/:resultId`, Session Test Results | Top-left `backLabel`/`onBack` return button, `masthead` + `actions` row, optional `tabs`, main body + optional `inspector`. |
| **`FocusedStudioLayout`** | Deep authoring or grading requiring maximum canvas width | Reading V2 Studio, Listening V2 Studio, THCS Test Editor, Writing Test Builder, Writing Grading Desk | Full-width canvas omitting the floating shell, with optional sticky `toolbar`, bottom `statusBar`, right `inspector`, and mandatory `navigationGuard` when edits are dirty. |

---

## 3. Global Workspace Search (`Ctrl+K` Quick Finder + `/teacher/search`)

### Inline Header Combobox & Left-Anchored Quick Finder (PR `#447` `F02`–`F03`)
- **Direct Inline Input (`TeacherGlobalSearch.tsx`):** Replaced the legacy search pill + modal `<dialog>`. Teachers type directly into the header's left-column `<input role="combobox">` (shows `⌘K` hint when empty, clear `×` button when populated).
- **Shortcut & Focus Rules:** Global `Ctrl+K` / `Cmd+K` uncollapses the header, opens the Quick Finder dropdown, and focuses + selects the inline input. **Guard:** ignored while IME composition is active or when another `dialog[open]` / `[aria-modal="true"]` is open. Opening search closes any open header popovers, disclosures, or the Notification Bell.
- **Left-Anchored Popover (`TeacherQuickFinder.tsx`):** Drops down aligned to `inset-inline-start: 0` of the search box, displaying up to **5 top matches** (`role="listbox"`) plus a footer action to open all results on `/teacher/search`. Full keyboard support: `ArrowDown`/`ArrowUp` cycles rows (`aria-activedescendant`), `Enter` opens the highlighted row (or submits to `/teacher/search` if none highlighted; guarded against IME `keyCode === 229`), `Escape` closes the Filter menu first, then the Quick Finder while restoring focus to the input.
- **TavrixUI Multi-Select Filter Menu (`F03`):** Inside the Quick Finder top bar, a **Filter** trigger opens a collapsible accordion menu with two multi-select groups: **Type** (`Materials`, `Homework`, `Classes`, `Courses`, `Students`) and **Source** (`Your work`, `Public Library`). Active selections appear as removable chips + a `Clear` action and propagate to `/teacher/search` via URL params (`?type=Materials` for single type, `?types=Materials,Homework` for multi-type, `?source=Your+work`).

### Client Index, Security, Diacritic Matching & Deduplication (`teacherGlobalSearch.service.ts`)
- **90-Second Client TTL Cache:** `loadTeacherGlobalSearchIndex()` caches results in memory for `90_000 ms` per teacher UID, deduplicating concurrent in-flight loads.
- **Strict Role & Session Isolation:** Only loads when `isActive && primaryRole === 'teacher' && activeRole === 'teacher'`. Subscribes to `onAuthStateChanged` and immediately clears the cache if the UID changes or signs out.
- **Partial Failure & Revocation Safety:** Reads 6 sources in parallel (`Materials`, `Public Library`, `Homework`, `Classes`, `Courses`, `Students`). If a source fails transiently, stale cached rows may be retained with a non-blocking warning + `Retry` button. **Security rule:** if *any* source returns a permission/auth denial (`deniedSources.length > 0`), stale cache is **never** reused so revoked records disappear immediately; losing `Classes` also strips class-name search terms from `Students` rows.
- **Vietnamese Diacritic Matching & Ranking:** Normalizes via Unicode `NFD`, strips combining marks (`\u0300-\u036f`), maps `đ → d`, lowercases, and requires every whitespace-separated query term to match. Ranks by: `"Your work"` before `"Public Library"` → exact primary match (score `3`) → primary prefix (`2`) → token prefix (`1`) → substring (`0`) → newest `updatedAt` → kind → id.
- **Deduplication + `Public` Badge:** If a teacher owns a public material, it is filtered out of `"Public Library"` and shown **once** under `"Your work"` with a `Public` badge.

### Full Results Page (`/teacher/search`) & Nested Origin Unwrapping
- Uses `WorkspaceLedgerLayout` with URL-backed query (`?q=`), single/multi-type filters, source filters, and `25`-row incremental pagination (`Load more`), preserving scroll position and `searchLimit` in route state.
- **Nested Origin Unwrapping (`resolveTeacherSearchParentOrigin`):** When a teacher launches a new Quick Finder search while *already* on `/teacher/search`, the finder unwraps `parent` from the current Search origin instead of stacking `Search → Search → Search`. Clicking "Back" from `/teacher/search` always returns to the real originating workspace page.

---

## 4. Notification System & Shared Announcements

### Header Bell & Warm-Matte Inbox (`NotificationBell.tsx` + `NotificationPanel.tsx`, PR `#447` `F04`–`F08`)
- **Triage-First Layout:** Warm-matte LisV2 palette synced to `--teacher-sans` / `--teacher-body-size` / `--teacher-meta-size` (`F04`). The **`All | Unread`** segmented control (`role="tablist"`) sits inline next to the `Notifications` title in the header top row (`F07`), with an unread count badge on `Unread`.
- **Auto-Load on Scroll (`F05`):** Manual "Load more" button is retired. Scrolling within `72px` of the list bottom triggers `IntersectionObserver` (with scroll fallback) to load the next batch (live inbox expands in steps of `10` up to `30`; History view paginates by cursor). If the teacher switches to `Unread` and the currently loaded slice has `0` unread items while more pages exist, the panel automatically fetches the next page.
- **Compact Icon Footer & Account Cleanup (`F06`, `F08`):** Footer uses icon-only buttons with hover/focus tooltips (`role="tooltip"`): `View notification history` (`IconHistory`) / `Back to latest notifications` (`IconArrowLeft`) on the left, and `Close notifications` (`IconX`) on the right. The redundant "Notification history" item was removed from the Account dropdown (`F08`).
- **Timestamps & Safe Destinations:** All timestamps format in Vietnam time (`Asia/Ho_Chi_Minh`, `GMT+7` in full tooltip only — no inline `GMT+7` badge clutter). Clicking a notification marks it read and resolves its destination via `notificationDestinationResolver`; if blocked (`stale-destination`, `unauthorized`, `unauthenticated`), the panel stays open and fires `toast.warning(...)` instead of dead-ending.

### Profile Alert Preferences Handoff (Replacing Legacy Settings Modal)
- Clicking the gear icon in the Teacher Notification Panel does **not** open a standalone settings modal. It runs `beforeNavigate()` and navigates to `PROFILE` with `{ state: { section: 'alert-preferences', focusRequestId: Date.now() } }` so `TeacherProfileView` opens and focuses the canonical Alert Preferences settings modal.

### External Zalo & Email Delivery Panels
- **Class Settings (`ClassExternalNotificationSettings.tsx`, PR `#447` `F22`):** Manages class Zalo group connection/repair and default delivery preferences using clean toggle-switch rows (`SettingsSwitchRow`). Unconfigured environment capabilities (e.g., automated 24-hour pre-deadline reminders or verified email fallback) remain visible but disabled with truthful inline descriptions — never silently faked.
- **Homework Delivery (`TeacherHomeworkDeliveryPanel.tsx`):** Displays per-run delivery status badges, truthful summary notes, per-recipient/destination outcome tables (Zalo group, individual, email fallback), and a `Retry Failed / Skipped` action when retryable targets exist.

### Shared Bottom-Right `toast` & LIFO `toastTargetStack`
- **Single Announcement Channel (`ToastNotification.tsx`):** All transient feedback uses `toast.info / success / warning / error`. Errors render with `role="alert"` (`aria-live="assertive"`); info/success/warning render with `role="status"` (`aria-live="polite"`). Zero `window.alert`, `window.confirm`, or `window.prompt`.
- **Native `<dialog>` Top-Layer Portaling (`TeacherDialogToastHost.tsx`):** Because `dialog.showModal()` renders in the browser top layer above the page-level `<ToastContainer>`, every Teacher native `<dialog>` mounts `<TeacherDialogToastHost active={open} />`. It registers/unregisters its host node on a **LIFO `toastTargetStack`** (`useDialogToastTarget`), automatically portaling toasts into the topmost connected open dialog and restoring them to the document viewport when the dialog closes.

---

## 5. Self-Correction Checks (Run Before Shipping)

1. **Header Geometry (`F01`):** At `1440×900`, `1024×768`, `768×1024`, and `375×812`, verify `0px` horizontal overflow, `0–1px` page title center offset on desktop, and left-aligned Quick Finder (`panel.left === search.left`).
2. **Scroll-Collapse Safety:** Confirm scrolling down collapses `.teacher-workspace-floating` *only* when search, popovers, disclosures, and dialogs are closed; opening search or focusing its input immediately uncollapses the header.
3. **Search Security & Origin Loop:** Confirm `super_admin` does not see Teacher Global Search, signing out or switching UID clears the 90s cache, owned public materials appear once in `"Your work"` with a `Public` badge, and launching Quick Finder from `/teacher/search` unwraps `parentOrigin`.
4. **Notification Triage & Handoff (`F04`–`F08`):** Confirm `All | Unread` sits in the header top row, scrolling near the bottom auto-loads without a "Load more" button, Account menu has no duplicate Notification history item, and the settings icon routes to `/profile` (`section: 'alert-preferences'`).
5. **Top-Layer Toasts & Guardrails:** Trigger a toast while a native `<dialog>` is open via `showModal()` and verify it is visible and clickable above the backdrop. Run `npm.cmd run check:teacher-legacy`, `npm.cmd run lint`, and `npm.cmd run typecheck` before handoff.
