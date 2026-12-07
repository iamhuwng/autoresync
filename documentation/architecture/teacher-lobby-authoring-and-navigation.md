# Teacher Lobby Authoring And Navigation Contract

## Purpose

This document defines the current Teacher Lobby authoring, card, and navigation contract after the May 2026 lobby polish.

It exists because older docs split these concerns across PRD-0033 extraction notes, PRD-0022 modal planning, Reading V2 integration notes, and historical test-creation-page analysis. The live teacher workflow should now be read from this architecture note first.

## Current Scope

This contract applies to the teacher `/lobby` materials surface and the shared create flow hosted from that surface.

Current anchors:

- `src/pages/TeacherLobbyPage.jsx`
- `src/components/navigation/TeacherHeader.tsx`
- `src/components/navigation/TeacherNavigation.tsx`
- `src/components/modern/SearchFilterBar.jsx`
- `src/components/modern/TestCard.jsx`
- `src/components/modern/icons.jsx`
- `src/components/test-creation/TestCreationModal.tsx`
- `src/components/thcs-editor/THCSSetupStep.tsx`

The Teacher Lobby is both a material listing surface and the normal teacher entry point for creating tests. Data-loading scope is documented separately in `documentation/architecture/teacher-materials-listing-and-diagnostics.md`. Compact list-view rendering is documented separately in `documentation/architecture/teacher-materials-list-view-contract.md`.

Selected-material toolbar actions are documented separately in `documentation/architecture/teacher-materials-bulk-selection-actions.md`.

## Creation Entry Contract

Teachers start new material creation from the lobby `Create New Test` action.

Required flow:

1. `TeacherLobbyPage` opens `TestCreationModal`.
2. `TestCreationModal` owns test-family and skill selection.
3. IELTS Reading continues through the shared parser/draft/review path.
4. THCS-THPT branches into the THCS setup and editor surface inside the same shared modal shell.
5. Reading V2 starts from the same modal entry and forwards metadata/start mode into the Studio pipeline.
6. Reading V2 is the only Reading authoring/runtime path exposed from the lobby.

Required rules:

- Do not route teachers to a separate creation page before test-family selection.
- Do not create a second THCS-only lobby creation modal.
- Do not make the lobby card grid own canonical authoring state.
- Modal close/discard behavior must stay owned by the shared `TestCreationModal` shell.

Direct route-backed creation/edit pages are outside the lobby contract; the lobby owns the shared modal entry.

## THCS Setup Modal Contract

The THCS setup step must feel like a native step inside the shared creation modal.

Required rules:

- Metadata fields stay above the quick-start row.
- The quick-start row stays compact enough to leave visual space below the cards inside the modal viewport.
- Quick-start choices use SVG icon art for `From Template`, `Paste Text`, and `Start Blank`; do not use emoji labels as the primary icon treatment.
- `Advanced Settings` uses an SVG chevron that rotates with the expanded state; do not use the text glyph triangle as the control icon.
- `Paste Text` and `Start Blank` continue from the setup step without opening a new page.

## Search And Filter Bar Contract

`SearchFilterBar` owns the visible search field and create button row for non-draft tabs.

Required rules:

- The search input must render a visible SVG search icon from `src/components/modern/icons.jsx`.
- Do not use emoji search icons in the input.
- The icon must be visually inside the search input chrome, not hidden under the text caret or left padding.
- `Create New Test` remains in the same row so the search/filter action area stays one coherent control band.
- Test Type blocks are the category control. Do not reintroduce the coarse
  IELTS/THCS-THPT dropdown. Assessment results expose Skill/Visibility context;
  THCS/THPT Test Types expose Grade/Exam Type context.
- Lists and grids expose Load More for bounded summary pages. Counts describe
  loaded rows rather than claiming a total catalog count. Search/filter context
  explicitly states when older rows remain available to load.

## Material Grid Card Contract

Teacher-lobby material grid cards are summary cards, not canonical document readers.

Required rules:

- Cards render titles from approved material metadata/index rows.
- Long card titles clamp to two visible lines.
- Full title remains available through the native `title` tooltip on hover/focus.
- Card badges should stay summary-level: question/task count, skill/type, duration, grade/exam when present.
- Cards must not hydrate Reading V2 canonical drafts, student-safe projections, session payloads, or result payloads just to render the grid.

List mode is not a widened card implementation. It must follow `documentation/architecture/teacher-materials-list-view-contract.md` for grid columns, action slots, typography, and desktop overflow gates.

Selected-material actions must stay inside the Materials content area. Do not move selection toolbar controls into `TeacherHeader`, and do not let bulk action state rewrite card/list loading contracts.

## Reading V2 Master Removal Contract

Teacher Lobby owns the Reading V2 master removal review modal, but it does not invent canonical ownership.

Required rules:

- Before removing a Reading V2 master, resolve `reading_v2/material_metadata/{materialId}` and prefer its `ownerId` and `compositionId` over card/index fields.
- After resolving canonical metadata, load `reading_v2/full_test_compositions/{compositionId}` and use that canonical ref-only composition payload for the removal write and linked-passage archive review. Summary-card `passageRefs` are not authoritative.
- Never fall back from a missing card `ownerId` to the acting teacher UID for the removal write. A missing owner or composition id must block or use canonical metadata.
- Emit `reading_v2_master_remove_preflight` before the write with actor, card owner, canonical owner, resolved owner, card composition, canonical composition, resolved composition, published version, canonical composition loaded/count state, owner source, linked-passage intent, and canonical load errors when present.
- If ownership, canonical composition identity, published-version identity, or canonical composition payload cannot be verified, or ownership does not match the actor, block before RTDB write, emit `reading_v2_master_remove_blocked`, and show the shared announcement error. Thin legacy composition payloads with no `passageRefs` may still be removed as master-only rows; they cannot supply linked-passage archive targets.
- Master removal writes `reading_v2/full_test_compositions/{compositionId}` at the full-node boundary with required ref-only fields intact and `state: removed`; it must not write only `full_test_compositions/{compositionId}/state` because RTDB rules validate the parent node.
- Linked passage removal still requires linked passage ownership review. Master removal and linked passage archive writes remain separate service calls and separate audit events.

