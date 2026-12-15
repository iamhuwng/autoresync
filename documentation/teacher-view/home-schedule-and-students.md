# Teacher Home, Teaching Schedule, Students & Student History

Canonical product intent, user journeys, and behavioral invariants for **Teacher Home (`/teacher/home`)**, **Teaching Schedule (`/teacher/schedule`) & Student Study Agenda Projection**, **Teacher Students (`/teacher/students`)**, **Student History (`/teacher/student/:studentId/history`)**, **Student Homework Profile (`/teacher/homework/student/:studentId`)**, and **Teacher Full Report (`/result/:resultId`)**.

---

## 1. Teacher Home (`/teacher/home`)

### 1.1 Product Purpose & Tactile Desk Aesthetic (`F23`)
Teacher Home is a **daily operational triage desk**, not an analytics dashboard or link directory. On arrival, Home must answer three questions in one glance:
1. **What am I teaching or expecting soon?** (Interactive Month Calendar + Fanning Schedule Deck)
2. **What needs my decision or attention right now?** (Self-Folding Decision Inbox)
3. **Where do I pick up my ongoing work?** (Three Tactile Pocket Folders)

Generic "box-and-pill" cards and 1-item placeholder tiles were explicitly rejected (`F23`). Home uses Warm-Matte, interactive desk objects where every visual affordance is directly functional rather than decorative.

### 1.2 Header, Responsive View Switch & Account Isolation
- **Greeting & Date:** Displays a Vietnam-time (`Asia/Ho_Chi_Minh`) greeting (`Good morning` / `Good afternoon` / `Good evening`, `<Teacher Name>.`) paired with the current Vietnam date.
- **Responsive View Switch:** Narrow viewports provide an `Overview | Your work` toggle (`Overview` = Calendar, Schedule Deck, Decision Inbox; `Your work` = Pocket Folders). Layout uses `min-block-size` (never fixed `100cqh`) so the view switch never collides with the greeting down to `320px–375px`.
- **Account Isolation:** Switching accounts immediately resets all in-flight Home fetches (classes, schedule, attention queues, drafts, results) so a prior teacher's data never flashes.

### 1.3 Top Zone — Interactive Month Calendar & Fanning Schedule Deck
Home pairs two bidirectionally synced scheduling surfaces:
- **Interactive Month Calendar (`Asia/Ho_Chi_Minh`):** Monday–Sunday grid with month prev/next controls, `Today` highlight, `Selected day` highlight, and distinct visual indicators for **scheduled events** vs. **homework deadlines**, plus direct header actions **`+ Event`** (seeds the shared create modal with the selected date) and **`Full ↗`** (routes to `/teacher/schedule`).
- **Fanning Schedule Deck (up to 3 stacked cards):** Populates from the selected day's scheduled events and homework deadlines first, then backfills remaining slots (up to 3 total) with the nearest upcoming events/deadlines. Clicking a background card or `Next (x/y)` brings it to the front and syncs the calendar's selected date/month.
  - **Class-targeted scheduled event:** Primary `Open Class →` (Class Detail), secondary `Edit event`.
  - **Saved-group, student, or private event:** Primary `Edit event`.
  - **Homework deadline card:** Shows completion ratio (`submitted/total done`), remaining student count, overdue/due time label, and primary `Inspect →` (Homework Detail).
  - **Truthful States:** Loading, empty (`Nothing scheduled yet.` + `+ Add event`), and error (`Your schedule could not be loaded.` + `Retry schedule`) never fake empty data on failure.

### 1.4 Top Zone — Decision Inbox (Self-Folding Attention Queue)
Surfaces the highest-urgency operational decisions in strict priority order:
1. **Pending Class Join Requests** (up to 2 individual requests, newest first, showing remaining seats or class code + age): inline **`Approve`** / **`Decline`** execute live mutations, show inline confirmation + toast, and smoothly fold the row away; falls back to class-level `Review →` if individual request details have not resolved.
2. **Oldest Ungraded Writing Submissions** (up to 2 rows, or 3 when no join/homework items exist): longest-waiting student submission first, with **`Grade →`** directly into Writing Grading Detail.
3. **Overdue Active Homework Assignments** (up to 2 rows where `dueDate < now` and `submitted < totalAssigned`): shows target, title, completion count, overdue age, and missing count, with **`Inspect →`** into Homework Detail.
- **Deferral & Partial Resilience:** Non-mutating rows (`writing`, `homework`) offer **`Later`** (defers for the current session and folds cleanly). Header counter reflects live open items (`<n> open` / `All clear ✓`). If one source fails, Decision Inbox displays a per-source alert (`<Source> unavailable.` + `Retry attention`) while keeping healthy queues visible.

