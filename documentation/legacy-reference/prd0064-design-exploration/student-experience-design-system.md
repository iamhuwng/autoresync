# Student Experience Design System — Warm Ambient Editorial Minimalism

**Status: approved target for the student experience redesign (updated 2026-12-09; Q1–Q189 accepted, discovery closed).** Consolidated master PRD: [`tasks/0064-prd-student-experience-reimagining.md`](../../tasks/0064-prd-student-experience-reimagining.md). Where the master PRD and an older handoff or discovery note disagree, the master PRD governs. This is the target design authority for future student workspace conversion, not a claim that the current production UI has already changed.

## Authority and scope

Start here, then open the [Student Design Lab](../mockups/student-design-lab.html) and the appropriate page handoff. The approved page compositions and functional journeys take precedence over obsolete visual experiments. The previous student view standard and student shell architecture describe the existing implementation until migration; their fixed three-column shell, permanent right rail, old palette and single-family typography do not prescribe the redesign. Keep their unaffected data ownership, security, route, mobile portability, loading and accessibility contracts. Reconcile owning architecture and rules during implementation; do not create a second production shell.

This target applies to student workspace pages and student result chrome, not Teacher, Admin, exam/test-taking, authoring, grading or book reader interfaces. Preserve existing specialized result content and its functionality. The user delegated Courses conversion to the implementing agent: inspect current functionality, apply these shared principles, preserve all supported states/actions, and verify; no separate Course mockup required.

## Product philosophy

One composed academic workspace: warm, calm, crisp, quietly expressive, purposeful. Avoid the feel of a corporate KPI dashboard, toy/game interface, marketing site or generic card collection. Make the purpose of each page obvious at first glance. Compose according to task, not a fixed card template. Prioritize useful content and meaningful action; show essential information first, supporting details on demand, comprehensive content in its owning workspace. Keep typical desktop first-screen content compact without clipping, shrinking the entire UI or blocking natural scrolling. Mobile retains the same purpose and capabilities in a tailored composition. Don't add features simply to fill space.

## Foundations

Representative prototype-derived values (validate contrast, localization, actual density and interaction states before freezing production values):

| Semantic role | Reference |
| --- | --- |
| Paper canvas | #F6F2E9 |
| Surface | #FFFDF7 |
| Sage emphasis / quiet success surface | #DCE5D5 |
| Primary accent | #4C6547 |
| Text | #333C32 |
| Secondary text | #756F64 |
| Quiet border | #E1DBCF |
| Expressive lavender | #C5BFD8 |
| Muted warm error surface | #E9D3C7 |

- Warm paper with subtle ambient tonal variation; sharp, legible text. Selective soft surfaces, light borders and restrained depth on genuinely floating controls. Do not turn every area into a rounded card, blur content, or reuse translucent surfaces indiscriminately.
- Editorial serif display titles (Georgia in HTML); functional sans-serif text, controls and metadata (system sans in HTML). Preserve readable type, clear hierarchy and real language coverage, including Vietnamese. Distinguish native result scales rather than forcing all results into one metric.
- Use a consistent spacing/radius scale drawn from approved references, compact but comfortable density, visible focus indicators, meaningful SVG icons and text status cues. Decorative hand-marked SVG heading accents are sparse and quiet; not a substitute for labels. No default decorative hover lift or continuous animation. Respect reduced motion.
- Keep assessment slide motion (350ms entrance, 250ms exit) and type-specific widths as established; other overlay motion should be short, directional where meaningful and not block interaction. Verify motion interruption and reduced motion.

## Component and interaction catalogue