## Listening V2 Master Collection Editing Contract

Teacher Lobby owns `ListeningV2MasterEditModal` for published IELTS Listening V2 Master Tests (`listening-v2-full-test`) and collection drafts created from selected Listening Parts, matching Reading V2's Master-as-Collection model.

Required rules:

- Editing a published Listening V2 Master from Teacher Lobby or Material Profile, resuming a Listening V2 collection draft from Drafts, or choosing `Create Full Test from selected` in `ListeningPartsPanel` must open `ListeningV2MasterEditModal` rather than raw multi-part Studio.
- Unpublished scratch Listening V2 drafts and standalone/derived `listening-v2-part` materials continue opening Listening V2 Studio (single-part Studio in a new tab for individual Parts).
- Direct `/teacher/listening-v2/materials/:testId/revise` and `/teacher/listening-v2/drafts/:testId` URLs classify from `listening_v2/material_metadata/{testId}` before mounting Studio and hand active published Masters and collection drafts back to Lobby.
- Full persistence, rebase, repair, numbering-review, and Worker publish authority live in `documentation/architecture/listening-v2-architecture.md`.

## Teacher Header Responsive Contract

`TeacherHeader` keeps teacher chrome visible while preventing tab overflow.

Responsive rules:

- `width <= 768`: use the mobile drawer through `MobileMenu`.
- `769 <= width < 1280`: keep the teacher header visible, collapse tab buttons into the compact hamburger dropdown in `TeacherNavigation`, and keep notification/profile controls visible.
- `width >= 1280`: render full inline teacher navigation tabs.

Required behavior:

- `TeacherHeader` is the shared header design owner and must render as a top-level page/shell child attached to the viewport edge.
- Page padding, max-width, and lobby content spacing belong inside `main` or its content wrapper, not around `TeacherHeader`.
- The compact hamburger dropdown is for narrow desktop/tablet overflow, not only phone layouts.
- The profile menu and compact navigation menu close on outside click and Escape.
- Teacher pages should not allow nav tab text to squeeze or wrap into broken header layouts.

### Compact Header Density Contract

The accepted compact header treatment is a density adjustment to the existing shared teacher header, not a header redesign.

Required rules:

- Preserve the current `TeacherHeader` visual language: white/glass header chrome, dark slate title, existing active/inactive button variants, profile control shape, notification/profile placement, and navigation order.
- Reduce space through tighter padding, smaller gaps, smaller title/back/profile sizing, and `min-width: 0` flex constraints before changing component identity or layout.
- Header navigation tabs may use the existing small button size with sharper 3px-5px corners; keep them more square-like than pill-shaped but not fully square.
- Do not move page-level library tabs, search controls, or material filters into `TeacherHeader`; those belong to the page content header or filter area.
- Do not restyle `TeacherHeader` as part of page-tab, search-bar, or dashboard-content polish unless the request explicitly targets shared teacher header branding.

## Retired Patterns

These patterns are obsolete for the current Teacher Lobby create/navigation flow:

- page-first test creation from lobby before test-family selection
- THCS creation through a separate lobby-only THCS modal
- emoji search icon inside the search input
- text-glyph `Advanced Settings` triangle as the only disclosure icon
- material-card titles expanding beyond two lines and pushing card controls downward
- full teacher tab row on narrow desktop widths where it collides with user/profile controls
- compact list rows implemented as widened one-column cards
- list action rails sized by button text or by whether `Assign HW` is present
- wrapping `TeacherHeader` in per-page padding/margins that detach it from the top page edge
- replacing the shared teacher header visual language when only compact density was requested
- moving page-level library tabs or filter controls into `TeacherHeader`
- keeping selected-material actions Reading Passage-only after another tab has a supported selected-material action
- using selected-material actions to bypass material-specific confirmation or lifecycle modals

Historical docs may still mention these patterns as original PRD targets or pre-refactor behavior. Treat those references as historical unless this document explicitly delegates ownership elsewhere.

## Verification Anchors

Use these checks when changing this surface:

- Teacher Lobby `/lobby` at desktop width shows full tabs and visible search SVG icon.
- Narrow desktop/tablet width collapses tabs into the compact hamburger dropdown before tabs overflow.
- Phone width uses the mobile drawer path.
- `Create New Test` opens `TestCreationModal`, not a new creation page.
- THCS setup quick-start row has breathing room below it and `Advanced Settings` uses an SVG chevron.
- Long card titles show two lines and expose the full title through hover/focus tooltip.
- List view keeps `Material`, `Items`, `Updated`, and `Actions` columns aligned through the fixed-grid contract.

## Related Docs

- `documentation/architecture/teacher-materials-listing-and-diagnostics.md`
- `documentation/architecture/teacher-materials-list-view-contract.md`
- `documentation/architecture/teacher-materials-bulk-selection-actions.md`
- `documentation/architecture/reading-v2-runtime-integrations.md`
- `documentation/architecture/listening-v2-architecture.md`
- `documentation/tasks/PRD0048/reading-v2-teacher-lobby-integration.md`
- `documentation/system/navigation-ux-guide.md`
