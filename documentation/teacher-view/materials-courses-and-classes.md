# Materials, Courses, and Classes — Teacher View Source of Truth

Canonical user intent, visual contracts, authoring handoffs, and cross-page connections for **Teacher Materials (`/lobby`, `/teacher/materials`)**, **Teacher Courses (`/teacher/courses`, `/teacher/courses/:courseId`, Option 2 Inline Material Inspector & `/material/:materialId`)**, and **Teacher Classes (`/teacher/classes`, `/teacher/classes/:classId`)**.

---

## 1. Teacher Materials (`/lobby` & `/teacher/materials`)

### 1.1 Core Browsing Journey (1-Column Arrival → 2-Column Extended Browsing)
Teachers land on Materials to scan, filter, create, assign, or organize tests, passages, listening parts, drafts, and books without visual clutter:
1. **Default Arrival (`data-browse="false"`, 1-Column Stacked):** The Hardcover Book Cover Flow shelf sits centered above a single-row **Layered Paper Stack** of 6 folder tabs (`My Content`, `Public Library`, `Drafts`, `Reading Passage`, `Listening Parts`, `Book`). Each tab loads its first page (up to 25 items) inside the `#FFFEFA` matte sheet with a pinned Search/Filter bar and Editorial Ledger rows. No `"Load more"` button or `"N loaded"` counter clutter appears.
2. **Extended Browsing (`data-browse="true"`, 2-Column on Desktop/Landscape Tablet `≥ 980px`):** Scrolling, wheeling, or keying (`PageDown` / `End` / `ArrowDown`) to the bottom boundary auto-loads the next page and shifts the Book Cover Flow compactly to the **left column** while expanding the catalog sheet on the **right**, keeping the visible `.material-list-row` anchored so the list never jumps. Portrait tablets and narrow viewports remain single-column.
3. **Stability & Clean Reset:** Clicking rows, row actions, filter controls, book covers, or modals keeps 2-column browsing stable. Clicking outside both the catalog sheet and the left shelf (or blurring a focused **empty** search input) resets in sync to 1-column + first page in memory; a non-empty search query preserves 2-column browsing.
4. **Scroll & Tab Seam Discipline:** Tabs stay on a single horizontally scrollable row with edge scroll-fades (never wrapped onto multiple rows); `.teacher-materials-results` uses `scrollbar-gutter: stable` and `overscroll-behavior: contain` so pinned toolbars and sticky column headers never jitter or clip item counts.

### 1.2 Unified Editorial Ledger, Visual Taxonomy & Row Geometry
- **Shipped Standard:** All 6 tabs render inside `MaterialListView` (`actionLayout="ledger"`, `showLoadedCount={false}`) using a **fixed 4-column list-row grid** (`MATERIAL | ITEMS | UPDATED | ACTIONS` — never widened 1-column cards), fixed action-rail slots independent of button text or `Assign HW` presence, 2-line title clamp with native `title` tooltip, checkbox-free row click selection, calm packed outline icon action rail (`BookIcon`, `SwapIcon` for Change Mode, `AlertTriangleIcon` for `fix-broken-refs`), and uniform `Dec 8, 2026` dates (`en-US` short month). Separate legacy card grids for `Drafts` and `Book` are permanently retired.
- **Semantic Visual Taxonomy (`materialVisualTaxonomy.js`, `materialListAdapter.js`, `MaterialListRow.jsx/.css`):**
  - Leading geometry: **`5px` semantic left accent strip** + **`44px × 44px` icon tile** + **`20px` icon**.
  - Canonical mappings: `thcs` → `school`/`sky`, `readingV2` → `reading`/`rose`, `listeningV2` → `listening`/`mint`, `ieltsReading` → `reading`/`rose`, `ieltsWriting` → `writing`/`lavender`, `genericTest` → `test`/`indigo`, `draft` → `draft`/`peach`, `incomplete` → `incomplete`/`incomplete` (overrides family when incomplete).
  - **Forbidden:** Row-index color rotation, `HomeIcon` for tests, or placing action icons in the leading taxonomy slot.

