# IELTS Listening V2 (LisV2) Architecture

Status: Active
Last Updated: 2026-12-07
Owner: Frontend Platform / IELTS Assessment

## Purpose And Scope

This document is the single current-state architecture authority for **IELTS Listening V2 (`deliveryEngine: "listening-v2"`)** across Teacher Build Studio, Master/Part library lifecycle, AI structured import, Inspera-aligned Student Runtime, Cloudflare Worker authority, Firebase RTDB rules, and Saved Result Review.

Historical planning blueprints and release records live separately:
- Release & deployment evidence: [CL-20261207-LISTENING-V2-PRODUCTION-RELEASE](changelog/listening-v2-production-release-2026-12-07.md)
- Historical design plans (superseded by this document):
  - [Listening V2 Master & Parts Plan](listening-v2-master-and-parts-plan.md)
  - [Listening V2 Studio Redesign Plan](listening-v2-studio-redesign-plan.md)
  - [Listening V2 AI Import Plan](listening-v2-ai-import-plan.md)
  - [Phase-0 Inspera UI/UX Research](../design/lisv2-inspera-listening-ui-ux-research.md)

## Relationship To Legacy Listening

| Engine / Mode | Current State | Authority |
| --- | --- | --- |
| **IELTS Listening V2 (`listening-v2`)** | **Active (Canonical)** — all new interactive/text IELTS Listening authoring, Master/Part reuse, AI import, student delivery, grading, and saved-result review. | This document |
| **Legacy Listening Image Mode** | **Active (Preserved)** — retained for image-based IELTS Listening tests (`ListeningTestBuilder`, `ListeningPracticeView`, `ListeningTestPage`). | [Listening Authoring Editor](listening-authoring-editor.md), [Listening Desktop Header Layout](listening-desktop-header-layout.md), [Mobile IELTS Listening Audio Navigation](mobile-ielts-listening-audio-navigation.md) |
| **Legacy Listening Text Mode** | **Retired (Removed in PR #363)** — old text-mode authoring/runtime and `parseListeningQuestionText` / `listening.parser.ts` are retired and must not be recreated. | [Retired Features Current State](retired-features-current-state.md) |

## Canonical Document Model & Taxonomy

- **Document Types:** `src/types/listeningV2.types.ts` and `src/types/listeningV2Taxonomy.ts`.
- **Canonical Structure:** One normalized `ListeningV2Document` (`schemaVersion: 1`) containing up to 4 `parts` (`partNumber: 1 | 2 | 3 | 4`), `taskGroups` map, `optionSets` map, and `interactions` map (each interaction owns its `scoringRule` and `wordLimitRule`).
- **13 Canonical IELTS Listening Task Types:**
  1. `form-completion`
  2. `note-completion`
  3. `table-completion`
  4. `sentence-completion`
  5. `summary-completion-text`
  6. `summary-completion-list`
  7. `flowchart-completion-text`
  8. `flowchart-completion-list`
  9. `multiple-choice`
  10. `multiple-select`
  11. `matching` (`drag-bank` | `radio-matrix`)
  12. `visual-labelling` (`split-matrix` | `hotspot-drag` | `text-entry`)
  13. `short-answer` (`single-slot` | `multi-slot`)
- **Official Word-Limit Slugs (7):** defined in `LISTENING_V2_WORD_LIMIT_SPECS` (`src/types/listeningV2Taxonomy.ts`) and shared across Studio, AI import prompts, and grading.
- **Part Semantics & Auto-Classification on First Publish:**
  - Single draft ID namespace: `lisv2_test_<ts>_<rand>`.
  - **1 populated Part** → publishes as standalone `materialKind: "listening-v2-part"` only (listed under Teacher Lobby → **Listening Parts**, never My Content); preserves `ieltsPartType` (`1..4`) independently from internal `partNumber: 1`.
  - **2–4 populated Parts** → publishes as Master `materialKind: "listening-v2-full-test"` (My Content) plus N derived `listening-v2-part` materials (`${masterId}_part_${sourceKey}`, listed under **Listening Parts**).
  - Canonical derived Part titles follow `Master — Part N` or `Master — Part N: Subtitle` without mutating authored `part.title`.
- **Master-as-Collection Editing:** Teacher Lobby opens `ListeningV2MasterEditModal` for published Masters and collection drafts. The `/teacher/listening-v2/drafts/:testId` and `/teacher/listening-v2/materials/:testId/revise` routes classify from material metadata before opening Studio. They hand off active Masters to Lobby and show an archive state for archived Masters. Scratch drafts and standalone Parts keep their Studio entry points.
  - Creating a Full Test from selected Parts records `materialKind: "listening-v2-full-test"` with `state: "draft"`, so Drafts Resume and direct links continue the collection editor. The draft stores `compositionMode: "collection"` and pending visibility. Published visibility changes on publication.
  - The editor compares working Part order, identities, versions, and question totals with the published snapshot. Pin upgrades read the selected version before numbering review. Save Draft preserves the review baseline. A conflicting or missing draft can be explicitly rebased onto the latest published version. A failed publish can be retried at the committed draft revision.
  - The picker and repair panel can reorder, add, swap, upgrade, restore, and remove Parts. Only owned Parts open in Studio. Clone accepts the latest published Public version and reuses its operation ID after a retryable failure. When client reads are restricted, the editor can show an unverified retained pin for the Worker to validate.
  - The publish planner requires valid library pins for a collection and reports the failing slot. Raw derivation remains available for scratch authoring. Removing a reused Part keeps its source Master's provenance.
  - Verification lives in `listeningV2MasterComposition.service.test.ts`, `listeningV2Repository.service.test.ts`, `useListeningV2MasterModal.test.ts`, `ListeningV2MasterEditModal.test.tsx`, `ListeningV2StudioPage.test.tsx`, `ListeningPartsPanel.m5a.test.tsx`, `ListeningV2CrossBrowserCss.test.ts`, and `listeningV2M4Rules.emulator.test.ts`.

## 3-Plane RTDB Persistence & Worker Write Authority

### Storage Planes
- **Authoring Plane:**
  - `listening_v2/drafts/{testId}` — mutable teacher draft (`revision`, `ownerId`, `document`, `publishedVersionId`, `publishedVersionNumber`, optional `compositionMode: "collection"`, and optional `pendingVisibility`).
  - `listening_v2/material_metadata/{materialId}` — authoritative immutable `materialKind` (`listening-v2-draft` → `listening-v2-full-test` | `listening-v2-part`), `state` (`draft` | `published` | `archived`), `visibility` (`private` | `public`), `latestVersionId`, `latestVersionNumber`, and monotonic `everPublicVersionIds/{versionId}: true`.
- **Immutable Published Plane:**
  - `listening_v2/versions/{versionId}` — immutable version snapshot (document, answer keys, `partRefs`, `publishedVisibility`).
  - `listening_v2/version_index/{materialId}/{versionId}` — version history index.
  - `listening_v2/projections/student_safe/{versionId}` — answer-free student-renderable projection (see [Student Test Delivery Projections](student-test-delivery-projections.md)).
  - `tests/{masterTestId}` — lightweight Master catalog bridge (active full tests only).
  - `material_summary_indexes/v1` — Teacher Lobby / Library catalog fan-out.
  - `material_catalog/material_archive_indexes/by_owner/{ownerId}/listening-v2-part/{materialId}` — archived Parts index.
- **Course Attempt Plane:**
  - `listening_v2/course_attempt_pins/{placementId}/{studentId}/{attemptId}`
  - `listening_v2/course_active_attempts/{placementId}/{studentId}`
  - `listening_v2/course_draft_claims/{placementId}/{studentId}/{submissionId}`
- **Backup Coverage:** All `listening_v2` RTDB roots are included in `r2-backup-worker` backup coverage.

### Operation-Specific Worker Authority (`r2-upload-signer`)

Every teacher lifecycle/version mutation and every student delivery/submit mutation executes through Cloudflare Worker `r2-upload-signer` (spare: `luyentap-qualification-upload-signer`), which mints short-lived (`60 s`) operation-specific Firebase custom claims evaluated by `database.rules.json` via rule-enforced `patchMultiLocation`:

| Endpoint | Claim | Responsibility |
| --- | --- | --- |
| `POST /api/listening-v2/publish` | `auth.token.lp` (`op: "publish"`) | Validates draft + cross-part assembly, writes immutable version + student-safe projection + metadata + derived Parts + `MaterialSummary` atomically. |
| `POST /api/listening-v2/archive` | `auth.token.lp` (`op: "archive"`) | Usage-checked archive for Parts or Masters (Master only vs Master + owned derived Parts); removes active catalog fan-out and records archive index. |
| `POST /api/listening-v2/restore` | `auth.token.lp` (`op: "restore"`) | Restores archived `listening-v2-part` and clears archive index atomically. |
| `POST /api/listening-v2/upgrade-part-reference` | `auth.token.lp` (`op: "upgrade_ref"`) | Upgrades pinned Part slot on a Master (and clean Master draft when revision matches) without clobbering dirty drafts. |
| `POST /api/listening-v2/clone-part` | `auth.token.lp` (`op: "clone"`) | Idempotently clones a Public Part with source-independent managed R2 media copies (`operationId`). |
| `POST /api/listening-v2/delivery` | — (read-authorized) | Issues student-safe projection + signed audio URLs for authorized Homework, Course, Self-Study, Book, or Teacher Preview targets. |
| `POST /api/listening-v2/course-start` | `auth.token.lcs` (`op: "m5_start"`) | Authoritatively resolves enrollment, placement, and pinned version; creates durable course attempt pin. |
| `POST /api/listening-v2/submit` | `auth.token.lcs` (`m4_submit` / `m5_submit`) | Runs server-side canonical grading (`listeningV2Grader`) and commits `test_results` + student/teacher result indexes atomically. |
| `POST /api/listening-v2/import-extract` | — (teacher-authorized) | Server-owned Cloudflare Workers AI (`@cf/google/gemma-4-26b-a4b-it`) per-Part structured extraction. |

- **RTDB Rules Discipline:** Listening V2 clauses in `database.rules.json` are generated by the deterministic fragment composer (`cloudflare/src/upload-worker/listening-v2-rules/`) and verified by Firebase Emulator security suites (`src/__tests__/security/listeningV2*Rules.emulator.test.ts`).
- **Owner Direct Client Writes:** Permitted only for `listening_v2/drafts/{id}` authoring autosave/resync and `listening_v2/material_metadata/{id}` draft lifecycle / published visibility toggles (preserving monotonic `everPublicVersionIds`).

## Teacher Build Studio Architecture

### Routes, Entry Performance & Loading UX
- **Routes (`src/constants/routes.ts`, `src/routes/teacherRoutes.tsx`):**
  - `/teacher/listening-v2/create` (supports `?intent=part` and `?import=external|in-app`)
  - `/teacher/listening-v2/drafts/:testId`
  - `/teacher/listening-v2/materials/:testId/revise`
- **Fast Entry (`src/pages/ListeningV2StudioPage.tsx`, `src/utils/prefetchListeningV2Studio.ts`):**
  - Teacher Lobby and `ListeningPartsPanel` idempotently prefetch the lazy `ListeningV2StudioPage` chunk on pointer hover/focus.
  - Scratch drafts launched from Teacher Lobby pass `listeningV2StudioKind: "scratch"` so `getListeningV2MaterialMetadata(testId)` and `getListeningV2Draft(testId)` execute in parallel; Studio mounts immediately once the draft resolves, and `getListeningV2PublishedVersion` hydrates `dirtySincePublish`, `partRefs`, and `RevisionConflictModal` in the background. Direct `/drafts/:testId` and `/materials/:testId/revise` URLs classify from `getListeningV2MaterialMetadata(testId)` first so published Masters and collection drafts hand off to Teacher Lobby (`ListeningV2MasterEditModal`) without fetching the draft or mounting Studio, and archived Masters render an explicit archived state.
  - While loading, Studio renders a minimal centered 12-spoke macOS-style radial activity indicator (`data-testid="lisv2-studio-loading"`, `role="status"`) behind a `120 ms` anti-flash delay (`prefers-reduced-motion: reduce` supported).

### 2-Column Ambient Editorial Shell & Direct-Manipulation Editors
- **Shell (`ListeningV2StudioShell.tsx`):** Full-screen workspace (no `TeacherHeader`), slim top bar (always-visible Back to Materials, inline title/duration, theme toggle light/dark, persistent Undo button, Review Issues badge + `J` shortcut, Preview, Publish), collapsible left sidebar (`248px`), and main editorial paper sheet.
- **Audio & Transcript Sidebar (`ListeningV2SidebarAudio.tsx`, `ListeningV2SidebarAudioSettings.tsx`, `ListeningV2SidebarTranscript.tsx`):**
  - Owns ONE persistent `<audio>` element (`useDraftAudioPreview.ts`) with B2/R2 signed-URL preview and single-retry expiry refresh.
  - Clicking **Options** opens a portal-mounted floating `AnchoredPopover` (`data-testid="lisv2-audio-settings-popover"`) with IELTS Part Type (part scope), Lead-in delay (`0–60s`) + presets + Clear, Max plays (`1–10`) + presets + Clear, short-viewport `data-compact` whole-panel scrolling, and Change/Remove recording actions.
  - Transcript drawer supports View/Edit toggle, click-to-seek (`♪ mm:ss`), search/evidence highlighting (`Find in transcript`), and **Transcript Import Modal**.
- **Direct-Manipulation Editors (`src/components/listening-v2/studio/editors/`):**
  - Tiptap-backed editors for all 13 task types with inline `[Q# · answer]` pills, cursor-aware `+ Blank` insertion (`___` or `Ctrl+Shift+B`), floating `AnchoredPopover` BlankKey & OptionPicker, `FloatingFormatToolbar` + safe rich-text codec (`listeningV2RichText.ts`), shared pure table grid operations (`src/components/shared/`, shared with Reading V2), `Keys (N)` audit table, and immediate R2 visual-image promotion (`listeningV2ImageUpload.service.ts` — permanent `https://` URLs only; `/temp/` URLs blocked by shared validators).
- **State, Autosave, Tab Lease & Undo:**
  - `useListeningV2DraftSaveQueue.ts`: `editSeqRef` dirty-edit protection, 2.5 s coalesced debounced autosave (suspended during Publish/Import/Conflict/Audio sync), and `flushPendingSave()` authoritative revision return.
  - `useListeningV2TabLease.ts`: `BroadcastChannel` multi-tab edit lease with explicit Take Over banner.
  - `useListeningV2UndoHistory.ts`: 40-step bounded in-memory Undo with field coalescing and mandatory history barriers on server-coupled actions (Library pin insert/upgrade, audio attach/remove, conflict reload, Keep as copy, Publish).
- **Cross-Browser & Safari CSS Contract (`ListeningV2CrossBrowserCss.test.ts`):**
  - Desktop hover-reveal seams (`+ Bullet` / `+ Heading` / table boundaries) MUST use `@media (any-hover: hover) and (any-pointer: fine) and (min-width: 769px)`.
  - Touch-only / mobile `>= 44px` hit-target inflation MUST use `@media (any-hover: none) and (any-pointer: coarse), (max-width: 768px)` (never bare `(pointer: coarse)` or `(hover: none)`, which break desktop Brave/hybrid touchscreen laptops).
  - Zero Media/Container Query Level 4 range syntax (`<`, `>`, `=`), zero standalone `scale:`/`translate:`/`rotate:` properties (use `transform:`), every `backdrop-filter` paired with `-webkit-backdrop-filter`, every `100dvh` preceded by a `100vh` fallback, and CSS longhand `border-width`/`border-style`/`border-color` whenever `var()` is used (jsdom `cssstyle` safety).

## AI Structured Import & Multi-Part Transcript Import

- **Main Test / Part Import (`src/services/listening-v2/import/`, `ListeningV2ImportModal.tsx`):**
  - Single versioned ownership-tree IR (`schema: "lisv2-import-v1"`), shared by External AI Copy-Prompt / Paste JSON and In-App Cloudflare Workers AI (`POST /api/listening-v2/import-extract`, `@cf/google/gemma-4-26b-a4b-it`).
  - Client-driven sequential per-Part extraction with checkpoints, per-Part isolation, two-tier failure policy (structural defects block only the failing Part; answer-key defects import empty with located review items), and one-click External AI fallback.
  - Apply policy: targets new drafts or empty Part slots (`taskGroupIds.length === 0 && !libraryPin`) verified against live Studio state at apply time, preserving attached audio; committed as one undoable snapshot.
  - Phase 2C Vision/PDF image extraction remains deferred (teachers use External AI Copy-Prompt / Paste JSON for scans/screenshots).
- **Transcript Import (`ListeningV2TranscriptImportModal.tsx`, `listeningV2TranscriptImportPlan.ts`, `listeningV2TranscriptPlainText.ts`):**
  - Supports **Single-Part (`lisv2-transcript-v1`)** and **All 4 Parts (`lisv2-transcript-multi-v1`)** in both **Copy Prompt / Paste JSON** and deterministic **Plain Script Paste (No AI)** modes.
  - Strict scope enforcement with one-click scope switching (`Part N only` ↔ `All 4 Parts (1–4)`), ambiguous multi-object JSON rejection, strict standalone/delimited/continuation `Part 1–4` / `Section 1–4` header matching (dialogue prose never splits; unmarked duplicate headers and unattributed preamble lines are rejected), replacement consent bound to exact live target transcript contents, and atomic globally unique `seg_*` allocation in one Undo step.

## Student Runtime (Inspera Parity), Delivery & Result Review

- **Runtime Shell (`src/components/listening-v2/runtime/ListeningV2RuntimeShell.tsx`):**
  - Sound Check gate, decluttered Inspera-aligned audio header bar (playback speed/skip in Options modal; strict policy locked in Homework mode, full playback parity in Practice/Preview), 3 contrast themes, 3 text sizes, Part 1–4 bottom navigator, 2-minute review window, and non-homework Exit dialog (Save & Resume Later / Close Without Saving).
  - Renders all 13 task types with Highlight & Notes (inline edit, quote-to-note auto-focus, cross-part Jump to text, highlight click popover), mobile Tap-to-Assign & Submit bottom sheets, and anti-cheat integration.
- **Delivery Hosts & Adapters:**
  - `ListeningV2PracticeHost.tsx`: Homework (strict audio + trusted submit), Course (`course-start` pinned attempts + placement-scoped drafts), Self-Study, and Teacher Preview (`ListeningV2PreviewOverlay.tsx`).
  - Book integration via `src/components/books/` adapters (`ListeningV2BookActivityAdapter` / `BookResultAdapter`).
- **Grading & Saved Result Review:**
  - Dedicated deterministic grader (`src/services/listening-v2/listeningV2Grading.service.ts`) with IELTS word-limit enforcement, accepted-answer variants, grouped multi-slot short-answer pools, and thousands-separator normalization.
  - Saved results render inside existing shared result shells (`SharedSavedResultCore`, `ResultSlidePanel`, `ResultDetailModal`, `TeacherStudentHistoryPage`, `TeacherHomeworkDetailPage`) via `src/components/results/ListeningV2ReviewContentAdapter.tsx`, honoring PRD-0040 release-gate answer withholding and ownership boundaries.

## Source Map & Verification Suites

| Layer | Canonical Location | Primary Tests |
| --- | --- | --- |
| Schema & Taxonomy | `src/types/listeningV2.types.ts`, `src/types/listeningV2Taxonomy.ts` | `src/services/listening-v2/listeningV2Validation.service.test.ts` |
| Studio Shell, Sidebar & Editors | `src/pages/ListeningV2StudioPage.tsx`, `src/components/listening-v2/studio/` | `ListeningV2StudioPage.test.tsx`, `ListeningV2StudioShell.test.tsx`, `ListeningV2StudioSidebar.test.tsx`, `ListeningV2CrossBrowserCss.test.ts`, `editors/*.test.tsx` |
| Materials & Library | `src/components/listening-v2/materials/`, `src/components/listening-v2/master/` | `ListeningPartsPanel.test.tsx`, `ListeningPartsPanel.m5a.test.tsx`, `ListeningV2MasterEditModal.test.tsx`, `useListeningV2MasterModal.test.ts`, `listeningV2MasterComposition.service.test.ts`, `ListeningV2M5A.test.tsx`, `listeningV2M7Clone.test.tsx` |
| AI & Transcript Import | `src/services/listening-v2/import/` | `listeningV2ImportPipeline.test.ts`, `listeningV2ImportP2B.test.ts`, `listeningV2MultiPartTranscript.test.ts`, `ListeningV2ImportModals.test.tsx` |
| Student Runtime & Hosts | `src/components/listening-v2/runtime/` | `ListeningV2RuntimeShell.test.tsx`, `ListeningV2PracticeHost.test.tsx`, `task-types/*.test.tsx` |
| Grader, Projections & Review | `src/services/listening-v2/`, `src/components/results/ListeningV2ReviewContentAdapter.tsx` | `listeningV2Grading.service.test.ts`, `listeningV2Projection.service.test.ts`, `ListeningV2ReviewContentAdapter.test.tsx` |
| Cloudflare Worker & RTDB Rules | `cloudflare/src/upload-worker/listening-v2*`, `database.rules.json` | `cloudflare/src/upload-worker/listening-v2-*.test.ts`, `src/__tests__/security/listeningV2*Rules.emulator.test.ts` |
