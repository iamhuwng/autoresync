# Student Data-Loading Rule

> **Reconciled with PRD 0064 (2026-12-09):** Updated for the adaptable `StudentLayout` shell (retired `StudentRightRail`), `useStudentAgenda`, fail-closed positive allowlists, `PERMISSION_DENIED` cache invalidation, and `studentViewState.service.ts` sanitization. See [`documentation/student-view/README.md`](../student-view/README.md) for the full student workspace documentation hub.

Use this rule for every change that touches student shell pages — Home, Agenda, Homework, Library & All Books, Academic Record & History, Profile, Settings, Courses, Course Detail, Class Detail — or any student-facing tab/list/overlay data-loading path. The goal is to stop new work from reintroducing duplicate data owners, broad scans, per-item enrichment loops, write-on-read behavior, silent stale caches on permission loss, or full blocking reloads on revisits.

Companion docs:
- [`documentation/student-view/README.md`](../student-view/README.md) (canonical PRD 0064 student documentation hub)
- [`documentation/student-view/data-loading-caching-and-security.md`](../student-view/data-loading-caching-and-security.md)
- [`documentation/student-view/shell-navigation-and-overlays.md`](../student-view/shell-navigation-and-overlays.md)
- [`documentation/rules/student-mobile-design.md`](./student-mobile-design.md)
- [`documentation/architecture/results-academic-record.md`](../architecture/results-academic-record.md)

## 0. Review Gate

Reviewers block merge for any student data-loading change if any required artifact is missing:
- the canonical data owner for the surface
- the summary-vs-detail contract for the surface
- the refresh policy after first successful load
- the exact data path or read model being used
- the relevant rule, pattern, and architecture citations
- the verification scenarios that prove the surface avoids duplicate ownership, N+1 enrichment, and blocking revisits

Missing any of the above means the task is not review-complete.

## 1. Required Before Coding

Every student data-loading task must name:
- the exact route, page, widget, tab, or list surface
- the canonical data owner
- whether the surface consumes summaries/read models or full detail
- the exact data path(s) read
- whether any secondary enrichment is required
- the refresh model after first success
- the exact tests to run or add
- the exact docs to update
- the explicit non-goals

If any of those are missing, the task is not ready.

## 2. Single Data Owner

Shell-owned shared data must not be fetched again in page code.

Required rules:
- shell-shared data has one owner
- the shell owner lives in `StudentShellDataProvider` (`src/context/StudentShellDataContext.tsx`, backed by `useStudentShellData` and mounted in `StudentShellRoute` and the student `/profile` wrapper) and is consumed by `StudentLayout`, floating shell chrome (`StudentShellOverlays`, `GlobalSearchOverlay`), and child pages via `useResolvedStudentShellData()` / `useResolvedStudentHomeworkList()`
- floating shell chrome (enrolled classes flyout, live session bar/badge, notifications, Global Search) and page-level consumers (Home, Agenda, Homework, Academic Record, Courses) read from the same shell owner for the same dataset (the legacy `StudentRightRail` is retired in PRD 0064)
- personal agenda and study reminder preferences share a single hook/cache owner: `useStudentAgenda(studentId)` (`src/hooks/useStudentAgenda.ts`, backed by `studentAgenda.service.ts` and `subscribeStudentAgendaChanges`), shared across Home, Agenda, Homework, and Settings; capability probes (`agendaAvailable`, `remindersEnabled`) start fail-closed (`false`) so disabled or unreachable capabilities never mount stub controls (`PR-4`)
- background route-module/data prefetching lives centrally in `src/context/studentShellPrefetch.ts` and reuses the same module caches rather than creating competing owners
- page code may derive selectors from shell-owned data, but it must not instantiate a second overlapping loader for the same source (for example, never re-subscribe to active class live sessions on a detail page when `StudentShellDataProvider` already owns `classLiveSessions`)

If the same student dataset is shown in shell chrome and in page content, the read happens once.

## 3. Host Owns Tab And List Data

Student tab hosts fetch base datasets once. Tab panels do not independently query list data on mount.

Required rules:
- the page host owns the base dataset for its tabs and major list surfaces
- child tabs receive filtered, grouped, or selected views of host-owned data
- tab switches must not create a new list-data owner unless the surface is a genuine detail drill-down