### 1.3 Filters, Bulk Selection Matrix, Listening Parts & Book Workflow
- **Icon Filter Groups (PR `#447` `F13`):** `Skill`, `Visibility`, and `Draft Type` filters use compact icon toggle groups (`IconFilterGroup` with `aria-pressed` & tooltips) matching the `Private / Public / Archive` icon style used on Reading Passage, Listening Parts, and Book tabs. `Create New Test` stays in the same toolbar row using Test Type blocks (no coarse IELTS/THCS dropdown).
- **Bulk Selection Scope & Tab Action Matrix:**
  - Selection works across all 6 tabs (`My Content`, `Public Library`, `Drafts`, `Reading Passage`, `Listening Parts`, `Book`); switching tabs or filters prunes deselected/unmatched IDs.
  - Selecting rows raises the floating dark-sage `MaterialSelectionToolbar` dock without injecting checkboxes into rows; clearing selection restores focus to the first selected row (or fallback anchor), and outcomes announce via shared `toast`.
  - **Type-Aware Bulk Rules:** Mixed-type homework assignment executes sequentially (never a single batch transaction; stops retries on uncertain response); Reading V2 removal reviews one master at a time; Listening Parts composition requires **2–4 published parts**; Book archive updates metadata status.
- **Reading Passage & Listening Parts Sub-Panels:**
  - Reading Passage exposes `Private / Public / Archive` scopes and hands off to Reading V2 Master/Passage authoring and removal confirmation modals.
  - `ListeningPartsPanel.tsx` renders inside the same paper sheet with `All Parts` / `Part 1–4` filter chips, `Private / Public / Archive` scopes, `ListeningPartArchiveModal`, `ListeningPartRestoreModal`, `ListeningV2MasterArchiveModal`, and `ListeningPartsBulkToolbar`. Sticky controls never overlap `.material-list-view__header`.
- **Book Workflow & Archive Rules (PR `#447` `F12`, `F15`):**
  - Hovering or focusing a Book row opens a viewport-clamped portal tooltip (`216×276`) previewing its hardcover image (`F12`).
  - Archiving a Book requires `visibility === 'private'` first (except `super_admin`) and uses warm `TeacherConfirmDialog` (zero `window.confirm`) with focus restoration.
  - `bookValidation.service.ts` skips broken-ref blocking when `metadata.status === 'archived'`, and `database.rules.json` allows `status: 'archived'` on zero-revision PDF drafts (`bookRevision: 0`, `sourceSetRevision: 0`) plus owner cleanup of catalog summaries so archiving never falsely fails.

### 1.4 Authoring Entry, Removal & Summary-Only Listing Contracts
- **Creation Entry (`/lobby` → `TestCreationModal`):** Single shared creation modal handles family/skill branching → THCS setup inside the same modal (`F14` Warm-Matte Forest Sage, metadata above quick-start row, SVG icons for `From Template`/`Paste Text`/`Start Blank` with zero emojis, rotating SVG chevron for `Advanced Settings`) and Reading V2 into Studio. Never reintroduce a pre-selection creation page or a second THCS-only modal.
- **Reading V2 Master Removal Contract:** Before writing, resolve `reading_v2/material_metadata/{materialId}` (`ownerId`, `compositionId`) + `reading_v2/full_test_compositions/{compositionId}`; never fall back to acting UID; emit `reading_v2_master_remove_preflight` / `reading_v2_master_remove_blocked`; run a single atomic master update + separate linked-passage archive calls & audit events.
- **Listening V2 Master Collection Editing Contract:** Published Masters and collection drafts open `ListeningV2MasterEditModal` (not raw multi-part Studio); scratch drafts and standalone Parts open Studio; direct `/teacher/listening-v2/materials/:testId/revise` and `/drafts/:testId` routes classify via `listening_v2/material_metadata/{testId}` first.
- **Summary-Only Catalog Reads & Diagnostics:** Lobby cards (`useTeacherTests`, `useTestFilters`, `materialSummaryPort.service.ts`) read strictly from summary indexes (`by_owner_family/{teacherId}/assessment` for published `My Content`, `by_visibility_family/public/assessment` for `Public Library`; `useTeacherDrafts` lazy-loaded on `Drafts` tab) with bounded pagination — **never** hydrate canonical drafts, projections, or answer keys on list render, and never render permission/contract failures as empty lists. Backend catalog/producer-registry authority lives in [`universal-material-summary-integration.md`](../architecture/universal-material-summary-integration.md).