| Level | Reusable building blocks | Boundary |
| --- | --- | --- |
| Foundations | Semantic tokens, type, spacing, SVG marks, focus, status, motion | Student-scoped; do not override other product scopes |
| Primitives | Buttons, inputs, status indicators, segmented controls, tabs, progress, tooltips, empty/loading/error states | Reuse existing shared primitives when fit |
| Interaction patterns | Floating navigation, search, filter popover, dialog, slide-over, mobile sheet, contextual disclosure, confirmation | Choose by task and viewport; retain context, keyboard and focus |
| Academic compositions | Agenda, attention pyramid, assignment timeline and attempt segments, bookshelf, record lenses, specialized results, identity/achievements | Feature owns composition and domain semantics; not interchangeable generic cards |

Choose an inline disclosure for small related detail; anchored popover for compact contextual filters/actions; dialog for focused edits or confirmations; slide-over for substantial contextual inspection; sheet on phones where appropriate; full page for independent work or a complex existing workspace. Do not move a student away from an existing page to edit a simple profile field. Preserve context and return position, accessible dismissal, focus, permission gates and meaningful state changes. Confirm consequential actions when required. Distinguish loading, error, empty, restricted and no-match states. Do not present fictional data or controls as production capabilities.

**TavrixUI:** consultation remains mandatory for new/substantially redesigned UI. See [integration guidance](../architecture/tavrixui.md). Previously inspected patterns include Dialog, Popover, Segmented Control, Text Field, Filter Menu, Avatar and Badge. Select relevant registry entries, inspect their actual source and licensing, validate accessibility and dependencies, and adapt to this design rather than importing the whole catalog. Existing shared primitives take precedence. No external component has been installed merely for this Design Lab; catalog/registry availability has been intermittent during discovery, so re-check before selecting or importing production components and disclose any continuing outage.

## Approved shared component implementation contract (Q146–Q150)

- Scope semantic student tokens and shared visual foundations to the student workspace. Audit actual values, contrast, Vietnamese glyph coverage, zoom and density before freezing tokens; do not change Teacher, Admin or protected learning interfaces.
- Reuse suitable project primitives first and consult TavrixUI for new/substantially redesigned UI. The agent owns component selection, adaptation and validation; document source, license, dependencies, accessibility and any catalogue outage. No blanket import or global theme override.
- Use a consistent overlay interaction contract: no underlying reflow, keyboard/touch parity, focus restore, Escape/dismissal, nested layering, collision and scroll handling, reduced motion. Preserve specialized result animation, widths and content. Feature-owned academic compositions remain distinct; share proven common responsibilities, not generic page templates.
- Maintain the existing Design Lab as the sole interactive reference, with real supported component states and responsive examples, updated from the production implementation and rendered screenshots as appropriate. No extra shipped student feature or mandatory framework. Verify actual journeys and visual quality.

## Canonical reference map

The [Design Lab](../mockups/student-design-lab.html) is the single entry point for the chosen design. The linked HTML documents are different feature surfaces of that same design, not competing themes.

| Surface | Interactive reference | Detailed decisions |
| --- | --- | --- |
| Floating navigation, Home | [Home — Beside agenda](../mockups/student-home-visual-review.html) | [Home handoff](student-home-design-handoff.md) |
| Homework | [Deadline timeline](../mockups/student-homework-timeline-exploration.html) | [Homework handoff](student-homework-design-handoff.md) |
| Library | [Search-first discovery](../mockups/student-library-search-exploration.html) | [Library handoff](student-library-design-handoff.md) |
| Academic Record | [Record overview and lenses](../mockups/student-academic-record-exploration.html) | [Academic Record handoff](student-academic-record-design-handoff.md) |
| Specialized results | [Result panels](../mockups/student-result-panel-exploration.html) | Academic Record handoff |
| Profile / Settings | [Identity and account settings](../mockups/student-profile-exploration.html) | [Discovery decisions](student-experience-reimagining-discovery.md), Q100–Q113, Q182 |
| Mobile workspace (all phone surfaces) | [Mobile everyday & journeys reference](../mockups/student-mobile-everyday-review.html) | [Master PRD](../../tasks/0064-prd-student-experience-reimagining.md), Q161–Q189 (written Q183–Q189 govern over simulated HTML) |
| Courses | No dedicated mockup | Discovery Q114–Q117; delegated conversion |

