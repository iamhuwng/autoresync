---
title: Student Library Design Handoff
createdAt: '2026-12-08T11:39:32.923Z'
updatedAt: '2026-12-08T11:39:32.923Z'
description: >-
  Accepted Library search-first design, discovery journeys, catalogue boundaries
  and search-quality acceptance criteria.
tags:
  - student
  - library
  - design
  - handoff
---
# Student Library — Design Handoff

Status: Q63–Q81 accepted; visual baseline and design direction established. Library is as important and frequently used as Homework according to the user; Courses is lower priority. This handoff is preparation, not authorization to implement production. Reference: `documentation/mockups/student-library-search-exploration.html`; actual snapshots in `documentation/mockups/student-library-search/`. See [discovery](student-experience-reimagining-discovery.md) and [Home handoff](student-home-design-handoff.md).

## Search-first workspace

- Search/browse is the primary capability, not secondary controls above cards. One dedicated Library search covers all authorized discoverable book and practice resources, independent of the shared shell's global navigation search. No course-first default or engine terminology in ordinary browsing.
- Use the accepted unified search surface: input, clear/submit, material-family navigation and integrated Filters trigger. Compact suggestions assist query formation; Enter commits, Escape dismisses, suggestions optional. Discovery state contains resume, recommendations, bookshelf and browse shortcuts; active query/family/facets naturally replace supporting content with a dedicated result workspace in the same page.
- Learning context (IELTS, school/THCS, general) and material family are independent dimensions. Contextual filters only when supported by actual metadata; multi-select OR within a dimension, AND across dimensions. Attached filter popover on desktop, full-width floating sheet on cramped phone widths. Use collapsible groups, accurate applicable counts, visible removable active selections and clear. Live results; closing returns focus. No permanent filter sidebar. Preserve query, selections, sort, scroll, loaded extent when returning.
- TavrixUI registry Text Field, Filter Menu and Popover inspected; adapt suitable patterns to shared warm ambient identity. Cover Flow considered, not mandatory. Consult shared primitives and actual TavrixUI registry before implementation, including license/dependency review. Native standalone HTML is reference only, not imported React components.

## Search relevance and result presentation

- Exact title/identifier/edition first, then normalized words, partial matches, supported aliases, approved descriptive tags/metadata and modest typo tolerance. Rank by relevance by default; offer meaningful explicit sorts. Treat grade/unit/time as structured evidence only when reliable. No claim that AI or full-text indexing already exists.
- Compact rows: title, meaningful icon and academic context/skill/format, available duration or question count and one relevant practice-history cue. Richer details in preview. Use subtle family tones, not decorative card proliferation. Distinguish books with thumbnail/title fallback and a purposeful bookshelf in Books browsing. Real approved covers only; no fabricated cover URL, score, level, progress or duration.
- Mixed matches remain relevance-ranked. Group related results only when that clarifies rather than hides stronger matches. Distinguish book, independent practice resource and book child activity. Search inside books only with authorized reliable contents summary and real navigation target; otherwise find the book and open existing reader. Do not imply every child match is separately launchable.
- Preview before explicit Practice/Open Book. Preserve existing self-study scoped progress lookup, Resume/Start New confirmation and canonical launch context. Recent activity is not proof of resumable session; actual saved progress required. Provide independent Continue and Recent entry points using same workspace. History/result review uses existing record routes.
- Suggestions are opportunities, not obligations. Prefer existing history-based recommendations when supported (unattempted, lower score or older practice), with understandable reasons and validated eligibility/relevance. Resolve Home's no-resume state through relevant accessible material or Library entry, not random fabricated work.

## Existing system constraints and implementation investigation

Inspect `StudentLibraryPage.tsx`, `useMaterialLibrary.ts`, `materialDiscoveryService.ts`, `StudentPublicBooksPanel.tsx`, `usePublicBookCatalog.ts`, `publicBookCatalogReadiness.service.ts`, current practice and book runtime routes, tests and student loading/visibility rules. Preserve existing runtime and test-taking interfaces.

- Current hook filters loaded title strings after 500ms debounce; Books is separate; some source branches omit selected filters; My Courses/Recent source handling and returned empty-on-error require live verification. Service-level description/tag matching exists but visible search does not use it. Course membership helper contains placeholder TODOs; do not treat these as authorization. Reading V2 public summaries only include eligible ready student-safe full tests; retired engines must not return as launchable resources.
- Book readiness is a strict, bounded, producer-maintained public projection with book/title/publication/source identities and physical page count. It does not expose cover, learning context or contents index. Preserve readiness/access rules; do not read full PDFs or private manifests per shelf item. Practice summaries currently provide skill/type/difficulty/duration/question count and aggregate history; verify metadata availability and any safe new projection before extending.
- Preserve authorized summary-first/detail-on-demand, bounded reads/pagination, bulk history enrichment, cache and existing ownership. No broad full-payload scans or per-item history queries. Determine search architecture only after real catalogue and metadata audit. Handle stale responses, distinguish loading/error/no-match/empty catalogue, retain prior results during refresh; offer explicit spelling/relaxation suggestions without silently changing filters. Load more in stable result order.

## Acceptance and remaining boundaries

Build a real-catalog search corpus before production: known title/edition, partial/typo/diacritic, topic, grade/unit, skill, duration where supported, multi-facet logic, mixed book/practice, no results, inaccessible/unpublished content. Measure relevance, coverage, responsiveness and permission correctness; agree meaningful thresholds after observing catalogue scale. Test actual student login, desktop and mobile, keyboard/touch, focus, filter counts and return context, launch and resume/restart, long catalogues and unavailable data. No private answers/keys or unpublished resource metadata may leak. Inspect actual rendered screens and gather student feedback.

Current mockup uses sixteen simulated materials and a local token matcher, not a production search index; no real backend, permissions, route return, error recovery, within-book search, live metadata verification or dedicated mobile filter sheet. Q78–Q81 extend the accepted behavior but are not all reflected in HTML yet. Final result styling, real catalogue acceptance corpus and technical design remain work items. User explicitly moves next to Academic Record; do not prolong Library grilling or infer production completion.
