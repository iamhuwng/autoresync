# Academic Record Architecture Pack

This folder is the architecture front door for the Academic Record domain.

Use it when work touches:
- the student Academic Record main page
- long-term result history and progression surfaces
- Overview, THCS, IELTS, Book Activities, By course, and Full History
- record-derived analytics, recommendations, or proficiency inputs
- how Academic Record consumes saved results without distorting scoring semantics

This pack does not replace the broader result-storage or visibility docs. It defines the Academic Record feature itself: what the page is, how progression should be represented, and what analytics are safe to expose.

## Reading Order

1. `page-architecture.md`
2. `progression-model.md`
3. `analytics-readiness.md`

## What This Pack Covers

- the page's role inside the student shell
- the viewport layout, result sheet, and filter placement
- the current tab model and what each tab means
- the distinction between raw result history and progression signals
- the shared ledger, marked-paper rows, and native-scale program summaries
- what analytics are stable now versus recommendation-ready later

## Domain Rules

- Academic Record is a core student-facing system, not a secondary saved-results utility.
- The workspace owns its lenses and filters inside the shared student shell.
- Overview is the default landing surface.
- Writing progression lives inside IELTS. By course and Full History are available through More.
- Each assessment program retains its native score format and uses the shared marked-paper rows.
- Lightweight summary metrics are allowed now; heavy analytics remain deferred until metric contracts mature.

## Source Documents

Primary references:
- `../../../documentation/legacy-reference/architecture/academic-record/academic-record-page-architecture.md`
- `../../../documentation/legacy-reference/architecture/academic-record/academic-record-progression-model.md`
- `../../../documentation/legacy-reference/architecture/academic-record/academic-record-analytics-readiness.md`
- `../../../documentation/legacy-reference/prd/prd-academic-record.md`

Related shared architecture docs:
- `../results-academic-record.md`
- `../result-view/README.md`
- `../result-visibility-ownership-governance.md`
- `../homework-solo-practice-architecture.md`

## Update Rules

- If the Academic Record main-page structure or tab hierarchy changes, update `page-architecture.md`.
- If the progression semantics, promoted lenses, or latest-result rules change, update `progression-model.md`.
- If analytics, recommendation inputs, or evidence rules change, update `analytics-readiness.md`.
- If saved-result storage or visibility contracts change, update the shared root docs instead of duplicating them here.