Home uses the **Beside agenda** arrangement on desktop, with a responsive stack, centered widening attention pyramid and marked headings. Lab fixtures represent data states, not user-selectable layout modes. The other page references retain their individual approved structures. All HTML references use sample data, not the real app or a substitute for its feature inventory. Screenshots are rendered supporting evidence; interactive HTML and explicit accepted decisions take precedence over older captures. Superseded alternatives are removed; do not resurrect them.

Scheduling scope correction (Q140): agenda automatically displays effective homework deadline markers and student-created events only; class-looking fixtures are manually entered by the student. No teacher timetable or live-session pre-scheduling feature is included. Existing active live sessions remain available through Attention/Join. See Home handoff for accepted scheduling behavior.

## Implementation and verification

Mobile design direction (Q161–Q189 accepted; discovery closed 2026-12-09):
- **Deliberate phone experience (Q161, Q187–Q189):** Phone (`< 768px`) is a deliberately composed experience of the same product sharing canonical routes, permissions, attempt/result semantics and data owners with desktop (`>= 768px`, stacked/wide layout). No phone-only routes and no second production shell. The [mobile reference](../mockups/student-mobile-everyday-review.html) is accepted for layout and behaviour; remaining pixel polish is routine implementation refinement under Q154. Where simulated HTML omits a later written decision (such as Q183's Avatar-row Notifications inbox placement), the master PRD and Q183–Q189 govern.
- **Additive warm accents (Q162–Q163, Q173):** Preserve the Attention pyramid styling and all existing foundation tokens unchanged. Apricot `#DFC2AD`, dusty rose `#CFADA8`, honey `#DAC69D` and rosewood `#AC8270` are approved student-scoped additive warm accents for selective mix-and-match composition, subject to contrast verification before production tokens are frozen.
- **Mobile navigation, everyday and connected journeys (Q164–Q186):** Top-left reachable hamburger toggles a temporary bottom dock (Home, Homework, Library, Records, More; fades after ~5s inactivity, dismisses on scroll/toggle/selection/Escape, focus-pausing, inert closed links, immediate reduced-motion); Search and Avatar stay in the top header (no third header icon; Avatar shows unread dot and Notifications first row). Home leads with urgent/live Attention when warranted, otherwise Today; Agenda, History, All books and Settings are shared normal routes; focused bottom sheets handle inspection/editing while complex academic work and specialized result panels stay full-screen with return-context preservation.

Approved implementation strategy (Q151–Q155): perform a source- and browser-grounded readiness audit and prepare the functional coverage matrix and technical specifications first. Deliver dependency-ordered working slices under one coordinating plan; allow parallel isolated ownership only for independent work. Agent may resolve routine design/engineering details and verified bugs within approved composition and existing policies; escalate material design departures, product-policy changes, paid dependencies or scope expansion. Require evidence of actual browser journeys and visual quality per slice, then integrated acceptance before release. This is implementation guidance, not production or release authorization.

Before changing production, inspect owning routes, current source, data boundaries, existing primitives, tests and live representative workflows. Preserve exact permissions, attempts, scores, release rules, recovery and real specialized capabilities. Reuse one StudentLayout and shared summary owners. No duplicate full-data queries or duplicate route architecture. Treat global search, study planning/recurrence/reminders and catalogue enhancements as capabilities requiring separate technical design and validation, not as already implemented. Reconcile target visual rules with owning documentation when implementing; retain nonvisual safeguards. Verify real desktop/mobile journeys, short and narrow viewports, touch/keyboard, focus, contrast, reduced motion, localization, loading/errors, permission changes, and screenshots against the reference. Follow the existing design gate, data-loading, observability and integration rules. No production conversion or deployment is implied by approving this design.
