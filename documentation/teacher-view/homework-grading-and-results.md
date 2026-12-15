# Teacher Homework, Grading Queue & Test Results — Source of Truth

> **Audience:** Future AI agents designing, modifying, or auditing LuyenTap Teacher View surfaces.  
> **Baseline:** `origin/main` (`af56126a`) · **Design System:** LisV2 Warm-Matte Editorial (`--teacher-*` tokens, Forest Sage `#3F6A58`, Warm Ochre `#C27E46`, Terracotta `#9A3D34`, `Asia/Ho_Chi_Minh` timestamps, zero `@mantine/*`, zero emojis, zero raw DB enums).

---

## 1. Rejected First Attempt & Non-Negotiable Product Principles

The first Homework redesign branch (`feat/teacher-homework-reimagine`) was **explicitly rejected and must never be imitated**.

- **Revoked Layout Authorities:** The early exploration mockup (`teacher-homework-exploration.html`) and deferred legacy reference ticket (`005-homework-workflow-reference.md`) are **permanently revoked** as IA/layout authorities. Following them produced a cosmetic 3-tab reskin of the old status-grouped list dump instead of a Tier 3 Reimagination.
- **Concrete Failures That Caused Rejection:**
  1. **CSS Grid Collapse (~70% dead space):** `HomeworkTargetsSection` inherited `repeat(auto-fit, minmax(220px, 1fr))` on drilldown, crushing assignment titles to `0px` and clipping all 5 row action buttons.
  2. **Zero Student-Level Data in Student Inspector:** Selecting a class and then a student still rendered class-level homework buttons with zero student status/score/exemption data, forcing teachers to detour into the whole-class Detail page.
  3. **Dishonest Metrics & Raw Internals:** Denormalized attempt counts caused impossible `7 / 1` completion ratios; raw enums (`past_due`) and student-facing copy (`"your performance"`) leaked into teacher views; floating FABs covered inspector and mobile controls.
  4. **Legacy Drop-Off Mid-Flow:** `ResultDetailModal` was left untouched (fake `<div>` dialog, `#8b5cf6` purple spinner, `🔒`/`⚠️` emojis, student gamification banners, and `feedbackTiming: 'never'` hiding answers even from the teacher).
- **6 Universal Product & UX Principles (Distilled From User Mandate):**
  1. **Start from user intent, not legacy structure** (what the teacher needs to know and act on *first*).
  2. **Simple at first glance, comprehensive on demand** (calm surface, deep capability via progressive disclosure).
  3. **Surface key signals early & eliminate unnecessary hops** (narrowing scope must immediately show context-truthful data and 1-click actions).
  4. **Earned space & human formatting** (zero cramped columns, dead whitespace, FAB overlaps, raw enums, or wrong-audience copy).
  5. **Complete the whole journey end-to-end** (every drawer, modal, and detail route matches the same standard).
  6. **Verify real multi-step journeys with realistic data** across desktop (`1440×900`, `1024×768`) and mobile (`390×844`).

---

## 2. UX-First Teacher Homework Workspace (`/teacher/homework`)

**Archetype:** `WorkspaceLedgerLayout` + `TeacherContextualInspector` (`src/pages/TeacherHomeworkListPage.tsx`).  
**View Switcher:** `HomeworkLayerStackTabs` — repurposed TavrixUI isometric 3-layer frosted glass prism synchronized with three editorial tab pills: **`Today & This Week`**, **`All Homework`**, and **`By Class`**.

