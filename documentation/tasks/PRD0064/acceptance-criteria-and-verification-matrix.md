# PRD 0064 — Journey-Based Acceptance Criteria & Verification Matrix

Status: Authoritative acceptance specification for [0064-prd-student-experience-reimagining.md](../../../tasks/0064-prd-student-experience-reimagining.md) and [technical-requirements-and-readiness-audit.md](technical-requirements-and-readiness-audit.md).
Date: 2026-12-09
Governing decisions: Q155–Q159 (browser-verified journeys, visual quality, hard correctness/security gates; unverified claims never reported as passed).

---

## 1. Mandatory End-to-End Student Journeys (`Q157`)

Every journey below must pass in a real browser (using local dev/spare authorized student accounts on `http://localhost:5174/login`, plus desktop `1366×768` / `1440×900` and phone `375×812` / `320×812` viewports). Unit tests supplement — never replace — real browser proof.

| ID | Journey | Verification Steps (Desktop & Phone) | Pass Criteria | PRD Coverage |
| --- | --- | --- | --- | --- |
| **J1** | **Home → Homework → Submit → Return** | Sign in as student with due-today & upcoming homework. Verify Home priority (desktop Beside agenda; phone Attention-first when urgent, Today-first when clear). Click Assigned Work due count → inspect assignment row → confirm Start on timed/limited work → submit in protected test runtime → close completion/result screen. | Inspecting row creates **zero** submission/timer; Homework & Home counts update truthfully on return; return lands on originating workspace with filters/scroll restored; deliberate return to Home does not re-trigger auto-redirect loop (`StudentResumeBootstrap`). | `SH-1`–`SH-9`, `HM-1`–`HM-9`, `HW-1`–`HW-4`, `CJ-1`, `CJ-2` |
| **J2** | **Homework Lifecycle, Attempts & Retry Safety** | Exercise all Homework handoff states: scheduled-not-open, overdue-allowed vs closed (collapsed Closed group), attempts exhausted, awaiting grading, graded (muted sage surface + text label), optional retake, and Book homework with per-activity progress. Select V1/V2/V3 attempt segments; simulate network failure on first Start and retry. | Desktop renders distinct tones per attempt segment; phone renders single neutral unselected tone with selected segment highlighted. Each segment opens its exact attempt. Retry reconciles existing submission state with **zero** duplicate attempts. Zero hidden scores or unreleased feedback leak in rows/counts/previews. No `alert()` calls; shared announcements appear with `role="status"`/`role="alert"`. | `HW-1`–`HW-9`, `NT-3`, `PR-2` |
| **J3** | **Library Full-Catalogue Discovery, Books & Return** | Open Library (idle state: Continue learning, Recent, Bookshelf, Explore). Search by Vietnamese title without accents, partial word, typo, and edition number. Apply multi-select OR/AND filters (desktop popover; phone bottom sheet with live count). Tap material → inspect preview (fixed footer) → launch Practice/Resume (verifying Resume/Start New modal) or Open Book → return. Open "All books" (`/student/library/books`). | Search matches beyond initial page; duplicate identities deduplicated; facet counts match full authorized result set; no-match offers explicit relaxation without silently mutating filters; preview starts nothing until explicit CTA; 3-column phone book grid uses title fallback when no real cover exists; returning restores query, facets, sort, loaded extent, and scroll. | `LB-1`–`LB-10`, `SH-10`, `CJ-1`, `CJ-6` |
| **J4** | **Academic Record Lenses, History & Exact Attempt** | Open Academic Record (`/student/academic-record`). Inspect track-neutral Overview (3 totals, 3 recent results, compact Progressive Feedback excerpt + open full narrative, Book preview), switch THCS / IELTS (direct rows + skill tiles, no accordion) / More (Course progress, Book activities), change Period control, open History (`/student/academic-record/history`) with track/skill filters. Open result → switch attempt in header → press Back → Close. | Native scales never blended; non-numeric status (`Pending review`) distinct from `0`; period label matches underlying date window truthfully (`OQ 7`); opening from Record or History restores exact originating list, lens, period/filters, and scroll on Back/Close; attempt switches sync URL (`?result=`). | `AR-1`–`AR-8`, `SH-10`, `CJ-3` |
| **J5** | **Specialized Result Panels & Protected Boundaries** | Open representative results on desktop and phone: Reading V2 (grouped tasks), Listening (multi-section audio), THCS (`/10`), Writing (published + pending/restricted), and Book Activity (public + homework). | 350ms in / 250ms out slide preserved; `100dvh` on phone (zero toolbar clip); `prefers-reduced-motion` static; collapsible answer map scrolls & highlights exact question including Reading V2 grouped tasks (`Q96`); Listening audio inline, no pinned player, no autoplay; Writing desktop alignment preserved and phone bidirectional phrase↔comment works; pending/restricted hides unavailable tabs with one plain line; Book Activity stays on its dedicated page with phone chrome alignment and proper Library/Homework return fallback. | `RP-1`–`RP-9`, `CJ-3` |
| **J6** | **Personal Agenda, Recurrence & Atomic Overlap Rejection** | On desktop Home Today/Week and shared `/student/agenda` (phone chronological Week), inspect read-only homework deadline markers. Create single and repeating (`daily`/`weekly`/`weekdays`, finite bound) personal events with optional linked accessible material. Edit/delete using `this_occurrence`, `this_and_future`, and `all_upcoming`. Attempt overlapping and duplicate saves (including concurrent writes from two tabs/devices). Revoke/remove a linked material and reopen event. | Past occurrences untouched on series edit; any overlap or duplicate (even on a later repeat occurrence or concurrent write) aborts atomically with **zero** partial save/overwrite; adjacent events succeed; deadline markers never block time intervals; personal done/skipped never alters homework completion/grades; revoked linked material keeps event editable/removable without leaking protected title; no "manually added" label; shared announcements confirm mutations. | `AG-1`–`AG-8`, `SH-10`, `NT-3`, `PR-2` |
| **J7** | **Optional In-App Study Reminders (`PR-4` Gated)** | Enable study reminder on a personal event and an academic obligation; configure default in Settings. Close browser tab before fire time; trigger/advance scheduled dispatch; retry delivery; cancel/edit one event and complete one obligation before fire time. | Reminder UI is hidden unless backend is live (`PR-4`, `ST-4`). Due reminders arrive in the shared notification inbox without an open browser; retry produces **zero** duplicates; canceled/edited/completed/stale reminders are suppressed; student study reminders remain distinct from teacher 24h Deadline reminders; no push/email/Zalo sent by default. | `NT-1`, `NT-2`, `ST-4`, `PR-4` |
| **J8** | **Global Search Overlay & Access Boundaries** | Open desktop top-center translucent search pill and phone header Search. Inspect empty-query shortcuts/recents; query across pages, own homework, enrolled classes/courses, accessible materials (click "Search all in Library"), and permitted record summaries; query another student's record, answer keys, unreleased feedback, and class-restricted/private titles. | Selecting any hit navigates contextually without auto-launching a test/attempt; zero unauthorized hits appear across titles, previews, or counts; partial provider failure displays distinct error without hiding healthy groups; access loss clears stale results immediately. | `SH-2`, `SH-3`, `GS-1`–`GS-3`, `CJ-5` |
| **J9** | **Profile & Settings Separation + Multi-Role Isolation** | Open Avatar → Profile (`/profile`) and Settings (`/student/settings`) on desktop and phone. Edit name/school/contact/avatar in place (dialog/sheet); view badges. On Settings verify group order: Sign-in (copy Student ID, eligible login setup, linked Google), Teacher invitation (role upgrade distinct from Join Class), Notifications & reminders (`StudentExternalNotificationCard` Zalo consent & opt-out intact), Account (Sign out repeated here + Delete account with confirmation, 30-day countdown & cancel). Sign in as Teacher/Admin and visit `/profile`. | Ordinary Profile edit never opens full-page `ProfileCompletionForm`; no learning goals field (`Q182` amended); no account controls in Profile; `StudentExternalNotificationCard` preserved; Sign out works in both Avatar menu and Settings > Account; Delete account labeled "Delete" (not "Deactivate") with 30-day cancel flow; `NotificationBell` never opens legacy `NotificationSettingsModal` for students; Teacher/Admin `/profile` (`TeacherProfileView`) is completely unchanged. | `PF-1`–`PF-3`, `ST-1`–`ST-5`, `NT-1`, `NT-3`, `PR-1` |
| **J10** | **Deep Links, Notifications & Signed-Out Continuation** | While signed out, open `/student/academic-record?result=<id>`, `/result/<id>`, `/student/homework/<hwId>`, and a live-session notification link. Sign in as authorized student, then repeat as wrong/unauthorized student. Exercise Avatar → Notifications (phone) and floating Bell (desktop) across Homework, result, class, course, Book practice, and live-session notifications. | Authorized signed-out visitor lands on exact target including `?result=` query params (`PrivateRoute` + `LoginPage`); unauthorized/wrong student fails closed without leaking titles/scores; live-session links run `sessionService.setPlayerData()` + RTDB existence/active check (`navigation.md` Rules 2 & 4); phone Avatar shows unread dot and Notifications first row (no third header icon). | `SH-3`, `SH-6`, `NT-1`, `CJ-2`–`CJ-4` |
| **J11** | **Courses, Class Detail & Utility Pages** | Visit `/student/courses`, `/student/courses/catalog`, `/student/courses/:courseId`, `/student/classes/:classId` (via desktop contextual nav and phone More → enrolled classes), `/material-unavailable/:materialId`, and `/submission-complete`. Join a class via desktop inline code input (Enter/arrow) and phone More → Join a class; request/cancel course enrollment. | Visual identity matches student design system; Join Class and Course Enroll remain distinct; all existing class/course actions and retired notices work; `SubmissionCompletePage` layout is visually unchanged while its return action routes back to originating workspace (`CJ-1`). | `SH-2`, `SH-6`, `DL-1`, `DL-2`, `CJ-1`, `NT-3` |
| **J12** | **Loading States, Failure Recovery & Data Hygiene** | Throttle network on first load, refresh with stale data, simulate section error (e.g., Library fetch failure), and revoke student access/class membership mid-session. Inspect RTDB/Firestore read counts and browser storage. | First load shows section-shaped skeletons; normal refresh keeps prior content visible; section error shows inline message + Retry without blanking page; access revocation clears cached/visible content immediately and fails closed; zero per-row history fanout (`student-data-loading.md`); zero sensitive academic detail in browser storage (`CJ-6`). | `CJ-5`, `CJ-6`, `PR-1`–`PR-4` |

