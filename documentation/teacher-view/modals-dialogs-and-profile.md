# Teacher View — Modals, Dialogs & Profile/Settings Source of Truth

> **Audience:** Future AI agents modifying Teacher modals, confirmations, toasts, or `/profile`.  
> **Live Baseline:** Verified against `origin/main` (`af56126a`) after PR #414 (Profile), PR #422 (Modal Track 1), PR #423 (Modal Track 2), PR #447 (F01–F23 Findings Sweep), and PR #452 (Dead-File Cleanup).  
> **Core Principle:** Start from **user intent**, not legacy chrome. Every TavrixUI pattern (Branching Tree, Split Desk, Change Summary, Decision Inbox, Tree View, Folder Tabs, OTP Slots) must **be the interactive control itself**—never a decorative side prop.

---

## 1. Unified Warm-Matte Native Dialog System (`NativeDialog`)

All Teacher dialogs live on **one native HTML `<dialog>` foundation** (`src/components/assignment/NativeDialog.tsx`, `AssignmentModals.css`, `src/components/teacher-ui/TeacherMaterialsModals.css`). Mantine (`@mantine/core`), raw `fixed inset-0` overlay divs, cold-slate hexes (`#0f172a`, `#e2e8f0`, `#f1f5f9`), neon purple/indigo accents, and browser `window.alert()` / `window.confirm()` / `window.prompt()` are **strictly forbidden**.

### Non-Negotiable Behavioral Contracts
- **Top-Layer Native Mechanics:** Opens via `dialog.showModal()` (automatic top-layer stacking, focus trap, inert background page, native Escape handling, and automatic focus restoration to the invoking button on unmount/close). Uses `setNativeDialogAutofocus` so `showModal()` applies autofocus *after* recording the prior focus target.
- **Semantic Sizing & Structure:**
  - `sm` — confirmations, quick single-field actions, destructive guards.
  - `md` — standard forms, session launch, settings panels, edit dialogs.
  - `lg` / `xl` — multi-step creation flows, Split Desk assignment, split-pane quick editors.
  - Layout rhythm: sticky header (`title`, optional `subtitle`, `icon`, `headerBadges`, `headerSlot`) + independently scrollable body (`overscroll-behavior: contain`, optional `flushBody`) + pinned footer bar.
- **Warm-Matte Visual Tokens:** Styled via `--teacher-*` warm-matte LisV2 tokens (`#FAF8F3` canvas, `#FFFEFA` sheet surface, Forest Sage focus-visible rings) with safe fallbacks for non-teacher callers (e.g., Admin).
- **Escape & Backdrop Dismiss (`closedby` + Safari Fallback):**
  - Uses native `closedby="any" | "closerequest" | "none"` according to `busy`, `isDirty`, and `closeOnBackdropClick`.
  - When `HTMLDialogElement.prototype.closedBy` is unsupported (Safari), falls back to paired `pointerdown` + `pointerup` outside-rect detection so dragging text out of an input never accidentally dismisses the dialog.
  - While `busy={true}`, `cancel` events are prevented and close/backdrop triggers are disabled.
- **Dirty-State Protection (`TeacherConfirmDialog`):**
  - Complex creation/edit modals (`TestCreationModal`, `CreateBookModal`, `WritingTestEditModal`, `TeacherProfileView`) intercept backdrop click, close button, and Escape when unsaved edits exist and open `<TeacherConfirmDialog>` (`tone="danger"`, `size="sm"`) rather than silently dropping work or calling `window.confirm()`.
  - Destructive confirmations (`ReleaseStudentModal`, `BulkDeleteConfirmModal`) set `closeOnBackdropClick={false}` and focus the safe `Cancel` button by default.
- **Top-Layer Toast Visibility (LIFO `toastTargetStack`):**
  - Because `showModal()` promotes `<dialog>` into the browser **top layer** above the page-level `<ToastContainer>`, toasts fired while a dialog is open would be obscured behind the backdrop unless reparented.
  - `ToastNotification.tsx` maintains a LIFO `toastTargetStack` via `useDialogToastTarget(ref, active)`. Dialogs mount `<TeacherDialogToastHost active={isOpen && !childConfirmOpen} />` (or pass `dialogRef` directly) so shared `toast.*` announcements portal into the **topmost connected open dialog** and remain visible and clickable above the backdrop.

---

## 2. Teacher Modal Families & Interaction Contracts

