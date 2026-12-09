---
title: Student Home Design Handoff
createdAt: '2026-12-08T09:46:44.680Z'
updatedAt: '2026-12-08T09:46:44.680Z'
description: >-
  Consolidated Home design baseline, data-driven scenario behavior, acceptance
  criteria and pending decisions; not production authorization.
tags:
  - student
  - home
  - design
  - handoff
---
# Student Home — Design Handoff

Status: Home direction accepted, including Q123 selecting Beside agenda as the sole desktop composition. Follow `documentation/design/student-experience-design-system.md` and the central `documentation/mockups/student-design-lab.html`. This handoff is planning input, not authorization to implement production code. Read the [discovery record](student-experience-reimagining-discovery.md) for decision provenance. Scope is Home and the shared student shell only; test-taking interfaces are explicitly excluded.

## Reference and design intent

- Current interactive source of visual truth: `documentation/mockups/student-home-visual-review.html`, indexed by the Design Lab. Superseded comparison/exploration HTML and earlier captures are removed; use the approved-* desktop/mobile screenshots.
- Preserve the accepted schedule-led Academic Agenda visual language: warm ambient editorial minimalism, selective surfaces, crisp muted typography, recognizable functional areas, restrained accents, progressive disclosure. Do not reinterpret approved layouts into a generic dashboard or a uniform card grid.
- Fit the primary workspace in the first viewport when practical. Adapt density and individual components to actual width/height; do not scale the whole page, clip content, or sacrifice readable type and touch targets. Mobile is a distinct composition, not a shrunken desktop.
- Beside agenda is the sole approved desktop composition (Q123). Stack responsively when needed. No alternative layout selector or scenario-driven desktop rearrangement.

## Shared shell and visual language

- Fixed top-left floating controls: hamburger navigation, avatar/name and personal menu, compact inline class-code form. Opening controls overlays existing content without reflow. Downward scrolling minimizes desktop navigation to one reachable icon; upward scroll or activation restores it. Never let the expanded box obscure initial essential text or controls; reserve only local clearance.
- Desktop search: short, high, horizontally centered translucent pill with sharp text/icon. Hover/focus becomes solid, activation expands to universal search (authorized destinations, accessible course/library content, assignments and records); keyboard shortcut may remain but no visible Ctrl K text. Mobile: top-left hamburger only; search and personal/class actions inside the opened menu, X inside beside search. Do not reintroduce permanent sidebar or right rail.
- Centered understated greeting and date near top right on desktop; short varied greeting subline chosen once on entry/day, not changed on each data refresh or interaction. Use a curated non-personalized pool, no invented student facts.
- Final annotated decorative direction: crayon-like hand-drawn SVG circles around agenda, assigned work, independent learning and review headings. Use shared decorative component, restrained blue/purple/sage accents, irregular textured stroke; text stays legible and accessible. Beside-agenda attention keeps its centered visible heading. Do not carry the discarded above-agenda composition into production. No false warning for routine feedback, no continuous blinking/rapid flashing; respect reduced motion.

## Q39 — one workspace, data-driven contents

The four named student situations are **test fixtures only**, not product modes, routes, settings, or separate layouts. Do not implement a scenario selector or branch the desktop grid by fixture. Each Home module owns its meaningful empty, loading, ready and error presentations; derive content from current authorized student data. Same regions, same interaction patterns, same visual hierarchy on normal, busy, live and caught-up days. Change actual item sets, urgency/status and available actions. Mobile may order urgent attention first, otherwise agenda first, per Q38; responsive rearrangement is based on viewport and accessibility needs, not four screen templates.

| Test fixture | Derived conditions | Expected behavior in unchanged composition |
| --- | --- | --- |
| Normal | No currently live session or critical due item; upcoming work, possible new feedback, scheduled and unfinished study | Agenda remains anchor. Show actual upcoming items and feedback; resume most recently used unfinished activity. |
| Busy | One or more overdue/due-today obligations | Rank overdue/due-today obligations before upcoming work and feedback. Preserve independent study access, show deadlines in agenda and accurate filtered counts. |
| Live | Authorized class/session is live and joinable | Put actionable live item first; show Join and actual live status. Never hide a live session behind overflow. Do not move other desktop sections. |
| Caught up | No outstanding assigned work | Counts become zero; attention still shows any unreviewed feedback. If genuinely no attention items, use a compact completion state; independent practice still accessible. No fabricated tasks. |

Priority proposal within a category: earliest deadline first, then stable deterministic tie-breaker; confirm exact product definition of overdue/upcoming and acknowledgement during technical discovery. Compute from actual time and status, not sample text. Distinguish a caught-up homework state from no attention whatsoever. More than one live item requires a compact always-discoverable entry to all live items; no silent loss. No recommendation engine required. Test these four fixtures plus zero/one/two/many attention items, no enrollment, no results, no unfinished sessions, mixed programs, slow/failing data, narrow widths and short heights.