---

## 2. Search Benchmark Corpus Gate (`Q139`, `LB-2`–`LB-6`, `GS-3`)

Before Phase 3 (Library & Search) can close, freeze a real authorized catalogue test corpus (minimum 30 representative queries from the spare/production-mirrored catalogue) covering every category below:

| Corpus Category | Required Assertion |
| --- | --- |
| Exact title / edition / identifier | Exact match ranks `#1`. |
| Partial words & prefix | Intended material ranks within top 3. |
| Vietnamese without diacritics (`de thi lop 9`, `tieng anh`) | Matches accented equivalents (`Đề thi lớp 9`, `Tiếng Anh`). |
| Abbreviations & aliases (`cam 18`, `ielts`, `thcs`) | Matches canonical expanded titles/tags. |
| 1-edit text typo (`enviroment`, `listning`) | Intended material remains discoverable. |
| Numeric edition / grade / test distinction (`Cambridge 18 Test 2` vs `17` / `Test 3`, `Grade 8` vs `Grade 9`) | Exact number ranks above non-matching numbers; numeric tokens are **never** silently fuzzy-substituted. |
| Combined OR/AND facets | Filtered results and facet counts match the full authorized dataset, not only page 1. |
| Catalogue depth | Known eligible items beyond item `#12` are found directly by search. |
| Security & publication boundary | **Zero** homework-only, private, draft, archived, retired, or unauthorized items appear in titles, previews, suggestions, or facet counts. |
| Stale response & error hygiene | Rapid typing never flashes stale earlier results; backend failure shows Error + Retry, never "No results". |