### 1.5 Bottom Zone — Three Tactile Pocket Folders
Each folder surfaces up to **3 clickable "peeking" sheets** for 1-click resume, plus a clickable pocket to open the full workspace:
- **Drafts (Forest Sage):** Recent THCS and Writing drafts (`THCS` / `Writing` badge) → resumes in editor; pocket opens Materials (`tab: drafts`).
- **Recent Results (Terracotta):** Recent graded student results with formatted score (`Band X.X`, `X/10`, `X/Y`, `%`) → opens Result Detail; pocket opens Grading.
- **Active Classes (Academic Slate):** Active classes (`Name · Code` + student count) → opens Class Detail; pocket opens All Classes.
- **Intentional Omissions & Origin State:** Zero vanity KPI charts, zero onboarding banners, zero `"Coming later"` placeholders, zero Live Sessions entry points, and zero raw internal IDs. Every outbound jump attaches `{ originRoute: 'TEACHER_HOME', originLabel: 'Home' }`.

---

## 2. Teaching Schedule (`/teacher/schedule`) & Student Study Agenda Projection

### 2.1 Canonical Vocabulary, Authority & Targeting
- **Vocabulary:** Always use **Scheduled event** (never *Session* or *Timetable slot*). Live Sessions remain strictly out of scope; no Zalo/Email fan-out in v1.
- **Single Authority:** All teacher schedule reads/writes pass through one authenticated Schedule Worker (`luyentap-teacher-schedule`) backed by Firebase RTDB (`teacher_schedules/{teacherId}`), evaluated strictly in **`Asia/Ho_Chi_Minh` (`GMT+7`)**.
- **One Audience Per Event:** Each scheduled event targets exactly one audience: **Private** (teacher-only; never projected to students or other teachers), **One Class**, **One Saved student group**, or **One Student** — teaching the same lesson to Class 8A and Class 8B creates two separate events so conflicts, edits, and notices stay explainable.

### 2.2 Full Schedule Page & Finite Recurrence
- **Primary View:** Opens on the current Vietnam-time **Week** (Monday–Sunday 7-column grid) with `Today`, period steppers, `Vietnam (GMT+7)` indicator, **`Week | Month`** toggle, and **`+ Add event`**. Every day supports quick `+` creation seeded to that date; **Month** view pairs the month grid with a selected-day agenda list. Below the calendar, a **Recurring series** section lists active repeating series with cadence, audience, upcoming/frozen-past counts, and **`Manage`**.
- **Finite Recurrence Only:** `None`, `Daily`, `Weekly`, or `Weekdays` bounded by occurrence count (`2–180`) or end date (`>= start date`), hard-capped at **180 occurrences**, with a generated-dates preview before submit.
- **Frozen Past Occurrences:** Past occurrences display a **`Past`** lock pill and open read-only with an `Open next upcoming` shortcut when future occurrences exist.
- **Recurring Edit & Cancel Scopes:** `This occurrence`, `This and future`, or `All upcoming` — past dates are never rewritten or removed, and recurring edits plus all cancellations require an explicit **confirmation step** listing affected future dates and how many past dates remain frozen.