## Module behavior and acceptance criteria

| Area | First glance | On activation |
| --- | --- | --- |
| Study agenda | Today/Week toggle centered; seven-day selector and selected-day time/title/icon; Week occupancy blocks and deadline markers; next manually entered class/event when relevant | Hover/focus optional brief preview; click/tap opens contextual detail. Click free week slot or + Study opens the student-owned event planning form with date/time prefilled. Occupied slot opens its actual event. |
| Attention | Up to three priority cards as centered widening pyramid, meaningful icon, short title, urgency/status; no redundant labels/action buttons | Entire card opens relevant detail/action. +N more opens floating overflow, not page growth. Mark feedback reviewed only through actual supported acknowledgement, not merely drawing the card. |
| Assigned work | Accurate actionable due-today/upcoming counts, not repeated assignment list | Click count opens corresponding filtered summary; link to Homework. Use existing status semantics and avoid double counting. |
| Independent learning | One most recently accessed unfinished item, visual progress in native measure; direct Library access | Resume actual supported destination, compact switcher for other unfinished activities. No invented resume availability. |
| Review & improve | Most recent relevant academic outcome using actual native measure (IELTS band, THCS score, course/book score or qualitative result); trend only if comparable history exists | Context switcher for different learning programs; click opens existing record/result detail. No universal score across unlike scales. |

- Keep Review & improve full width at bottom, not beneath only the agenda. Beside agenda: agenda left and entire Attention group vertically centered right; Assigned work and Independent learning below. Use the one approved baseline.
- Home is a concise workspace, not a duplicate of every destination. One primary action per item; repetition is allowed only to convey a distinct purpose (e.g. deadline in agenda). Three information levels: first-glance, contextual, comprehensive. Use the owning page for full history/catalogs.
- Q45: Accepted the recommendation to separate obligations from opportunities. For genuinely empty Attention, use a compact caught-up state. For no unfinished independent study, use relevant accessible material where supported, otherwise a Library entry. Defer the exact material selection strategy to Library discovery; no arbitrary suggestion algorithm or new personalized-data pipeline assumed.

## Approved schedule capability; separate technical discovery

Initial scheduling scope (Q140 correction): automatically project existing effective homework deadlines as read-only time markers, and let students create/edit/delete their own timed events directly from the agenda, including manually entered class times, study blocks and other events. No teacher calendar, live-session pre-scheduling, or automatic class timetable integration. Live sessions still surface through existing Attention/Join behavior, not calendar occupancy. Event title, date, start time, duration, optional accessible material; one-time default, optional bounded daily/weekly/selected-weekday recurrence, Vietnam local time default. Reject overlap/duplicate across student-owned events and all affected occurrences at authoritative write boundary, including concurrent devices; allow adjacent events. No overwrite or partial save. Support recurring edit/delete scope and optional in-app reminders through shared notification system. Plans do not alter academic completion or grades. Q26 teacher timetable displacement is deferred until a separately approved teacher scheduling capability exists. Existing class-looking agenda fixtures represent student-entered events, not teacher schedule integration. Exact persistence, recurrence bounds, reminder guarantees and cost are technical design work.

## Implementation preparation sequence (not authorization)

1. Reconcile the approved design with existing DESIGN.md, student architecture, mobile/data-loading rules, TavrixUI guidance and owning routes; identify proposed canonical changes for approval. Inventory supported flows/data and gaps (do not assume mock values, global search, real persisted plans, notifications or recurrence already exist).
2. Extract shared shell, typography, surfaces, marking accents, overlay primitives and interaction states into reusable components only once actual page needs are confirmed. Keep a coherent source of truth; don't ship the standalone HTML or lab selectors as production architecture.
3. Map Home summary data to existing single data owners. Preserve summary-first/detail-on-demand, permissions, efficient queries and stale-while-revalidate. Derive urgency and resume/result selection from real authorized data; do not create a second independent source of truth or fabricate trends. Plan new functionality separately from visual changes.
4. Build and verify desktop and tailored mobile against the reference and full state matrix. Test overlays, navigation, keyboard/focus, touch targets, reduced motion, contrast, zoom/reflow, long localized labels, empty/loading/error states and real student login; check initial collision and first-screen fit on common laptop heights. Evaluate actual rendered screenshots and students' ability to find their next action. User visual approval is required; passing automated checks alone is not aesthetic approval.

## Remaining boundaries

Home is an approved reference for the unified student redesign. Q42 resume switcher is interactive in the HTML: manual previous/next and dot buttons, one visible ticket, selected activity's own progress and detail action, default most recently used sample, selection retained on unrelated re-render, no auto-rotation. Sample data only. Do not claim production readiness: actual cross-program outcome widget, genuine no-activity states, recurrence, reminders, persistence and global search remain unimplemented or undecided technically. Exact Library material selection remains open. No production route or test-taking interface changed.