For Academic Record specifically:
- `AcademicRecordPage` owns the base results, THCS progress, and Progressive Feedback datasets (backed by shared module caches in `src/components/student/academic-record/`) while consuming shared homework/release state from `StudentShellDataProvider`
- `Overview`, `THCS`, `IELTS` (including its Reading/Listening/Writing/Speaking skill filter), `By Course`, and `Book Activities` surfaces are selectors or presentational views over host-owned data
- `AcademicRecordHistoryPage` (`/student/academic-record/history`) reuses the same module cache and authorized result filtering rather than inventing an independent schema
- Period filters (`Last 3 Months`, `Last 12 Months`, `All Time`) must not suppress or corrupt period-independent features (such as Progressive Feedback authorization, active live sessions, or full-history navigation)

## 4. Summary First, Detail On Demand

Lists and widgets use summary DTOs or student-safe read models first. Full records load only for detail.

Use summary/read-model payloads for:
- list rows
- tab counts
- lightweight progress views
- recent activity widgets
- review queues

Reserve full detail for:
- opening a result panel
- entering an editor or grading surface
- explicit drill-down flows

If a summary or projection exists, student list surfaces must not default to the full canonical record.

## 5. No Write-On-Read

Page mount, tab switch, or list load must not repair, backfill, or mutate persistent student data.

Forbidden shapes:
- writing missing projections during render or mount-time reads
- repairing indexes during tab switches
- storing derived summary data as a side effect of list rendering
- treating page load as an acceptable place to backfill persistent data

If a read model requires backfill or lifecycle maintenance, that responsibility must live in the canonical write/update pipeline or in an explicit maintenance flow.

## 6. No Broad Top-Level Scans

Student views must not scan broad top-level nodes such as `classes` or `tests` and then filter client-side just to find the student's subset.

Required rules:
- read from a student-owned index, membership path, or bounded query
- keep read scope aligned to the current student and surface
- if a direct student-safe projection does not exist, the task must call out the missing read model before adding more client-side filtering

Broad scans that happen to work for a tiny dataset are still defects.

Current repo anchor for student class surfaces:
- `getStudentClasses()` should read `student_classes/{studentId}/{classId}` as the student-owned membership projection
- fallback scans of top-level `classes` are legacy compatibility behavior only and must not be the long-term steady-state design
- class enrollment, approval, removal, and delete flows own projection maintenance; student page loads must not repair missing membership rows
- `student_classes` rows may outlive a soft-deleted or missing canonical class if best-effort cleanup fails; student readers must verify `classes/{classId}` exists and is not `status: 'deleted'` before exposing the class

## 7. Bulk Enrichment, Never Per Card

Secondary data such as history, progress, or attempts is fetched once and joined in memory. It is never fetched once per card.

Required rules:
- fetch the base list once
- fetch the relevant student history once
- build a local index keyed by the join field
- enrich the list in memory

Forbidden shapes:
- `array.map(async item => fetchSecondaryData(item.id))`
- one result-history lookup per library card
- one progress read per tab row when the same history dataset can be shared

## 8. Revisit Behavior, Fail-Closed Allowlists & `PERMISSION_DENIED` Cache Invalidation

After the first successful load, revisits keep prior content visible while refreshing in the background — **except** when authorization is lost or not yet verified.

Required rules:
- **Stale-while-revalidate on normal revisits:** a previously loaded lens, tab, or list preserves its last good content; refresh indicators stay lightweight once usable data exists; full blocking loaders are reserved for first load when no usable cached data exists. Switching `Overview -> THCS -> IELTS -> Overview` must not behave like a first visit.
- **Transient errors vs. `PERMISSION_DENIED` (`CJ-5`):**
  - On transient network / `5xx` errors, preserve already-rendered cached rows and surface an inline error state with an explicit **Retry** action.
  - On `401`, `403`, `PERMISSION_DENIED`, or auth loss, **immediately clear** cached student rows (`clearAcademicRecordCachesForStudent`, `clearStudentMaterialSearchCache`, `clearStudentAgendaCache`, course/class caches), reset React state to empty, and close any open detail or preview overlay referencing stale records. Never continue displaying revoked data behind a warning banner.