### 2.1 `Today & This Week` (Default Landing)
- **Teacher Intent:** *"What is my assignment workload today and across this week, and what needs action right now?"* — never dump the entire historical catalog on arrival.
- **2-Column Layout (`TodayCalendarWorkspace.tsx`):**
  - **Visual Calendar (not a crude text list):** Real interactive calendar (`Asia/Ho_Chi_Minh`) defaulting to **Today**, with week/month navigation, `Today` jump, and per-day workload/urgency indicators so heavy or overdue days stand out immediately.
  - **Selected-Day Focus Sheet (refined in PR #447 F17):** Displays assignments relevant to the chosen day (due that day, active/closing soon, or unresolved overdue items) with crisp status badges, recipient chips, completion progress, started-without-completing breakdown, high/low/average scores, and inline quick **`Remind`** / **`Extend`** actions.
- **Honest Unique-Student Metrics (`useHomeworkHydration.ts`, `homeworkSubmissionService.ts`):**
  - Completion always counts **unique students** (`uniqueSubmitted <= effectiveAssigned`), reconciling class roster + submitted students and excluding exempted students from the denominator.
  - Unhydrated denormalized fallbacks are clamped (`Math.min(submitted, totalAssigned)`), and `updateHomeworkStats` counts unique submitted/started students — never raw attempt counts (`7 / 1` is permanently forbidden).

### 2.2 `All Homework` (Recipient-First Ledger)
- **Teacher Intent:** *"Find an assignment by name, who it was assigned to, and dates — without frontloading dense metric walls."*
- **Progressive Disclosure (`AllHomeworkLedger.tsx` + `HomeworkHoverCard.tsx`):**
  - Rows lead with **Title**, **Recipient** (class / group / student — explicitly mandated after user feedback), and **Dates/Status**.
  - Hovering the title reveals `HomeworkHoverCard` for rich metrics without cluttering the table.
- **Controls:** TavrixUI `FilterMenu` popover (Status, Tags, Target Type, Closed/Archived recovery) with removable filter chips, `Timeline | By Status` segmented control, and `TeacherBulkDock` for bulk extend/close/archive.

### 2.3 `By Class` & Student-Truthful Inspector (PR #447 F18–F19)
- **Naming & Scope (PR #447 F18 & F19):**
  - Tab label is **`By Class`** (stripped `"Student"` suffix per **F19**).
  - Default **Direct Student Assignments** list section was removed (**F18**); the page's search bar still searches students across classes and direct assignments to inspect their work immediately.
- **Full-Width Directory → Class Roster → `StudentHomeworkInspector.tsx`:**
  - Selecting a class shows full-width roster health (zero grid collapse). Selecting any student opens `StudentHomeworkInspector` showing **that student's** actual submission status, score, late/exemption state, and per-student controls (`Remind`, `Extend`, `Exempt`, `Note`, `Reset`).
- **1-Click Hop Elimination Invariant (PR #420):**
  - **Submitted homework card in `StudentHomeworkInspector`:** Clicking the homework title opens `ResultDetailModal` **directly in 1 click** (never detours to `TeacherHomeworkDetailPage`).
  - **Unsubmitted / in-progress card:** Title renders as a plain heading (no surprise jump), displays `Started <time>` when in progress, keeps all student actions on the card, and offers a quiet secondary `Class view` button only when whole-class settings/metrics are needed. *(Book Homework titles still open Book Detail for its multi-activity projection.)*
- **FAB Overlap Invariant:** `TeacherFloatingAction` is **hidden** whenever `inspectedStudent` or any dialog/modal is open.

---

## 3. Homework Detail (`/teacher/homework/:homeworkId`) & Student Profile

### 3.1 Modular Homework Detail (`TeacherHomeworkDetailPage.tsx`)
- **Archetype:** `RecordDetailLayout` with `TeacherOriginState` return (back button restores exact originating tab/class/filters).
- **Per-Student Table (`HomeworkDetailSubmissions.tsx`):**
  - Every submitted student row has a **direct 1-click `Review` primary button** opening `ResultDetailModal`, alongside **`Manage`** (opens `HomeworkStudentInspector` for per-student overrides: Remind, Extend, Exempt, Note, Reset).
- **Material Parity:** Supports Reading V2, Listening V2, Writing, THCS, and Book Homework (`HomeworkBookProgressSurface` + `useBookHomeworkProgress` for multi-activity progress, evaluation, and integrity).
- **Lifecycle, Integrity & Delivery:**
  - Masthead actions (`useHomeworkLifecycleActions`): Edit, Extend, Duplicate, Close, Archive, and Remind All (explicit `written` / `unknown` / failed delivery toasts).
  - Integrity flags open `IntegrityDetailPanel`.
  - Assignment settings, analytics, and external delivery status live inside a progressive-disclosure `<details>` section (`HomeworkDetailMetadata`), keeping the submissions table dominant.
  - Links to `/teacher/homework/student/:studentId` carrying `TeacherOriginState` (including `parentOrigin`).

### 3.2 Dedicated Student Homework Profile (`/teacher/homework/student/:studentId`)
- **Archetype:** `RecordDetailLayout` (`StudentHomeworkProfile.tsx`), overhauled off legacy `<TeacherHeader>` and glass cards.
- **Invariants:** Preserves per-student homework breakdown, `TeacherMetricStrip`, expandable assignment rows, and pagination (`loadMore`). Returning to `TEACHER_HOMEWORK_DETAIL` passes `parentOrigin` plus `inspectorStudentId` so the back button never creates a navigation loop.

---

## 4. In-Place PRD-0040 `ResultDetailModal` & Zero-`Access Revoked` Authority

**Component:** `src/components/results/ResultDetailModal.tsx` (native `<dialog>`).

- **Presentation & Accessibility:** Native `<dialog>` via `showModal()`, `Escape` + backdrop dismiss, focus restoration to trigger, warm-matte `--teacher-*` tokens, synchronized shimmer loader (zero `#8b5cf6` spinner, zero emojis), teacher-voiced copy, and `Asia/Ho_Chi_Minh` formatting.
- **Teacher Override of `feedbackTiming: 'never'`:** Teachers **always** see question-by-question answers and review controls even when `feedbackTiming === 'never'`; the modal surfaces a quiet `"Student view: answers hidden"` badge instead of blocking the teacher.
- **Full Report Handoff:** Includes an **`"Open full report"`** action navigating to `/result/:resultId` with `TeacherOriginState` preserved.
- **Zero `Access Revoked` Authority Invariants (PR #420 — Fixed 74/100 Denied Results):**
  1. **Class & Group Writing Authority:** `cloudflare/homework-result-authority.ts` verifies `class` (active RTDB class owner + member) and `group` (`student_groups` owner + member) targets — never hardcoded to `target.type === 'students'`.
  2. **`schemaVersion: 5` Private Solo Homework Receipts:** `cloudflare/homework-notification.ts` issues server-signed `schemaVersion: 5` receipts paired with a pinned read branch in `database.rules.json` for non-Writing, non-Listening `studentPrivateHomework` results (IELTS Reading, Quiz, generic Test), verified by RTDB security emulator tests (legitimate assigned-teacher read allowed; cross-teacher/missing/forged/tampered denied).
  3. **Awaited Receipt Issuance:** `homeworkSubmissionService.ts` awaits `notifyCommittedEvent({ eventKind: 'homework-submitted' })` inside a non-throwing `try/catch` before post-submit navigation so browser redirects cannot abort receipt writes.
  4. **Historical Backfill:** `scripts/repair-homework-result-access.mjs` (dry-run default, restore-guard-checked, `--confirm-prod-repair` gated) repairs legacy missing keys/receipts without mutating scores or answers.

---

## 5. Teacher Grading Queue (`/teacher/grading` & `/teacher/grading/writing`)

**Archetype:** Tier 2 Overhaul onto `WorkspaceLedgerLayout` (`route="TEACHER_GRADING"`) + `TeacherContextualInspector` (`src/pages/TeacherGradingPage.tsx`).

- **Queue Triage Intent:** Immediately answer *"How many Writing essays or THCS tests urgently need my grading, and what is their source/status?"* via `TeacherMetricStrip` + `TeacherUnderlineTabs` (`IELTS Writing` | `THCS Grading`).
- **Writing Queue (`WritingLedgerView.tsx`, `WritingFilterMenu.tsx`, `WritingInspectorPanel.tsx`):**
  - TavrixUI `FilterMenu` popover (`Source`, `Queue status`, `Signals`) + removable active filter chips; `Newest | Oldest` segmented control; student initial squircles; human-readable warm-sage status pills (no raw `pending-review`, `draft-in-progress`, `lock conflict` enums or emojis).
  - **2-Speed Interaction Model:** Clicking a row / preview opens `WritingInspectorPanel` for fast context triage; clicking the inline CTA (**`Grade`**, **`Resume draft`**, **`View conflict`**) enters `WritingGradingPage` (`/teacher/grading/writing/:submissionId`) in **1 click**, carrying `TeacherOriginState` (tab, search, filters, sort, scroll position) so returning restores the exact queue state.
  - **`ImportWritingSubmissionModal`:** Migrated to `NativeDialog` with `Escape`, backdrop dismiss, and focus return.
- **Focused Studio Boundary (PR #447 F20):** `WritingGradingPage` (`/teacher/grading/writing/:submissionId`) is a separate Archetype 4 **`FocusedStudioLayout`** (synced to Warm-Matte tokens in PR #447 **F20**; documented in the Focused Studios spec). Never merge studio editing into the queue page.
- **THCS Grading Lock Boundary (`T-Q36`):**
  - THCS Grading remains **active and unlocked** as a first-class tab inside `/teacher/grading`.
  - Uses `All tests | Needs review` segmented control (`GradingTestCard.tsx`); legacy no-op `By Test / By Question` toggle (`H-087`) is **permanently retired**.
  - Parallel non-waterfalled session loading with stale-request guard (no `window.location.reload()` on error).
  - Opens sessions cleanly via `navigateTo('TEACHER_TEST_MONITOR', { sessionCode })`.

---

## 6. Teacher Test Results & Re-marking

### 6.1 Session / Class Test Results (`/teacher-test-results/:sessionCode`)
- **Archetype:** `RecordDetailLayout` (`TeacherTestResultsPage.tsx`).
- **Entry & Return:** Reached from Class Detail's `Class Tests` tab with `TeacherOriginState` preserved so back navigation returns directly to the originating class tab.
- **Capabilities:** Preserves student result table, `QuestionAnalytics`, CSV/PDF class export, `IntegrityDetailPanel`, `WritingTestResultsSection`, and `FeedbackEditor`.

### 6.2 Cross-Session Results Ledger (`/teacher/results`)
- **Archetype:** `WorkspaceLedgerLayout` (`TeacherResultsDashboard.jsx`).
- **Invariants:** Preserves date-range + guest filters, CSV export, `TeacherOriginState` filter restoration, and correct shell route identity (must **never** identify itself as `Home`). Locked Live Sessions (`/sessions`, `/teacher-test/:sessionCode`) remain excluded from this slice.

### 6.3 Native Result Modals & Student/Teacher Separation
- **Zero Mantine:** Both `ReMarkingModal.tsx` and `WritingResultDetailModal.tsx` are migrated onto `NativeDialog` + `--teacher-*` warm-matte tokens (inline validation, disabled/busy states, keyboard + focus restoration).
- **Strict Separation Invariant:** The **student live re-mark score notice** dialog is a separate student-facing component and must **never** be merged with or replaced by the teacher `ReMarkingModal` score editor.

---

## 7. Expected Look, Interactions & TavrixUI → `--teacher-*` Bridge

Future agents modifying these surfaces must preserve the **LisV2 Warm-Matte Editorial** craft and TavrixUI interaction patterns bridged onto `--teacher-*` variables (zero external runtime dependency; MIT notices preserved where adapted):

- **Color & Elevation Grammar:** Warm paper canvas (`--teacher-surface`, `--teacher-subtle`), Forest Sage (`#3F6A58`) primary accent, Warm Ochre (`#C27E46`) warning/closing-soon, Terracotta (`#9A3D34`) overdue/danger. Hairline elevation (`0 0 0 0.5px ...` "strokes are shadows") — never flat gray boxes, purple `#8b5cf6` / indigo `#4f46e5` accents, or `<Card variant="glass">`.
- **Canonical Interactive Primitives:**
  - `HomeworkLayerStackTabs`: Interactive 3-layer isometric glass prism synced with keyboard-navigable (`ArrowLeft`/`ArrowRight`/`Home`/`End`) editorial tab pills.
  - `FilterMenu` + `Popover`: Anchored flipping popovers with collapsible checkbox groups, `Escape` + focus return, and removable active filter chips + `Clear all`.
  - `SegmentedControl`: Sliding warm-matte thumb on warm stone track (`Timeline | By Status`, `Newest | Oldest`, `All tests | Needs review`).
  - `HomeworkHoverCard`: Progressive-disclosure hover preview on assignment titles in `All Homework` so tables stay scannable without losing depth.
  - `NativeDialog` / native `<dialog>`: Top-layer modal framing (`showModal()`, backdrop click, `Escape`, focus return) for `ResultDetailModal`, `ImportWritingSubmissionModal`, `ReMarkingModal`, and `WritingResultDetailModal`.
  - `ShimmerLoader` & `TeacherStateBlock`: Warm-stone `prefers-reduced-motion`-compliant loading skeletons and quiet emoji-free empty/error states with a single contextual CTA.
- **Formatting Discipline:** All dates/times use `Asia/Ho_Chi_Minh`. Unscored metrics render `—` (never fake `0%`). Copy is strictly teacher-voiced (never `"Loading your performance metrics..."` or student gamification banners).

---

## 8. PR #447 Findings Affecting Homework, Grading & Results

All user-annotated findings from the PR #447 Teacher Workspace Findings Sweep (`F01`–`F23`) touching these domains are settled on `origin/main` (`af56126a`) and must not regress:

| Finding | Surface | User Complaint / Intent | Settled Resolution on `origin/main` |
|---|---|---|---|
| **F17** | `/teacher/homework` (`TodayCalendarWorkspace` focus sheet) | Selected-day focus sheet felt unclear and hard to scan. | Refined status badges, recipient chips, completion/score rails, and quick action hierarchy (`Remind` / `Extend`). |
| **F18** | `/teacher/homework` (`ByClassStudentWorkspace`) | Default Direct Student Assignments list cluttered the directory; search should handle finding students. | Removed default Direct Student Assignments list; kept page search bar searching students across classes & direct work to open `StudentHomeworkInspector`. |
| **F19** | `/teacher/homework` (`HomeworkLayerStackTabs`) | Tab label `"By Class / Student"` had redundant `"Student"` text. | Renamed tab label cleanly to **`By Class`**. |
| **F20** | `/teacher/grading/writing/:submissionId` (`WritingGradingPage`) | Writing Grading Studio was not visually synced with Teacher View. | Synced `WritingGradingPage` onto Warm-Matte `FocusedStudioLayout` while keeping it strictly separate from the Grading Queue (`WorkspaceLedgerLayout`). |

---

## 9. Quick-Reference Route & Invariant Matrix

| Route | Component | Archetype | Key Entry / Return Handoff | Non-Negotiable Invariant |
|---|---|---|---|---|
| `/teacher/homework` | `TeacherHomeworkListPage` | `WorkspaceLedgerLayout` + Inspector | Default `Today & This Week`; `All Homework`; `By Class` | Unique-student counts; 1-click `ResultDetailModal` on submitted work; FAB hidden when inspector/modal open; F17–F19 |
| `/teacher/homework/:homeworkId` | `TeacherHomeworkDetailPage` | `RecordDetailLayout` | Preserves `TeacherOriginState` from List/Class | 1-click `Review` button on submitted rows; Book/Reading V2/Listening V2/Writing/THCS parity; `<details>` metadata |
| `/teacher/homework/student/:studentId` | `StudentHomeworkProfile` | `RecordDetailLayout` | Returns to Detail with `parentOrigin` + `inspectorStudentId` | Never loops back to same assignment; preserves pagination & breakdown |
| In-place modal → `/result/:resultId` | `ResultDetailModal` | Native `<dialog>` | `"Open full report"` carries `TeacherOriginState` | Teacher overrides `feedbackTiming: 'never'`; `schemaVersion: 5` receipts + Class/Group Writing authority |
| `/teacher/grading`, `/teacher/grading/writing` | `TeacherGradingPage` | `WorkspaceLedgerLayout` + Inspector | 1-click CTA → `WritingGradingPage` with `TeacherOriginState` | THCS tab unlocked (`T-Q36`); `H-087` retired; `WritingGradingPage` stays separate `FocusedStudioLayout` (F20) |
| `/teacher-test-results/:sessionCode` | `TeacherTestResultsPage` | `RecordDetailLayout` | From Class Detail `Class Tests` tab (`TeacherOriginState`) | Native `ReMarkingModal` & `WritingResultDetailModal`; student re-mark notice kept separate |
| `/teacher/results` | `TeacherResultsDashboard` | `WorkspaceLedgerLayout` | Restores date/guest filters via `TeacherOriginState` | Correct route identity (not Home); zero `@mantine/*` |
