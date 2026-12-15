# Teacher View Documentation Hub

Canonical, intent-driven source of truth for the **LuyenTap Teacher Workspace**, written solely for future AI agents. Rather than walking through code line by line, these guides define **what the user expects on every page, why rejected designs failed, how interactions and features connect across pages and roles, and which invariants must never be broken** — so future agents can confidently evolve or rewrite code, backend, or infrastructure toward a better outcome.

---

## The 6 Universal Product & UX Design Principles

Every change in Teacher View (and any new feature or rewrite) must satisfy these six principles:

1. **Start From User Intent, Not Legacy Structure** — Design around what the teacher came to understand, decide, or act on *first*, not around database schemas or old tab layouts. A fresh coat of paint on a poor workflow is not a redesign.
2. **Simple at First Glance, Comprehensive on Demand** — Keep the primary view calm, obvious, and immediately readable while delivering full analytical depth and power through progressive disclosure (`<details>`, anchored popovers, inline inspectors, native dialogs).
3. **Surface Key Signals Early & Eliminate Unnecessary Hops** — Show high-value decision metrics upfront without forcing extra clicks. When a teacher narrows scope (by class, group, or student), the view must immediately respond with data and actions specific to that choice.
4. **Intentional Position, Size, Form, and Format** — Every element must earn its space and visual weight. Protect breathing room for primary work; never crush content into cramped columns, waste canvas on 1-item placeholder cards, hide controls behind overlapping chrome, or expose raw internal IDs/enums and wrong-audience copy.
5. **Complete the Whole Journey, Not Just the Entry Screen** — Every drawer, modal, empty/error state, detail page, and cross-page return must meet the same design standard, role perspective, and functional completeness.
6. **Verify Real User Journeys With Realistic Data** — Unit tests and top-level screenshots never prove a good experience. Walk multi-step journeys end-to-end with populated data across desktop, tablet, and phone viewports.

---

## Teacher View Guide Index

| Guide | What It Governs |
|---|---|
| [Design System & Principles](./design-system-and-principles.md) | Brighter Warm Sage-Eucalyptus aesthetic, natural `75%` compact density (`zoom: 1`), taste guardrails, anti-slop standard, rejected anti-patterns, Transformation Tiers, 6-Gate SOP, and self-correction checklist. |
| [Shell, Navigation, Search & Notifications](./shell-navigation-search-and-notifications.md) | Persistent `TeacherShellRoute`, symmetric 3-zone header (`F01`), scroll-collapse rules, 4 Page Archetypes, `TeacherOriginState` return transport, inline `Ctrl+K` Global Search (`F02`–`F03`), Warm-Matte Notifications (`F04`–`F08`, `F22`), and top-layer `toast` portaling. |
| [Home, Schedule, Students & History](./home-schedule-and-students.md) | Tactile Desk Teacher Home (`F23`: Calendar + Fanning Deck + Self-Folding Decision Inbox + Pocket Folders), Authoritative Teaching Schedule & live Student Agenda Projection, Students Roster & Requests (`teacher_student_done`), Student History progressive depth, Student Homework Profile, and Teacher Full Report (`/result/:resultId`). |
| [Materials, Courses & Classes](./materials-courses-and-classes.md) | 6-tab Materials Workspace (1-to-2-column browsing, visual taxonomy, meaningful tags, bulk selection matrix, Listening Parts, Book workflow `F11`–`F16`, authoring/removal/listing contracts), Courses & Option 2 Inline Material Inspector (`/material/:materialId`), and Urgency-First Classes (`F21`–`F22`). |
| [Homework, Grading & Test Results](./homework-grading-and-results.md) | UX-First Homework (`Today & This Week`, `All Homework`, `By Class` + 1-click student inspector, `F17`–`F19`), modular Detail, in-place PRD-0040 `ResultDetailModal` (`schemaVersion: 5` + Class/Group Writing authority), Grading Queue (Writing + unlocked THCS `T-Q36`, `F20`), and Session/Class Test Results & Re-marking. |
| [Modals, Dialogs & Profile](./modals-dialogs-and-profile.md) | Unified Warm-Matte `NativeDialog` foundation (`sm|md|lg|xl`, Safari `closedby` fallback, LIFO `toastTargetStack`, dirty-close guards), all Student/Homework/Materials/Creation/Books/Course/Class modal families, and Tier 3 Teacher Profile & Settings (`F10` menu-to-modal, `#alert-preferences` handoff). |
| [Data Visibility & Cross-Feature Contracts](./data-visibility-and-cross-feature-contracts.md) | PRD-0016 ownership containment, PRD-0040/0041 visibility classifier, `schemaVersion` authority receipts, `formativeFeedback` write-back, `teacher_student_done` & `teacher_schedules` confidentiality + backup/restore order, Teacher ↔ Student cross-role connections, route runtime resilience, and verification gates. |

---

## Scope Boundaries (What Teacher Workspace Connects To vs. Owns)

- **Owned here:** All Teacher Workspace pages mounted inside `TeacherShellRoute`, Teacher cross-role views (`/profile`, `/result/:resultId`, `/material/:materialId`), shared Teacher UI primitives (`src/components/teacher-ui/*`), unified Warm-Matte native dialogs, Teacher Schedule, and Teacher Global Search.
- **Adjacent domains (keep boundaries crisp — do NOT blur shells or internals):**
  - **Student Workspace:** [`documentation/student-view/README.md`](../student-view/README.md) (receives live read-time Teacher Schedule projections, homework assignments, course enrollments, and notifications).
  - **Focused Authoring & Grading Studios:** Reading V2 Studio, Listening V2 Studio, Writing Grading Desk (`FocusedStudioLayout`), THCS Editor, and Book Editor — see [`documentation/architecture/`](../architecture/ielts-reading-v2-listening-unification.md).
  - **Locked Live Delivery Sessions:** `/sessions` and `/teacher-test/:sessionCode` remain visibly present in navigation as a single **Locked** `Sessions` entry (do not silently hide or break them).
  - **Student Test-Taking Runtime & Admin View:** Governed by their own runtime/admin contracts outside Teacher Workspace.

## Cross-Workspace Authorities

- App-wide design hierarchy: [`DESIGN.md`](../../DESIGN.md) · [`documentation/design/luyentap-unified-design-system.md`](../design/luyentap-unified-design-system.md) · [`documentation/architecture/ui-design-standards.md`](../architecture/ui-design-standards.md)
- Shared governance & rules: [`AGENTS.md`](../../AGENTS.md) · [Announcements](../rules/announcements.md) · [Codebase Hygiene (Rule 15)](../rules/codebase-hygiene.md) · [Result View Reuse](../rules/result-view-reuse.md) · [Result Visibility Checklist](../rules/result-visibility-review-checklist.md) · [Infrastructure](../rules/infrastructure.md)
- Cross-surface backend authorities: [`teacher-class-management-lifecycle.md`](../architecture/teacher-class-management-lifecycle.md) · [`universal-material-summary-integration.md`](../architecture/universal-material-summary-integration.md) · [`book-editor-authoring-modal-architecture.md`](../architecture/book-editor-authoring-modal-architecture.md) · [`retired-features-current-state.md`](../architecture/retired-features-current-state.md)
