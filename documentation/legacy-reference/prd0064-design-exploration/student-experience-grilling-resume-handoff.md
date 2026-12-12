# Student experience reimagining — discovery continuation handoff

**Checkpoint:** 2026-12-08, after Grilling Round 39. The user explicitly accepted all recommended answers to Q169–Q172 and requested a pause and handoff. Resume discovery, not production implementation.

## 1. Start here

- Open the existing Hocthem/LuyenTap checkout (previously `C:\repos\hocthem`); inspect live git status and relevant documentation. The checkout had substantial unrelated changes and many redesign artifacts were untracked at the checkpoint. Do not reset, clean, overwrite, commit, merge, or deploy them indiscriminately. If continuing in a different checkout, transfer the uncommitted design artifacts deliberately; a Git clone alone may not contain them.
- Read `AGENTS.md`, `DESIGN.md`, and the discovery record and design system below. Load installed `grill-with-docs`, `grilling`, and `domain-modeling` skills (locate actual skill files; do not assume availability). Knowns is retired. Use repository-native Markdown under `documentation/`.
- Read applicable student mobile, UI design, data-loading and integration rules before changing mockups or production. Consult TavrixUI via `documentation/architecture/tavrixui.md` and https://tavrixui.vercel.app/components or https://tavrixui.vercel.app/r/registry.json for relevant new or substantially redesigned UI. Consult modern-web-guidance before HTML/CSS/client-side JS. Report inaccessible sources rather than claiming consultation.
- Continue the existing decision tree. Q1–Q172 are accepted, subject to later explicit corrections superseding earlier decisions; **exact mobile visual execution is still pending**. Do not restart discovery or ask the accepted questions again.

## 2. Single source of design authority

Read these first, not old conversation exports or deleted alternatives:
- `documentation/design/student-experience-reimagining-discovery.md` — numbered decisions, historical context, approved vs exploratory choices and verification.
- `documentation/design/student-experience-design-system.md` — unified approved design direction and implementation safeguards.
- `documentation/mockups/student-design-lab.html` — single interactive reference index.
- Feature handoffs under `documentation/design/`: `student-home-design-handoff.md`, `student-homework-design-handoff.md`, `student-library-design-handoff.md`, `student-academic-record-design-handoff.md`.
- Selected HTML under `documentation/mockups/`: `student-home-visual-review.html`, `student-homework-timeline-exploration.html`, `student-library-search-exploration.html`, `student-academic-record-exploration.html`, `student-result-panel-exploration.html`, `student-profile-exploration.html`.
- Mobile Round 1F: `documentation/mockups/student-mobile-everyday-review.html`, `student-mobile-everyday-qa.cjs`, and `student-mobile-everyday/` screenshots at 375px and 320px. The same Design Lab links to the mobile companion. Keep one authority; do not resurrect superseded designs.

## 3. Product and visual contract

This is a holistic student-workspace overhaul, not a cosmetic reskin. Personal academic workspace for assigned and independent learning, compact yet comfortable, intuitive, elegant, purposeful and progressive disclosure. Warm Ambient Editorial Minimalism: warm ivory, sage, forest tones, lavender, refined editorial typography, soft layering, selective translucency, meaningful whitespace. Avoid generic dashboards, childish styling, repetitive universal cards, visual austerity and saturation. Preserve the chosen desktop compositions; refine only affected areas unless the user explicitly reopens a design. Desktop Home uses Beside agenda and the established centered widening Attention pyramid. Prioritize first-screen fit on desktop where practical without scaling away readability; mobile uses natural scrolling.

Mobile is a distinct experience of the same product: content presentation, routes, arrangement and navigation may differ while sharing data, permissions and academic functionality. No mandatory permanent sidebar/right rail. Extend the existing palette, never replace its values; muted apricot #DFC2AD, dusty rose #CFADA8, honey #DAC69D and rosewood #AC8270 are exploratory additions, not approved production tokens. Mix and match to create subtle energy, focus and light contrast; avoid uniform tinting. Preserve Attention pyramid styling and geometry. Review actual rendered compositions before approval.

## 4. Latest accepted mobile decisions (Q161–Q172)

- Q161–Q163: independent mobile design, protect Attention pyramid, additive warm palette and selective composition.
- Q164: top-left reachable hamburger toggles a temporary bottom navigation bar with Home, Homework, Library, Records, More; no hamburger popover or permanent dock. Search and Avatar remain at top. No content reflow.
- Q165: Today first on normal/clear days; urgent/live Attention first when warranted. Keep distinct modules and avoid repeating assignment lists.
- Q166: compact Today preview and dedicated mobile Agenda with Day/Week, week as chronological day-grouped list. Q140 governs data: automatic homework deadline markers and student-created events only; no teacher schedule or live-session pre-scheduling. Live activity remains in Attention.
- Q167: Homework timeline, status tabs, contextual filters and detail sheets; inspect without beginning timer/attempt; explicit start/resume/review, exact attempt/version identity.
- Q168: compositional freedom accepted; exact color values/placement still pending real-render review.
- Q169: dock fades after about five seconds of inactivity, closes on meaningful scroll, destination selection, hamburger toggle or Escape. Pause timeout with focus inside; closed links inert; reduced motion immediate. Prototype 24px scroll and 200–240ms transitions are adjustable details, not fixed production constants.
- Q170: More sheet for secondary academic destinations, including Classes, Courses and Join Class; Avatar for Profile, Settings and sign-out; independent Search. Avoid duplicated controls.
- Q171: when caught up, compact positive status, useful empty Today with direct event creation, independent learning available; no artificial urgency.
- Q172: focused bottom sheets for inspection/editing, full-screen complex academic work, preserve scroll/filter/day/selection context, explicit close and safe-area-aware actions. Specialized result panels, test-taking and reader keep their distinct contracts.