### 2.3 Overlap Enforcement, Live Student Projection & Notifications
- **Same-Teacher Overlap (Strict Block):** A teacher cannot double-book themselves across any of their own events (private or assigned); server rejects overlaps (`409 OVERLAP_CONFLICT`).
- **Cross-Teacher Overlap on Shared Students (Soft Warning + Override):** Overlapping assigned events for shared students return a non-blocking soft warning **explicitly naming the conflicting teacher and event** (never anonymous), allowing `Continue anyway`. Private teacher blocks are strictly invisible to other teachers and students; student personal blocks never block teachers.
- **Dynamic Read-Time Projection:** Assigned events project live onto students' Study Agendas using current class/group membership. Leaving a class/group mid-series freezes past occurrences in history while immediately removing future occurrences. Projected events are **strictly view-only** for students (no `Done`/`Skip`) with calm conflict indicators (`Overlap with <Teacher Name>`).
- **In-App Notices & Reminders:** Assigned events include a `Notify students in app` toggle defaulting **ON** for create, reschedule, and cancel (hidden for private blocks; honors student notification preferences; partial-warning toast if notice dispatch fails after write). Pre-event reminders plug into the existing `StudentAgenda` pipeline (15-minute default, student-adjustable per occurrence).

---

## 3. Teacher Students (`/teacher/students`)

### Why the First "Redesign" Was Tier 3 Reimagined
Patching legacy card grids (`StudentCard`/`StudentGrid`) kept card density chaotic, mismatched the Warm-Matte shell, leaked `Done` flags onto `users/$uid/teacherStudentDone`, and duplicated row clicks in row menus. `/teacher/students` was rebuilt onto **`WorkspaceLedgerLayout` + `TeacherContextualInspector`**.

### Intended Layout, Triage & Invariants
- **Top Context:** Compact **3-Metric Strip** (`Active Students`, `Total Students`, `New · Last 30 Days`) + conditional **Pending Class Join Attention Strip** (appears only when `totalPendingClassJoins > 0`, routing directly to the class or `StudentsClassJoinChooserModal`).
- **Primary Triage (`TeacherUnderlineTabs`):**
  - **`Students` (default):** Directory-first ledger (`List` default, `Cards` optional) with search, class filter, grouping (`All | By Class`), status triage (`Active` default | `Done` | `All`), and `TeacherBulkDock` for batch Mark Done / Restore.
  - **`My Requests`:** Student-consented invitation workflow supporting both **class** and **individual-course** destinations, privacy-preserving lookup, duplicate prevention, atomic acceptance fan-out, cancel, and retry.
- **Responsive Contextual Inspector:** Observes `.teacher-workspace-viewport` via `ResizeObserver` (`>= 1120px` docked split column; `700–1119px` modal focus-trapped, scroll-locked slide-over; `< 700px` full-screen sheet; `Escape`/scrim dismiss restores trigger focus). Surfaces class tags with quick add/remove, up to **5** recent visibility-filtered results, `Open Full History`, `Mark Done / Restore`, and `Release Student`.
- **Row `⋮` Menu & Stacking:** Replaced redundant `View student details` with **`Open full history`**; `.is-menu-open` elevates `z-index` so sibling rows never obstruct menu clicks.
- **Per-Teacher `teacher_student_done` Isolation:** Done flags live strictly at RTDB `teacher_student_done/{teacherId}/{studentId}: <positive timestamp>` — never under `users/$uid/`. Add/Remove Class, Done/Restore, and Release use `NativeDialog`/`TeacherConfirmDialog` + shared `toast`.

---

## 4. Student History (`/teacher/student/:studentId/history`), Homework Profile & Full Report (`/result/:resultId`)