- **Fail-closed positive allowlists:** Homework feedback release gating, Library/All Books catalog visibility, and Global Search destinations MUST enforce `ready && allowedIds.has(id)` inside shared service/selector boundaries before rendering or opening previews (e.g., `filterAuthorizedAcademicResults`, `buildReviewAndImprovePrograms`, `DeferredResultSlidePanel`). Unreleased homework scores, locked results, or unpublished/revoked materials must never leak through counts, previews, Progressive Feedback, or deep links.
- **Lightweight view-state hygiene (`studentViewState.service.ts`):** Persist only non-sensitive UI view state (`query`, `filters`, `sort`, `expandedGroups`, `scrollY`, `lens`, `period`, `loadedCount`) via `sessionStore`; strictly reject sensitive academic fields (`answers`, `score`, `band`, `grade`, `feedback`, `essay`, `submission`, `transcript`, `protectedTitle`).
- **Agenda & timezone authority:** Personal agenda writes go exclusively through the `StudentAgendaObject` Cloudflare Durable Object (`cloudflare/student-agenda-object.ts`); `/student_agenda/$studentId` in RTDB is a read-only owner mirror (`.write: false`). All day/week bucketing and midnight rollover logic must use explicit `Asia/Ho_Chi_Minh` helpers from `studentAgenda.service.ts`.

## 9. Read-Model Lifecycle Must Be Defined

If a summary/read model exists, its write, update, and backfill lifecycle must be defined alongside the canonical source.

Every read-model task must state:
- the canonical source of truth
- who creates the summary
- who updates the summary when canonical data changes
- how missing or stale summaries are detected
- how backfills are run outside of student page mounts

Student pages are consumers of read models, not silent repair workers for them.

## 10. Self-Check Before Review

Before requesting review, answer all of these:

1. Duplicate shell ownership check: did any page or widget instantiate a loader for data already owned by `StudentShellDataProvider` or `useStudentAgenda` on the same surface?
2. Per-item enrichment loop check: does any card, row, or section perform its own history/progress/course fetch?
3. Broad-node read check: does the surface read a top-level node and filter client-side for the current student?
4. Mount-time mutation check: does page load, tab load, or list render write persistent data?
5. Blocking-loader-on-tab-revisit check: after one successful load, does the user still see a full blocking state on revisits?
6. Permission-revocation & allowlist check: does `PERMISSION_DENIED`/`401`/`403` clear all module caches and close open previews, and do release/catalog gates fail closed (`ready && allowedIds.has(id)`)?
7. View-state & capability check: are sensitive academic fields excluded from `studentViewState.service.ts`, and do `useStudentAgenda` features fail closed when `agendaAvailable` / `remindersEnabled` is `false`?

Any "yes" on items 1–5 or "no" on items 6–7 must be fixed or called out as an explicit unresolved defect.

## 11. Required Citations For Future Work

Future student performance or data-loading work must cite:
- this rule doc (`documentation/rules/student-data-loading.md`)
- [`documentation/student-view/data-loading-caching-and-security.md`](../student-view/data-loading-caching-and-security.md)
- the owning surface doc in [`documentation/student-view/README.md`](../student-view/README.md)

If the change touches multiple student surfaces, cite the contract for each affected owner.

## 12. Minimum Verification Scenarios

At minimum, use the relevant anchors for the change and prove these scenarios:
- `StudentLayout` floating chrome and child student pages (Home, Agenda, Homework, Academic Record, Global Search) do not instantiate overlapping shell data loaders
- switching `Overview -> THCS -> IELTS -> Overview` (or `By Course` / `Book Activities`) does not create fresh list-data ownership inside each lens panel and preserves period-independent features
- a student library list does not call result-history lookup once per material card
- a student page does not read top-level `classes` or `tests` just to find that student's subset
- a student page mount does not perform repair or backfill writes
- reopening a previously loaded student lens/tab keeps prior content visible while refreshing in the background
- receiving `PERMISSION_DENIED` / `401` / `403` immediately clears cached rows and closes stale detail/preview overlays, whereas transient errors retain usable cached rows with an explicit Retry button
- unreleased homework results and unauthorized catalog items fail closed (`ready && allowedIds.has(id)`) across Home, Homework, Academic Record, Library, Global Search, and `DeferredResultSlidePanel`
- `useStudentAgenda` remains fail-closed when capability probes return `agendaAvailable: false` or `remindersEnabled: false`

Static rendering checks are not enough when the risk is duplicate ownership, broad reads, stale-cache authorization leaks, or N+1 data loading.