### 2.1 Track 1 Family — Shared Confirm, Students & Homework (`PR #422`)
- **Global Confirm (`src/components/modals/ConfirmDialog.tsx`) & Teacher Confirm (`src/components/teacher-ui/TeacherConfirmDialog.tsx`):** Both wrap `NativeDialog` (`size="sm"`), replacing all legacy `window.confirm()` calls across Teacher flows.
- **Student Assignment Modals (`src/components/assignment/`):**
  - `AddToClassModal.tsx`: Calm warm-matte `NativeDialog` for enrolling a student into classes with clear target context.
  - `ReleaseStudentModal.tsx`: `size="sm"`, `closeOnBackdropClick={false}`, autofocus on `Cancel`. Displays a person strip + 2-row **Change Summary** (`What changes · Oversight only`) clarifying that teacher oversight is removed while course enrollments stay unchanged.
- **Homework Shell & 7 Active Modals (`src/components/homework/`):**
  - `HomeworkModalShell.tsx`: Shared `NativeDialog` wrapper adding adaptive steppers (`steps`) or interactive readiness progress strips (`readinessSteps`) inside `headerSlot`. (`HomeworkListModal` was retired as dead code in Track 1.)
  - `HomeworkCreateModal.tsx`: `size="lg"`, **Split Desk** layout (`hw-split-desk`: audience roster left, `ScheduleRangeCalendar` right) with readiness ticks for single-screen preselected flows, adaptive stepper for Browse/Batch/Book flows, and in-shell THCS preservation.
  - `HomeworkEditModal.tsx`: `size="md"` over `HomeworkModalShell`. Includes a live **Change Summary** diff block enumerating every modified field (title, instructions, dates, timer, attempts, feedback timing, late policy, anti-cheat) before saving. Blocks direct edits to book schedules that require the trusted 33D command.
  - `TemplateSaveModal.tsx`: `size="sm"` `NativeDialog` saving reusable homework configurations from Split Desk optional settings.
  - `BulkExtendModal.tsx`: `size="md"` `NativeDialog` supporting relative-hour or absolute-date bulk deadline shifts.
  - `BulkDeleteConfirmModal.tsx`: `size="sm"`, `closeOnBackdropClick={false}`. Uses a **6-slot OTP-style `DELETE` confirmation input** (with paste & backspace navigation) before enabling destructive bulk archive/delete.
  - `ExemptStudentModal.tsx`: `size="sm"` `NativeDialog` with optional reason textarea and warning banner.
  - `ExtendStudentDeadlineModal.tsx`: `size="sm"` `NativeDialog` featuring TavrixUI **Smart Recommendation** quick-shift presets above the datetime input.

### 2.2 Track 2 Family — Materials, Creation, Books & Session Launch (`PR #423`)
- **`TestCreationModal.tsx` (`src/components/test-creation/`):**
  - Native `<dialog>` with `.tm-*` warm-matte primitives, `<TeacherDialogToastHost>`, `<TeacherConfirmDialog>` dirty guard, top `.tm-progress-rail`, and **Option A (Branching Tree)** entry.
  - **Direct Skill Launch:** IELTS branches directly into Reading V2, Listening, and Writing; **THCS-THPT** launches as a single-skill 4-step in-modal flow (`Test Setup → Build Test → ...`, preserving `AdminMaterialsPage` and `THCSWizardLayout` caller parity). *Note:* Standalone `TestTypeSelectionModal.tsx` was migrated off Mantine in PR #423 and later retired as verified 0-caller dead code in PR #452 (`ba323fce`); do not recreate it.
  - **Thinking Pill:** Animated thinking indicator renders **only inside the active Auto V4 action** while running—never as a standalone idle decoration.
- **`ClassSelectionModal.jsx` (`src/components/`):** `NativeDialog` (`tm-modal--md`). Class dropdown (`No class (standalone session)` default), **Smart Recommendation** Listening Audio Mode selector (`Offline | Online`), and a single **Exam Mode Switch** whose warning unfolds inline only when toggled on.
- **`UseAsIsModal.jsx` (`src/components/`):** `NativeDialog` (`tm-modal--sm`) + `<TeacherDialogToastHost>`. Single **Decision Inbox** sheet showing read-only THCS test metadata, saving a `thcs_linked_tests` Firestore reference before launching Live Session or Homework Assignment.
- **`TestTypePreferenceModal.jsx` (`src/components/modern/`):** Native `<dialog>` with `useDialogToastTarget(dialogRef, opened)`. Lets teachers pin up to **4** active test types; renders the live **`Breadcrumb` order** directly in the footer beside Save (no redundant top preview card). Reused from both `/lobby` Materials and `/profile` Settings.
- **`CreateBookModal.tsx` & `CreateBookSuccessorModal.tsx` (`src/components/books/`):**
  - `CreateBookModal`: Native `<dialog>` with `<TeacherDialogToastHost>` and `<TeacherConfirmDialog>` dirty guard. Mode selection uses **attached Folder Tabs** (`.tm-folder-tabs`) joined directly to `.tm-folder-sheet`.
  - `CreateBookSuccessorModal`: Native `<dialog>` using a compact 2-row **Change Summary** diff rather than decorative arrows.