Latency and read-cost budgets must be measured on the real catalogue baseline during Phase 0 and recorded as explicit pass thresholds before Phase 3 completion.

---

## 3. Visual, Responsive & Accessibility Verification Matrix (`Q158`)

### 3.1 Required Browser Viewports
Every converted student page must be visually inspected via real rendered browser screenshots against the approved [Student Design Lab](../../mockups/student-design-lab.html) and [Student Experience Design System](../../design/student-experience-design-system.md) at:
1. **Desktop wide:** `1440×900`
2. **Desktop standard:** `1366×768` (first-screen fit verified on Home, Academic Record Overview without clipping or whole-page scaling)
3. **Short laptop:** `1366×650` (no floating-control/heading collision)
4. **Tablet boundary:** `768×1024` (verifies single `< 768px` vs `>= 768px` breakpoint — desktop stacked layout active at `768px`, phone layout at `767px`)
5. **Phone standard:** `375×812`
6. **Phone narrow:** `320×812` (zero horizontal document overflow; intentional Bookshelf horizontal scroll contained inside its shelf element)

### 3.2 Mandatory Visual & Accessibility Gates
- **Contrast (WCAG AA):** Every student base token and all four additive warm accents (`#DFC2AD`, `#CFADA8`, `#DAC69D`, `#AC8270` + ink/wash pairs) verified >= 4.5:1 (normal text) and >= 3:1 (large text / interactive UI borders/icons) before freezing tokens.
- **Protected visual anchors:** Attention pyramid geometry & styling untouched (`HM-3`); editorial serif headings + functional sans-serif body with clean Vietnamese glyph rendering; sparse marked area headings; curated Home greeting stable per visit.
- **Non-color-only cues:** Every academic status (correct/incorrect, graded/pending/overdue/closed/restricted) includes text and/or icon cues (`RP-9`, `HW-6`).
- **Touch & keyboard:** All interactive controls >= `44×44px` on phones; visible focus ring on all focusable controls; Tab/Shift+Tab/Escape work across floating nav, search, popovers, dialogs, bottom sheets, and ResultSlidePanel; closed mobile bottom dock links are `inert` / non-tabbable and inactivity timer pauses on keyboard focus (`SH-5`).
- **Motion & hover:** `prefers-reduced-motion: reduce` disables slide/fade transitions immediately (`SH-5`, `RP-1`); no essential hover-only information (`Q43`); no decorative hover lift or continuous animation.
- **Product-owner visual sign-off:** Final rendered production-candidate screenshots across all 6 viewports approved by the product owner before release (`Q158`).