### 1.5 Meaningful Material Tags (Product Intent & 3-Lane Contract)
- **Rejected Pattern:** Showing raw internal badges (`Source unknown`, `Reading V2`, ad-hoc structural chips) in user-facing tag slots, or letting an LLM freely invent flat tags (causes synonym drift and prompt bloat).
- **Product Intent:** Tags exist primarily so **AI can deterministically retrieve and recommend materials** by mastery gaps, difficulty (Zone of Proximal Development), and time budget.
- **3-Lane Architecture:**
  1. **Deterministic Structural:** Parsed from JSON/title rules (`TFNG`, `Part 4`, `Grade 9`, `Cambridge 14`) — zero LLM cost, 100% accurate.
  2. **Closed Mastery Axes (AI classifies, never invents):** `format:*` (aligned 1:1 with `normalizeFeedbackQuestionType`), `grammar:*`, `topic:*`, `writing-genre:*` — weighted with `count` and `coverageRatio`.
  3. **Semi-Open Discovery Axes (`provisional → canonical` graduation at `≥ 3` uses):** `subtopic:*`, `vocab-domain:*`, `source:*`, gated by a Stage 0 Focus Check so comprehension passages do not receive noisy grammar tags.
- **Composite Roll-Up & UI Restraint:** Full Tests and Books roll up child passage/part tags automatically; Teacher Lobby rows display only **2–3 high-signal human pills**.

### 1.6 PR `#447` Materials Refinements (`F11`–`F16`)
- **`F11`:** Synced `.teacher-materials-stage` font family and sizing with Teacher Workspace tokens.
- **`F12`:** Added Book row hover/focus cover-preview portal tooltip.
- **`F13`:** Converted `Skill`, `Visibility`, and `Draft Type` selects into icon filter groups.
- **`F14`:** Polished THCS-THPT creation modal onto Warm-Matte Forest Sage tokens.
- **`F15`:** Replaced `window.confirm` with `TeacherConfirmDialog` on Book archive + fixed RTDB rules and `needs-repair` validation.
- **`F16`:** Fixed Reading V2 Auto AI `gemini-request-failed` (`thought: true` part filtering, diagnostics) and guarded `/audit_logs` & `ReportingService` against unauthenticated writes.

---

## 2. Teacher Courses (`/teacher/courses`, `/teacher/courses/:courseId`) & Option 2 Material Inspection

### 2.1 Courses List & Course Profile
- **Courses List (`/teacher/courses`):** `WorkspaceLedgerLayout` inside `TeacherShellRoute`. Retired legacy glass `CourseCard` grid, `window.confirm`, duplicate `<h1>`, and banned subtitle.
- **Course Profile (`/teacher/courses/:courseId`):** `RecordDetailLayout` with 4 real tabs:
  1. **Modules (`modules`):** `ModuleList` / `ModuleItem` with warm `NativeDialog` modals (`ModuleEditor`, `MaterialSelectorModal`, `ModuleSessionModal`, `PracticeSettingsModal`, `CourseBookPlacementModal`, `CourseBookPrepareAction`) and sync banners. Failed module delete/rename results surface via `toast.error`.
  2. **Classes & Requests (`classes_requests`):** Replaces legacy hardcoded `0 Active Students` / dead Students tab with **real linked classes** (loaded without unindexed `/class_course_links` RTDB queries) and `RequestReviewList` for pending enrollment requests.
  3. **Announcements (`announcements`):** `CourseAnnouncementEditor` (zero `window.alert`) supporting legacy HTML passthrough and clean markdown rendering, with `targetClassIds` audience badges.
  4. **Settings (`settings`):** Working **Archive**, **Restore**, and **Delete** (`archiveCourse`, `restoreCourse`, atomic `hardDeleteCourse`) backed by `TeacherConfirmDialog`; every lifecycle action verifies `res.success` before mutating UI state or navigating away.

### 2.2 Option 2: Inline Course Material Inspector vs. Direct `/material/:materialId`
- **Why Option 2 Replaced Legacy Hops:** Clicking a module material used to force a full-page hop to a standalone legacy `MaterialProfilePage` that dropped metadata for THCS-THPT, Writing, Reading V2, and Listening V2 Parts.
- **Inline Inspector (`CourseMaterialInspector.tsx`):** Clicking a material inside Course Profile opens `TeacherContextualInspector` (`mode="split"` on wide screens, overlay on narrow screens) **without leaving the course context**.
- **5-Family Normalization (`courseMaterialResolver.ts`):** `loadResolvedCourseMaterialDetail` + `normalizeCourseMaterialRecord` unifies metadata, duration, counts, visibility, ownership, usage count, and edit-route resolution across `thcs-thpt`, `writing`, `reading-v2`, `listening-v2-part`/`listening-v2-full-test` (preserving `snapshotVersionId` pins), and `classic-ielts-general`.
- **Direct `/material/:materialId` Parity:** Direct visits render inside `RecordDetailLayout` using the exact same `CourseMaterialDetailContent`, `CourseMaterialActions`, and `courseMaterialResolver`, forwarding `testId` into `CreateSessionModal` and honoring `TeacherOriginState` back-navigation.

