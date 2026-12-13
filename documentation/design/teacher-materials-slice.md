---
title: Materials — current slice decisions and brief
status: discussion
labels:
  - wayfinder:grilling
---

# Materials — bounded slice

**Current stage:** the ten-part audit and visual review are complete. The user approved the extended layout and authorized implementation. [Teacher experience index](teacher-experience.md).

## Written delivery plan

**Outcome.** Deliver a Materials page that feels like part of the approved teacher workspace, preserves the workflows on its implementation base, and leaves `TeacherLobbyPage` responsible for page composition. Keep the Homework assignment wizard and independent Grading access intact. Schedule, global Workspace Search and student test-taking runtime sit outside this slice.

| Stage | Work and ownership | Evidence to carry forward |
| --- | --- | --- |
| 1. Qualify the implementation baseline | Use `885da766` as the candidate Materials source and carry forward the approved Home shell from the working tree in the implementation checkout. Preserve the six collections and five Draft sources, including source-qualified Draft selection and deletion. The same local My Content input has been checked with both source revisions. | Rerun authenticated My Content and focused tests in the combined checkout. Commit `51fe89ba` explains the six superseded Reading assignment expectations on the audited checkout. Qualify the tests against the implementation base. |
| 2. Compose the page | Use the approved Layered Paper Stack tabs, direct-click Hardcover Cover Flow and Editorial Ledger. Compare initial view and extended browsing in a populated desktop/tablet reference. | Show direct switching, pin settings, contextual filters, semantic row markers and representative action placement. Record which controls stay accessible while browsing and when the layout changes. |
| 3. Refactor selection and readers in small patches | Start with selection identity, eligibility and reconciliation. Use source-qualified keys where sources can collide and preserve the existing selection rules over loaded, filtered rows. Move Passage and Book query, cursor and cancellation state into their respective modules. Keep the existing assessment and Draft hooks as owners. | Each patch leaves one owner and updates its callers together. Check same-ID drafts, mixed eligibility, tab/filter pruning, stale responses, bounded paging and valid continuation after a short filtered page. |
| 4. Move workflow integration by family | Extract confirmation and command coordination, outcome/refresh handling, and editor handoffs where the page owns them today. Keep lifecycle writes in their domain modules and the wizard in its existing owner. Reproduce or characterize disputed behavior before moving its handler. | Verify single and bulk actions, partial or uncertain outcomes, one refresh for each affected catalog, and editor save/cancel/publish and return paths. Qualify master removal review and Book access in disposable data before changing those integrations. Track other existing gaps in the audit and address them only where the slice touches their contracts. |
| 5. Apply the approved visual design | Migrate Materials to the shared workspace header through page-aware title, navigation and breadcrumb inputs. Wire the chosen selectors to the existing catalog and preference interfaces. Reuse the material taxonomy and row/card modules, and adapt their spacing and surface styling. Where the layout creates a new scroll container, pass that owner to pagination. | Check visible focus, touch access to settings, direct collection switching, row color/icon and metadata legibility, eligibility and accessible action names. Verify explicit Load More and wheel continuation without duplicate requests. Preserve search, selection, focus and position through approved layout transitions. |
| 6. Verify and review Materials | Run the focused suites and representative local journeys below. Use preview data for browsing and disposable records for mutations. Compare desktop, tablet in both orientations, and minimum safe phone behavior, including enlarged text and reduced motion. | Record what changed, preserved behavior, test/browser evidence and remaining limits in this brief. Review Materials before moving to another surface. |

Keep structural changes reviewable in their own patches. The approved component and page references govern the visual integration.

The [current-source audit](teacher-materials-audit.md) contains the ten research reports, commit rationale, coverage differences and baseline verification. Use its findings with the existing inventory rather than recreating the inventory.

## Reference and preserved direction