---

## 4. Hard Release-Blocking Gates & Requirement Traceability (`Q159`)

Release is **blocked** if any of the following fail:
1. Any row in the Per-Surface Functional Preservation Inventory (`PR-1`) lacks browser verification or drops an existing capability without explicit PO approval.
2. Any unauthorized data, title, preview, count, hidden score, or unreleased feedback leaks (`GS-3`, `HW-8`, `RP-8`).
3. Any inspection action creates a submission or starts a timer, or any retry creates a duplicate attempt or duplicate reminder (`HW-3`, `HW-4`, `NT-2`).
4. Any overlapping or duplicate personal event can be saved (including concurrently from two devices) (`AG-6`).
5. Any nonfunctional/stubbed UI control ships (`PR-4`), any `@mantine/*` import remains in touched student code (`codebase-hygiene.md`), or any `alert()` remains in converted student surfaces (`NT-3`).
6. Any regression appears in existing student unit/integration/security tests, or any pre-existing defect (`ResultSlidePanel.test.tsx`, `OQ 7`) is hidden instead of explicitly resolved or disclosed.
7. Any unverified claim is reported as passed (`AGENTS.md` Live State Before Claims).

### Requirement Traceability Summary
| PRD 0064 Section | Requirement IDs | Verified By |
| --- | --- | --- |
| 5.1 Shell & Navigation | `SH-1`–`SH-10` | `J1`, `J8`, `J10`, `J11`, Section 3 (767px/768px boundary, dock lifecycle, overlays) |
| 5.2 Home | `HM-1`–`HM-9` | `J1`, `J6`, `J12`, Section 3 (Beside agenda, Attention pyramid, caught-up state) |
| 5.3 Agenda | `AG-1`–`AG-8` | `J6`, `J7`, `J12` (two-device atomic overlap test, recurrence, revoked link) |
| 5.4 Homework | `HW-1`–`HW-9` | `J1`, `J2`, `J10`, `J12` (all lifecycle states, desktop vs phone segments, retry) |
| 5.5 Library | `LB-1`–`LB-10` | `J3`, `J12`, Section 2 (30-query corpus benchmark, All Books 3-col grid) |
| 5.6 Global Search | `GS-1`–`GS-3` | `J8`, `J12`, Section 2 (zero unauthorized hits, Library handoff) |
| 5.7 Academic Record | `AR-1`–`AR-8` | `J4`, `J5`, `J10`, Section 3 (first-screen fit, native scales, History route) |
| 5.8 Result Panel | `RP-1`–`RP-9` | `J4`, `J5`, `J10`, Section 3 (`100dvh`, Reading V2 jump, Writing phone sheet, Book adapter) |
| 5.9 Profile | `PF-1`–`PF-3` | `J9` (in-place edits, no goals field, badges, teacher `/profile` isolation) |
| 5.10 Settings | `ST-1`–`ST-5` | `J9`, `J7` (ordered groups, `StudentExternalNotificationCard`, repeated Sign out, 30-day deletion) |
| 5.11 Notifications & Reminders | `NT-1`–`NT-3` | `J7`, `J9`, `J10`, `J2`, `J6` (inbox placement, suppression/idempotency, announcements, zero `alert()`) |
| 5.12 Delegated Surfaces | `DL-1`, `DL-2` | `J11` (Courses, Class Detail, `RetiredMaterialNoticePage`, unchanged `SubmissionCompletePage`) |
| 5.13 Connected Journeys | `CJ-1`–`CJ-6` | `J1`, `J3`, `J4`, `J5`, `J10`, `J11`, `J12` (return table, signed-out continuation, fail-closed) |
| 5.14 Functional Preservation | `PR-1`–`PR-4` | All journeys `J1`–`J12` + Release-Blocking Gates 1–7 |
