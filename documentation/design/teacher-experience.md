---
title: Teacher experience ? incremental delivery
status: active
labels:
  - wayfinder:map
---

# Teacher experience — incremental delivery

**Active checkpoint, 2026-12-14.** Every remaining Teacher View slice follows the canonical [Teacher View Overhaul Playbook](teacher-overhaul-playbook.md), which establishes **1 inevitable Shared Shell (`TeacherShellRoute`) + 4 Page Archetypes**, explicit **Transformation Tiers (Refine / Overhaul / Reimagine)**, the **Shared Teacher UI Primitive Kit (`src/components/teacher-ui/`)**, and the **mandatory 6-Gate Overhaul SOP** (including CI-enforced Zero-Legacy Residue checks and Live Populated Browser Sign-Off).

**Foundation & Remediation status:** Foundation Consolidation + Home + Materials (PR #405, `93a5f838`), Students Tier 3 UI Reimagination (PR #406, `3271cc5a`), and Shared Primitive Promotion + Legacy-Residue CI Guardrail (PR #407, `aec89c01`) are merged on `main`. Post-merge independent critical evaluation identified 5 concrete findings:
- **Remediated in PR 1 (PR #408, `5ce1044e`):** serialized `setStudentsDone()` write queue (Finding 1), `TeacherContextualInspector` overlay `aria-modal` + keyboard focus trap + nested `<dialog>` coexistence (Finding 5), and full `src/pages/teacher-materials` guardrail coverage with zero legacy `Card variant="glass"` and zero `window.confirm()` dialogs across Materials (Finding 3).
- **Remediated in Security / Data-Contract Slice (`fix/teacher-student-done-confidentiality`, Finding 2):** relocated Done classification map to dedicated teacher-private RTDB node `teacher_student_done/{teacherId}` with strict `database.rules.json` isolation, retired `users/$uid/teacherStudentDone` write block, `r2-backup-worker` `RTDB_REQUIRED_NODES` backup coverage, and Firebase Rules Emulator proof. *(Note: remote RTDB rules deployment via `firebase deploy --only database` is still required before production release.)*
- **Implemented in Teacher Profile & Settings Tier 3 Slice (`feat/teacher-profile-settings-reimagine`):** Reimagined teacher `/profile` onto `RecordDetailLayout` (`TeacherWorkspaceShell`) with two-tab `Profile | Settings` IA, non-blocking contextual edit modal, client-side `200×200` staged avatar crop/upload modal, persisted personal alert preferences (`emailResults`, `weeklyReport`, `teacherAlerts`), Pinned Test Types preview + modal, on-demand/deep-linked External Audio Storage, Managed Zalo Connections, `TeacherConfirmDialog` account deletion + pending/cancel states, `TeacherOriginState` return, async `navigationGuard`, shared `toast` announcements, cross-user UID isolation, and full `MIGRATED_TEACHER_TARGETS` zero-budget guardrail coverage while preserving Student `/profile` untouched. *(Note: independent audit confirmed a pre-existing backend/RTDB rules defect at `database.rules.json:4911-4913` where `deleted_users` writes are restricted to `super_admin`, blocking self-service `accountDeletionService.requestDeletion()` until a separate security/data-contract slice updates rules or adds a server callable.)*
- **Next UI slices in approved order:** **Homework (List + Detail)** *(Teacher Student History Tier 2 Overhaul merged in PR #411 `036db743`, closing Finding 4; Teacher Profile & Settings Tier 3 Reimagine ready to land on `feat/teacher-profile-settings-reimagine`)*.
- **Tracked separately (pre-existing repo health):** 11 pre-existing `tsc --noEmit` errors outside Teacher overhaul files remain open for release qualification.

The Students direction remains grounded in the accepted discovery ledger through **T-Q125**. The page is a directory-first workspace with compact metrics, Students and My Requests workflows, a conditional class-join attention strip, an All Students / By Class switcher, list/card modes, an anchored filter popover, a contextual student inspector and a floating Request Student action. Request Student is student-consented and destination-specific. The request lifecycle is **Pending, Accepted, Declined, Cancelled, Expired and Unavailable**. T-Q124 and T-Q125 are settled product decisions and remain authoritative.

## Students slice status

The design lab has received a visual refinement pass for the accepted direction.

- The tablet landscape composition keeps the title/search/floating-box band at widths from **861px upward**.
- Tablet portrait stacks the heading at **860px and below**.
- A dedicated 768px portrait preview is available alongside the 900px landscape preview.
- Mobile metric labels remain compact while meeting a readable minimum, and the floating Request Student action respects the visible frame and safe-area space.
- The prototype remains a fixture-driven review artifact. It does not connect account lookup, request writes, enrollment, notifications, assignment persistence or Done state mutation.

The visual review session found the available desktop and mobile captures consistent with the intended hierarchy, palette, roster density, floating action placement and full-screen inspector treatment. The prototype correction record also reports zero page-level JavaScript errors across the exercised states. Live browser verification was unavailable in that session, so the 900px tablet landscape and 768px tablet portrait checks remain pending alongside live keyboard, focus, routing and responsive interaction checks.

Visual approval and implementation readiness are separate gates. The Students composition is conditionally ready for manager visual review based on the available evidence and remains **not ready for implementation handoff** until the contracts below are designed against the live application. Use the [Students visual approval and shared-pattern qualification checklist](teacher-students-shared-pattern-qualification.md) to track the remaining viewport evidence, shared component criteria and implementation gates.

The next cross-page milestone is the proposed [Shared teacher shell qualification session](teacher-shell-qualification-session.md). It qualifies shell geometry, route continuity, responsive behavior, overlay semantics, search coexistence, announcements, authorization changes and unsaved-work protection before shared patterns are promoted into implementation.

## Implementation handoff contracts

These are required before production work starts. They preserve the accepted product decisions while making the behavior implementable and auditable.

1. **Destination-specific request entity and state machine**
   Define one request record per student and destination, with immutable destination identity, teacher and student identity, timestamps, cancellation/expiry metadata, acceptance-validation outcome and notification references. Enforce the one-pending-request-per-student-per-destination rule server-side. Keep retry as a new record after Declined or Expired. Cancelled and Unavailable require a fresh normal request.

2. **Privacy-preserving student lookup**
   The current teacher client cannot safely query root `/users` by email. Replace email lookup assumptions with a server-authoritative lookup or index that returns only the minimal existing-account and relationship state needed by the request flow. Unregistered email invitations remain unsupported.

3. **Atomic, idempotent acceptance transition**
   Student acceptance must revalidate teacher authority, destination ownership, class capacity, eligibility and existing enrollment, then commit access and teacher oversight together. A failure must close the request as Unavailable without partial enrollment, oversight or duplicate records. Retries must be safe after timeouts and duplicate notifications.

4. **Separate Done persistence**
   Done is a teaching-engagement classification. It changes the active count and default visibility while preserving oversight, class membership, course access and account state. Define the persisted field, audit behavior, bulk operation semantics and restore path. Do not reuse assignment `removed`.

5. **Roster completeness and metrics**
   `useTeacherStudentRoster` currently filters failed profile reads while continuing with partial data. The production page must distinguish verified totals from partial results, preserve independent retry for roster/classes/requests and calculate New Students from the teacher-assignment `assignedAt` timestamp.

6. **Origin restoration**
   Student History must return to the exact Students context, including search, grouping, filters, layout, selected Done state and scroll position. Capture this state through the existing route/state pattern instead of relying on `navigate(-1)` alone.

7. **Bounded inspector result reads**
   The inspector should request a bounded recent-result summary for the selected student using existing teacher visibility rules. Do not load all teacher results and filter them in the client for each inspector opening.

8. **Individual-course eligibility**
   Define requestability for active, archived, full, already-enrolled and teacher-owned individual courses. Revalidate ownership and eligibility at send and acceptance time. Existing access must remain idempotent when a student is already enrolled.

9. **Legacy request handling**
   Decide how existing `student_requests` records using the admin-mediated `pending | approved | denied | expired` model are read, migrated or closed. The new Students flow must not silently reinterpret old records as student-consented destination requests.

10. **Source-baseline traceability**
    The discovery ledger and capability inventory use pinned baseline `9de3488d`. This checkout is at `e99aa893`, and the current local `origin/main` ref is `5a0bd540`. Findings below are based on the live files in this checkout. Any implementation handoff must state the source revision it targets and recheck the affected services and rules.

## Evidence anchors

- Current page and route composition: `src/pages/TeacherStudentsPage.tsx`.
- Roster aggregation and partial-read behavior: `src/hooks/admin/useTeacherStudentRoster.ts`.
- Existing assignment/request shape and transitions: `src/types/assignment.types.ts` and `src/services/assignmentManager.ts`.
- Class membership and course enrollment side effects: `src/services/classManager.ts` and `src/services/enrollmentManager.ts`.
- Existing result visibility path: `src/services/testResults.service.ts` and `src/pages/TeacherStudentHistoryPage.tsx`.
- Existing email lookup restriction: `src/services/userService.ts` and the root `/users` rules in `database.rules.json`.
- Current prototype and lifecycle artifact: [`teacher-students-design-lab.html`](../mockups/teacher-students-design-lab.html) and [`teacher-student-request-flow.svg`](../mockups/teacher-student-request-flow.svg).

## Queue and review gate

Follow the [Teacher View Overhaul Playbook](teacher-overhaul-playbook.md) (1 Shared Shell + 4 Archetypes + Transformation Tiers + 6-Gate SOP):

| Order | Slice | Tier / Archetype | Current position |
| --- | --- | --- | --- |
| 1 | Teacher Home (`/teacher/home`) | Tier 2 · Operational Hub | **Merged on `main` (PR #405, `93a5f838`)** on `OperationalHubLayout` + persistent `TeacherShellRoute`. |
| 2 | Materials (`/lobby`) | Tier 1 · Workspace Ledger | **Merged on `main` (PR #405, `93a5f838`)** on `TeacherWorkspaceShell` + persistent `TeacherShellRoute`. |
| 3 | Foundation Consolidation & Shared Shell | Shared Infrastructure | **Merged on `main` (PR #405, `93a5f838`)**: persistent `TeacherShellRoute`, 4 Archetype wrappers, `src/components/teacher-ui/`, `TeacherOriginState`. |
| 4 | Students & My Requests (`/teacher/students`) | **Tier 3 · Reimagine** (Archetype 2 + Inspector) | **Merged on `main` (PR #406, `3271cc5a` + PR #407, `aec89c01` + Remediation PR 1):** built onto `WorkspaceLedgerLayout` + `TeacherContextualInspector` (modal overlay focus trap) + `TeacherConfirmDialog` + `TeacherStateBlock` + shared `TeacherMetricStrip`/`TeacherUnderlineTabs`/`TeacherBulkDock`/`TeacherFloatingAction`, with serialized Done writes, per-class removal vs. oversight release, bounded 5-result inspector preview, `TeacherOriginState` return, and floating Request Student workflow against live RTDB contracts. Destination-specific student-consent request backend remains a separate backend/data-contract slice per Playbook Gate 0. |
| 5 | **`teacherStudentDone` RTDB Confidentiality** | **Security / Data-Contract Slice** | **Implemented & emulator-proven (`fix/teacher-student-done-confidentiality`, Finding 2):** relocated Done map to `teacher_student_done/{teacherId}` with strict owner-teacher/`super_admin` RTDB rules, denied legacy `users/$uid/teacherStudentDone` writes, added `r2-backup-worker` coverage, and proved isolation in Firebase Rules Emulator. *(Remote `firebase deploy --only database` still required at release.)* |
| 6 | **Teacher Student History (`/teacher/student/:studentId/history`) & Full Report (`/result/:resultId`)** | **Tier 2 · Overhaul** (`RecordDetailLayout`, Archetype 3) | **Phase 1 merged on `main` (PR #411, `036db743`, closes Finding 4); Phase 2 active (`feat/teacher-student-history-depth-and-report`):** progressive two-tab Student History (`Overview & History` with 4-signal `StudentSnapshotStrip` + inline row deltas/review badges; on-demand `Progression & Skills` with single-metric `StudentProgressionChart`, per-skill trajectories, and practice mix/pacing), full Tier 2 overhaul of `/result/:resultId` (`ResultDetailPage.tsx` + `LegacyResultDetailView.tsx` onto `RecordDetailLayout` with collapsible `result-source-metadata` provenance), recursive `parentOrigin` return chain (`Students → History → Full Report → History → Students`), and zero-budget legacy-residue registration across both surfaces. |
| 7 | **Homework (List + Detail)** | **Tier 3 · Reimagine** (Archetypes 2 & 3) | Approved prototype ready (`teacher-homework-exploration.html`); execute bounded 6-gate slice. |
| 8 | **Teacher Profile & Settings (`/profile`, teacher/admin)** | **Tier 3 · Reimagine** (`RecordDetailLayout`, Archetype 3) | **Implemented & verified (`feat/teacher-profile-settings-reimagine`):** rebuilt onto `RecordDetailLayout` / `TeacherWorkspaceShell` with 2-tab `Profile | Settings`, non-blocking contextual edit details, `200×200` staged avatar upload, personal alert preferences, Pinned Test Types chips + modal, on-demand/deep-linked B2 storage, Zalo connections, `TeacherConfirmDialog` deletion + pending/cancel states, `TeacherOriginState` return, `navigationGuard`, zero-budget legacy-residue registration, 53/53 Vitest pass, ESLint 0 warnings, production build + bundle budget pass, and live Chromium QA across desktop/tablet/phone for both Teacher & Student `/profile` (0 errors, 0px overflow, 0 collisions, 0 touch violations). Pre-existing `deleted_users` RTDB write restriction escalated separately. |
| 9 | Grading, Classes, Courses, Material Profile & Studios | Tier 2 · Overhaul (Archetypes 2, 3 & 4) | One bounded 6-gate slice per surface after Tier 3 priorities. |
| Last | Schedule, global Search and other proposed new capabilities | Deferred | Do not add speculative infrastructure during surface overhauls. |

For this slice, preserve the warm sage palette, regular Georgia headings, title-left/search-center/floating-box-right shell and the existing TeacherHeader boundary. Keep the prototype disclaimer. Do not reopen settled Home or Materials decisions and do not expand into unrelated notification or backend redesign.