Reuse the [approved Home viewport reference](../mockups/teacher-home-viewport.html) and [shared foundations](luyentap-unified-design-system.md), implemented in `src/styles/teacher-workspace.css`. Keep the 26 / 24 / 20px section roles and 14.5 / 14 / 13px body roles, regular Georgia headings, warm paper and sage, vertical clearance, title left and centered breadcrumb inside the floating box. Use concise labels and actual state messages. Home's approved Annotation confetti applies to its two existing separator spaces. Materials can use its functional control and data boundaries.

The [earlier Materials view](../mockups/teacher-floating-nav-exploration.html#view-materials) remains a visual reference, not capability coverage. [The original inventory](teacher-experience-wayfinder/inventory/README.md) remains pinned evidence, not current-source parity; do not regenerate it. The large-file [architecture findings](../architecture/teacher-experience-architecture-and-refactoring-blueprint.md) remain useful without requiring the entire five-module decomposition first.

## Current-source and browser findings

The preview teacher session reproduces **Materials unavailable — Material summary violates the shared listing contract** on `e99aa893`. The bounded owner-scoped page returned 20 candidates. Nineteen passed individually. The rejected summary used producer `listening-v2` and kind `listening-v2-full-test`, which the old registry lacks. Running the validator and registry from the local `origin/main` ref `885da766` against the same response returned all 20 rows, including the Listening V2 master. Drafts and Reading Passage loaded on the older checkout. The diagnostic read made no data changes.

Use the newer Materials source as the candidate delivery baseline, including the pinned inventory's Listening Parts and expanded Drafts. `885da766` descends from `9de3488d` and has identical versions of the four checked Materials listing files. The authenticated local app at `885da766` loaded 20 rows in My Content, including one Listening V2 master, and showed six collection tabs. The focused baseline run passed 215 tests. Six assertions still expect retired legacy Reading assignment. The approved Home shell is currently in the original working tree and absent from `885da766`. Verify My Content again when both are present in the implementation checkout. [Baseline test details](teacher-materials-audit.md#verification-checkpoint).

| Responsibility | Preserve / current facts | Source |
| --- | --- | --- |
| Categories and collections | Configured/pinned Test Types and preferences; My Content, Public Library, Drafts, Reading Passage, Book; capability visibility | `TeacherLobbyPage.jsx:744`, `:1106`, `ContentTabs.jsx:5`, `TestTypeBlockModule.jsx` |
| Local finding | Local search, Skill/Visibility or Grade/Exam filters; passage Private/Public/Archive; Book Private/Public | `SearchFilterBar.jsx:56`, `useTestFilters.ts:79`, `TeacherLobbyPage.jsx:3438` |
| Rendering | Assessments/passages use `MaterialListView`; Books/Drafts grids. Generic grid/list toggle exists as a dormant primitive but is not wired by this page | `TeacherLobbyPage.jsx:3367`, `:3590`, `SearchFilterBar.jsx:30` |
| Data and paging | Existing bounded summary readers; current drafts merge THCS/Writing only. Load More and bottom-wheel continuation; preserve query scope, ordering, errors, stale-request protection and loaded-result search semantics | `useTeacherTests.ts`, `useTeacherDrafts.ts`, `MaterialPagination.jsx:19` |
| Selection and actions | Loaded and filtered row eligibility and pruning, selected count, existing bulk policies, packed action order in a stable rail, owner/public permissions and archive/restore distinctions. Individual deselection and pruning account for all observed clearing behavior | `TeacherLobbyPage.jsx:1122`, `:2821`, `MaterialSelectionToolbar.jsx`, `materialListAdapter.js` |
| Authoring and overlays | Shared TestCreationModal, Book creation/editor/successor, test editors/view/start/clone/use-as-is, passage composition/archive/restore, Reading master removal review, current Homework wizard | `TeacherLobbyPage.jsx:1197`, `:3151`, `:3650`, `:3901` |

The table describes the audited checkout. The newer inventory and candidate base include Listening Parts and more draft sources. Preserve the capabilities of the delivery baseline and keep source/architecture disagreements visible, including the unwired view-mode control on the audited checkout.

## Proposed first implementation scope

Reskin the Materials landing, category/tab/search/filter area, collection presentation, selection toolbar, pagination and necessary shell entry using existing owners. Remove duplicate Test Dashboard naming and the banned subtitle. Keep authoring, assignment and lifecycle journeys; do not rewrite modal interiors, studio/runtime contracts, storage or backend discovery. Preserve the existing Materials Start entry and class chooser. Live-session creation, delivery, monitor behavior and session-rule changes are outside this slice. Grading remains independently accessible.

Reuse data/filter hooks and pure row adapters. Meaningful refactoring of the oversized page is explicitly part of the Materials slice: establish responsibility/state ownership and small interfaces, then move their implementations and callers atomically. File splitting alone is insufficient. Qualify the necessary seams from the current source rather than imposing the previous five-module blueprint. Retain one implementation owner per responsibility; keep larger unrelated architectural work separate. The workspace header must become page-aware for title/active nav/breadcrumb; it must not continue hardcoding Home. Do not make Materials own header chrome or move material controls into the global floating box.

If a right-side collection becomes the scroller, `MaterialPagination` must observe that actual scroll owner: its current wheel handler deliberately ignores nested scrollable ancestors and inspects `document.scrollingElement`. Preserve explicit Load More and bounded reads; do not silently replace them with infinite prefetch or disable existing continuation. Preserve query/selection/focus/visible-item position during a composition change.

## Approved component design

The user approved the combined design in [Professional Folder Tab Design](t3-thread://v2/77edbeb7-4a36-4040-b022-74db58820578/514f2f79-f0d8-421a-b190-54c93c38ff93). The [interactive reference](../mockups/exploratory/teacher-materials-approved-selectors-and-bars.html) owns geometry, finishes and motion. The [desktop render](../mockups/exploratory/teacher-materials-approved-selectors-and-bars-desktop.png) records the approved visual result.

- **T-Q54 · Layered Paper Stack.** Measure each tab and draw the fixed 7px corner and 22px cubic shoulder. Apply the inner rim, recessed lip, overlapping paper colors, active teal inlay and seam-free join to the two-edge sheet. Preserve keyboard traversal and horizontal rail scrolling.
- **T-Q55 · Direct-click Hardcover Book Cover Flow.** Keep the six configured book identities and the teacher's actual pins and order. One click filters and brings the chosen book forward. Clicking the active book or filter chip clears it. Keep cover construction, spring, hover lift, drag, ticks and reduced-motion behavior from the reference. Use actual loaded counts when the reader supplies them.
- **Editorial Ledger.** Use warm paper rows, hairlines, the semantic dash and squircle, metadata and the tabular action columns. Select by clicking the row or pressing Enter/Space on it. Row actions remain independent. Preserve type recognition while the sage stamp, sweep and dock show selection. The dock gains an explicit Clear control and exposes the appropriate existing bulk actions, including Compose Full Test for eligible passages. Sample actions and seeded selection demonstrate visual states.

## Populated page reference and composition decision

Open the [interactive full-page reference](../mockups/exploratory/teacher-materials-full-page-reference.html). It uses sample rows for all six collections, with local filter and pin state and action previews. The independent component references above remain the design authority for the cover, folder and row finishes.

**Initial view.** The cover shelf sits above the attached collection tabs. Collection search, filters, Create entries, and paging stay in the paper sheet. The shared title, Search reservation, and floating controls sit above the page content.

**Accepted extended browsing (T-Q52 and T-Q53).** Load More or downward wheel at the results boundary enters the extended view. Desktop and tablet landscape move the shelf to the left and keep search, tabs and paging with the scrolling ledger. Tablet portrait keeps the shelf above the ledger and scrolls the ledger. On narrow screens the workspace scrolls as one content column. Keep the extended layout while the teacher stays in Materials. Return to the initial layout on the next fresh Materials visit. The study's layout switch is for comparing the two compositions.

| Browser viewport checked | Complete rows initially visible in My Content | Extended composition |
| --- | ---: | --- |
| 1440×900 and approximately 1280×850 | 4 | Left shelf, right ledger |
| 1024×768 | 3 | Left shelf, right ledger |
| 768×1024 | 4 | Shelf above ledger |
| 390×844 | 3 before scrolling | Single-column workspace scroll |

No horizontal overflow or overlap with the floating controls was measured in either mode at these sizes. Browser checks covered one-click side-cover filtering, Clear and focus return, pin order, action clicks isolated from selection, and representative actions in all collections. This includes public THCS Use as-is and Clone, source-qualified Drafts, Reading composition and restore, Listening Part filtering and composition, and Book owner/repair actions. The native Load More button and a dispatched browser wheel event exercised the study's scroll boundary and paging. App-side cursors, persisted workflows and actual touch hardware belong to implementation verification.

## Fidelity correction and focused audit

Preserve the recognizable form as well as the label of successful controls:

| Existing detail | Preservation requirement and owner |
| --- | --- |
| Test Type artwork | Reuse configured SVG logos, individual color/icon treatment, compact image proportions and active outline. Preserve configurable pinned order, four-slot limit, click-active-to-clear, fallback label and separate settings affordance. `TestTypeBlockModule.jsx/.css`, `public/assets/material-test-types/`, Test Type configuration/preferences modules. Never replace the dock with plain text pills or a coarse category dropdown. |
| Collection picker | The baseline uses raised, contiguous folder tabs with a taller active tab and a visible marker. Use that as the comparison reference. Whichever form is chosen, preserve collection IDs, capability gating and scope changes. `ContentTabs.jsx/.css` and Lobby control docks. |
| Material scanning | Keep semantic strip, tinted icon tile, real type/status icon, metadata badges, title truncation/full-title access, Items/Updated and stable action rail. `materialVisualTaxonomy.js` owns mapping: incomplete overrides family, then THCS, Reading V2, draft, IELTS skill and generic fallback. Do not infer color by row position or invent distinct family signals absent from source. |
| Action and state distinctions | Preserve selected/pressed/focus/disabled/loading/error differences, accessible names and material-specific labels. Do not replace owner/public/incomplete/archive/broken-reference policies with four generic active actions. Reuse pure adapters and existing command owners. |

**Audit procedure:** ten user-authorized GPT 6 Luna xhigh research delegates investigate visual details; capability/inventory differences; architecture; data/filter/paging; selection/batch assignment; Reading Passage/master lifecycle; Book lifecycle; creation/drafts/overlays; shell/tablet/accessibility; and commit history/rationale. Delegates are read-only and return source anchors, invariants, evidence limits and gaps. The coordinating agent owns browser checks and this consolidated brief. Reuse the pinned inventory, record only current-slice deltas, and do not create ten competing specifications.

**Evidence standard:** distinguish (1) browser-observed current behavior, (2) current source and focused tests, (3) commit intent and pinned-inventory evidence, (4) proposals and unverified branches. Cross-check delegation findings against current owners before accepting them. A mockup or green isolated tests do not establish feature parity. The next visual proposal must demonstrate the retained controls and representative material/action states before substantial layout changes are considered.

### User steering: deliberate alternatives are welcome

The user proposed TavrixUI **Cover Flow**, **Model Wheel** and **Logo Cluster** as alternatives for collection tabs and Test Type filters. The following early comparisons informed the approved component direction recorded above.

Inspected the published registry implementations, not just catalog names:

- **Cover Flow:** a controlled/uncontrolled carousel with keyboard, pointer and horizontal-wheel navigation, separate front-cover selection, optional reflection/caption and reduced-motion handling. Candidate for a compact collection chooser; evaluate whether the two-stage front/select behavior slows direct switching. Its current carousel callbacks are not the Materials tab contract.
- **Model Wheel:** a pointer-driven, automatically rotating illustration exposed as `role="img"`; published props do not expose a controlled selected value or selection callback. A useful visual/motion reference for an intentional picker, requiring actual keyboard/selection semantics and removal of automatic selection changes. Do not import it and imply it is already a functional category picker.
- **Logo Cluster:** a rotating, decorative `role="img"` illustration with fixed logo positions and no filter buttons/selection interface. Candidate inspiration for a stable, clickable group of the actual Test Type artwork. A functional adaptation needs explicit active/clear states, accessible labels, non-overlapping targets and a pin-settings entry; continuous orbit would move the targets.

The [selector study](../mockups/exploratory/teacher-materials-selector-study.html) uses LuyenTap's SVG artwork, local radio and button state, and fixtures showing Reading, THCS and Writing markers. Pin editing, data filtering, row actions and complete page layout belong in the subsequent composition and implementation. The three adaptations use the published TavrixUI patterns as references.

The six combinations were checked in the HTML preview at 390, 768, 1024 and 1440px. Scripted activation reached all five collections, tested Test Type toggle and clear with focus return, and exercised Cover Flow's previous/next buttons. The page had no horizontal overflow. Side covers can still obscure their labels, particularly at narrow widths. These checks cover the fixture controls. Live touch, keyboard and application journeys are covered in the implementation plan.

## TavrixUI consultation

Consulted the live catalog/registry for `@tavrixui/filter-menu` and `@tavrixui/breadcrumb`, then inspected their published source. The shadcn `view` command timed out fetching breadcrumb; direct registry requests succeeded. FilterMenu supplies controlled grouped filters, chips, clear-all and keyboard traversal; the current app's single-value filters must retain single-value semantics rather than adopting its multi-select state. Disable redundant visible keyboard-hint copy under the product copy rule. Breadcrumb supplies width-aware middle folding and focus/overflow handling; retain centered placement in the project floating box. Existing primitives win where suitable. No package installed or upstream source copied; the study uses native controls. Preserve MIT notices if an implementation is later imported.

## Acceptance checks for the chosen implementation

- Actual tabs/scopes/categories/search/filter/Create/row/bulk/pagination/editor entries remain discoverable and retain eligibility/ownership behavior. Use existing focused tests plus real representative workflows; the retained inventory supplies rare-action references rather than a new inventory project.
- Exercise owned and public assessment actions (including THCS Use as-is/Clone and incomplete Complete); Draft resume in both editor paths; Passage assign, composition, archive/restore and master review; Book create/edit, mode successor and owner archive. Include bulk and partial outcomes. Use the implementation base to add a case for each additional wired collection or draft source.
- Default viewport composition fits desktop/tablet with readable shared type and 44px touch targets. Only the collection scrolls in the anchored layout; controls and floating box do not collide. Enlarged text remains reachable. No hidden-overflow masking.
- Entering/reversing the chosen layout preserves query, focus, eligible selection and visible collection location. Motion is brief and optional for reduced motion. Loading/errors/empty states use real data states.
- Explicit Load More and current bottom-wheel continuation work on the actual collection scroller without duplicate requests; local search remains honest about loaded records.
- Shared shell changes preserve Home, Bell/account/history, independent Grading and unmigrated pages. Schedule/global Search stay unavailable; student runtime and Homework wizard internals unchanged.
- Record implementation changes, preserved capabilities, relevant workflow/layout checks and limitations here; present Materials for review before advancing.

## Implementation checkpoint

The Materials worktree is based on `885da766`. `TeacherLobbyPage.jsx` is 847 lines against the revised under-1,000-line target. It composes the workspace header, active collection, selection toolbar, paging and workflow overlays. The [catalog readers](../../../hocthem-wt-teacher-materials/src/hooks/test/useTeacherMaterialLibraries.js) own Passage and Book queries and cursor retry. [Browsing](../../../hocthem-wt-teacher-materials/src/pages/teacher-materials/useMaterialsBrowsing.js) owns the scroll root and position during the layout change. [Selection](../../../hocthem-wt-teacher-materials/src/hooks/test/useMaterialSelection.js) and [bulk policy](../../../hocthem-wt-teacher-materials/src/pages/teacher-materials/materialsBulkSelection.js) own identity, pruning, and available commands. Test Type preferences, Homework, assessment authoring, session entry, Reading lifecycle and Book editing each have their own workflow owner.

The authenticated browser loaded 20 My Content rows and all six collections. Public Library continued from 25 to 41 rows through Load More on desktop and a dispatched wheel event at the bottom of the phone scroll root. At 1440×900 and 1024×768 the cover shelf moved left. At 768×1024 it stayed above the ledger. At 390×844 the workspace scrolled as a single column. These checks measured zero horizontal overflow.

Browser checks covered side-cover filtering, clear-chip and Pins focus return, collection arrow-key navigation, Clear selection and focus return, Book Create, Edit and Change mode, Writing draft resume, and Homework and class chooser entry. The public THCS Use as-is dialog showed both live and Homework options. Bell, history and account controls remained reachable. These browser checks used the spare catalog for read-only interactions.

The integrated Lobby and Homework run passed 90 tests. The separate Reading V2 rules emulator run passed all five tests, including master removal with the checked-in rules. The service reads canonical ownership, the current publication and linked Passage references, then writes its lifecycle changes and audit event in one atomic update. On retry it skips linked Passages already archived. The authoring architecture now records the verified child-path write.

Private Books remain eligible for archive in mixed selections. Pending Books must return to Private before archive. Published Books require a moderator to return them to Private. The combined RTDB emulator run passed 18 tests across Book persistence, Reading master publication and removal, and Listening reference updates. It covered private and pending Materials and PDF draft creation, withdrawal before archive, preserving PDF readiness on metadata save, approval with no Materials nodes, rejection, moderator return to Private, and the published Book reference guard. The existing fragment composer retains the PDF archive revision checks.

On disposable Firebase data, Chrome persisted a new Test Type pin order across reload. A teacher created a Materials Book for review and saved its outline. A moderator approved it, found it in the Published filter, and returned it to Private. The owner archived it and the Book left the active list. A separate published fixture opened the approved outline through View without editable controls.

## Final Materials verification

Chrome used disposable Firebase records to verify a THCS title edit and delete, pin persistence, published Book owner assignment entry, a rejected Book's return to Private, and activated PDF Metadata and Settings saves. Firebase readback confirmed the activated PDF stayed Ready. Earlier browser checks also covered Materials Book creation, outline save, moderation, and archive. The remaining Book browser journey was waived.

With two selected THCS rows, the floating dock offered assignment, delete, and clear. In Chrome, simulated Homework responses committed one item and failed the other. Reopening showed the original class and the two available paths. Start new assignment reopened both items with editable recipients. Resume remaining sent only the failed item to the original class. The successful retry cleared the selection.

Chrome opened an archived Reading Passage in teacher-only preview. Cancelling restore from the master kept the repair available. Confirming restored the canonical version while the master kept its original pin. Chrome then composed a master from the selected Passage, saved the draft, resumed it from Drafts, and published it to My Content. The browser also archived the Passage and Firebase confirmed the state change.

Public Library Use as-is opened the expected choices and Escape returned focus. Clone created a private-owned THCS draft and opened the editor. The draft appeared in Materials and a confirmed delete removed its Firestore record. In Listening Parts, Chrome checked the Part filter, selected two Parts, opened the bulk Homework and Archive controls, and confirmed that Clear returns focus to a row. Focused tests covered the Listening composition command and the course picker.

The final focused matrix passed 500 tests across 38 suites. The three Listening Parts suites passed again after the final dock change. All 18 RTDB emulator tests and 11 Book successor Worker tests passed. Focused ESLint, the Mantine boundary, the production build, the bundle budget, and the Git whitespace check passed. The repository-wide TypeScript check still reports 12 diagnostics in six files outside the change. Live-session creation, delivery, and monitoring remain outside the Materials slice. Homework delivery was simulated in the batch recovery exercise.