- **`WritingTestEditModal.tsx` (`src/components/writing/`):** Native `<dialog>` quick-editor with split-pane layout, segmented control tabs, single-line validation bar, `<TeacherDialogToastHost>`, and `<TeacherConfirmDialog>` guards for both unsaved-change discard and publish warnings.
- **`ListeningV2MasterArchiveModal.tsx` (`src/components/listening-v2/materials/`):** `NativeDialog` + `<TeacherDialogToastHost>`. Uses an interactive **Tree View** (`.tm-tree`) *as the actual scope control*—toggling the `Owned derived Parts` mode option inside the tree updates child badges live without a duplicate radio group.

### 2.3 Course & Class Modals (`src/components/course/`)
All Course/Class dialogs run on `NativeDialog` + shared `toast` (zero Mantine, zero `window.alert/confirm`):
- `CourseCreateModal.tsx` (create/edit course + course-type request), `LinkCourseModal.tsx` (`size="md"`, searchable class linking), `ExtendCourseModal.tsx` (`size="sm"`, access extension), `ModuleEditor.tsx` (create/edit module), `MaterialSelectorModal.tsx` (`teacher-modal-dialog`, add material to course).
- `CourseAnnouncementEditor.tsx` renders as an inline composer within the Course subsurface using shared `toast` error/success feedback (not a separate modal).

---

## 3. Quick-Reference Modal Contract Matrix

| Modal / Surface | Shell & Size | Primary Interaction Pattern | Guard / Top-Layer Toast | Cross-Page Entry Points |
|---|---|---|---|---|
| `ReleaseStudentModal` | `NativeDialog` (`sm`) | Person strip + 2-row Change Summary | `closeOnBackdropClick={false}`, autofocus `Cancel` | Students roster, Class detail |
| `HomeworkCreateModal` | `HomeworkModalShell` (`lg`) | Split Desk + Readiness strip / Stepper | `TemplateSaveModal` nested child | `/teacher/homework`, `/lobby`, Class detail, Book workspace |
| `HomeworkEditModal` | `HomeworkModalShell` (`md`) | Form + live `ChangeSummary` diff | Blocks 33D book-schedule edits via `toast.warning` | `/teacher/homework`, Homework detail |
| `BulkDeleteConfirmModal` | `NativeDialog` (`sm`) | 6-slot `DELETE` OTP input | `closeOnBackdropClick={false}`, autofocus `Cancel` | `/teacher/homework` bulk dock |
| `TestCreationModal` | Native `<dialog>` (`.tm-modal`) | Option A Branching Tree + Progress Rail + Thinking Pill | `<TeacherConfirmDialog>` + `<TeacherDialogToastHost>` | `/lobby`, `/teacher/home`, Admin Materials |
| `ClassSelectionModal` | `NativeDialog` (`tm-modal--md`) | Smart Recommendation Audio Mode + Exam Switch | Autofocus class select, inline audio error | `/lobby`, Material Profile, `UseAsIsModal` |
| `UseAsIsModal` | `NativeDialog` (`tm-modal--sm`) | Decision Inbox sheet (`thcs_linked_tests`) | `busy={saving}` + `<TeacherDialogToastHost>` | Shared THCS test discovery in `/lobby` |
| `TestTypePreferenceModal` | Native `<dialog>` | 4-pin selector + live footer Breadcrumb | `useDialogToastTarget(dialogRef, opened)` | `/lobby` Materials, `/profile` Settings |
| `CreateBookModal` | Native `<dialog>` | Attached Folder Tabs (`.tm-folder-tabs`) | `<TeacherConfirmDialog>` + `<TeacherDialogToastHost>` | `/lobby` Books tab |
| `WritingTestEditModal` | Native `<dialog>` | Split-pane + Segmented tabs + Validation bar | Discard & Warning `<TeacherConfirmDialog>` + Toast Host | `/lobby` Writing materials |
| `ListeningV2MasterArchiveModal` | `NativeDialog` | Interactive Tree View scope control (`.tm-tree`) | `<TeacherDialogToastHost>` | `/lobby` Listening V2 Masters |

---

## 4. Teacher Profile & Settings (`/profile`)

`src/components/profile/ProfilePage.tsx` routes `/profile` by effective role (`teacher` / `super_admin` → `TeacherProfileView.tsx`; all other roles → `StudentProfileView.tsx`).

