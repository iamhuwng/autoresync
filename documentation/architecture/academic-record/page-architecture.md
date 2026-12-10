# Academic Record Page Architecture

Academic Record is the student's long-term record of completed work, results, and progress. It uses the shared student shell at `/student/academic-record`. Full History has its own route at `/student/academic-record/history`.

## Workspace

- **Overview** shows the report-card ledger, a preview of recent results, progressive feedback, native-scale program trends, and the latest Book Activity. The pending-grading tile opens Full History with the current period and pending status selected.
- **THCS** shows results on the /10 scale. Its summary and skill accuracy stay beside the result sheet. Skill accuracy remains hidden while any contributing homework result is awaiting release. The combined THCS trend uses the authorized results for the selected period.
- **IELTS** uses Band scores. The skill report card filters the latest result per assessment in the paper sheet. Trends use graded attempts, including repeats, so their denominators can differ from the result count.
- **Book activities** groups shell-owned activity rows by book. The bookshelf filters by book and status. Opening an activity uses the existing Book result route or its homework destination.
- **More** opens By course or Full History. By course shows the latest result per assessment for one selected course at a time. Full History shows authorized attempts and Book Activity results grouped by month, with text search, period, track, skill, and pending filters.

From 900px wide and 600px tall, the workspace budgets height within the student shell. The ledger and overview side sections stay in view, or the active lens keeps its filters to the left of the independently scrolling paper. Long selectors and expanded skill details can scroll inside the filter column. Narrow or short layouts use normal page scrolling, compact sticky filters for list views, and a three-row Overview preview. Reduced motion disables paper and bookshelf transitions.

The page keeps filters in the student view-state service. Lens scroll positions are tracked without rerendering on scroll. History's return action restores the invoking control and Overview or course position. The result panel restores focus to the row that opened it.

## Data and visibility

The student shell provider owns shared homework summaries. Academic Record owns its results, THCS progress, and feedback caches. History uses the shared results cache. Changing a lens or a local filter does not request data. Changing the period uses the existing cached query path, and result details load on demand.

Homework releases are checked before assessments reach rows, counts, and trends. Recorded attempts and distinct assessments use the chosen period. The month comparison and 12 rolling weeks use authorized assessment attempts across the full date range, bucketed in local calendar time. The pending tile counts pending assessments and pending Book Activities in the chosen period. Each trend shows up to eight graded points on its own scale, ordered oldest to newest.

Assessment results open in the existing `DeferredResultSlidePanel`. The selected attempt is represented by `?result=<resultId>`, and the panel preserves the existing release and return-context checks. History retains its filters while switching or closing attempts.

## Implementation

- [Student workspace journeys](../../student-view/pages-and-journeys.md)
- [Student data loading](../../rules/student-data-loading.md)
- [Result visibility](../results-academic-record.md)
- [Student startup bundle segmentation](../student-startup-bundle-segmentation.md)

Keep chart vendors, PDF/export dependencies, and result detail modules out of the Academic Record route warmup. The current trend visuals render from small, locally derived series.