## 5. Resume the unfinished design tree

**Do not advance until the user resumes.** On resumption, verify live files and current work; then start with real-render everyday review (Home normal/busy/live/clear, Agenda, Homework, search, dock, More/Avatar at 375px and 320px). Reconcile any mockup discrepancy against Q169–Q172; no approval inferred merely from test success. Resolve exact warm accent composition and remaining visual concerns through targeted render comparisons. If additional material questions are needed, begin at Q173 / Round 40. Do not invent prior approvals.

Next mobile branch: Library and Academic Record. Inspect the approved desktop and existing responsive references plus actual source. Explore phone-specific material search, filter sheets, catalogue/book browsing, material preview, return context; Academic Record overview/lenses, historical browsing, native assessment metrics and exact attempt selection. Review specialized results individually: Reading V2 grouped answer navigation, Listening audio/sections, THCS scoring, Writing contextual annotation/comments (tap phrase shows comment; comment locates phrase), pending and restricted feedback, and distinct Book Activity results. Preserve sliding animation and mature permissions/feedback behavior; no generic replacement. Consult TavrixUI; build/update actual interactive HTML and screenshots, index in Design Lab, record each numbered decision immediately.

Then Profile/Settings and connected mobile journeys. Profile = identity, contextual editing; Settings = account management, sign-in/immutable copyable Student ID, reminders, teacher invitation and deletion/cancellation. Registration/onboarding separate. Courses and smaller ordinary surfaces remain delegated to implementing agent; no extra Course-specific grilling/mockups.

Each round: inspect source and references, resolve factual prerequisites yourself, ask the independent frontier of numbered questions with recommendations and visual/interactive examples where relevant, wait for user answers, document accepted decisions and rationale, then expand dependent branches. Do not let prototype refinement replace grill-with-docs. Keep unapproved trials separate; never conflate an approved interaction contract with visual approval. End discovery only after user confirms the mobile review and no significant frontier remains.

## 6. Preserve the agreed functional and engineering boundaries

- Do not redesign test-taking interfaces or book reader; preserve existing result-specific capabilities, grading scales, feedback release/permissions, attempt identity, recovery and academic integrity. Ordinary Home visits must not repeatedly auto-redirect into unfinished work; preserve eligible interrupted-session recovery.
- Search: global navigation-oriented categorized search, comprehensive Library discovery, shared underlying material search; all eligible catalogue not just loaded items, publication/authorization preserved. Exact title/identifier priority, partial words, abbreviations, typo and Vietnamese diacritic tolerance, metadata, meaningful numbers; book contents when reliable authorized index/targets exist. Measure real catalogue relevance, coverage, latency and cost; no AI/paid dependency by default.
- Planner: automatic homework deadlines as read-only markers, student-owned intervals, optional material links, finite recurrence and edit/delete scopes, strict atomic no-overlap enforcement for intervals (adjacent allowed), optional in-app reminders using existing system; plans do not affect completion/grades. No teacher calendar or live prescheduling.
- Preserve all existing functionality not represented by sample mockups; move useful right-rail capabilities to appropriate destinations. Shared data owners, no duplicate domain logic; one student shell with adaptable presentation; preserve deep links, return context, permissions and correct errors/loading.
- Scoped student design tokens, reusable primitives and overlay behavior; distinctive page compositions. TavrixUI consultation mandatory, adoption selective. Teacher/Admin and protected surfaces unchanged. Coding agent has autonomy for routine design/engineering refinements and verified bugs; material visual deviations, product policies, paid services or scope expansion require approval.

## 7. Finish the plan after mobile approval

Consolidate one authoritative master PRD, linked design system, Design Lab, feature handoffs, technical specs and dependency-ordered implementation plan. Reconcile superseded historical requirements and produce functional preservation matrix and journey-based acceptance criteria. Readiness audit first (routes, real functions, data owners, existing defects, permissions, dependencies); phases: shared foundations; Home/Homework; Library/Search; Academic Record; remaining surfaces; parallel planner/reminders as appropriate; integrated verification. Parallel agents only with explicit independent ownership and one coordinator. Require actual browser journeys and representative desktop/tablet/mobile renders, no nonfunctional controls, real search benchmarks, accessibility, contrast, reduced motion, touch/keyboard, failure/recovery, permission checks and regression evidence. Distinguish pre-existing defects and unverified claims. No production implementation or release authorization is implied by this pause/handoff.

## 8. Verification and outstanding gaps

The repository discovery record reports Round 1F QA passed at 375×812 and 320×812 using `node documentation/mockups/student-mobile-everyday-qa.cjs`. Recovery independently found the HTML and 38 PNGs (19 per width), recent screenshot timestamps, and no matching active Node verification process; it did not independently rerun QA. Fixtures are simulated, not production. Comprehensive contrast/accessibility, actual-device usability, small recurrence checkbox touch targets, real data and production journeys remain unverified. Exact mobile visual acceptance and later mobile branches are open; final PRD/plan not yet complete. No new production code or desktop compositions were changed in the pause turn. Do not claim that all work is finished.
