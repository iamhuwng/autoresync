# LisV2 Research Report: Official Inspera IELTS Listening UI/UX, Reading V2 Studio Evolution & Image-Mode Runtime Parity

> **Superseded — Implemented & Live in Production (2026-12-07, PR #363):** Preserved as Phase-0 research history. For the active current-state system reference, see **[IELTS Listening V2 Architecture](../architecture/listening-v2-architecture.md)**.
> **Date:** 2026-12-03  
> **Worktree:** `C:\repos\hocthem-wt-lisv2-research` (`feat/lisv2-research`, branched from `origin/main` @ `4d33a154`)  
> **Historical Status:** Phase-0 Research & Design Foundation (Incorporating Opus 5.5 High Independent Review + Locked Owner Decisions)

---

## Locked Owner Decisions (2026-12-03)

1. **Retire & remove legacy Listening text-mode FIRST** before implementing LisV2 code.
   - **Approved minimal Live Session edit:** Step 1 may make a tiny fail-closed edit in `ListeningTestPage.tsx` (removing its `ListeningQuestionDisplay` import and `'text'` fallback) so `ListeningQuestionDisplay.tsx` and `InlineFormCompletion.tsx` can be deleted cleanly without touching live-session audio/sync authority.
   - **Existing text-mode data:** Fail-closed / retire all legacy text-mode Listening records under pre-launch policy.
2. **Preserve Image-Mode completely unchanged** for stable daily teaching; upgrade it later using LisV2 foundations.
3. **Keep the exact same audio model as Image-Mode** (per-section/per-part audio files using existing R2 / external B2 audio upload, chooser, and authorized delivery).
4. **Target Student Delivery Modes:**
   - **IN SCOPE:** **Homework**, **Solo-Practice (`self_study`)**, **Course Material (`course_material`)**, and **Book Materials mode** (via a clean LisV2 adapter parallel to `readingV2ActivityAdapter.ts`; **NOT** Book-PDF mode, which is a separate feature).
   - **OUT OF SCOPE:** **Live Session** (`TeacherTestMonitorPage`, `live-session/**`, `masterAudioState`, `useAudioSync`, `live-pin`) — untouched except for the minimal Step 1 fail-closed text-branch edit in `ListeningTestPage.tsx`.
5. **Highlight & Notes Trigger:** Use **left-drag selection popover** (works smoothly across desktop, tablet, and touch/mobile, matches Reading V2, zero right-click browser conflicts, simple and scalable) with a **scoped `data-allow-select` anti-cheat exemption** in `useAntiCopyPaste.ts` so students can highlight/take notes during Homework while clipboard copy remains blocked.
6. **Homework Audio Policy (#3 — Locked):** Reuse the existing 4 switches in `PracticeSettingsModal` (`allowReplay`, `allowSpeedControl`, `allowSkipSection`, `allowPauseAudio`) with **no new preset button or schema field**. LisV2 Runtime derives its header audio UI directly from `resolvedSettings.listening` — when all 4 are disabled, it automatically renders the clean Inspera-strict volume-only `"Audio is playing"` bar (fixing `ListeningPracticeView.tsx:572` where `showPlayPause` was hardcoded `true`).
7. **LisV2 Storage & Schema Architecture (Locked):** LisV2 uses its own **dedicated canonical store** (`listening_v2/*`, mirroring Reading V2's 3-plane separation: canonical drafts + immutable published snapshots → packaging → derived student-safe/preview/book-activity/review projections) with an explicit engine marker (`engine: 'listening-v2'`), while **reusing** the existing Listening R2/B2 audio upload and authorized delivery services. Image-Mode retains its existing `ListeningAuthoringDocumentV1` store and `displayMode: 'image'` completely untouched.
8. **Interactive Mockups (Synced with All Opus 5.5 High Review Fixes):**
   - Desktop Runtime Mockup: `documentation/mockups/lisv2-inspera-runtime-mockup.html`
   - Mobile Phone Runtime Mockup (`390px`): `documentation/mockups/lisv2-inspera-mobile-runtime-mockup.html`
   - Teacher Build Studio Mockup: `documentation/mockups/lisv2-studio-authoring-mockup.html`

---

## 1. Official Inspera IELTS Listening Interface (2024–2026)

Official British Council and IDP computer-delivered test rooms and `ielts.inspera.com` familiarisation tests run on **Inspera Assessment / Inspera Exam Portal (IEP)** — NOT the retired pre-2024 navy-blue CD-IELTS screen.

### Core Shell & Chrome Contract
- **Pre-Test Flow & End Review Window (Inspera Fidelity):**
  - Pre-test Sound Check screen (`"Play sound"` / headphone verification + volume slider) and Listening Instructions screen before starting.
  - End-of-test ~2-minute answer-check period (computer-delivered Listening has no 10-minute paper transfer time); cleanly coordinated with timer & section auto-advance.
- **Sticky Top Header Bar:**
  - Red bold `IELTS` wordmark, candidate name/ID, Inspera countdown timer (**`"N minutes left"`** normally, switching to red **`MM:SS`** during the final 2-minute check window with exact `MM:SS` tooltip on hover), inline Volume slider, Notes toggle with count, and `☰ Options` menu.
  - **Inspera-Strict vs. LuyenTap Extension Boundary:** Real Inspera provides **volume only** (no play/pause, seek, replay, or speed). In LuyenTap, an explicit **`Inspera-strict` audio policy** renders volume + `"Audio is playing"` status only; teacher-enabled controls (`allowPauseAudio`, `allowReplay`/`maxReplays`, `allowSpeedControl`, `allowSkipSection`) render cleanly as LuyenTap extensions driven by `resolvedSettings.listening`.
- **Accessibility Controls (`☰ Options`, never interrupting audio):**
  - 3 Contrast themes: `Black on white` (default), `White on black`, `Yellow on black`.
  - 3 Text sizes: `Regular`, `Large`, `Extra large`.
  - Audio policy lock indicators (unified with `SoloSettingsModal` transparency).
- **Highlight & Notes (Platform-Optimal Pattern):**
  - Left-drag text selection on non-input text opens a floating popover (`Highlight`, `Add Note`, `Clear all`) backed by a collapsible Notes drawer.
  - Scoped `data-allow-select` opt-in in `useAntiCopyPaste.ts` ensures highlighting works under Homework anti-cheat while clipboard copy remains blocked.
  - Persisted by stable `nodeId` + character offsets in the versioned local draft envelope.
- **Expandable Part 1–4 Bottom Navigation Bar:**
  - Active Part expands inline (`1`..`10`); inactive Parts collapse (`Part 2  0 of 10`). Dark square `←` / `→` arrows + `✓ Submit` review modal.
  - Full ARIA contract: keyboard-operable drop zones (Tab/Enter/Space/Arrow pick-and-place), `aria-live="polite"` answer progress announcements, and focus traps with focus restore in Submit Modal, Options, and Notes Drawer.
- **Mobile Runtime Parity:**
  - Full phone-viewport design matching `MobileListeningExamScaffold` (compact audio row, sticky Part tabs, scrollable interactive task surfaces, touch-friendly tap-to-assign banks, horizontally scrollable tables, mobile submit sheet).

---

## 2. Official IELTS Listening Task-Type Matrix (13 Canonical LisV2 Surfaces)

| # | Official Category | Canonical LisV2 Slug | Family | Typical Parts | Official Inspera UI Widget | Layout |
|---|---|---|---|---|---|---|
| 1 | Form Completion | `form-completion` | `completion` | Part 1 | Bordered form card, Example row, 2-col key/value + inline text inputs (centered bold Q# placeholder) | Single-column |
| 2 | Note Completion | `note-completion` | `completion` | Part 1, 4 | Bold title, subheadings, nested bullets (`•`/`◦`) + inline text inputs | Single-column |
| 3 | Table Completion | `table-completion` | `structured-layout` | Part 1–4 | Real semantic bordered `<table>` + single-line inline cell inputs (scroll wrapper on narrow screens) | Single-column (scroll) |
| 4 | Sentence Completion | `sentence-completion` | `completion` | Part 1–4 | Numbered sentences with inline text inputs | Single-column |
| 5 | Summary Completion (Text) | `summary-completion-text` | `completion` | Part 3, 4 | Flowing paragraph(s) with inline text inputs | Single-column |
| 6 | Summary Completion (List) | `summary-completion-list` | `matching` | Part 3 | Flowing paragraph with drop zones + draggable/keyboard/tap option bank (`A–H`, explicit `allowReuse` flag) | Split / Side-by-side |
| 7 | Flow-chart Completion (Text) | `flowchart-completion-text` | `structured-layout` | Part 2, 3 | Vertical bordered process boxes connected by downward arrows (`↓`) + inline text inputs | Single-column |
| 8 | Flow-chart Completion (List) | `flowchart-completion-list` | `structured-layout` | Part 3 | Vertical bordered process boxes with drop zones + sticky option bank (`A–G`, explicit `allowReuse` flag) | Split / Side-by-side |
| 9 | Multiple Choice (Single) | `multiple-choice` | `choice` | Part 2, 3, 4 | Bold stem + clickable radio rows (`A–C` default, supports `A–D/E` and optional per-option images/diagrams) | Single-column |
| 10 | Multiple Choice (Multiple) | `multiple-select` | `choice` | Part 2, 3 | Shared stem + capped checkboxes (`A–E`/`A–G`), synced to `N` bottom-nav pills, 1-to-1 order-independent scoring | Single-column |
| 11 | Matching | `matching` | `matching` | Part 2, 3 | **Layout A:** Drag-and-drop/tap bank<br>**Layout B:** Radio-button matrix grid (validity guard: short labels only; switching layout NEVER alters the underlying option set; explicit `allowReuse` flag) | Split (A) or Table (B) |
| 12 | Plan / Map / Diagram Labelling | `visual-labelling` | `visual-spatial` | Part 2, 3 | **Pattern A:** Split image + Radio Matrix Grid (`A–I`)<br>**Pattern B:** Graphic Gap Match (drag/tap letters or labels onto `(x%, y%)` hotspots)<br>**Pattern C:** Split/hotspot Text Entry | 2-column split (resizable) |
| 13 | Short-Answer Questions | `short-answer` | `completion` | Part 1–3 | Direct question + text box (supports multi-slot `"List TWO/THREE"` with order-independent 1-to-1 scoring) | Single-column |

---

## 3. Reading V2 Studio Deep Lessons & Concrete LisV2 Architecture/Studio Upgrades

### Inherited Reading V2 Studio Foundations
1. **Academic Precision Teacher UI (`DESIGN.md` & Reading V2 Stitch):** Zero internal schema jargon, no `TeacherHeader`, no sidebar clutter, serif headings + `#0F766E` teal actions, stacked paper-like Question Group Cards with inline answer keys & error banners, searchable `Add Question Group` modal, and real Table Builder (`+ Row`, `+ Col`, `Merge`, `Split`, `Header Row`, `Paste Table`, `Mark as Blank`).
2. **Full Draft / Publish / Version Lifecycle (Required from `ReadingV2StudioShell.tsx`):**
   - Published version indicator (`Published v3 · Editing draft`) + in-use warning (`Used by N homework / courses / books`).
   - Explicit autosave states (`Saved`, `Unsaved changes`, `Saving…`, `Error`) + **revision-conflict recovery** (`Keep as a copy` / `Reload latest`).
   - **Two issue severities** in `ReviewIssuesPanel`: `publish-blocker` (blocks Publish → primary button reads `Review N issues`) vs. `suggestion` (non-blocking warning, e.g., non-40 total or non-10 per part), with full keyboard focus trap and focus restore.
   - **Fixed Parts 1–4** (standard IELTS Listening structure, rather than unbounded `+ Part`), with non-10-per-part / non-40-total surfaced as non-blocking suggestions so single-part practice materials still publish smoothly.

### Concrete LisV2 Upgrades & Strict Architectural Seams
1. **Collapsible Left "Part Audio & Script Desk":** Exact Image-Mode audio parity (R2 upload + External B2 chooser + inline scrub preview + `waitTimeBefore` / `playLimit`) + optional timestamp-pinned Audio Script reference — collapses to a slim top audio bar so wide Tables & Maps get full width.
2. **Modular Per-Family Editor Contract:** Avoid Reading V2's 5,625-line `ReadingV2BuildWorkspace.tsx` monolith by giving every task-family editor one clean contract: `(groupSlice, interactions, optionSets, derivedNumbers) → { onPatch, localIssues }`.
3. **Neutral Shared Layer Boundary (`ielts-reading-v2-listening-unification.md`):** Listening MUST NOT import from Reading V2 internals. Any shared Studio primitives (e.g., Table Grid Editor core, Review Issues Panel shell) must be extracted into `src/features/assessment/shared/` first before LisV2 consumes them.
4. **Separate Schema-Selected LisV2 Grader:** NEVER mutate the shared `markTest` (`cloudflare/src/upload-worker/listening-submit.ts:1`) used by Image-Mode and Live Session. LisV2 documents select a dedicated LisV2 grader supporting optional words `(the) station`, accepted alternatives, thousands-separator normalization (`1,500 == 1500` while preserving decimals/units/literal slashes), and order-independent 1-to-1 scoring for `multiple-select` and multi-slot `short-answer`.
5. **Mode-Aware Teacher Preview:** Studio `Preview` opens the real `LisV2RuntimeShell` with a switcher covering **Solo Practice**, **Homework**, and **Course Material** (plus desktop/mobile toggle).

### 3.1 Listening Parts and Full Tests (2026-12-04 design update)

Reading V2 can publish a full test and give its Reading Passages their own materials, published snapshots, and library tab. LisV2 currently writes one version, one student projection, and one catalog row for the entire Listening test. Its embedded Parts have IDs inside the document, and the catalog currently labels the whole test `listening-part`. This design adds independent publication and reuse at Part level. [Reading V2 publish contract](../architecture/reading-v2-material-publish-and-passage-library.md) · [Current LisV2 publication](../../src/services/listening-v2/listeningV2Repository.service.ts)

- **Listening Part** is the reusable assessment for one recording, with its task groups, questions, answer key, and any visuals or transcript. It has its own material ID, title, visibility, and published versions.
- **Listening full test** is an ordered composition of Listening Parts. A published full-test version pins the exact version of every Part it uses. A Part's position and question range come from its placement in that test.

The teacher builds the test in the existing Studio and publishes once. The publish operation creates or updates the Listening Part materials for each slot with questions and publishes the full test using those versions. A republish keeps each Part's existing material ID, reuses the pinned version for unchanged Parts, and creates versions for the Parts the teacher changed. If someone published a newer version since the teacher opened the Part they are editing, Studio asks the teacher to reconcile those edits before publishing. Empty slots create zero new library entries. Removing a slot from a full test leaves its previously published Part available in the library until a teacher archives that Part. Publication commits the Parts, full-test references, student-safe projections, and summary updates together, with retry protection against duplicate materials.

In Teacher Materials, full tests appear in **My Content** and individual Parts appear in a dedicated **Listening Parts** tab. Each Part row shows its title and question count, plus the source test and position when the teacher can see the source. The tab uses the shared bounded summary queries and list controls. The catalog gives LisV2 full tests and standalone Parts distinct identities for discovery and Book attachment. Initial Part visibility is private. Teachers can explicitly publish a Part for public discovery when standalone delivery is ready. Full-test visibility governs access to the composed test.

For example, a teacher publishes a four-part test and assigns its third Part from **Listening Parts**. The student gets that recording and its ten questions, numbered 1–10, with a score out of ten. The full test can still present the same Part as questions 21–30. If the teacher revises that Part later, its new version is available for new work. Earlier assignments, Book placements, and published full tests keep the versions they originally selected. A teacher can explicitly update a full test to use the new Part version.

---

## 4. Source-Backed Image-Mode Runtime Parity Matrix (Homework + Solo + Course + Book Materials; Live Session Excluded)

Audited from `ListeningPracticeView.tsx`, `SoloSettingsModal.tsx`, `AudioPlayer.tsx`, `listening-submit.ts`, and `listeningActivityAdapter.ts`:

| Capability | Image-Mode Today | LisV2 Runtime Target |
|---|---|---|
| **Delivery Modes** | `homework`, `self_study`, `course_material`, Book Materials (`listeningActivityAdapter`) | Full parity across all 4 (via `lisv2ActivityAdapter` for Book Materials; Book-PDF excluded; Live Session untouched) |
| **Version Pinning & Safe Load** | `useSoloTestData`, immutable `listeningVersionId`, `openListeningCourseAttempt` + `courseAttemptHandle` (`requiresCourseAttempt`) | Derived student-safe LisV2 projection + pinned published version + course attempt handle |
| **Audio Delivery & Recovery** | `resolveListeningSoloAudioSection`, `refreshListeningSoloAudioDelivery` (R2 + B2 external + token refresh + audio-replacement notice + `"Retry"` recovery) | Exact same section audio pipeline & `AudioPlayer` (`playerMode="solo"`) |
| **Teacher Audio Controls** | `resolvedSettings.listening` (`allowPauseAudio`, `allowReplay`/`maxReplays`, `allowSpeedControl`, `allowSkipSection`) + persisted `studentPrefs.audioSpeed` | Full parity — never hardcodes Homework audio locks; adds optional `Inspera-strict` preset |
| **Viewed Part vs. Playing Part & Auto-Advance** | `viewedPartNumber` vs `currentAudioIndex`, `allowSkipSection` switching behavior, section auto-advance (`+500ms`), pause audio on `TimeUpOverlay` | Full parity across desktop & mobile |
| **Timer, Pause & Auto-Save/Resume** | `useSoloTimer` (separate timer `allowPause` vs audio `allowPauseAudio`), `TimeUpOverlay`, `useSoloAutoSave`, `useSoloResume`, `SoloResumeModal` (Solo prompts; Homework auto-resumes) | Full parity + persists LisV2 highlights, notes, contrast, text size |
| **Homework Anti-Cheat & Integrity** | `useTestIntegrity`, `useAntiCopyPaste` (with scoped `data-allow-select` opt-in for Highlight/Notes while keeping copy blocked), `useFullscreenMode`, `useTestCompletionCheck`, warning toasts, violation auto-submit, `attemptsNullified` | Full parity for Homework |
| **Trusted Submit & Result Review** | `useSoloSubmission`, `useBeforeUnloadWarning`, autosave flush, idempotent `submissionOperationId`, Worker server grading, `src/components/results/` | Schema-selected LisV2 Worker grader + explicit result-review renderer adapter (see §4.1 below) |
| **Image-Mode-Only UI (Dropped in LisV2)** | `ListeningImageModeDisplay` (2-col image viewer + 1–40 flat inputs), `MobileListeningImageCanvas`, `MobileListeningAnswerSheet` + FAB | Replaced by Inspera interactive canvas (desktop + mobile parity) while keeping Image-Mode files untouched for image tests |

### 4.1 Result-Review Display Contract (`src/components/results/` via LisV2 Adapter)
Result review remains owned by `src/components/results/` (mirroring Reading V2 — no separate `src/components/listening-v2/review/` page). The LisV2 result adapter normalizes graded outcomes into teacher- and student-readable rows:
- **Completion & Short-Answer (Single Slot):** Shows student typed text, canonical answer, matched accepted variant / tolerance rule if matched (e.g., `Accepted via variant: "14"` or `Optional word: "(the) library"`), and word-limit violation note if exceeded.
- **Grouped Multi-Select (`Choose TWO / THREE`) & Multi-Slot Short-Answer (`List TWO / THREE`):** Renders as a **grouped row (`Q11–12`)** showing the student's selected set alongside the canonical answer pool (`B, D`), per-slot credit earned (`1 / 2` or `2 / 2` order-independent 1-to-1), and duplicate-selection note if applicable — never confusingly showing Q11 wrong simply because the student chose `D` before `B`.
- **Matching & Flow-chart / Summary Option Bank:** Displays the resolved **letter + full option text** (e.g., `B — Surprisingly detailed figures`) for both the student's answer and the correct answer, not bare unlabelled letters.
- **Map / Plan / Diagram Labelling:** Displays the compact map thumbnail alongside each numbered location (`15. Visitor Centre`), the student's chosen letter/label, and the correct letter/label.
- **Audio & Replacement Notice:** Retains section audio replay + `ListeningAudioReplacementNotice` when a recording was replaced post-attempt.

---

## 5. Safe Step-1 Execution Sequence (Retiring Legacy Listening Text-Mode First)

Incorporating Opus 5.5 High's verified dependency audit so Image-Mode and Live Session never break:

1. **Confirm `displayMode` contract & default:** Update `'text' | 'image'` contracts and remove `'text'` fallback defaults in `functions/src/listening-authoring/contracts.ts`, `validation.ts:211`, `validation.document.ts`, `listeningAuthoring.types.ts`, and `TestCreationModal.tsx` (making `'image'` the explicit active mode until `'lisv2'` is introduced).
2. **Protect shared `listeningQuestionContext`:** Do NOT delete `src/skills/listening/utils/listeningQuestionContext.ts` blindly — `listeningTestEditing.ts`, `ListeningTestBuilder.tsx`, and `TestEditor.tsx` call `renumberListeningContextQuestions` on Image-Mode saves. Simplify/trim it safely for Image-Mode (or remove only text-context helpers).
3. **Remove text-mode authoring paths:** Remove `questions-text` step, `displayMode === 'text'` creation branches, and `listeningRouter` AI text-parse wiring in `ListeningTestBuilder.tsx` and `TestCreationModal.tsx`.
4. **Fail-closed student runtime text branches:**
   - Replace text-mode rendering branch in `ListeningPracticeView.tsx` (desktop & mobile) with a clean fail-closed retired-material notice (`AssessmentStatusState`).
   - Apply the owner-approved **minimal fail-closed edit** in `ListeningTestPage.tsx` (removing `ListeningQuestionDisplay` import and `'text'` fallback while leaving all Live Session audio/sync/monitor behavior completely untouched).
5. **Delete retired legacy text-mode files:** Remove `ListeningQuestionDisplay.tsx` (+ test), `InlineFormCompletion.tsx` (+ test), `ListeningQuestionContextEditor.tsx`, `parseListeningQuestionText.ts` (+ test), and `src/services/parser/listening.router.ts`.
6. **Convert ~35 test fixtures to `'image'`:** Update Worker, `functions/`, `prd0057` security emulator, and frontend tests to use `'image'` fixtures (plus add explicit fail-closed regression tests for retired `'text'` records) — never delete coverage.
7. **Verify Image-Mode end-to-end:** Run unit/integration suites + browser verification of Image-Mode across Homework, Solo Practice, Course Material, and Live Session before starting LisV2 PRD & implementation.

## 6. Listening Parts Implementation Plan

1. **Publish a full test and its Parts together.** Define the versioned Part and full-test reference contracts. Extract the recording reference and the complete set of task groups, interactions, option sets, and visuals that each populated Part needs. Reuse the existing LisV2 validation, numbering, and grading logic through a standalone package and a composed full-test package. Derive student-safe projections from pinned versions and retain the audio assets those versions reference. Register distinct catalog identities for whole tests and reusable Parts. Exercise republishing, retries, and a failed publish that leaves the previous versions discoverable.
2. **Add the Listening Parts tab and deliver one Part.** Show published Part summaries under the teacher's ownership and visibility scope, using the existing Materials tab, search, and pagination patterns. First prove **Publish → Listening Parts → Assign HW → play audio → submit → review**. Use the existing LisV2 runtime and result review with a Part-specific question range, duration, and raw score. Extend the same pinned Part delivery to Solo Practice, Course Materials, and Book Materials, including the choice between a full test and a Part when attaching to a Book.
3. **Edit and reassemble from the library.** Open a Part in the same Studio with only that Part in scope. Let a teacher select published Parts to build a fresh full test and explicitly pick later versions for an existing full test. Validate the combined content, ordering, and cross-Part identifiers at publication. Apply image and recording access checks and keep standalone Part visibility and archive actions independent of the source test's lifecycle. Archived Parts disappear from new selections, and historical attempts retain the versions and media they need.

For acceptance, use a four-part, 40-question fixture. One publish produces one full test and four Part rows. Assign Part 3, revise its answer key and recording, then confirm that the saved assignment still plays and grades the original version. Reopen its result from the teacher notification. Check that a fresh Part assignment uses the revision and that the full test keeps its original Part reference until the teacher updates it. Exercise the shared publish and assignment announcements and the existing Materials action tracking along those entry points.