### 4.1 Student History — Progressive Analytical Depth (`RecordDetailLayout`)
- **Always-Visible Scope Bar:** Top-level **Program** selector (`IELTS | THCS / THPT | Other`, showing only programs with results) paired with inline **Work Source** filter (`All | Assigned work | Solo practice`). Ledger headings explicitly reflect active scope (e.g., `Assigned IELTS Submissions (13)`).
- **`Overview & History` (Default — Calm First Glance):** 4-signal `StudentSnapshotStrip` separating **Standard Tests** from **Mixed Materials**, `ResultFilters`, and paginated (`20`/page) `StudentHistoryRow` ledger with same-program/same-skill/same-format progression deltas (`+8%` / `-5%`), `Mixed Material` badges, and clean human labels (never `Ielts Reading V2 (Reading)`).
- **`Progression & Skills` (Deep Analysis on Demand):** Slim 4-cell executive ribbon, compact `205px` `StudentProgressionChart` (`Standard Tests | Mixed Materials` toggle, 3-attempt rolling average, hidden skill pills when only 1 skill exists), and adaptive 2-column Bento layout (pairs a single skill card beside `Practice Mix & Pacing` so laptop viewports have zero dead whitespace above the fold).
- **Non-Negotiable Academic & Security Invariants:**
  1. **Never mix scales or formats:** Official Band / Standard Test scores exclude partial/mixed drills (`Band: —` + `Mixed Material` badge); row deltas compare strictly same-program + same-skill + same-format attempts (prevents false `-17%` drops between a 40Q test and a 13Q passage).
  2. **Manual-grading alerts only:** Auto-graded Reading/Listening/THCS attempts must never trigger `Needs grading` / `Needs feedback` alerts.
  3. **Weak Spots threshold (`< 80%`):** Only question types strictly `< 80%` with missed answers appear under `Needs practice`; `>= 80%` render in calm sage under `Strengths`.
  4. **Timezone & Containment:** All date filters and progression labels use `Asia/Ho_Chi_Minh`. Enforce **PRD-0016** ownership checks and **PRD-0041** `classifyTeacherResultVisibility(...).shouldDisplayInTeacherHistory`.

### 4.2 Dedicated Student Homework Profile (`/teacher/homework/student/:studentId`)
Intentionally kept as its own **`RecordDetailLayout`** surface (reached from Homework Detail) rather than redirected to Student History: teachers inspecting a homework assignment want an assignment-grouped, multi-attempt homework ledger (`Homework`, `Completion`, `Average score`, `Late` + expandable attempt rows + `Load more`), `Asia/Ho_Chi_Minh` dates, zero-score safety (`0%` renders as `0%`, never `—`), and exact return passing `parentOrigin` + `inspectorStudentId` so Homework Detail re-opens its inspector on that student.

### 4.3 Teacher Full Report (`/result/:resultId`)
- **PRD-0039 Role Routing:** Non-Book students hitting `/result/:resultId` redirect to `/student/academic-record?result={resultId}` with validated `returnContext`. Teachers and `super_admin` render inside **`RecordDetailLayout`** (`LegacyResultDetailView` or `BookResultAdapter`).
- **Warm-Matte Inspection:** Technical **Source Metadata** (Source ID, ownership resolution source, snapshot vs. current name) tucks into a collapsible `<details>` disclosure instead of front-loading above the score. Preserves Print, PDF Certificate, **PRD-0016** ownership checks, and **PRD-0041** `shouldDisplayInTeacherDetail`.

---

## 5. Cross-Surface Navigation & Origin Return Matrix

| Origin Surface | Action | Destination | State / Return Contract |
|---|---|---|---|
| **Home** (Calendar / Deck / Inbox / Folders) | `+ Event`, `Full ↗`, `Open Class →`, `Inspect →`, `Grade →`, sheet/pocket clicks | Modal / `/teacher/schedule` / Class / Homework / Writing Grading / Materials (`tab: drafts`) / Grading / Result Detail | Attaches `originRoute: 'TEACHER_HOME'` so destinations render accurate back navigation. |
| **Schedule** (Teacher Write) | Create / Edit / Cancel assigned event | Live read-time projection on Student Study Agenda | View-only student display + `15m` reminder pipeline + calm overlap indicators. |
| **Students** (`/teacher/students`) | Row `⋮` → `Open full history` or Inspector → `Full history` | Student History (`/teacher/student/:studentId/history`) | Restores exact `tab`, `search`, `classFilter`, `statusFilter`, `grouping`, `layout`, and `.teacher-workspace-viewport` scrollTop. |
| **Student History** | Click any result row | Full Report (`/result/:resultId`) | Serializes `restoredHistoryContext` AND preserves upstream `parentOrigin` (depth `<= 4`) so two Back clicks return all the way to Students. |
| **Homework Detail** | Student inspector → Homework profile | Student Homework Profile (`/teacher/homework/student/:studentId`) | Returns to Homework Detail with `parentOrigin` + `inspectorStudentId` to re-open on that student. |
| **Homework `ResultDetailModal`** | `Open full report` | Full Report (`/result/:resultId`) | Carries `TeacherOriginState` (defaults to `TEACHER_HOMEWORK`). |
