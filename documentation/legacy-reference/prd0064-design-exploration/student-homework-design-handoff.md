---
title: Student Homework Design Handoff
createdAt: '2026-12-08T10:31:21.243Z'
updatedAt: '2026-12-08T10:31:21.243Z'
description: >-
  Consolidated Homework timeline design, assignment lifecycle, contextual
  actions, state preservation and implementation acceptance criteria.
tags:
  - student
  - homework
  - design
  - handoff
---
# Student Homework — Design Handoff

Status: design direction and Q47–Q62 accepted; implementation preparation, not authorization to modify production. The interactive reference is `documentation/mockups/student-homework-timeline-exploration.html`. See the [discovery record](student-experience-reimagining-discovery.md) and [Home handoff](student-home-design-handoff.md) for shared shell and cross-page context. Preserve existing test-taking interfaces.

## Composition and visual language

- Homework is an action-first workspace organized by deadlines, not a catalogue or statistics dashboard. Retain the shared floating shell, warm ambient background, crayon-marked title, compact meaningful icons and selective surfaces. Do not recreate persistent sidebars, oversized counters, or redundant right-rail summaries.
- Default to Outstanding. Provide To do, In progress, Awaiting grading, Graded and All as concise lifecycle navigation. Keep class/course, material and deadline filters in a compact popover; local search narrows the same timeline. Preserve the user's browsing context when returning.
- Prioritize actionable overdue work, then today, tomorrow and subsequent dates. Group the remainder of this week by day and later work by week with native disclosure, without silently truncating assignments. Closed assignments remain inspectable in a separate collapsed group and do not contribute to outstanding counts. No-deadline group only if supported by real data.
- Keep rows glanceable: title, necessary class/material context, status and deadline/availability. Detailed rules, attempts, timers, feedback and activity breakdown belong in contextual detail. Graded rows have a muted sage background (current sample #e1e9dc), regardless of grade; awaiting grading and closed/scheduled work are quieter neutral surfaces; overdue/due-today actionable work has warmer cues. Never use color as the sole status indicator.
- Desktop opens a contextual right-side detail panel; mobile opens an accessible bottom sheet, with larger touch targets and compact scrollable status navigation. Preserve context and focus on dismissal. Apply first-screen fit when practical, but allow natural scrolling through large timelines.

## Lifecycle and actions

| Situation | Row and detail behavior |
| --- | --- |
| To do | Show actual deadline and available Start action in detail. Inspection must never create a submission. |
| In progress | Resume existing attempt without consuming another attempt or resetting a timer. |
| Overdue | A deadline condition, not a lifecycle stage. Preserve underlying progress; clearly distinguish late submission allowed from closed. |
| Scheduled, not open | Only show already authorized assignments; display opening time and allow inspection, no Start until availability. |
| Closed / attempts exhausted | Explain policy limitation; retain inspectable assignment and any permitted result. No invalid launch. |
| Awaiting grading | Quiet submitted state, not an outstanding obligation; no invented score or unpermitted feedback. |
| Graded | Distinct sage surface, native grading scale if visible, explicit Review result and permitted attempt history. |
| Optional retake | Separate explicit action in submitted/graded detail if policy permits, not outstanding required work. Confirm before starting if applicable. |
| Book homework | Show aggregate actual required-activity progress; reveal activities on demand with their own permitted Start/Resume/Review actions. Preserve book-specific ownership and routes. |

### Existing versions and attempt presentation (user correction)

User confirms the mature Homework feature already handles retakes through versions. Reuse the existing version/attempt behavior; do not design a new lifecycle, parallel attempt store, or replacement completion policy. One assignment remains one timeline item. When multiple actual attempts exist, split its horizontal bar into individually selectable version segments with distinct tones of the same color family, shared assignment title, and short attempt/status/permitted-result labels. Each segment opens that specific existing attempt's detail/result or Resume action. On mobile, preserve legibility by placing the title above the compact segments; provide overflow for many attempts rather than shrink controls indefinitely. The precise many-version treatment is a design recommendation, not an approved implementation. Do not imply an active attempt is graded merely because it shares the sage family. Preserve original attempts, best result, actual teacher rules and result visibility. Use existing behavior as source of truth for completion and counts, not assumptions from the mockup.

Source inspection: `useHomeworkSubmission.ts` exposes allSubmissions sorted by attemptNumber, current in-progress, latest, completed, best scored submission and remaining attempts. `StudentHomeworkDetailPage.tsx` already renders Your Attempts with late labels, submission dates, native outcomes, per-result navigation and Best Result. `buildStudentHomeworkListRecords` in `homeworkSubmissionService.ts` already groups submissions in bulk by homeworkId and computes effectiveDueDate, exemption, attempt nullification/limits, availability and feedback timing; its returned list record currently exposes latest submission, not the full version set. `deriveStudentHomeworkItemStatus` in the hook projects latest status and can override unfinished status with overdue. These are source observations, not proof of live behavior or a reason to change domain semantics. Reuse existing version/attempt IDs and canonical result routes; first trace actual behavior and tests. If a version summary is needed for the timeline, extend the existing authorized bulk projection rather than a per-row fetch or second data owner. Preserve student-specific due dates, exemptions, reminders, late flags, best result, pinned content versions (distinct from submission attempts), book progress, and existing server-side eligibility/feedback enforcement.

## Contextual interactions

- Selecting a row is inspection only. Explicit Start invokes existing launch flow. For timed or attempt-limited work, retain the required confirmation before consuming an attempt or starting a timer; do not remove existing mandatory warnings mechanically. Ordinary untimed/unlimited work avoids redundant confirmation where policy permits.
- Use the existing canonical result slide-over and result visibility checks; preserve original grading scales, prior attempts and restricted feedback. Never leak hidden scores through row text, counts, previews or alternative detail routes.
- Recoverable technical errors appear contextually and offer safe retry. Reconcile existing attempt/submission state before retrying so duplicate requests or uncertain network outcomes do not create duplicate attempts. Preserve student work and distinguish confirmed submission from uncertain or failed submission. Existing test-taking recovery behavior is outside redesign scope.
- Home due-today/upcoming counts open the corresponding Homework filter context, and Attention opens the relevant assignment/result detail. Use a common summary owner and established navigation conventions. Prototype query parameters are illustrative, not an approved production URL contract.
- Preserve filters, search, timeline expansion, scroll and focus when returning. Explicit incoming deep links take precedence over stale view state. Do not persist sensitive academic details in browser view-state caches.

## Implementation preparation and acceptance

1. Inspect current `StudentHomeworkListPage.tsx`, `StudentHomeworkDetailPage.tsx`, `useHomeworkSubmission.ts`, owning summary service and `documentation/architecture/homework-solo-practice-architecture.md`. Reconcile with shared design standards, mobile/data-loading rules and TavrixUI guidance before production UI changes. Preserve summary-first/detail-on-demand, permissions, shared data ownership, existing route handoffs, and real book/result behavior.
2. Reuse shared shell, marked headings, filters, contextual panels and status surfaces across the student experience. Use the current HTML as design reference, not source code to transplant directly.
3. Verify using real authorized student login and representative fixtures: empty/loading/error, overdue allowed/closed, future opening, timed/untimed, active attempt, attempt limit reached, submitted/graded, optional retake, restricted feedback, book progress and many dates/weeks. Check Home count consistency, deep links, return context, keyboard, screen reader, touch, reduced motion, zoom and long labels. Verify no accidental submission creation when inspecting, no duplicate attempt on retry, and no score disclosure without permission.
4. Compare actual rendered desktop/mobile screenshots with the accepted direction; browser interaction tests do not substitute for visual or student usability review.

## Prototype boundaries

All sample dates, scores, assignments, policies and launch actions are simulated. The HTML demonstrates deadline grouping, distinct graded backgrounds, contextual inspection, confirmation, book disclosure, optional retake, future availability, exhausted attempts, simulated recoverable launch error, browsing-state preservation and a three-version bar with selected attempt detail. It does not implement actual retake persistence, server retry/idempotency, submission recovery inside tests, book runtime, canonical results or Home navigation. Existing mature Homework functionality must be audited and retained before production work; the mockup is not an exhaustive feature inventory. Current phase is design handoff; no production or canonical design standard changes authorized.