### Architecture & Role Isolation
- **Strict Cross-Role Boundary:** `StudentProfileView.tsx` and `ProfileCompletionForm.tsx` are completely isolated from Teacher Workspace chrome. Never alter student profile markup or behavior when modifying Teacher `/profile`.
- **Tier 3 Reimagination onto `RecordDetailLayout` (Archetype 3):**
  - Warm-matte `#FAF8F3` canvas, `#FFFEFA` matte sheets (zero nested cards), calm `980px` reading width, Georgia regular headings, multi-level breadcrumbs (`Home › Profile` / `Home › Settings`), and `TeacherOriginState` back navigation when arriving from another teacher workspace route.
  - **Masthead & Profile Tab:** Displays avatar button, full name, role sage pill, subtitle metadata, `Change photo` (`TeacherAvatarDialog`, `size="sm"`, 5 MB limit, 200×200 crop, inline discard banner) and `Edit details` (`TeacherEditDetailsDialog`, inline validation + dirty tracking) actions, plus an editorial key-value list (phone, DOB, address, school/role).
  - **Unsaved-Changes Navigation Guard:** `TeacherProfileView` wires `navigationGuard` on `RecordDetailLayout` and opens `<TeacherConfirmDialog tone="danger">` (`Discard unsaved changes?`) if a teacher navigates away while Edit Details or Avatar dialogs hold dirty state.

### Settings Tab Menu-to-Modal Contract (PR #447 `F10`)
Instead of stacking long forms inline, the **Settings** tab (`src/components/profile/teacher-profile/TeacherSettingsPanels.tsx`) renders a compact, scannable **settings menu list** where each row summarizes current state and opens a dedicated warm-matte modal (restoring focus to the invoking row on close):
1. **External Audio Storage** (shown when `userId && audioOrigin`) → `NativeDialog` (`size="lg"`, embeds `ExternalAudioStorage` for Cloudflare/B2). Deep-linkable via `#external-audio`, `?tab=external-audio`, or `location.state.section === 'external-audio'`.
2. **Notification & Alert Preferences** → `NativeDialog` (`size="md"`, toggles `emailResults`, `weeklyReport`, `teacherAlerts` with accessible pill switches). **Anchor target `#alert-preferences`** (plus `?tab=alert-preferences` and `location.state.section === 'alert-preferences'` with `focusRequestId`) is triggered directly by the **Notification Bell gear icon** in `TeacherWorkspaceHeader` (and legacy/admin headers), auto-switching to the `Settings` tab and opening the modal.
3. **Zalo & External Notifications** (gated by `externalNotificationClient.isEnabled()`) → `NativeDialog` (`size="md"`, embeds `ExternalConnectionManagePanel`).
4. **Pinned Test Types** → shows live pinned count + chips in the menu row and opens `TestTypePreferenceModal` (shared with `/lobby` Materials).
5. **Account Deletion Boundary** → opens `<TeacherConfirmDialog>` to schedule permanent removal with a **30-day grace period** (or `NativeDialog` `size="sm"` to inspect days remaining and cancel scheduled deletion).

### Cache Invalidation Contract
- `ProfilePage.tsx` loads profiles via `fetchWithCache('profile-' + uid, ..., { ttl: 300000 })`.
- Whenever alert preferences or profile details are saved (`updateProfile`), `ProfilePage.tsx` **must invalidate the cache** (`clearCache('profile-' + user.uid)` or `loadProfile(true)`) so subsequent visits and cross-page consumers never read stale preferences.

---

## 5. PR #447 (`F01–F23`) Findings & Agent Guardrails

Future changes must preserve these user-verified fixes from PR #447 (`0913eff9`) and repo guardrails:
- **`F10` (`/profile` Settings Tab):** Keep the Settings tab as a **menu of options opening warm-matte modals** (External Audio, Alert Preferences, Zalo, Pinned Test Types, Account Deletion). Never regress back to stacking all configuration panels inline on the page.
- **`F14` (`/lobby` THCS-THPT Creation Modal):** Keep `dialog.tm-modal` and `THCSSetupStep` synced to the Warm-Matte Forest Sage design system (`TeacherMaterialsModals.css` + `THCSSetupStep.css`)—no cold gray/indigo legacy form chrome.
- **`F15` (`/lobby` Book Archive Confirmation & Rule Alignment):** Book archiving in `useTeacherBookWorkflow.jsx` must use a **native warm-matte confirmation dialog** (zero `window.confirm`), and book validation (`bookValidation.service.ts`) + RTDB rules must permit archiving `needs-repair` / draft books without permission or validation errors.
- **Agent Checklist When Adding or Editing Any Teacher Modal:**
  1. Use `NativeDialog` (or native `<dialog>` with `closedby` + Safari pointerdown/pointerup fallback) — never `fixed inset-0` or Mantine.
  2. Mount `<TeacherDialogToastHost active={isOpen && !childConfirmOpen} />` whenever the modal can fire `toast.*` while open.
  3. Wire `<TeacherConfirmDialog>` for dirty-close protection and destructive confirmations (`closeOnBackdropClick={false}`, safe autofocus).
  4. Keep all migrated files clean under `npm run check:teacher-legacy` (zero cold-slate/indigo/legacy residue).
