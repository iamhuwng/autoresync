# Listening V2 Studio Redesign — Canonical Full-Stack Architecture & Implementation Plan

> **Superseded — Implemented & Live in Production (2026-12-07, PRs #363, #365–#367):** Preserved as the historical Studio redesign blueprint. For current-state Studio architecture (including the 2-column Ambient Editorial shell, floating Audio Options popover, cross-browser/Safari CSS contract, parallel entry + macOS loading indicator), see **[IELTS Listening V2 Architecture](listening-v2-architecture.md)**.

- **Historical Status:** Approved & Opus-reviewed canonical blueprint for implementor execution
- **Worktree & Branch:** `C:\repos\hocthem-wt-lisv2-research` (`feat/lisv2-research`)
- **Zero Persisted Schema Drift:** All 13 task editors bind directly to existing `src/types/listeningV2.types.ts` (no new persisted fields on `ListeningV2FormRow`, `ListeningV2TableCell`, `ListeningV2Interaction`, or `ListeningV2Part`).
- **Pre-launch Evolution:** Replace the rigid `340px` sidebar + raw `{{interactionId}}` `<input>` forms (`CompletionEditors.tsx`) directly; do not leave dead legacy editor paths behind once parity is proven.

---

## 1. Teacher Workflow & UX Concept (Approved)

Teachers use Listening V2 Studio in two primary workflows:
1. **AI-Import Repair (~60%):** Import an IELTS Listening test (`ListeningV2ImportModal`), play/scrub the active Part's audio while flying through blockers and suggestions (`Review [red] · [amber] · [notes] | Next ▸ J`), verify keys against the transcript (`♪ Seek to mm:ss`), resolve word-limit or reuse conflicts in 1 click, upload/pin map images, preview as a student, and publish.
2. **Scratch / Heavy Authoring (~40%):** Edit multi-group Parts on a full-width, exam-faithful paper canvas (one expanded group, sibling groups collapsed to 1-line headers, sticky per-Part Audio Ribbon, slide-over Transcript Drawer, inline `[Q# · answer]` pills, `Keys (N)` audit table, WYSIWYG Table paste/merge/split, Note outliner with 3 indent levels, clickable Matching matrix, canvas-first Visual Labelling, and automatic saving + reliable Undo).

---

## 2. Core Backend, Storage & State Architecture

### 2.1 R2 Image Upload — Promote Immediately After Upload
- **Real Client & Worker API:**
  - Upload via `r2StorageService.uploadFile(file, 'images', onProgress)` (`src/services/r2Storage.ts:133`, using operation kind `test_image_temp`), NOT a nonexistent `.upload(...)` method.
  - Promote immediately via `r2StorageService.promoteDraftImage(uploaded.key)` (`cloudflare/src/upload-worker/request-handlers.js:234-262`, idempotent `If-None-Match: *` copy from `temp/images/<uid>/...` to permanent `images/<uid>/...` verified via `deriveCanonicalMove`).
- **Why Immediate Promotion (Not Save or Publish):**
  - `cloudflare/r2-lifecycle.temp-24h.json` expires `temp/` objects after 24 hours.
  - Worker publish (`publishListeningV2Draft`) reads only the saved RTDB draft (`testId`, `expectedRevision`), so delaying promotion to Save/Publish creates multi-step revision races, temp URLs trapped in Undo snapshots, and fragile URL-to-key parsing across Vite modes (`spare` vs `development` vs prod).
- **New Service (`src/services/listening-v2/listeningV2ImageUpload.service.ts`):**
  - `uploadListeningV2VisualImage(file, onProgress)`: validates MIME (`image/png`, `image/jpeg`, `image/webp`, `image/gif` — **no `image/svg+xml`** since the Worker does not enforce an image MIME allowlist) and size (≤ 10 MB), calls `uploadFile(file, 'images', onProgress)` → `promoteDraftImage(uploaded.key)` → returns permanent `newUrl`. Only permanent `https://` URLs ever enter `ListeningV2Document`.
  - If a teacher pastes a foreign temp URL or encounters `owner_mismatch` (403), surface `"This is a temporary upload link — re-upload the image"`.
- **Server-Enforced Guards (Shared Client + Worker Validators):**
  - Tighten `isSafeVisualUrl` (`src/services/listening-v2/listeningV2PartAssembly.service.ts:33`) to **`https://` only** (rejecting mixed-content `http://` and protocol-relative `//host/...` paths).
  - Extend visual URL checks to `optionSets[*].items[*].imageUrl` (`option-image-unsafe-url`).
  - Add blocker **`ASSEMBLY_TEMP_VISUAL_URL`** for any `visual-labelling.imageUrl` or `optionSets[*].items[*].imageUrl` whose pathname contains `/temp/`, enforced in shared validators imported by Worker publish (`listeningV2Publish.service.ts:253,414,612`, `listeningV2PartLifecycle`).

### 2.2 Save Queue Correctness, Debounced Autosave & Multi-Tab Safety
- **Fix Dirty-Edit Loss First (`useListeningV2DraftSaveQueue.ts`):**
  - Maintain `editSeqRef` incremented on every `patchDocument`. Capture `seqAtEnqueue` when a save starts. On success, transition `saveStatus` to `'saved'` **only if `editSeqRef.current === seqAtEnqueue`**; otherwise remain `'unsaved'` and reschedule autosave.
  - Stop `saveDocumentNow(nextDoc)` from speculatively overwriting `latestDocRef.current` before persistence succeeds (so a failed Import commit cannot be persisted by an intervening autosave).
  - Coalesce autosave into a single pending "save-latest" job that reads `latestDocRef.current` when the job **executes**, not when enqueued.
  - Drive the 2.5s debounce timer from refs (never re-triggering on `handleSaveDraft` identity changes when `setDraft(saved)` runs).
  - **Suspend autosave** while `Publish`, `Import commit`, `Conflict resolution`, `Keep as copy`, or `syncingAudioSlots` is active.
  - On network error: set `saveStatus = 'error'` and pause autosave until the teacher clicks `Save failed · Retry` or makes another edit.
  - `flushPendingSave()` cancels any pending debounce timer, awaits the serialized chain, and returns the latest committed `revision` — `Publish` MUST use that returned revision (replacing `saveStatus === 'saved' ? revisionRef.current : ...`).
  - **Observability:** Keep `listeningV2StudioSaveDraft` on explicit manual saves only; track `listeningV2StudioAutosave` on **failures only** to avoid flooding analytics.
  - **Multi-Tab Guard:** Add a lightweight tab-lease check (behind a mobile-portability safe helper using `BroadcastChannel` keyed on `testId`, graceful no-op if unavailable) that warns `"This draft is open in another tab — Take over"` rather than bouncing revision-conflict modals every 2.5s.

### 2.3 Shell Continuity on Publish & Accurate `dirtySincePublish`
- **No Shell Remount on Publish (`ListeningV2StudioPage.tsx:428`):**
  - Change `<ListeningV2StudioShell key={...} />` to **`key={draft.testId}` only** (removing `materialKind` and `draft.publishedVersionId` from the React key). Publish already updates `publishedVersionNumber` and `syncRevision` inside the shell.
  - Lock editing while a Publish request is in flight (preventing `setDoc(published.version.document)` from clobbering mid-flight keystrokes).
  - Push a **history barrier** on Publish so teachers cannot undo past a published boundary.
- **Accurate `dirtySincePublish` After Reload:**
  - Derive initial `dirtySincePublish` on draft load by comparing the normalized working draft document against the latest published version document (for both Masters and Standalone Parts).
  - `Build Full Test with this Part` (`ListeningV2StudioPage.tsx:443-462`) remains gated on `scopeMode === 'part' && Boolean(draft.publishedVersionId)`. Label clearly (`Build Full Test from vN`) and when `dirtySincePublish` is true, prompt: *"Uses published vN (you have unpublished edits) — Publish v(N+1) first, or Build using vN?"*.

### 2.4 Undo/Redo History, History Barriers & Announcements Compliance
- **Bounded In-Memory Stack (`useListeningV2UndoHistory.ts`, 40 entries):**
  - Stores `{ doc, label, coalesceKey?, timestamp }`. Typing in a single field (`coalesceKey = groupId + fieldPath`, 800ms window) coalesces cleanly; structural edits (`___` blank creation, delete blank/row/group, table merge/split/paste, mode switch, import commit) push discrete labeled entries.
  - Exact pre-merge Table restoration works **within the session via Undo** (zero persisted `splitSourceCells`); after a reload, Split keeps the merged cell's template in the top-left cell and creates empty cells for the remaining coordinates.
- **Mandatory History Barriers:**
  - Server-coupled operations — **Library pin insert/upgrade**, **Audio attach/remove**, **Conflict reload**, **Keep as copy**, and **Publish** — MUST push/clear as a **history barrier** so Undo never desynchronizes local `libraryPin` or revision lineage from the Worker's RTDB authorization check.
  - **Import commit stays undoable** (pure document replacement; high teacher value to recover from a bad import).
  - **Fix `ListeningV2StudioPartsBar.tsx:132`:** Route `insertLibraryPartIntoSlot` through functional `(current) => ...` patching (matching `handleUpgradeSlot`) so it never reads a stale render-time `doc` snapshot.
- **Persistent Top-Bar Undo Control (Announcements Rule Compliant):**
  - `ToastNotification.tsx` does not support interactive buttons, and clickable controls inside auto-fading toasts conflict with `documentation/rules/announcements.md`.
  - Render a compact, persistent top-bar **Undo** button showing the last step label (e.g. `↶ Undo` with tooltip `"Undo: Removed Q7–8 (Ctrl+Z)"`), while toasts stay clean text-only announcements (`"Removed Q7–8 · Ctrl+Z to undo"`, `role="status"`).

### 2.5 Single Persistent Authoring Audio Engine (`useDraftAudioPreview.ts`)
- **Single `<audio>` Owner:** The Sticky per-Part Audio Ribbon owns ONE persistent `<audio>` element per active Part — never unmounted when expanding/collapsing sibling groups. Resets playhead to `0` and pauses ONLY when switching Parts or attaching/removing audio.
- **B2 Signed-URL & Legacy Resolution (`useDraftAudioPreview.ts`):**
  - Do **not** call `previewDraft()` while `syncingAudioSlots.includes(activePartNumber)`; refetch automatically once the slot clears (Worker `draft-assets.ts:117-128` requires saved `partId` + `libraryPin` in RTDB).
  - Resolve B2 `externalAudio.assetId` via `createExternalAudioClient(origin, getIdToken).previewDraft(...)`; fall back cleanly to `streamUrl || audioUrl`, handle legacy `audio.assetId` without `externalAudio`, and support `externalAudioAuthoringOptedIn() === false` cleanly (direct URL or "No audio").
  - **Bounded Expiry Refresh:** On Play/Seek/`−5s` after `expiresAt - 10s` (or media error when expired), refresh signed URL **at most once per user action** (preventing infinite retry loops on revoked assets), restore `audioEl.currentTime`, and resume.
  - **Pause on Preview:** Opening `ListeningV2PreviewOverlay` pauses the Studio audio player immediately so two players never overlap.
- **Shell-Mounted `DraftAudioChooser` Dialog:**
  - Add `hideInlinePlayer?: boolean` to `DraftAudioChooser.tsx` that **skips its internal preview/recording fetch completely** when true (avoiding double signed-URL fetches while preserving exact existing behavior for `THCSSectionBlock` and `ListeningTestBuilder` — guarded by a regression test).
  - Mount the chooser `<dialog>` at shell level (outside the transient `Audio ▾` popover) so closing `Audio ▾` never unmounts an open picker dialog.
- **`Audio ▾` Popover Rules:**
  - `ieltsPartType` (`ListeningV2PartNumber` 1–4 → `Everyday Conversation` / `Everyday Monologue` / `Academic Discussion` / `Academic Lecture`) renders **strictly when `scopeMode === 'part'`**.
  - `waitTimeBefore` (`0..60`, empty → `undefined`, quick presets `0s/2s/5s/10s`) and `playLimit` (`1..10`, empty → `undefined`, quick presets `1×/2×/3×`).

### 2.6 Typed Validators, Exhaustive Jump Router & Worker Publish Parity
- **Strict Code Union & Exhaustive Router (`listeningV2IssueRouter.ts`):**
  - Type `ListeningV2ReviewIssue.code` as an explicit string-literal union covering all **40 live codes** across `listeningV2Validation.service.ts` + `listeningV2PartAssembly.service.ts` plus the new codes below.
  - Build the jump router as `satisfies Record<ListeningV2IssueCode, JumpTarget>` so TypeScript enforces exhaustiveness at compile time, paired with a 3-tier fallback (`taskGroupId → expand group` → `partNumber → switch Part` → `document top bar`).
- **New & Refined Validator Rules (Shared TS — Requires Spare Worker Redeploy After M1b):**
  1. `ASSEMBLY_TEMP_VISUAL_URL` (`publish-blocker`): rejects `/temp/` paths in visual or option `imageUrl`.
  2. `option-image-unsafe-url` (`publish-blocker`): extends strict `https://`-only `isSafeVisualUrl` to `optionSets[*].items[*].imageUrl`.
  3. `sentence-item-token-mismatch` (`publish-blocker`): verifies every `sentence-completion` item template contains its own `{{item.interactionId}}` exactly once (suppressing duplicate `orphan-group-interaction` noise for that interaction).
  4. `invalid-table-geometry` (`publish-blocker`): detects overlapping spans, out-of-bounds spans, and ragged row widths so merge/split/paste can never publish broken runtime tables.
  5. `duplicate-option-when-reuse-off` (`publish-blocker`, distinct from `duplicate-option-label`): powered by ONE shared pure helper `findOptionReuseConflicts()` reused by both validator and `listeningV2ImportAnswerCompiler.ts` (capped bipartite distinct-assignment check across accepted alternatives; `VisualLabelling.allowReuse` defaults to `false` matching `VisualLabellingRenderer.tsx:26`). Importer **keeps AI keys** instead of wiping them so teachers resolve conflicts in Studio via **`Re-key Q#`** or **`Allow reuse`** (which also offers to append `"You may use any letter more than once."` to instructions).
  6. Non-gating advisory suggestions: `missing-image-alt`, `matching-fewer-options-than-items`, `ms-prompt-count-mismatch`, `short-answer-prompt-count-mismatch`.
- **Review Counts & `Next ▸ J` Order:**
  - Top bar chips match popover headers 1:1: **Red** = `validation.blockers.length`, **Amber** = `validation.suggestions.length`, **Neutral** = `sessionImportIssues.length`.
  - `Next ▸ J` walks deterministic order: **Blockers → Suggestions → Session Import Notes**. After a repair resolves the current issue, `Next ▸ J` selects the next remaining issue at/after the prior index (or first remaining blocker if any blocker remains).
  - `sessionImportIssues`: per-item dismiss in shell state (explicitly session-only; `sourceExcerpt` stays out of this slice).
- **Standalone Part Parity:** Reflect `validateListeningV2StudioDocument`'s exact rule (`scopeMode === 'part' || (!isPublishedMaster && populatedParts.length === 1)`).

### 2.7 `InlineTemplateEditor` (Tiptap 3.x) & Direct-Manipulation State
- **Built on Existing `@tiptap/react` 3.20 + `@tiptap/pm` (Do NOT Hand-Roll `contentEditable`):**
  - **Schema:** `doc > paragraph(single) > (text | blank)` where `blank` is an atomic inline node with attrs `{ interactionId }` and zero text marks. Enter is disabled on single-line fields (triggers row/item creation instead). ProseMirror owns IME composition, selection, and caret behavior cleanly.
  - **Zero Caret Jump on Renumber/Key Edit:** `blank` React NodeView reads `Q#`, answer text, badges (`Aa`, `+1`, `Word limit`), and error state from a **React Context** keyed by `interactionId` — never storing display state in ProseMirror node attrs and never calling `setContent` on key edits or renumbering.
  - **Single Undo Owner:** Disable Tiptap history (`undoRedo: false`); app `useListeningV2UndoHistory` owns all undo, coalesced per `groupId + fieldPath`.
  - **Immediate Transaction Reconciliation:** Commit every transaction through pure `reconcileTemplateEdit(doc, groupId, fieldPath, nextTemplate)` (diffing tokens, pruning removed interactions + reporting `removedQuestionNumbers`, creating new interactions). Never buffer edits locally behind a debounce (which would drop text on pin/import/undo).
  - **External Sync Guard:** Call `setContent` on external changes (undo, import, repair) **only when** the incoming serialized template differs from the last emitted value, restoring selection best-effort.
  - **Clipboard Safety (Critical):** Paste plain text only; **never parse `{{…}}` from clipboard**. Copying a blank pill writes `___` (or plain text), never a raw `{{interactionId}}` token — preventing cross-group `duplicate-template-token` corruption.
  - **`___` Input Rule & Highlight → `Make blank`:** Converting `___` or selected text into a blank creates a discrete undo step and announces question renumbering via `toast`.

### 2.8 Atomic Scoring & Mode Transitions (`listeningV2StudioMutations.ts`)
- **Visual Labelling (`hotspot-drag` | `split-matrix` | `text-entry`):**
  - Only updates `instructions` when matching a built-in default template (preserves custom teacher instructions).
  - Keeps `items[].hotspot` coordinates dormant when switching away from `hotspot-drag`.
  - Switching to `text-entry` removes `optionSetId` (matching `VisualLabellingEditor.tsx:178-186`) and leaves non-transferable keys explicitly unresolved for teacher resolution; switching back to `hotspot-drag` / `split-matrix` ensures `optionSetId` and clears non-matching keys to empty (never silently picking `'A'`), with Undo restoring the pre-switch state within the session.
- **Short Answer (`1 ↔ 2 ↔ 3`):**
  - `1 → 2/3`: moves `acceptedAnswers` → `acceptedAnswerGroups[0]`, preserves `caseSensitive` / `allowThousandsNormalization`, creates added pools empty/unkeyed (`[]`).
  - `2 ↔ 3`: appends empty 3rd pool or drops 3rd pool (reporting `removedQuestionNumbers`).
  - `2/3 → 1`: moves `acceptedAnswerGroups[0]` → `acceptedAnswers`, drops extra pools (reporting `removedQuestionNumbers`).
- **Multiple Select (`2 ↔ 3`):** Keeps excess checked keys visible in red (`multi-select-pool-mismatch`) rather than silently dropping teacher keys.
- **Word-Limit 1-Click Repairs (`listeningV2WordLimitRepair.ts`):** Uses shared `listeningV2TextNormalization.ts` + `listeningV2Validation.service.ts` (including `(optional)` expansions and all Short Answer pools). `Trim` shows exact preview text on the button before mutating; `Raise group limit` verifies every variant in the group.

### 2.9 Preview Overlay — Projection-Level Part Slicing
- Keep ONE `👁 Preview` button in Top Bar.
- Implement `restrictToPartNumber` in a **pure projection helper** (`sliceProjectionToPart(projection, partNumber)` filtering `projection.parts` while preserving full-doc `projection.numbering` so Part 2–4 keep original `Q#`s), rather than adding sequencing complexity inside `ListeningV2RuntimeShell`.
- Pass `initialPartNumber` into `ListeningV2RuntimeShell` setting **both** `activePartNumber` and `playingPartNumber` (`ListeningV2RuntimeShell.tsx:86-88`).
- In Full Test scope, `ListeningV2RuntimeShell`'s own Part navigation is the single Part-navigation owner (no duplicate overlay tabs). Preserves Desktop/Mobile (390px) and Strict/Practice toggles; returns focus to Top Bar `👁 Preview` on exit.

---

## 3. Modular File Structure & Size Discipline

Target ≤ 250–350 lines per file; split the 1,224-line `CompletionEditors.tsx` cleanly:
- **Shared Cross-Feature:** `src/components/shared/tableGridOps.ts` (+ `.test.ts`) — pure grid geometry & TSV/Markdown parser extracted from `ReadingV2TableCompletionBuilder.tsx` (Reading's anchor/marker model stays in Reading).
- **Services & Hooks:** `listeningV2ImageUpload.service.ts`, `listeningV2StudioMutations.ts`, `listeningV2WordLimitRepair.ts`, `listeningV2TranscriptEvidence.ts`, `listeningV2IssueRouter.ts`, `useListeningV2UndoHistory.ts`, `useDraftAudioPreview.ts` (+ unit tests for each).
- **Shell & Primitives (`src/components/listening-v2/studio/`):** Upgraded `ListeningV2StudioShell.tsx`, `ListeningV2StudioTopBar.tsx`, `ListeningV2StudioPartsBar.tsx`, `ListeningV2ReviewIssuesPanel.tsx`, `ListeningV2StudioGroupCard.tsx`, `ListeningV2PreviewOverlay.tsx`; new `ListeningV2PartAudioRibbon.tsx`, `ListeningV2TranscriptDrawer.tsx`; `primitives/`: `InlineTemplateEditor.tsx`, `BlankKeyPopover.tsx`, `OptionPickerPopover.tsx`, `OptionBankPanel.tsx`, `GroupKeysAuditTable.tsx` (rows keyed by `interactionId`, re-sorts on commit, Form `row.label` context), `VisualImagePopover.tsx`.
- **Focused Task Editors (`src/components/listening-v2/studio/editors/`):** `FormCompletionEditor.tsx`, `NoteCompletionEditor.tsx`, `TableCompletionEditor.tsx`, `SentenceCompletionEditor.tsx`, `SummaryCompletionEditor.tsx`, `FlowchartCompletionEditor.tsx`, upgraded `ChoiceEditors.tsx`, `MatchingEditor.tsx`, `VisualLabellingEditor.tsx`, `ShortAnswerEditor.tsx`.
- **Accessibility & Repo Rules:** ≥ 44px touch targets on mobile/coarse pointers (`DESIGN.md:123`), keyboard pin-placement path (`arm-place` → focuses `.vstage` → `Enter`/`Space` places at center + `Arrow`/`Shift+Arrow` nudges), touch two-corner `Select range` toggle on Table, zero `@mantine/*` imports, `useScreenSize` / CSS container queries (no `window.innerWidth`), `toast` announcements, and feature-registry observability sync.

---

## 4. Phased Execution Slices (Manager → Fresh `Gemini 4 Neon Medium` + Sol Self-Review)

Every slice leaves the Studio shippable and passes unit tests + TypeScript + ESLint before advancing.

| Slice | Scope | Acceptance Gate |
|---|---|---|
| **M0 – Clean Baseline** | Verify and commit (or branch) the 24 existing uncommitted QA fix files on `feat/lisv2-research`; record baseline SHA | Clean `git status`, existing tests green |
| **M1a – State & Save Correctness** | `editSeqRef` save-queue fix, drop shell key on `publishedVersionId`, derive `dirtySincePublish` on load, fix `PartsBar.tsx:132` stale snapshot, `flushPendingSave`, coalesced ref-driven 2.5s autosave with suspension & multi-tab guard, `useListeningV2UndoHistory` with history barriers & top-bar Undo button | Hook/unit tests covering edits typed mid-save, autosave suspended during publish, reload `dirtySincePublish`, and history barriers |
| **M1b – Validators & Issue Router** | Typed `ListeningV2IssueCode` union, exhaustive router (`satisfies Record<...>`), `ASSEMBLY_TEMP_VISUAL_URL`, strict `https://` `isSafeVisualUrl` + `option-image-unsafe-url`, `sentence-item-token-mismatch`, `invalid-table-geometry`, shared `findOptionReuseConflicts` (validator + importer), 4 advisory suggestions, `listeningV2WordLimitRepair.ts` | Unit + worker tests green, **spare Worker redeploy**, client/worker publish parity test |
| **M1c – R2 Image Upload Service** | `listeningV2ImageUpload.service.ts` (`uploadFile` → immediate `promoteDraftImage(uploaded.key)` → permanent `newUrl`, MIME/size validation without SVG, friendly `owner_mismatch` message) | Unit tests with mocked `r2StorageService` covering upload, promote, retry, and error paths |
| **M1d – Slim Shell, Audio Ribbon, Transcript Drawer & Preview** | New Top Bar (split `Review`, top-bar Undo, single `👁 Preview`, `⋯` menu), responsive Parts Bar + conditional Library-pin banner + Standalone Part `Build Full Test` dirty guard, Sticky Part Audio Ribbon + `useDraftAudioPreview` (gated on `syncingAudioSlots`, bounded expiry refresh, pause on Preview), shell-mounted `DraftAudioChooser` (`hideInlinePlayer` skipping duplicate fetch), Transcript Drawer (`View \| Edit`, JSON import, client-side evidence), collapsed sibling groups + bottom `+ Add group`, projection-level `sliceProjectionToPart` + `initialPartNumber`. Existing editors plug in unchanged; remove `ListeningV2AudioScriptDesk` only once feature parity is verified | Shell tests + `DraftAudioChooser` THCS/classic regression tests green |
| **M2a – Shared Table Geometry** | Extract pure `src/components/shared/tableGridOps.ts` from `ReadingV2TableCompletionBuilder.tsx` (geometry + TSV/Markdown parser only; Reading anchors/markers stay in Reading) | Reading V2 test suite passes 100% unchanged + `tableGridOps.test.ts` green |
| **M2b – Tiptap `InlineTemplateEditor` & Primitives** | `InlineTemplateEditor` (`@tiptap/react` 3.20, atomic `blank` NodeView reading from Context, `undoRedo: false`, plain-text clipboard, `___` input rule, `Ctrl+Shift+B` / highlight → `Make blank`) + `reconcileTemplateEdit` + `BlankKeyPopover`, `OptionPickerPopover`, `OptionBankPanel`, `GroupKeysAuditTable` | Focused unit/component tests (IME composition, paste safety, pill deletion, renumbering, key commit re-sort) + manual IME check |
| **M2c – Six Completion Editors** | Replace 1,224-line `CompletionEditors.tsx` in ≤ 2 editors per slice: (1) `FormCompletionEditor` + `SentenceCompletionEditor`, (2) `NoteCompletionEditor` + `FlowchartCompletionEditor`, (3) `TableCompletionEditor` + `SummaryCompletionEditor` | Zero `{{id}}` tokens rendered; unit + component tests green |
| **M3 – Choice, Matching, Visual Labelling & Short Answer** | `VisualImagePopover` wired to M1c service; upgrade `ChoiceEditors.tsx`, `MatchingEditor.tsx`, `VisualLabellingEditor.tsx`, `ShortAnswerEditor.tsx` with atomic `listeningV2StudioMutations.ts` | All 13 task editors complete; unit + component tests green |
| **M4 – Live Spare Browser QA & Mobile/A11y Verification** | Live browser QA on `http://localhost:5173` (desktop + 390px mobile, ≥44px targets, light + dark) with Playwright `--reporter=json`: AI import → `Next ▸ J` → edit all 13 types → upload PNG map to R2 (verify permanent non-`/temp/` URL saved) → B2 audio scrub/seek across sibling groups → Preview (Part/Full/Mobile/Strict) → edit/publish/refresh continuity → student runtime delivery & Reading V2/Lobby smoke | Zero console/page errors, verified live media & publish parity |