---

## 3. Teacher Classes (`/teacher/classes` & `/teacher/classes/:classId`)

- **Urgency-First Classes List (`/teacher/classes`):** `WorkspaceLedgerLayout` powered by `getTeacherClassesWithMembers(user.uid)` so real `pendingRequestCount` urgency and honest fetch error states surface upfront (never display raw `pending_approval` enums; hide `Link Course` on archived rows).
- **Class Detail (`/teacher/classes/:classId`):** `RecordDetailLayout` with 3-level breadcrumb `Home › Classes › {className}`, deterministic `TeacherOriginState` return (`← Back to Classes` or `← Back to Students`), and 5 tabs:
  1. **Roster (`ClassRosterTab.tsx`):** Pending join requests (Approve / Reject) + Active Roster with **student avatars left of name and email (PR `#447` `F21`)** guarded against stale async loads (`avatarGenRef`). For non-owner `super_admin` viewers, Approve/Reject stay disabled with truthful owner-only copy.
  2. **Courses (`ClassCoursesTab.tsx`):** Linked courses with `LinkCourseModal` and `ExtendCourseModal` (warm `NativeDialog` + `reqIdRef` stale-response guard). Course sync tracks failed material/module updates and surfaces `toast.error`/`toast.warning` truthfully.
  3. **Homework (`ClassHomeworkTab.tsx`):** Lazily hydrates `useHomeworkList` only when `activeTab === 'homework'`; launches `HomeworkAssignmentFlow` scoped to the class.
  4. **Class Tests (`ClassTestsTab.tsx`):** Displays test assignments with submission progress bars; `View Results` navigates to `TEACHER_TEST_RESULTS` carrying `TeacherOriginState` (`tab: 'assignments'`) so back returns directly to Class Tests.
  5. **Settings (`ClassSettingsTab.tsx`, PR `#447` `F22`):** Clean TavrixUI spec-strip (`Class Code` copy button, Status dot badge, Capacity meter with `<85%` / `85–99%` / `100%` tones, Vietnam Created date, Late Join & Require Email badges), embedded **`ClassExternalNotificationSettings`**, and Pause / Resume / Archive / Restore / Delete controls via `TeacherConfirmDialog`.

---

## 4. Cross-Page Handoffs & Non-Negotiable Invariants

| Origin Surface | Destination | Carried State / Params | Expected Return Behavior |
|---|---|---|---|
| Teacher Home (Drafts folder) | `/lobby` (`TeacherLobbyPage`) | `location.state.tab = 'drafts'` | Opens directly on `Drafts` tab. |
| Course Profile (`Modules`) | Inline `CourseMaterialInspector` | `materialId`, `materialKind`, `snapshotVersionId`, `titleSnapshot` | Closes split/overlay without leaving Course Profile; optional full-page hop preserves version pins. |
| Students (Pending Join strip) | `/teacher/classes/:classId` | `TeacherOriginState` (`originRoute: 'TEACHER_STUDENTS'`) | Back button renders `← Back to Students` and returns to Students. |
| Class Detail (`Class Tests`) | `/teacher-test-results/:sessionCode` | `TeacherOriginState` (`originRoute: 'TEACHER_CLASS_DETAIL'`, `tab: 'assignments'`) | Back button returns directly to Class Detail on the `Class Tests` tab. |
| Class Detail (`Class Tests`) | `/lobby/:sessionCode` | `{ sessionCode: classData.classCode }` | Opens Materials scoped to assign a test/quiz to that class. |

**Non-Negotiable Invariants:**
1. **Archived Read-Only Enforcement:** Archived classes replace masthead actions with `Restore Class` and disable Roster, Courses, Homework, and Class Tests mutations (keeping `Restore` and `Delete` active).
2. **Stale-Response Guards Everywhere:** Async loaders (`CourseMaterialInspector`, `MaterialProfilePage`, `TeacherClassDetailPage`, `LinkCourseModal`, `ExtendCourseModal`, avatar fetches) increment a generation ref and ignore stale resolutions.
3. **Single-Source Material Normalization:** Any new material family added to Courses must be normalized in `courseMaterialResolver.ts` so both the Option 2 Inline Inspector and direct `/material/:materialId` stay in lockstep.
