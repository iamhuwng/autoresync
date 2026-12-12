# PRD 0064: Student Experience Reimagining

Status: Approved master PRD (2026-12-09; Q1–Q189 and PO review confirmations locked). Discovery is closed. Technical requirements, implementation plan and acceptance criteria follow; no production implementation, release or deployment is authorized by this document.
Created: 2026-12-09
Task number: 0064
Working branch: `feat/student-view-overhaul` (worktree `C:\repos\hocthem-wt-student-view-overhaul`)

## Source references

This PRD consolidates the accepted decisions (Q1–Q189). Where this PRD and an older **design document, feature handoff, or discovery entry** disagree, this PRD wins; where this PRD is silent on visual/interaction details, the linked design authority applies. `AGENTS.md` and `documentation/rules/*` remain binding until explicitly reconciled during implementation (see Section 8 and Section 10). Where the written Q183–Q189 decisions and the simulated phone HTML differ (such as Q183's notification inbox placement), the written decisions govern.

- `AGENTS.md`, `DESIGN.md`, `GLOSSARY.md`
- Decision record (provenance for every Q-number cited below): `documentation/design/student-experience-reimagining-discovery.md`
- Design authority: `documentation/design/student-experience-design-system.md`
- Interactive reference index: `documentation/mockups/student-design-lab.html`
- Feature handoffs: `documentation/design/student-home-design-handoff.md`, `student-homework-design-handoff.md`, `student-library-design-handoff.md`, `student-academic-record-design-handoff.md`
- Phone reference (layout and behaviour, Q189): `documentation/mockups/student-mobile-everyday-review.html`
- Binding rules: `documentation/rules/student-mobile-design.md`, `student-data-loading.md`, `mobile-portability.md`, `navigation.md`, `announcements.md`, `observability.md`, `react-patterns.md`, `codebase-hygiene.md`, `shared-feature-integration.md`, `infrastructure.md`
- Architecture: `documentation/architecture/ui-design-standards.md`, `tavrixui.md`, `homework-solo-practice-architecture.md`, `academic-record/`, `result-view/`, `result-view-permission-matrix.md`, `student-experience-architecture.md`, `student-shell-data-loading.md`, `student-shell-right-rail-architecture.md`, `student-mobile-responsiveness-architecture.md`

## 1. Introduction

The student workspace today is a three-column dashboard shell with a permanent sidebar and right rail. Students use it daily for assigned homework and independent practice, much of it on phones. The current experience is functional but hard to scan: important actions compete with secondary panels, the Library can only match titles, Profile mixes identity with account management, and the phone layout is a compressed copy of the desktop.

This initiative redesigns the whole student workspace as one composed academic workspace — **Warm Ambient Editorial Minimalism** — and adds three capabilities that the redesign depends on: a real search, a personal study agenda, and optional study reminders. It is not a reskin. It must also not break anything: grading, attempts, feedback release, permissions, recovery and the protected test-taking and reading interfaces stay exactly as they are.

## 2. Goals

1. A student can tell within a few seconds of opening any page what needs doing next and how to start it.
2. Every existing student capability remains reachable, with the same permissions and the same academic meaning.
3. Phones get a deliberately designed experience of the same product, not a shrunken desktop.
4. A student can find any study material they are allowed to use, by title, partial word, topic or number, with or without Vietnamese accents.
5. A student can plan their own study time next to their real homework deadlines.
6. One visual language and one set of interaction patterns across all student pages, scoped so Teacher, Admin and protected interfaces are unaffected.

## 3. Users and stories

Primary user: an enrolled student (IELTS and/or THCS school track) who does assigned homework and independent practice, often on a phone.

- As a student, I want Home to show what is live, overdue or due today first, so I do not miss an obligation.
- As a student, I want to inspect an assignment without starting its timer, so I can plan before I commit an attempt.
- As a student, I want to search the whole Library and preview a material before I start, so I pick the right practice.
- As a student, I want to add my own study blocks and class times to an agenda beside my deadlines, so I can plan my week.
- As a student, I want to open any past attempt and see exactly that attempt's answers and feedback in its own scale.
- As a student on a phone, I want to tap a highlighted phrase in my essay to read its comment, and tap a comment to find its phrase.
- As a student, I want my identity (Profile) separate from account controls (Settings), and to edit one field without leaving the page.
- As a student, I want to come back from a test, a book or a result to exactly where I was.

## 4. Scope

**In scope:** the shared student shell and navigation; Home; Agenda and personal events; Homework list and detail; Library, book catalogue and material preview; global search; Academic Record and result history; the shared chrome of the result panel; Profile; Settings; notification inbox placement and study reminders; visual conversion of Courses, Class Detail and other ordinary student pages (delegated, see 5.12).

**Out of scope:** see section 6.

## 5. Functional requirements

Each requirement lists its source decisions. "Phone" means below 768px; "desktop" means 768px and above (SH-9).

### 5.1 Shared shell and navigation

- **SH-1** The student workspace must use one shell (`StudentLayout`) with adaptable presentation. No second production shell and no permanent sidebar or right rail. (Q118–Q123, Q146–Q150)
- **SH-2** Desktop: floating top-left controls (navigation covering Home, Homework, Library, Academic Record, Agenda, Courses, and a contextual enrolled-classes list; avatar and personal menu; compact inline class-code entry submitting directly via Enter or arrow button with no separate expanded panel), a centred compact translucent search pill (sharp text, no text blur, no visible `Ctrl K` label) that becomes prominent on hover and expands to global search on click, and a notification bell in the floating top controls (exact position relative to the top-left controls and centred search pill finalized during shell implementation under Q154). On downward scroll the floating navigation minimises to one reachable icon and restores on activation or upward scroll. Opening any control overlays content without reflow. (Q5, Round 4, Round 8, Q130, Q154, Q183, Home handoff)
- **SH-3** Phone: a compact header with a top-left hamburger, the wordmark and date, and Search and Avatar at the top right. No third header icon. (Q164, Q183)
- **SH-4** Phone: the hamburger toggles a temporary bottom navigation bar with Home, Homework, Library, Academic Record (short label "Records" on phone), and More. It is never permanently docked and never opens as a popover. Opening it must not shift content. (Q164)
- **SH-5** The bottom bar closes after about five seconds of inactivity, on meaningful vertical scroll (beyond a small jitter threshold; prototype uses 24px), on destination selection, on hamburger toggle and on Escape. The timeout pauses while focus is inside it. Closed links are inert. With reduced motion it appears and disappears immediately. Exact timings and thresholds are tunable. (Q169)
- **SH-6** Phone "More" holds secondary academic destinations: Agenda, enrolled classes (contextual list opening Class Detail), Courses and Join a class. Phone "Avatar" holds Notifications, Profile, Settings and Sign out. Search stays only in the header. No control is duplicated across header, More and Avatar. (Q170, Q183)
- **SH-7** Useful capabilities of the old right rail must move to an appropriate destination; none may be silently dropped. (Q130, Q132)
- **SH-8** Overlays follow one contract: inline disclosure for small detail; anchored popover for compact filters; dialog for focused edits and confirmations; slide-over (desktop) or bottom sheet (phone) for contextual inspection; full page for independent or complex work. All overlays keep context, restore focus on close, close on Escape, and respect safe areas. (Q146–Q150, Q172)
- **SH-9** One shared breakpoint at 768px (`< 768px` phone; `>= 768px` desktop stacked/wide layout). Reconcile the existing disagreement across `useScreenSize` (`< 768`), `useMediaQuery('(max-width: 768px)')` CSS/hooks, and `StudentLayout`'s current `<= 1024px` mobile-header/drawer mode. (Q187)
- **SH-10** Agenda, Result history, All books and Settings are normal routes with their own addresses on every screen size. No phone-only routes. (Q188)

### 5.2 Home

- **HM-1** Home is a concise workspace with five modules: Today/Agenda, Needs your attention, Assigned work, Independent learning, Review and improve. It must not duplicate the full content of the owning pages. (Home handoff)
- **HM-2** Desktop uses the single approved "Beside agenda" composition: agenda left, Attention centred right, Assigned work and Independent learning below, Review and improve full width. No layout selector and no per-situation desktop rearrangement. (Q39, Q44, Q123)
- **HM-3** Attention shows up to three items as a centred, widening pyramid, each one tap target with icon, short title and status. Further items open in an overflow overlay. When no items need attention, show a compact positive caught-up state instead of empty cards. The pyramid's styling and geometry are protected and must not be redesigned. (Q31, Q162, Q171)
- **HM-4** Attention ranks: joinable live session first (never hidden in overflow; when multiple live sessions exist, a compact always-discoverable entry surfaces all of them), then overdue and due-today work by earliest deadline, then upcoming work and unreviewed feedback. Feedback is marked reviewed only through supported acknowledgement, never merely by rendering a card. Content derives from real authorized data, never from sample text. (Q19, Q23, Q39, Home handoff)
- **HM-5** Phone order: when something is live, overdue or due today, Attention comes first; otherwise Today comes first with Attention directly below. (Q38, Q165)
- **HM-6** Assigned work shows accurate due/overdue and upcoming counts that open the matching Homework filter. When nothing is outstanding it shows one quiet line ("No homework due · View Homework") instead of zero counts. (Q171, Q174b)
- **HM-7** Independent learning shows the most recently used unfinished activity with real progress, plus a compact manual switcher when additional unfinished activities exist, only when real saved sessions exist; otherwise a relevant accessible material where supported or a Library entry. (Q42, Q46, Round 13, Home handoff)
- **HM-8** Review and improve shows the most recent relevant result in its native scale and opens that exact attempt, with a context switcher for mixed-program students, a meaningful empty state, and trend cues only when comparable history exists. No universal score across unlike scales. (Q37, Q41, Home handoff)
- **HM-9** An ordinary visit to Home must not repeatedly auto-redirect the student into unfinished work. Validated recovery of a genuinely interrupted active session is preserved. (Q129)

### 5.3 Agenda and personal events

- **AG-1** The agenda has exactly two sources: read-only homework deadline markers (using each student's effective deadline) and student-owned personal events. No teacher timetable and no pre-scheduled live sessions belong in the Agenda; active live sessions are surfaced through Attention and preserve existing authorized live-session entry paths. (Q140)
- **AG-2** Desktop Home keeps the integrated Today/Week agenda switcher; phones show a short Today preview on Home linking to the full Agenda route, where Week is a chronological day-grouped list rather than a shrunken time grid. (Q16, Q166, Q188, Home handoff)
- **AG-3** A student can create, edit and delete personal events with title, type, date, start time, duration, optional link to an accessible material, optional repeat and optional in-app study reminder. Times use Vietnam local time. Agenda rows must not display redundant creation metadata such as "manually added". (Q140, Q141, Q174d)
- **AG-4** Repeat options are once, daily, weekly or selected weekdays, always with a finite end date or occurrence count. (Q141)
- **AG-5** Editing or deleting a repeating event asks for scope first: this occurrence, this and future occurrences, or all upcoming occurrences in the series. Past occurrences remain unchanged. Series edits validate atomically across all affected occurrences before saving. (Q142)
- **AG-6** Overlapping or duplicate personal events are rejected at the authoritative write boundary, including for every occurrence of a repeat and for concurrent writes from two devices. Adjacent events are allowed. A rejected save changes nothing: no overwrite, no auto-move, no partial save. Deadline markers do not occupy time. (Q143)
- **AG-7** A personal event is an intention (with an optional planning-only done/skipped state). It never changes homework completion, attempts or grades. Opening a linked material uses that material's canonical authorized entry point and rules. If a linked material becomes unavailable or access is revoked, keep the personal event editable and removable without leaking protected titles or bypassing access checks. (Q145)
- **AG-8** When the day is empty, Today offers direct event creation and never invents urgency. (Q171)

### 5.4 Homework

- **HW-1** Homework is a deadline timeline. Default view is Outstanding; other views are To do, In progress, Awaiting grading, Graded and All. Class, course, material and deadline filters and a local search narrow the same timeline. (Q47–Q62, Q167)
- **HW-2** Ordering: Outstanding groups overdue, today, tomorrow, later days this week, then progressively disclosed later weeks; closed assignments stay inspectable in a separate collapsed group and do not count as outstanding; history views order newest submitted/graded first. Nothing is silently truncated. (Q51, Q53, Q56, Q57, Homework handoff)
- **HW-3** Selecting a row only inspects. It must never create a submission, consume an attempt or start a timer. Start, Resume and Review are explicit actions in the detail (side panel on desktop, bottom sheet on phone). (Q50, Q167)
- **HW-4** Timed or attempt-limited work keeps its existing confirmation before starting. Policy limits and recoverable errors must be distinct; retries must reconcile existing attempt/submission state so an uncertain network outcome never creates a duplicate attempt or silently loses work. (Q54, Q61, Homework handoff)
- **HW-5** Existing attempt and version behaviour is reused unchanged. One assignment is one timeline item; multiple attempts appear as individually selectable segments, each opening that exact attempt. Desktop splits the row bar into distinct tones of the same colour per attempt (Round 16); phones use one neutral unselected tone with only the selected attempt highlighted (Q174a). (Round 16 correction, Q174a, PO confirmed)
- **HW-6** All lifecycle situations in the Homework handoff table are supported with their existing rules: scheduled-not-open, overdue-but-allowed versus closed, attempts exhausted, awaiting grading, graded (visually distinguished with a muted sage row surface regardless of score, never colour alone), optional retake, and Book homework with per-activity progress. (Q55, Q56, Q59, Q60, Homework handoff)
- **HW-7** Scrollable tab rows show an edge fade where more options exist. (Q174c)
- **HW-8** No hidden score or unreleased feedback may leak through rows, counts or previews. (Homework handoff)
- **HW-9** Returning to Homework restores active filters, search query, expanded timeline groups, scroll position and focus; explicit incoming navigation intent overrides remembered state. (Q51, Q62)

### 5.5 Library

- **LB-1** The Library is search-first: one search field, a row of material types, and a Filters control. With no query it shows Continue learning, independent Recent access where supported, a Bookshelf and a short Explore list (backed by the existing recommendation capability after quality and access review, never invented suggestions). An active query or filter replaces that content with results on the same page. (Q63–Q81, Q175)
- **LB-2** Search covers the entire catalogue the student may independently use, not only loaded items. Duplicate entries for the same resource identity are deduplicated while preserving distinct editions and access contexts. Homework-only or class-restricted work never appears as free self-study, including in titles, previews or facet counts. (Q135, Q139)
- **LB-3** Ranking is lexical and predictable: exact title, identifier or edition first; then word and prefix matches; case- and Vietnamese-diacritic-insensitive; known aliases; modest typo tolerance; approved metadata. Meaningful numbers (edition, grade, test, unit) are never silently substituted. No AI or paid dependency by default. (Q136)
- **LB-4** Filters: learning context and material family are independent and shown only where backed by reliable structured metadata; choices combine with OR inside a group and AND across groups, with facet counts reflecting the full matched authorized dataset rather than only the loaded page. Desktop uses an attached popover; phones use a bottom sheet whose apply button shows the live result count. Active filters show as removable chips. (Q69, Q71, Q75, Q135, Q137, Q175)
- **LB-5** Results are compact rows (title, format, questions or duration, one history cue) with relevance-first default and explicit sorts (prototype defaults: Best match, Recently practiced, Title A–Z, Shortest first) and bounded "show more" in stable order. (Q71, Q78, Q81)
- **LB-6** Optional concise query suggestions may appear (Enter commits, Escape dismisses). Loading, partial/provider error, no-match and empty-catalogue states are distinct; access loss fails closed. No-match offers explicit corrections or relaxations and never changes the student's filters silently. (Q77, Q81, Q138)
- **LB-7** Tapping a material or book opens a preview (description, format, duration, own history) with explicit **Practice / Resume** or **Open Book** in a fixed action footer before anything starts. The existing Resume / Start again choice is preserved. Resume is offered only when a real saved session exists. (Q66, Q80, Q176)
- **LB-8** Books: a bookshelf on the Library page and a full "All books" catalogue page (three columns on phones). Only real covers are shown; a book without one shows its title. Books open in the existing reader. (Q78, Q79, Q176)
- **LB-9** Search inside a book appears only where a trustworthy authorized contents summary and a real navigation target exist. Otherwise search finds the book. (Q79, Q137)
- **LB-10** Returning to the Library restores query, filters, sort, loaded extent and scroll position. (Q175)

### 5.6 Global search

- **GS-1** Global search is a lightweight navigation overlay: empty-query shortcuts and authorized recent destinations where supported, plus grouped matches across pages, the student's own homework, enrolled classes and courses, accessible materials (with a full Library query handoff for broader discovery), and permitted record summaries. Selecting a hit navigates to its owning context without auto-launching a test or attempt. Answer keys, unreleased feedback, other students' data and inaccessible titles are excluded. (Q134)
- **GS-2** Library and global search share one material-discovery contract; index/projection updates are owned by canonical publishers, never page mount. Other domains reuse their canonical owners. Partial provider failures stay distinct from no-match. No second data owner. (Q138)
- **GS-3** Search must return zero results the student is not authorized to open — across titles, previews and counts — and fail closed on access loss. (Q134, Q159)

### 5.7 Academic Record

- **AR-1** Lenses: Overview (default, track-neutral — never assumes THCS or IELTS as the student's primary track), THCS, IELTS; Course progress and Book activities sit under More. Authorized history is never hidden because a student changed track. (Q82–Q99, Q89, Q177)
- **AR-2** Overview shows three totals — recorded attempts, distinct assessments, awaiting grading — then three recent results, a compact non-dominant Progressive feedback excerpt (with contextual access to the full narrative, sized so desktop first-screen fit is preserved), a Book activity preview and a link to full history. (Q84, Q90, Q177)
- **AR-3** Every scored result is shown in its native scale (IELTS band, THCS /10, or book activity numeric score such as `9/10`); scales are never blended into one number. When no score applies, a non-numeric status such as `Pending review` is shown instead, keeping pending distinct from zero. (Record handoff)
- **AR-4** IELTS shows directly visible result rows with optional per-skill summary tiles that filter the list. No accordion. (Q92)
- **AR-5** Period is one control (provisional labels pending Open Question 7: All time, Last 3 months, This year); on phones it is a chip that opens a sheet. No permanent record search. (Q93, Q177)
- **AR-6** Result history is its own page: results grouped by month with a track and skill filter. (Q178)
- **AR-7** Opening an assessment-level result defaults to its latest attempt; an explicit attempt link opens that exact attempt; the attempt picker selects any exact earlier attempt. The open result and selected attempt are reflected in the address so Back closes the panel (or steps back cleanly) and returns to the same list position, and Close on a direct entry leaves the student on Academic Record. (Q178, Q185)
- **AR-8** Progressive feedback keeps its existing generation window, refresh cooldown, evidence rules and access to the full narrative from the compact Overview excerpt. (Q90)

### 5.8 Result panel

The canonical result panel (`ResultSlidePanel`, `DeferredResultSlidePanel`, `SharedSavedResultCore`, `BookResultAdapter`) is a protected, mature feature. Only its shared chrome and the navigation gaps below change.

- **RP-1** Keep the right-side slide: 350ms entrance, 250ms exit, type-specific desktop widths (Writing wider), full screen on phones, with reduced-motion respect, focus management/restoration and clean close-animation completion. Do not replace it with a generic dialog. (Q94)
- **RP-2** Phones use the dynamic viewport height so browser toolbars never clip the panel. (Q179)
- **RP-3** Shared chrome: a compact sticky header (title, context, native-scale result, attempt picker, Close) and sticky tabs. Tabs appear only when release state allows. (Q98, Q179)
- **RP-4** The answer map is collapsible. Selecting a number opens Review, scrolls to that exact question and highlights it briefly — including a grouped Reading V2 task that contains the number. This closes a confirmed existing gap. (Q96, Q179)
- **RP-5** Review may offer section jumps and an "Incorrect only" filter where useful, without changing question order or reachability. (Q97)
- **RP-6** Listening and THCS keep authorized saved section recordings inline with their section. No pinned player. No autoplay. (Q97, Q179)
- **RP-7** Writing keeps tasks, prompt, essay, scoring, published comments and release locks. Desktop keeps the essay/comment alignment. Phones show a single-column essay; tapping a highlighted phrase opens its comment in a sheet with previous/next; selecting a comment in Feedback returns to the essay and highlights its phrase (inferred missing from source inspection — verify against production Writing anchors before implementation). (Q99, Q111, Q180)
- **RP-8** Pending and restricted feedback keep canonical release rules: unavailable tabs stay hidden in the shared panel (with permitted overview/summary content and one plain explanation line visible; Writing retains its own existing prompt/release lock behavior per `RP-7`). Book Activity results keep their own dedicated page and Public vs Homework rules, receiving only shared header, Close, spacing and typography/attempt-selector alignment on phones. (Q112, Q181)
- **RP-9** Correct and incorrect are never signalled by colour alone. (Q110)

### 5.9 Profile

- **PF-1** Profile is personal identity only: avatar, name, school and optional personal details, private contact details, and achievements. No account management, no academic statistics, and no learning goals field (dropped by product-owner amendment to Q182; not present in `UserProfile`). (Q100, Q105, Q182 amended)
- **PF-2** Each field group is edited in place (dialog or small sheet). Ordinary editing never replaces the page with the full completion form, and saves only the requested fields. Onboarding stays a separate flow. (Q102, Q106)
- **PF-3** Achievements show a compact earned-badge preview with the full collection on demand. No permanent profile-strength percentage. (Q104)

### 5.10 Settings

- **ST-1** Settings is a separate page reached from the personal menu (Avatar), not a primary navigation item. (Q103, Q182)
- **ST-2** Groups, in order: Sign-in (assigned copyable Student ID; student login setup for eligible students; linked Google account), Teacher invitation (account role upgrade, clearly distinct from student Join Class), Notifications & reminders (existing private Zalo connection/consent and Zalo/email-fallback opt-out controls, plus study-reminder defaults once shipped), Account (Sign out — intentionally repeated here alongside the Avatar menu — and Delete account last). (Q103, Q108, Q109, Q131, Q182, PO confirmed)
- **ST-3** Account deletion keeps its existing behaviour: explicit confirmation, scheduled deletion with a 30-day window, visible countdown and cancellation. The control must be labelled as deletion, not deactivation. (Q131, Q182)
- **ST-4** Existing external notification consent/opt-out controls ship immediately in Settings; the study-reminder controls ship only once the reminder capability exists. (Q109, Q131, Q182)
- **ST-5** Credential eligibility, invitation redemption, external notification preferences and role conversion keep their existing rules. (Q131)

### 5.11 Notifications and reminders

- **NT-1** Phones: an unread dot on the Avatar and "Notifications" as the first row of the Avatar sheet. Desktop: a bell in the floating top controls. Both open the shared notification inbox and read-state (no parallel inbox). (Q144, Q183)
- **NT-2** Study reminders are optional, in-app only, opt-in per personal event or academic obligation (kept distinct from teacher-configured 24h Deadline reminders) with compact lead-time choices and defaults in Settings. They must reuse the shared notification producer/inbox, deliver without requiring an open browser, enforce recipient authorization and retry idempotency, and suppress canceled, stale or completed items. No push, email or Zalo by default. (Q27, Q144)
- **NT-3** All durable student create, save, update, enroll/unenroll, class join, invitation redemption, personal event, profile/settings and account deletion schedule/cancel outcomes must use the shared announcement system (`role="status"` for success/info/warning, `role="alert"` for failures), replacing existing `alert()` calls (such as in `StudentHomeworkListPage.tsx`). (`documentation/rules/announcements.md`)

### 5.12 Courses, classes and other delegated surfaces

- **DL-1** Courses, course catalogue, course detail, Class Detail, retired-material notices (`RetiredMaterialNoticePage`) and other ordinary student pages without a dedicated mockup are converted by the implementing agent using the shared design system. Every supported state and action is preserved and verified. `SubmissionCompletePage` stays visually unchanged under Q184, with its update scoped strictly to return-context handling (`CJ-1`). (Q114–Q117, Q126, Q132, Q184)
- **DL-2** Courses stay a secondary destination. Class joining and course enrolment remain distinct flows. (Q114, Q115)

### 5.13 Connected journeys and state

- **CJ-1** After a test, practice or book, the existing result or completion screen (`SubmissionCompletePage`) stays unchanged; closing it returns to the origin with its context — Homework list and filters, Library results, Course/Class where supported, or Home. Direct launches or unavailable origins fall back to Home. (Q124, Q184)
- **CJ-2** Explicit incoming intent (a link, a search hit, a notification) wins over remembered browsing state. (Q125)
- **CJ-3** A direct link to a panel-eligible result opens Academic Record with the panel on top; closing leaves the student on Academic Record (results opened from Academic Record or Result History return to their originating list). Book Activity and existing standalone result routes keep their distinct target contracts (see Open Question 1). An assignment link opens Homework with its detail open. Stale, deleted or unauthorized deep links fail safely without leaking data; live-session links preserve the `sessionService.setPlayerData()` handshake and pre-navigation existence/active check (`navigation.md` Rules 2 & 4). A signed-out visitor lands on the same target — including query parameters — after signing in. (Q125, Q185)
- **CJ-4** Preserving existing student entry links (`/profile`, `/student/dashboard`, `/result/:resultId`, `/student/results/:sessionCode`, `/student-test-results/:sessionCode`, `?result=`) is an explicit accepted product requirement (Q161), not licence for new legacy compatibility aliases. (Q125, Q161, Q188)
- **CJ-5** Each section owns its states: placeholder rows shaped like the section on first load; prior content stays visible during normal refresh; access loss or revocation clears stale content immediately and fails closed; a failure shows a short message with Retry inside that section only. (Q138, Q186)
- **CJ-6** Remembered view state must not store sensitive academic detail in browser caches and must use the project storage abstraction (`mobile-portability.md`). (Homework handoff)

| Entry / flow | Target | Close / Back behaviour | Restored state & fallback |
| --- | --- | --- | --- |
| Test / practice / book completion | Existing completion or result screen | Close returns to originating workspace | Restores Homework filters/groups/scroll, Library query/facets/scroll, Course/Class where supported, or falls back to Home |
| Panel-eligible result opened from Academic Record or Result History | Result panel on latest attempt (or selected attempt) | Back/Close returns to the originating list (Academic Record or Result History) | Preserves lens, period, History track/skill filters and scroll position |
| Direct panel-eligible result or exact-attempt link (`?result=` / attempt param) | Academic Record + Result panel on that exact attempt (or latest if assessment-level) | Back after attempt switch steps back cleanly or closes panel; Close on direct entry lands on Academic Record | Explicit target wins over remembered state; stale/unauthorized link fails safely |
| Book Activity result link | Dedicated Book Activity result page | Close/Back returns to valid originating workspace where supported | Direct fallback matches existing contract: Library for public-practice Book results; assignment detail or Homework for homework Book results; preserves Book Public vs Homework rules |
| Assignment deep link | Homework + assignment detail open | Close dismisses detail on Homework | Explicit target wins; signed-out visitors preserve full path + query string across sign-in |
| Notification link | The notification's authorized destination, as determined by the shared resolver | Follows target surface's Close/Back rule | Preserves all shared destination-resolver targets (including Homework, results, classes, courses, Book practice and live sessions); live-session links keep `navigation.md` Rules 2 & 4 handshake and active check; signed-out visitors preserve full path + query string |

### 5.14 Functional preservation

- **PR-1** Before any page is converted, a per-surface capability inventory must record: route, current behaviour, target location, permission and status variants, disposition (preserve, relocate, approved retirement, protected) and verification evidence. (Q132)
- **PR-2** Grading scales, attempt identity, completion semantics, feedback release, effective deadlines, exemptions, late flags and recovery must not change as a side effect of visual work. (Q133)
- **PR-3** Any change is classified as presentation, behaviour correction (with source and test evidence) or separately specified capability. (Q133)
- **PR-4** No nonfunctional controls: no UI control or empty-state action (such as Add event or Study reminder toggles) may ship before its backing capability exists. Blockers are reported, never stubbed. (Q127, Q152, Q159)

## 6. Non-goals

- Redesigning test-taking, live waiting room, quiz, practice runtime, book reader, authoring or grading interfaces.
- Any Teacher or Admin interface.
- A teacher timetable, automatic class schedule or pre-scheduled live sessions.
- Changing scoring, attempt, release, enrolment or permission policy.
- AI-based or paid search, OCR, or reading whole PDFs at search time.
- Push, email or Zalo delivery for study reminders.
- A recommendation engine or invented study suggestions.
- A dedicated record search bar.
- Phone-only routes or a second student shell.
- Importing the whole TavrixUI catalogue or overriding the global theme.
- New `@mantine/*` usage (banned; encountered usage is replaced per `codebase-hygiene.md`).

## 7. Design considerations

- **Identity:** warm paper canvas, sage and forest tones, lavender, editorial serif titles with functional sans-serif text, sparse crayon-style marked area headings, curated Home greeting line stable per visit, selective soft surfaces, meaningful whitespace. Avoid corporate KPI dashboards, childish styling, uniform card grids and saturated colour.
- **Tokens:** student-scoped semantic tokens only. The reference palette is in the design system. Four additive warm accents are approved for student scope (apricot `#DFC2AD`, dusty rose `#CFADA8`, honey `#DAC69D`, rosewood `#AC8270`); they extend the palette and never replace existing values. All values pass a contrast check before they are frozen. (Q163, Q173)
- **Density:** compact but comfortable. Desktop favours first-screen fit without clipping or whole-page scaling; phones scroll naturally.
- **Phone reference:** the phone prototype is the reference for layout and behaviour. Remaining pixel polish is routine implementation refinement. Material visual departures need approval. (Q154, Q189)
- **Touch, interaction and motion:** 44px minimum targets; visible focus; no essential hover-only information (hover is supplemental to click/tap, Q43); reduced motion respected; no decorative hover lift or continuous animation.
- **Components:** existing shared primitives first; TavrixUI consulted for new or substantially redesigned UI and adopted selectively with source, licence and accessibility review.
- **Status:** never colour alone.

## 8. Technical considerations (summary)

The full technical requirements follow this PRD after review (including the source readiness audit and data ownership map per Q151). Known constraints from source inspection:

- One `StudentLayout`; shared summary owners; summary-first, detail-on-demand; no per-row history lookups; no writes on page or tab load (`student-data-loading.md`). `StudentLayout` currently activates its mobile header/drawers up to `<= 1024px` (`isMobile || isTablet`), which must be aligned with the single 768px threshold (`SH-9`).
- `/profile` is registered outside `StudentShellRoute` in `AuthenticatedRoutes.tsx` and shared across `student`, `teacher` and `super_admin` (`TeacherProfileView`). Student Profile/Settings must join the single student shell/data provider without altering teacher or admin `/profile`.
- `PrivateRoute.jsx` currently saves only `location.pathname` on unauthenticated redirect (dropping query parameters such as `?result=`), and `LoginPage.jsx` currently sends signed-in students straight to `/student` without reading the saved redirect target. Signed-out continuation (`CJ-3`) requires updating both safely.
- `ResultDetailPage.tsx` already redirects ordinary student `/result/:resultId` visits to `/student/academic-record?result=<resultId>` and renders Book Activity handles through `BookResultAdapter` (while preserving teacher `BookResultAdapter` and teacher/admin `LegacyResultDetailView` handling). Preserve this role and Book split.
- `NotificationBell` is not currently mounted in `StudentLayout`/`StudentSidebar` (`StudentHeader` is unused), though `NotificationBell` already exposes `hideTrigger` and `openHistory`. Its panel settings action currently opens legacy `NotificationSettingsModal` (which edits legacy `user.preferences.notifications` flags and calls `alert()`); student integration must route settings actions to the student Settings page (or suppress the legacy modal trigger) rather than exposing `NotificationSettingsModal` (`ST-2`, `ST-4`, `NT-3`, `PR-4`). Reminders (`NT-2`) must emit committed events through `notifyCommittedEvent(...)` (`shared-feature-integration.md`, where producer migration is currently incomplete) and support scheduled delivery without an open browser.
- Library search today is client-side, title-only, over loaded items with 12-item client paging. Meeting `LB-2`/`LB-3` needs a real search contract chosen after a catalogue and metadata audit.
- The Library's public book readiness row (`publicBookCatalogReadiness`) exposes no cover, learning context or contents index, though `MaterialBookPublicProjection` defines optional `coverUrl` plus `tags`, `testTypeIds` and `nodes`. Audit safe sources; `LB-8` and `LB-9` fall back to title-only until a trustworthy authorized source exists.
- Personal events, recurrence and atomic overlap rejection are new data and need an authoritative write boundary, security rules and a concurrency design. New RTDB nodes or Firestore collections follow `infrastructure.md`.
- The result panel's phone height uses `100vh` today, its width depends on `--sidebar-w`, and `ResultSlidePanel` keeps attempt switches in local state (`activeAttemptResultId`) rather than syncing the URL (`AR-7`).
- New pages, routes and modified actions need feature-registry and tracking entries (`observability.md`); navigation and view-state persistence use the project navigation and storage abstractions (`navigation.md`, `mobile-portability.md`).
- `documentation/rules/student-mobile-design.md`, `documentation/design/student-view-design-standard.md`, `documentation/rules/student-data-loading.md` §2 (right rail) and the older student shell architecture documents describe the current implementation and must be reconciled with this target during implementation. (`student-experience-design-system.md` is already synced to the approved target.)

## 9. Success measures

No numeric targets are set before baselines exist. Success is judged by:

1. Every row of the functional preservation inventory verified in a real browser, with per-slice visual/browser evidence and requirement traceability (Q155–Q159).
2. Every journey in the acceptance matrix passes on desktop and phone with real authorized test accounts, including wrong-user/revoked access, stale responses, reconnect and retry without duplicate outcomes.
3. Search: a frozen real-catalogue query corpus meets agreed relevance and latency targets, with zero unauthorized results across titles, previews and counts. Targets are set after measuring the real catalogue. (Q139)
4. Planner and reminders: no overlapping or duplicate personal events can be saved (including concurrently from two devices); reminders are idempotent across retries and suppress canceled, stale or completed items. (Q143, Q144, Q159)
5. Academic integrity: inspecting an assignment or material never creates an attempt or starts a timer; launch retries never create duplicate attempts; zero hidden-score or unreleased-feedback leakage; bounded reads with no per-row history fanout. (Q61, `HW-8`, `RP-8`, `student-data-loading.md`)
6. No regression in existing student test suites; pre-existing failures are listed separately.
7. Product-owner visual approval of rendered production-candidate pages at 1440px, 1366×768, a short viewport, tablet, 375px and 320px. (Q158)

## 10. Superseded and reconciled requirements

| Earlier position | Now |
| --- | --- |
| Fixed three-column shell with permanent sidebar and right rail (`student-mobile-design.md`, `student-data-loading.md` §2) | Floating shell; useful rail capabilities relocated (`SH-1`, `SH-7`) |
| Mobile is a compressed copy with identical arrangement; `<= 768px` mobile breakpoint and `<= 1024px` drawer mode (`student-mobile-design.md`) | Deliberate phone composition of the same routes/data; single `< 768px` phone vs `>= 768px` desktop breakpoint; intentional horizontal Bookshelf and 3-column phone book grid reconciled (`Q161`, `SH-9`, `SH-10`, `LB-8`) |
| Phone search and personal actions inside the hamburger menu (Home handoff) | Search and Avatar in the header; hamburger toggles the bottom bar (`Q164`, `Q170`, `Q183`) |
| Desktop Join Class expanding into a separate popover panel (`Q8`) | Compact inline class-code entry submitting directly via Enter or arrow button (Round 4) |
| Agenda could show teacher schedule and pre-scheduled live sessions (`Q14`, `Q16`, `Q25`, `Q26`) | Effective homework deadlines and student-owned personal events only (`Q140`) |
| Profile contains login, teacher invitation, external notification settings and deletion | Moved to Settings (`Q103`, `ST-2`) |
| Profile "learning goals" in phone prototype (`Q182`) | Dropped by product-owner amendment (`PF-1`; not in `UserProfile`) |
| Full-page profile completion form for ordinary edits | In-place field editing (`Q102`) |
| Attempt segments in distinct tones on phones (Homework handoff / Round 16) | Desktop keeps Round 16's distinct tones of the same colour; phones use one neutral unselected tone with only the selected attempt highlighted (`Q174a`, PO confirmed) |
| Phone palette experiments 1B and 1C; `student-experience-design-system.md` marking phone composition/accents pending | 1B/1C discarded; everyday composition and four additive accents approved pending contrast check (`Q163`, `Q173`, `Q189`) |
| Record search bar | Not included (`Q93`) |

## 11. Open questions

All product-owner questions are settled. These remaining technical and factual items are resolved in the readiness audit and technical requirements:

1. Exact paths for Agenda, Result history, All books and Settings; how `/profile` separates student shell integration from `TeacherProfileView`; preserving `ResultDetailPage`'s existing student `/result/:resultId` redirect vs `BookResultAdapter` split; and updating both `PrivateRoute.jsx` and `LoginPage.jsx` to honour full path + query continuation across sign-in.
2. Active `NotificationBell` mounting in `StudentLayout` (currently unmounted), routing/suppressing its legacy `NotificationSettingsModal` trigger for students, and the phone inbox surface opened by Avatar → Notifications; plus whether the shared notification producer (`notifyCommittedEvent`) can schedule in-app reminders today and what is missing.
3. Search architecture and where normalisation and ranking run, given real catalogue size.
4. Storage model and enforcement point for personal events, recurrence and atomic overlap rejection.
5. Whether `MaterialBookPublicProjection` / summary-port fields (`coverUrl`, `tags`, `testTypeIds`, `nodes`) are safe, populated and authorized for Library covers and facets.
6. Live verification of Writing comment→phrase anchors (`Q111`), Book Activity results (`Q112`), Listening/THCS audio, which IELTS skills produce results today, and Home's exact `overdue`/`upcoming` and `feedback viewed` acknowledgement definitions (`Q19`/`Q23`).
7. Academic Record metric flags raised in discovery (rolling-365-day "This year", raw count versus distinct tests, THCS history resolving the latest matching test) — verify before freezing labels in `AR-5`.
8. The `ResultSlidePanel` test suite previously failed during setup on an incomplete Firebase mock — rerun and repair or isolate during readiness audit before relying on it.
9. PRD number 0064 is the next free number after PRD0062 and referenced PRD0063 in this repository; confirm no external branch has claimed it.

## 12. What follows this PRD

After product-owner review of this document: (1) technical requirements with the readiness audit and functional preservation inventory; (2) a dependency-ordered implementation plan in phases — shared foundations; Home and Homework; Library and search; Academic Record and result panel; remaining surfaces; planner and reminders in parallel where independent; integrated verification; (3) journey-based acceptance criteria. Production implementation starts only with explicit authorization.
