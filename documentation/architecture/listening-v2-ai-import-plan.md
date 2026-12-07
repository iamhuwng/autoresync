# Listening V2 (LisV2) Phase 2 — AI Structured Import Pipeline Plan (v3.1 — Owner-Approved)

> **Superseded — Implemented & Live in Production (2026-12-07, PRs #363, #365):** Phase 2A (External AI + single-part transcript), Phase 2B + 2H (In-App Cloudflare Workers AI `@cf/google/gemma-4-26b-a4b-it`), and All-4-Parts Transcript Import (`lisv2-transcript-multi-v1` + plain script) are live in production; Phase 2C Vision remains deferred. For the active current-state reference, see **[IELTS Listening V2 Architecture](listening-v2-architecture.md)**.
> **Historical Status:** v2 foundation locked with Owner + GPT 6.2 Sol High review (2026-12-05). **v3 (2026-12-05):** deep audit by Claude Fable 5.2 High against Reading V2 Auto V4 / External AI import, live LisV2 P2A + P2B code, and real Cloudflare Workers AI limits. **v3.1 (2026-12-05, Owner-Approved):** Manager triage approved by Owner — §1.6 two-tier answer policy & §2.3 plain-script transcript paste **approved**, §4.1 RTDB per-teacher daily budget **deferred** (keep semantic caps + dedicated `10 req/60s` limiter + `3036` External AI fallback), §9 harness & gate **trimmed** (4–6 rich synthetic Parts covering all 13 types; qualify on structural fidelity), and v3.1 upgrades consolidated into **one focused post-2B hardening pass (`Phase 2H`)** after Phase 2B finishes.
> **Worktree:** `C:\repos\hocthem-wt-lisv2-research` (`feat/lisv2-research`, Phase 1 M1–M7 & Phase 2A complete locally; Phase 2B completing Sol High review).
> **Legend:** **[v3]** = added/changed by Fable 5.2 audit. **[v3.1]** = Manager-trimmed & Owner-locked decision. §12 logs the v3/v3.1 changes.

---

## 0. Audit Verdict [v3]

**Where v2 is genuinely better than Reading V2 (keep):**

| Strength | Why it is real, not cosmetic |
|---|---|
| One ownership-tree IR, one `answerKey` map | Removes Reading V2's dual representation (`questions[]` + nested scaffolds + flat `answerKeyText`) that needed ~8,000 lines of normalization to reconcile. |
| Structured `accepted[]` / `groups[][]` answers | Reading V2 only reached this in its 2026-11-09 answer-format plan; LisV2 starts there. |
| Server-owned prompt + server-held model access | Reading V2's browser key rotation is, by its own contract, "not a complete production secret boundary". |
| Client-driven per-Part calls with checkpoints | Matches infrastructure Rule 13 and keeps one Part's failure from costing the other three. |
| Empty-slot apply against live Studio state | No candidate/accept ceremony; attached audio survives. |

**Where v2 is only superficially simpler (fixed in v3):**

| Gap | Reading V2 lesson it ignores | v3 fix |
|---|---|---|
| Any single answer-key defect rejects the whole import | "A publish blocker is not automatically a Studio blocker" (`editable-needs-review`) | §3.3 two-tier failure policy ⚑ |
| One bad group rejects all four Parts | Keep known-good chunks; repair only the failing scope | §3.4 per-Part isolation |
| In-app evidence check only proves the output is internally contiguous | Silent partial success (model returns Q11–17 of 11–20) was the founding Reading V2 Auto bug | §4.4 source zones + source ledger |
| Prompt is a dense type signature with no recognition cues, examples, uncertainty channel, or preflight | External prompt: "You do not know our app", inventory first, mini examples, preflight checklist | §7 prompt contract |
| Source instruction prose and Markdown marks flow into student-visible text | Instruction cleanup; Markdown rule tied to what the runtime renders | §2.4 text fidelity rules |
| Slash/`or` alternatives and literal `1/3`, `km/h` are left to chance | 2026-11-09 answer-format plan (approved for Reading V2 **and** Listening) | §2.4 + §7 |
| "Repair" re-sends the source with JSON-path errors but not the model's previous output | Feed precise, source-term feedback | §4.2 |
| Quota exhaustion is indistinguishable from an outage; one account can drain the shared daily pool in under a minute | Provider resilience was a first-class Reading V2 concern | §4.1, §10 |
| No measurement of Gemma 4 26B on any Listening layout; Vitest only | Clippings harness: offline modes, opt-in capped live probes, redacted reports | §9 evaluation & qualification |
| Import is one small top-bar button; AI `notes` are parsed then dropped | Lobby choice cards; one issue surface with jump targets | §8 entry & review UX |

---

## 1. Locked Product Decisions

1. **Scope:** Source-backed import/transcription of existing IELTS Listening tests + teacher answer keys (and transcripts) into editable **Listening V2 Studio** drafts — never inventing brand-new questions/answers from raw audio.
2. **Staged Provider Rollout:**
   - **Milestone P2A (Ship 1st, $0 Inference Quota):** Single versioned Listening-native IR (`ListeningV2ImportIR v1`) + Deterministic Compiler + Unified Prompt Generator + **External AI Copy-Prompt / Paste JSON** (Full Tests, Single Parts, AND dedicated Part Transcript Copy-Prompt / Paste JSON in Studio's Audio & Script Desk). Works immediately for text, PDFs, screenshots, scans, and audio scripts via the teacher's own external AI.
   - **Milestone P2B (Ship 2nd, In-App Text Import):** Pasted text / TXT / MD / DOCX / text-layer PDF routed through a **dedicated server-owned Cloudflare Workers AI endpoint** (`POST /api/listening-v2/import-extract` using `@cf/google/gemma-4-26b-a4b-it`), running sequentially per Part with client-side checkpoints, a tiny independent evidence check, and max 1 bounded repair retry per failing Part. **[v3.1]** Hardened in a single focused **`Phase 2H`** pass right after P2B closes, with capability routing guided by a lean §9 live probe.
   - **Stage 3 (P2C — Deferred):** Optional server-side Vision/PDF adapter after model & project quota qualification. Never extend browser-side `gemini-key-rotation.service.ts` for LisV2. **[v3]** Cloudflare's model card lists Gemma 4 26B as vision-capable, so P2C needs no new provider or secret; it is blocked on image-token cost and qualification, not on access.
3. **External AI Answer Trust:** **Trust pasted External AI JSON directly** — NO "provisional answer key" warning banner or extra confirmation checkbox. Studio's normal validation (`validateListeningV2Document` + `validateListeningV2CrossPartAssembly`) + compiler structural checks catch missing, malformed, or runtime-impossible keys.
4. **Apply Policy (`4A`):** Import applies only into a **new draft** or **empty Part slots** (`taskGroupIds.length === 0 && !libraryPin`, including audio-first drafts — preserving attached R2/B2 audio!), checked against **live Studio state at apply time**, committed via Studio's state & `saveDocumentNow` queue, announcing `toast.success` only after save resolves. Never silently overwrites populated or Library-pinned Part slots.
5. **Transcript Import (Copy-Prompt + Paste JSON):** Supported both optionally inside the main Test/Part import JSON (preserving existing `part.transcript` when omitted) **and** via a dedicated **`Copy Prompt` + `Paste JSON`** modal in `ListeningV2AudioScriptDesk.tsx` (replacing existing transcript only through an explicit action).

**[v3.1] Owner-Locked Additions:**

6. **Two-tier failure policy (Approved).** Structural defects block only the Part that has them. Answer-key defects never block: the affected question imports with an empty key and a located review item (§3.3). This applies decision 3 literally (Studio validation is the gate) and adds no banner or checkbox.
7. **External AI is the universal fallback (Approved).** Every in-app failure (quota, capacity, timeout, unsupported layout, scanned PDF) ends in a one-click External AI hand-off for that Part with checkpoints preserved. No Gemini/Groq browser fallback, no second in-app provider.
8. **In-app capability routing (Approved — structural fidelity gate).** Route known layout-destroying inputs (e.g., PDF tables/flowcharts, image-only visual-labelling) to External AI before spending Neurons, and gate task families on **structural fidelity** from a lean §9 live probe (do not block a whole task family over an editable answer-key review item that Studio handles cleanly).
9. **Privacy boundary (Approved).** Raw source text, provider payloads, and raw answer-key text live in session state only; never in RTDB, telemetry, or committed reports. In-app source is sent to Cloudflare Workers AI (model card lists zero data retention).

---

## 2. Single Versioned Listening-Native IR (`ListeningV2ImportIR v1` & `lisv2-transcript-v1`)

**Core Principle:** Mirror **ownership** (authoring tree), NOT `ListeningV2Document`'s normalized UUID graph — eliminating Reading V2's dual-representation bugs (`questions[]` vs nested scaffolds). Zero browser/DOM/Vite dependencies in IR & Prompt modules so both Frontend and Cloudflare Worker import them cleanly!

### 2.1 Main Test / Part IR (`schema: "lisv2-import-v1"`)

```ts
export interface ListeningV2ImportIRv1 {
  readonly schema: 'lisv2-import-v1';
  readonly title?: string;
  readonly difficulty?: 'Beginner' | 'Intermediate' | 'Advanced';
  readonly durationMinutes?: number;
  readonly parts: readonly ListeningV2ImportPart[];
  /**
   * Single authoritative answer-key collection.
   * Keyed by printed question number ("21") OR contiguous range ("11-12").
   * Structured `accepted` / `groups` own scoring; `raw` is optional diagnostic text only.
   */
  readonly answerKey: Readonly<Record<string, ListeningV2ImportAnswerEntry>>;
  /** [v3] The AI's uncertainty channel. Each note starts with "Q<n>:" or "Part <n>:" so Studio can locate it. */
  readonly notes?: readonly string[];
}

export interface ListeningV2ImportAnswerEntry {
  /** Single-slot canonical + variants, OR normalized option labels for choice/matching/multi-select. */
  readonly accepted?: readonly string[];
  /** Multi-slot short-answer ("List TWO/THREE"): one synonym group per distinct required item. */
  readonly groups?: readonly (readonly string[])[];
  /** Copied source key text. [v3] Required by the prompt whenever `accepted`/`groups` interpret the source row (§2.4). Never parsed for scoring. */
  readonly raw?: string;
}

export interface ListeningV2ImportTranscriptSegment {
  readonly startSeconds: number; // finite >= 0 (0 allowed for untimed lines; input order preserved)
  readonly endSeconds?: number;  // finite >= startSeconds when supplied
  readonly speaker?: string;
  readonly text: string;
}

export interface ListeningV2ImportPart {
  /** Printed IELTS Part number 1..4 (preserves provenance / ieltsPartType on standalone imports). */
  readonly partNumber: 1 | 2 | 3 | 4;
  readonly title?: string;
  readonly groups: readonly ListeningV2ImportGroup[];
  readonly transcript?: readonly ListeningV2ImportTranscriptSegment[];
}
```

**[v3]** The schema id stays `lisv2-import-v1`: v3 changes policy and tolerance, not shape. `notes` and `raw` already exist; v3 gives them a contract and a UI.

### 2.2 Explicit 13-Task-Type Authoring Tree Mapping

Every scored slot has **exactly one owner** via printed question numbers; across all template groups, the compiler rewrites `{{21}}` → `{{interactionId}}` and emits `group.interactionIds` strictly in render order:

| # | `taskType` | IR Group Fields | Compiler Normalization & Invariants |
|---|---|---|---|
| 1 | `form-completion` | `instructions`, `wordLimitRule?`, `formTitle`, `exampleRow?: { label, value }`, `rows: [{ label, template }]` | `{{Q}}` tokens in `rows[].template`; `exampleRow` unscored |
| 2 | `note-completion` | `instructions`, `wordLimitRule?`, `notesTitle`, `blocks: [{ kind: 'heading'\|'subheading'\|'bullet', indent: 0\|1\|2, template }]` | `{{Q}}` tokens in `blocks[].template` |
| 3 | `table-completion` | `instructions`, `wordLimitRule?`, `tableTitle`, `rows: [[{ role: 'header'\|'body', rowSpan?, colSpan?, template }]]` | Default `rowSpan`/`colSpan` to positive integer `1`; reject non-positive/non-integer spans; `{{Q}}` in `cell.template` |
| 4 | `sentence-completion` | `instructions`, `wordLimitRule?`, `items: [{ questionNumber, template }]` | Each item `template` MUST contain exactly `{{questionNumber}}` |
| 5 | `summary-completion-text` | `instructions`, `wordLimitRule?`, `summaryTitle`, `paragraphs: string[]` | `{{Q}}` tokens in `paragraphs[]` |
| 6 | `summary-completion-list` | `instructions`, `summaryTitle`, `paragraphs: string[]`, `options: [{ label, text }]`, `allowReuse: boolean` | Requires non-empty `options` + explicit `allowReuse`; `{{Q}}` in `paragraphs[]` |
| 7 | `flowchart-completion-text` | `instructions`, `wordLimitRule?`, `flowchartTitle`, `steps: [{ isContextOnly: boolean, template }]` | Explicit `isContextOnly`; reject scored `{{Q}}` tokens inside `isContextOnly: true` steps |
| 8 | `flowchart-completion-list` | `instructions`, `flowchartTitle`, `steps: [{ isContextOnly: boolean, template }]`, `options: [{ label, text }]`, `allowReuse: boolean` | Explicit `isContextOnly` (no blanks when true), non-empty `options`, explicit `allowReuse` |
| 9 | `multiple-choice` | `instructions`, `items: [{ questionNumber, prompt, options: [{ label, text }] }]` | One `optionSet` per item; single normalized label answer |
| 10 | `multiple-select` | `instructions`, `questionNumbers: [n,n]\|[n,n,n]`, `selectionLimit: 2\|3`, `prompt`, `options: [{ label, text }]` | `questionNumbers.length === selectionLimit`; single interaction owning range; exactly `selectionLimit` unique normalized labels |
| 11 | `matching` | `instructions`, `layout: 'drag-bank'\|'radio-matrix'`, `allowReuse: boolean`, `optionBankTitle`, `options: [{ label, text }]`, `items: [{ questionNumber, prompt }]` | Shared bank; `allowReuse === false` forbids duplicate normalized labels across items (handled per §3.3) |
| 12 | `visual-labelling` | `instructions`, `visualKind: 'map'\|'plan'\|'diagram'`, `presentation: 'split-matrix'\|'hotspot-drag'\|'text-entry'`, `imageAlt`, `wordLimitRule?`, `allowReuse?`, `options?`, `items: [{ questionNumber, label }]` | `imageUrl: ''` (teacher sets in Studio; never hallucinates hotspot coordinates). `text-entry`: optional `wordLimitRule`, NO `options`. `split-matrix`/`hotspot-drag`: requires `options` + `allowReuse` enforcement. |
| 13 | `short-answer` | `instructions`, `wordLimitRule?`, `items: [{ questionNumbers: number[], prompt }]` | `slotCount = questionNumbers.length` (`1\|2\|3`); `mode` derived as `'multi-slot'` iff any item has `slotCount > 1` (else `'single'`); `slotCount > 1` uses `acceptedAnswerGroups` with distinct synonym groups |

### 2.3 Standalone Transcript Paste IR (`schema: "lisv2-transcript-v1"`)
```ts
export interface ListeningV2TranscriptImportIRv1 {
  readonly schema: 'lisv2-transcript-v1';
  readonly segments: readonly ListeningV2ImportTranscriptSegment[];
}
```
- Requires finite `startSeconds >= 0` and (when supplied) finite `endSeconds >= startSeconds`; preserves exact input order even when multiple lines share `startSeconds: 0`; assigns collision-free `seg_*` IDs checked against existing segments; replaces existing `part.transcript` only on explicit teacher confirmation in `ListeningV2TranscriptImportModal`.
- **[v3.1] Plain-script paste (no AI, Approved).** An untimed transcript is line splitting plus `Speaker:` prefix detection. Add a third input in the same modal that converts pasted plain text into `lisv2-transcript-v1` segments deterministically (`startSeconds: 0`, order preserved) and then runs the identical parser/confirm path. It adds to decision 5; it does not replace Copy-Prompt + Paste JSON, which stays the route for timestamps and messy scans.

### 2.4 Text & Answer Fidelity Rules [v3]

Deterministic, closed-vocabulary rules applied by the compiler (new `listeningV2ImportTextHygiene.ts`), mirrored as instructions in the prompt (§7). None of them is a messy-format parser.

1. **Plain text, not Markdown.** The LisV2 runtime (`InlineTemplateRenderer`) renders plain text plus `{{blank}}` tokens; it does not render inline Markdown. Reading V2 preserves `**bold**` because its runtime renders it; copying that rule would show literal asterisks to students. Strip emphasis marks (`**`, `__`, `*`, `_`, backticks), escaped punctuation, HTML tags, NBSP and zero-width characters from every student-visible string; collapse whitespace. Structure that matters goes into IR fields (`blocks[].kind`, `role: 'header'`). Revisit only if the runtime gains inline emphasis.
2. **Instruction cleanup.** The runtime prints the word-limit sentence itself from `LISTENING_V2_WORD_LIMIT_SPECS[rule].instructionText`, and standalone Parts renumber from 1. So `instructions` holds only the task directive ("Complete the form below."):
   - strip a leading `Questions N–M` / `Question N` prefix (prevents `standalone-instruction-question-range`);
   - if `instructions` contains one of the seven official word-limit phrases, remove that sentence; set `wordLimitRule` from the phrase when the IR omitted it; when the IR's rule disagrees with the phrase, the copied phrase wins and a `word_limit_rule_corrected` warning is emitted (the phrase is source text, the slug is the model's reading of it).
3. **Blank tokens.** Canonicalize only unambiguous variants (`{{ 4 }}`, `{{Q4}}`, `{{q4}}` → `{{4}}`). Underscore runs or bare `(4)` stay a located structural error; guessing blank positions is how Reading V2 produced duplicate anchors.
4. **Answer interpretation belongs to the AI; validation belongs to us.** Per the 2026-11-09 answer-format plan: the AI returns every accepted form in `accepted[]` and copies the source row to `raw`; the compiler never slash-splits. The compiler trims, de-duplicates by normalized form, and upper-cases option labels.
5. **Unsplit-alternative hint.** When a text answer violates the group's word limit, contains a spaced separator (` / `, ` or `), and each side alone satisfies the limit, add a `possible_unsplit_alternatives` review item pointing at the question. No automatic split: `1/3`, `km/h`, and `24/7` must survive.
6. **Never derive answers from the audioscript.** A Listening source often carries the transcript beside the questions; the prompt forbids using it to fill `answerKey` (§7). This is the Listening-specific form of Reading V2's "never infer answers from passages".

---

## 3. Critical Correctness & Persistence Contracts (Hardened Against Live Code)

1. **RTDB Round-Trip Empty `scoringRule` Hydration Fix (P2A Blocker Fix):**
   - Fix `src/services/listening-v2/listeningV2Hydration.ts` so an interaction whose `scoringRule` subtree was dropped by RTDB (because `acceptedAnswers: []` was stripped) hydrates cleanly to `{ acceptedAnswers: [] }` instead of crashing `listeningV2Validation.service.ts:522` on draft reopen!
   - Test RTDB-stripped round-trip save/reload for BOTH single-slot and multi-slot missing answers.
2. **Collision-Free Live-State Apply & Explicit `targetIntent`:**
   - Carry explicit `targetIntent`:
     - `{ mode: 'standalone-part' }`: places 1 imported Part into `parts[0]` (keeping `partNumber: 1`, `partId: 'part-1'`) and sets `doc.ieltsPartType = irPart.partNumber` (so a Part 3 `21–30` import displays `1–10` in runtime and publishes with `ieltsPartType: 3`).
     - `{ mode: 'slot', targetSlot: 1 | 2 | 3 | 4 }`: places 1 imported Part into `parts[targetSlot - 1]` (preserving `partNumber: targetSlot`, `partId: 'part-' + targetSlot`, and existing `part.audio`!).
     - `{ mode: 'full-test' }`: places each `irPart` into `parts[irPart.partNumber - 1]` (preserving slot numbers/IDs and existing `part.audio` on empty slots).
   - Recheck target slot eligibility (`taskGroupIds.length === 0 && !libraryPin`) against the **current** Studio document at apply time (never a stale snapshot from modal open!).
   - Allocate all graph IDs (`taskGroups`, `interactions`, `optionSets`, `rows`, `blocks`, `cells`, `steps`, `segments`) collision-checked against ALL existing maps in the current document (preventing slot-swap ID collisions!).
   - Commit the merged document through Studio's live document update + `saveDocumentNow` queue, run BOTH `validateListeningV2Document` AND `validateListeningV2CrossPartAssembly`, and emit `toast.success` **only after** the save resolves!
3. **Strict Answer-Key Binding & Runtime-Feasibility Enforcement (`listeningV2ImportAnswerCompiler.ts`) — [v3.1] Two-Tier (Approved):**
   - Binding rules are unchanged: one binding per scored owner; single slot accepts `"21"`; multi-slot owner accepts EITHER one contiguous range `"11-12"` OR a complete set of individual rows; `multiple-select` needs exactly `selectionLimit` unique labels present in `options`; `allowReuse === false` forbids duplicate normalized labels; multi-slot `short-answer` needs `slotCount` distinct non-empty synonym groups; single-slot text relies on existing `listeningV2TextNormalization.ts` / `listeningV2Grading.service.ts` defaults.
   - **What changes is the consequence.** v2 (and live code) turn every violation into a whole-import error. v3: the answer compiler **never fails the import**. Each violation clears the affected owner(s) to `{ acceptedAnswers: [] }` and emits a located `answer-review` item `{ questionNumbers, code, message, raw? }`. For a reuse conflict both conflicting owners are cleared; we never pick a winner. A runtime-impossible key is therefore still never persisted.
   - The cleared questions surface through the existing Studio `publish-blocker` for missing answers; the teacher fixes them in `AnswerKeyEditor` in seconds instead of hand-editing JSON. Clean keys produce zero extra UI, so decision 3 holds.
   - Missing answer-key rows compile cleanly to `{ acceptedAnswers: [] }` (unchanged). Unconsumed keys stay warnings.
   - Check question-number continuity in **source** numbering BEFORE deriving runtime display numbers.
4. **[v3] Per-Part isolation (parser).** `parseListeningV2ImportJson` returns root-level errors (invalid JSON, wrong schema) plus one result per Part: `{ partNumber, ok, part?, issues }`. Group-level and continuity errors fail only their Part; a cross-Part boundary error attaches to the later Part. Valid Parts stay applyable ("Apply 3 of 4 Parts"); the failed Part gets a fix prompt (§8.3). This is the same unit as the P2B checkpoint, so External paste and In-App runs share one session model (`ListeningV2ImportPartCheckpoint`).
5. **[v3] Tolerant JSON envelope.** External AIs wrap JSON in prose and fences, and teachers copy partial selections. Before `JSON.parse`: strip fences anywhere, take the outermost balanced `{…}`, normalize smart quotes used as JSON delimiters, drop trailing commas. Nothing deeper: a truncated object is a located `invalid_json` error with a "response looks cut off" hint, never a repaired guess.
6. **[v3] Session-only import report in the single issue surface.** `answer-review` items, hygiene warnings, evidence warnings, and AI `notes` (today parsed and silently dropped) are shown in the modal preview and, after apply, as session-scoped rows inside `ListeningV2ReviewIssuesPanel` with jump targets to the interaction. They are not persisted (decision 9); the durable signal is Studio's own missing-answer blocker.

---

## 4. Stage 2 (P2B) Server-Owned Workers AI Endpoint & In-App Runner

1. **`POST /api/listening-v2/import-extract` (`cloudflare/src/upload-worker/listening-v2-import.ts`, wired in `cloudflare/worker.js`):**
   - Auth: reuses `authenticate` + active `teacher`/`super_admin` profile check + 3-shape `system_flags/restore_in_progress` predicate (`listening-v2-course-policy.ts:26`).
   - Server-Owned Prompt: Worker builds the system prompt from the shared browser-independent prompt module and calls `env.AI.run('@cf/google/gemma-4-26b-a4b-it', { temperature: 0.1, max_completion_tokens: 8_192, chat_template_kwargs: { enable_thinking: false } })`. Thinking stays off: reasoning tokens are billed as output, the expensive side (§10).
   - **[v3] Request body:** `{ partNumber, sourceText, answerKeyText?, expectedQuestions?: { start, end }, repairErrors?, previousOutput? }`. Semantic caps inside the 100 KB transport cap: `sourceText ≤ 24_000` chars (one Part's question zone), `answerKeyText ≤ 4_000`, `previousOutput ≤ 24_000`. Source and key are wrapped in `<SOURCE_TEXT>` / `<TEACHER_ANSWER_KEY>` tags with a line stating that tag content is data, not instructions (IELTS sources are full of imperatives a small model may obey).
   - **[v3] Response adds `usage: { promptTokens, completionTokens }`** (counts only) so the client can log real Neuron spend per Part in action metadata.
   - **[v3] Error taxonomy.** Live code collapses every binding failure into `ai_unavailable`. Classify the documented Workers AI errors instead (verify exact shape in the §9 live probe; do not hardcode from memory):

     | Code (HTTP) | Source | Client behavior |
     |---|---|---|
     | `restore_in_progress` (503), `rate_limited` (429), `teacher_required` (403) | existing | halt sequence, keep checkpoints |
     | `body_too_large` (413), `invalid_request` (400) | existing | no retry |
     | `ai_quota_exhausted` (429) **new** | Workers AI 3036 "daily free allocation" or per-teacher budget | halt sequence; show reset time 00:00 UTC; offer External AI for remaining Parts |
     | `ai_busy` (503) **new** | Workers AI 3040 capacity | teacher-triggered retry only |
     | `ai_timeout` (504) **new** | Workers AI 3007/3008 | teacher-triggered retry only |
     | `ai_incomplete` (502) | `finish_reason !== 'stop'` | the one automatic retry |
     | `ai_unavailable` (503) | anything else | no automatic retry |
   - **[v3.1] Quota guards (Owner-locked: Guards 1–2 active now; Guard 3 deferred).** The shared limiter binding is 30 req / 60 s per `group:uid:ipClass`. Active guards:
     1. **Semantic caps** above (`sourceText ≤ 24_000`, `answerKeyText ≤ 4_000`, `previousOutput ≤ 24_000`; worst case per call drops from ~450 to ~365 Neurons);
     2. **Dedicated `LISTENING_V2_IMPORT_RATE_LIMITER` binding** at `10 req / 60 s` (config-only in `wrangler.jsonc`, gracefully falling back if unbound in local tests; one full test with every repair is 8 calls);
     3. **`3036` → `ai_quota_exhausted` detection + one-click External AI fallback** with reset time `00:00 UTC`.
     *(Deferred — not in Phase 2H: a per-teacher RTDB daily Neurons node `system_usage/workers_ai/{yyyy-mm-dd}/{uid}`. Deferred to avoid Rule 12 backup + `database.rules.json` composer overhead and per-call DB writes until multi-teacher contention on the shared 10k Neurons/day Free pool warrants it.)*
   - **[v3] CPU discipline (Workers Free 10 ms).** The Worker stays I/O-bound: it builds a prompt and returns `rawText`. IR parsing, hygiene, evidence, and compilation stay in the browser. Do not move validation into the Worker.
2. **Sequential Per-Part Client Runner & Bounded Repair:**
   - Client calls the endpoint **1 Part sequentially** (Rule 13), checkpointing each valid Part in session UI state.
   - If Part `k` fails schema/evidence check or hits `ai_incomplete`: max **1 targeted repair call** for Part `k` only. If quota/rate-limit stops Part `k`: completed Parts `1..k-1` remain applyable (with explicit `targetIntent`) and the teacher can paste External AI JSON for Part `k` without losing work!
   - **[v3] Repair that can work.** Live code re-sends the source with JSON-path errors and no previous output, so the model cannot see what it is fixing. Repair requests carry `previousOutput` (input tokens are cheap, §10) and errors phrased in source terms: "Questions 14–15: the table cell is missing {{15}}", "expected questions 11–20, returned 11–17". For `ai_incomplete` there is no previous output; the retry instead asks for the same Part without `title`/`notes` verbosity.
   - **[v3] Client timeout.** `AbortController` at 120 s per call → `ai_timeout`; never an automatic retry.
   - **[v3] Per-Part answer rows.** Send only the answer-key rows inside the Part's range, not all 40 rows four times.
3. **PDF.js Worker Loader Fix (`src/services/file-extractor/file.extractor.ts`):** done in live code (bundled `.mjs` worker). Keep the gate: verify a real text-layer PDF end-to-end through the import UI.
4. **[v3] Source zones + source ledger (`listeningV2ImportSourceZones.ts`, replaces the splitter inside the evidence module).** Reading V2's ownership rule, scaled down: the pasted source is the authority, the model is a bounded witness.
   - **Zones.** Deterministically cut the source into question zone, answer-key zone, and audioscript zone by headings (`ANSWER KEY|ANSWERS`, `AUDIOSCRIPT(S)|TAPESCRIPT(S)|TRANSCRIPT(S)|LISTENING SCRIPT`). Live code keeps only the first `PART n` heading, so a trailing audioscript with its own `PART 1…4` headings lands inside Part 4's chunk and is sent to the model. Only the question zone is extracted in-app; the audioscript zone is offered to the plain-script transcript path (§2.3) at zero Neurons.
   - **Part split.** By `PART|SECTION 1..4` headings inside the question zone, with teacher-editable Part tabs/preview before any call.
   - **Ledger.** Per Part, record explicit `Questions N–M` ranges printed in the source (redacted: numbers and line indexes only). These become `expectedQuestions` in the request and the post-AI coverage check: missing or extra question numbers are an evidence error and trigger the single repair.
   - **IELTS prior.** When no explicit range is printed, the official layout (Part N ↔ questions 10N−9…10N) is a warning-level expectation only: non-standard practice tests are legal, and the prior must not burn a repair call.
   - **Advisory, not authority.** No zone heading found → one block, no ledger, proceed. The ledger must never grow into a parser for messy formats (Reading V2's explicit lesson).
5. **[v3] Evidence check (`listeningV2ImportEvidence.ts`, post-AI only, ≤ 180 lines).** Part number match; ledger coverage; source-number continuity; supplied answer-key rows left unbound. It runs on every checkpoint regardless of origin, including External full-test paste (live code skips it there), where the unavailable source is replaced by the IELTS prior as a warning.
6. **[v3] Capability routing (before spending Neurons).** The channel destroys layout before the model sees it; no model recovers a grid that is gone.

   | Input | What survives | In-app route |
   |---|---|---|
   | Pasted text, TXT | Lines; tables only if typed as rows | all qualified types |
   | Markdown / web clipping | Pipe tables intact (best table input) | all qualified types |
   | DOCX | Today `mammoth.extractRawText` drops table structure | **fix:** opt-in `preserveTables` path (`convertToHtml` → pipe tables + plain text); then as Markdown |
   | Text-layer PDF | Lines by Y coordinate; table columns merge into one line | forms/notes/MCQ/matching in-app; Parts whose instructions say "table" / "flow-chart" pre-marked **Use External AI** (attach the PDF) |
   | Scanned PDF, screenshots | No text | External AI only (decision 2) |
   | "Label the map / plan / diagram" | Needs the image | External AI or manual; in-app imports the labels only if qualified, image set in Studio |

   Routing cues are the closed set of IELTS instruction verbs and never decide the task type; they only decide whether to spend a call.

---

## 5. Module Map & File-Size Budget (Zero Reading V2 Internal Imports!)

All routine files **≤ 350 lines** (hard ceiling **450 lines**), **zero** imports from `reading-v2/*`, presentation primitives only from `src/features/assessment/shared/` + `src/components/modern` (`toast`). Live sizes are as inspected on 2026-12-05.

| Milestone | File | Responsibility | Live → Target |
|---|---|---|---|
| **P2A** | `src/services/listening-v2/listeningV2Hydration.ts` | Hydrate missing RTDB-stripped `scoringRule` → `{ acceptedAnswers: [] }` | done |
| **P2A** | `import/listeningV2Import.types.ts` | IR, transcript IR, `targetIntent`, located issue types; **[v3]** per-Part result + `answer-review` item types | 219 → ≤ 260 |
| **P2H [v3.1]** | `import/listeningV2ImportPromptSpec.ts` | Pure data: recognition cues, group shapes, mini examples, answer-key rules, preflight, `LISTENING_V2_IMPORT_PROMPT_VERSION` | new, ≤ 260 |
| **P2A** | `import/listeningV2ImportPrompt.ts` | Builder only: `external` and `worker` profiles, transcript prompt | 167 → ≤ 220 |
| **P2A** | `import/listeningV2ImportParser.ts` | Schema + single-owner parse; **[v3]** per-Part results | 247 → ≤ 300 |
| **P2A** | `import/listeningV2ImportParserHelpers.ts` | Shared field parsers; **[v3]** tolerant JSON envelope, blank-token canonicalization | 162 → ≤ 240 |
| **P2A** | `import/listeningV2ImportGroupParser.ts` | 13-type group parser | 350 (at budget; no growth) |
| **P2H [v3.1]** | `import/listeningV2ImportTextHygiene.ts` | §2.4 rules 1–3, 5 | new, ≤ 160 |
| **P2A** | `import/listeningV2ImportAnswerCompiler.ts` | Binding rules; **[v3]** two-tier clear-and-report | 344 → ≤ 350 |
| **P2A** | `import/listeningV2ImportGroupCompiler.ts` | 13-type compiler | 289 |
| **P2A** | `import/listeningV2ImportCompiler.ts` | ID allocator + live-state empty-slot apply | 233 |
| **P2H [v3.1]** | `import/listeningV2ImportFixPrompt.ts` | Source-term error phrasing shared by External fix prompt and in-app `repairErrors` | new, ≤ 90 |
| **P2H [v3.1]** | `import/listeningV2TranscriptPlainText.ts` | Plain script → `lisv2-transcript-v1` (Approved) | new, ≤ 120 |
| **P2H [v3.1]** | `import/listeningV2ImportSourceZones.ts` | Zones, Part split, source ledger, per-Part answer rows, routing cues | new, ≤ 240 |
| **P2H [v3.1]** | `import/listeningV2ImportEvidence.ts` | Post-AI checks only (splitter moves out) | 247 → ≤ 180 |
| **P2H [v3.1]** | `import/listeningV2ImportWorkerClient.ts` | Fetch, 120 s timeout, error-code mapping, `usage` | split from Client, ≤ 170 |
| **P2H [v3.1]** | `import/listeningV2ImportSession.ts` | Checkpoints for External + In-App, sequential runner, single repair w/ `previousOutput`, merge | split from Client (384 today, over budget), ≤ 300 |
| **P2B → P2H** | `cloudflare/src/upload-worker/listening-v2-import.ts` | Endpoint; **[v3.1]** semantic caps, tagged prompt, `3036`/`3040`/`3007` taxonomy, `usage` (RTDB budget deferred) | 283 → ≤ 350 |
| **P2H [v3.1]** | `cloudflare/wrangler.jsonc` | Dedicated `LISTENING_V2_IMPORT_RATE_LIMITER` (`10 req / 60 s`) binding | config |
| **P2H [v3.1]** | `src/services/file-extractor/file.extractor.ts` | Opt-in DOCX `preserveTables`; default behavior unchanged for other callers | +≤ 70 |
| **P2A → P2H** | `studio/ListeningV2ImportModal.tsx` | **[v3.1]** Shell: tabs, target selector, apply | 293 → ≤ 260 |
| **P2H [v3.1]** | `studio/ListeningV2ImportExternalTab.tsx` | Copy Prompt, Paste JSON, Copy fix prompt | new, ≤ 220 |
| **P2H [v3.1]** | `studio/ListeningV2ImportPartStatusList.tsx` | Per-Part chips, located issues, notes, routing hint (shared by both tabs) | new, ≤ 200 |
| **P2B → P2H** | `studio/ListeningV2ImportInAppTab.tsx` | Paste/upload, zone preview, run, quota/fallback states | ≤ 300 |
| **P2H [v3.1]** | `studio/ListeningV2StudioEmptyState.tsx` | Empty-draft start panel + per-Part "Import into Part N" | new, ≤ 140 |
| **P2A → P2H** | `studio/ListeningV2TranscriptImportModal.tsx` | Copy Prompt + Paste JSON; **[v3.1]** plain-script input (Approved) | 140 → ≤ 200 |
| **P2H [v3.1]** | `import/fixtures/gold/*.ts`, `import/listeningV2ImportScoring.ts`, `import/listeningV2ImportGold.test.ts` | Lean **4–6 rich synthetic Part gold fixtures** (all 13 types + tricky layouts), field-level scorer, offline gates (§9) | scorer ≤ 200; 4–6 fixtures |
| **P2H [v3.1]** | `scripts/listening-v2-import-eval.ts` | Opt-in capped live probe + external-output scoring (§9) | new, ≤ 220 |

**[v3.1] Sequencing (Consolidated):** Complete **P2B** (already in Sol High review) → Manager Audit of P2B → **one focused `Phase 2H` (v3.1 Hardening)** pass implementing the approved v3.1 upgrades + lean offline/live probe → **P2C** (Vision/PDF) deferred.

---

## 6. Verification Gates (Every Milestone Includes Mandatory Pre-Completion Sol Review)

- **P2A Gates:**
  - Frontend Vitest covering ALL **13 canonical task types**, RTDB-stripped missing-answer round-trip reopen (single + multi-slot), slot-swap ID collision immunity, `targetIntent` (`standalone-part` Part 3 `21–30` → `1–10` + `ieltsPartType: 3`, `slot` audio-first preservation, `full-test` 40Q), populated/pinned slot refusal, `ListeningV2TranscriptImportModal` explicit replace & `startSeconds: 0` order preservation, `featureRegistry.ts` tracking, and `toast` announcements only after save resolves.
  - `tsc --noEmit` (0 LisV2 errors), `npm run lint:mantine` (0 violations), ESLint `--max-warnings=0`, live browser QA on `http://localhost:5173/login` → Studio Import & Transcript Paste, and independent Sol review.
- **P2B Gates:**
  - Upload Worker Vitest (teacher auth, 3-shape restore check, rate-limit, `100 KB` stream cap, server-owned prompt, Gemma 4 response parsing, real Worker bundle resolution of cross-root `import/` modules).
  - Frontend Vitest (sequential per-Part checkpoints, partial failure + External JSON recovery, max-1 repair retry, evidence coverage checks, real text-layer PDF extraction).
  - `tsc --noEmit`, `npm run lint:mantine`, ESLint `--max-warnings=0`, live browser QA (including real text-layer PDF upload in Studio), and independent Sol review.
- **[v3.1] Phase 2H (v3.1 Hardening) Gates:**
  - Two-tier: `allowReuse: false` case-insensitive duplicate, overlapping/partial multi-slot key, unknown option label, wrong multi-select count each import with the affected owner(s) cleared, a located `answer-review` item, a Studio `publish-blocker`, and no persisted impossible key.
  - Per-Part isolation: a 4-Part paste with one malformed group applies the other three and offers a fix prompt for the fourth.
  - Envelope: prose-wrapped, fenced, smart-quoted, trailing-comma payloads parse; a truncated object fails with the cut-off hint.
  - Hygiene: Markdown marks stripped; `Questions 21–30` prefix removed; duplicated word-limit sentence removed; missing/contradicting `wordLimitRule` derived/corrected with a warning; `1/3`, `km/h`, `(the) library` untouched.
  - AI `notes` and `answer-review` items appear in the preview and in `ListeningV2ReviewIssuesPanel` with working jump targets; plain-script transcript paste converts speaker lines deterministically.
  - Worker & client hardening: semantic caps, tagged user message, full error taxonomy (`3036` → `ai_quota_exhausted`, `3040` → `ai_busy`, `3007/3008` → `ai_timeout`), `usage` passthrough, dedicated `10 req/60s` limiter binding, `previousOutput` repair payload, 120 s timeout (no auto-retry), zones (audioscript excluded from Part 4, answer rows filtered per Part), ledger-driven missing-question repair, DOCX `preserveTables`, capability routing (§4.6), and `listeningV2ImportClient.ts` split ≤ 300 lines.
  - Lean offline gold gates (§9.2, 4–6 rich synthetic Parts covering all 13 types) green; opt-in live probe script ready (`scripts/listening-v2-import-eval.ts`) and run when targeting a live/spare Worker deployment.
  - `tsc --noEmit`, `npm run lint:mantine`, ESLint `--max-warnings=0`, live browser QA, and independent Sol review.

---

## 7. Prompt Contract [v3]

One spec (`listeningV2ImportPromptSpec.ts`, pure data), two profiles from one builder so they cannot drift:

- **`external`** — for ChatGPT / Claude / Gemini with attachments. Self-contained and explicit, because the reader knows nothing about the app.
- **`worker`** — system prompt for Gemma 4 26B. Same rules; adds `SOURCE_EXPECTATIONS` (Part number, expected question range from the ledger, count of supplied key rows) and omits file-attachment wording.

Prompt length is not the quota problem: input costs a third of output per token (§10). Do not starve the prompt to save Neurons; cap the output instead.

Required sections, in order:

1. **Role and fidelity.** Lossless transcription, not generation. "You do not know our app; everything you need is in this prompt."
2. **Inventory first.** Before writing JSON, list for yourself: Parts, question ranges, each group's instruction, option banks, tables/flowcharts, answer-key rows, audioscript presence.
3. **Task-type recognition table.** One line per type with the IELTS instruction cue and the tie-breakers that matter in Listening: form vs note vs table (labelled fields vs bullets vs grid); sentence vs summary (numbered sentences vs running paragraph); `-text` vs `-list` (printed option box present?); multiple-choice vs multiple-select ("Choose TWO/THREE letters" → one group owning the range); matching (shared lettered bank, reuse stated or not); visual-labelling presentation (letters on the image → `split-matrix`; write words → `text-entry`).
4. **Group shapes** (today's 13 lines, unchanged).
5. **Three mini examples** for the layouts models get wrong: a table cell with two blanks, a `multiple-select` owning `11-12` with its range key, a matching group with `allowReuse`. Synthetic content only.
6. **Answer-key rules.** Bind by printed number, never by order. Interpret the row into `accepted[]` and copy it to `raw`: `flavour / flavor` → two entries; `(the) library` kept with its parentheses; `1/3`, `km/h`, `24/7` stay literal; option answers are bare upper-case labels. Omit the key when the source has none. **Never take answers from the audioscript.**
7. **Text rules.** Plain text only (no Markdown or HTML); every blank is `{{N}}` with the printed number, never underscores; `instructions` is the directive only — no `Questions N–M` prefix, no word-limit sentence (that goes in `wordLimitRule`); do not put example answers in scored blanks (`exampleRow`).
8. **Uncertainty.** Do not guess and do not drop content. Keep the closest faithful structure and add a `notes` entry starting with `Q<n>:` or `Part <n>:`.
9. **Preflight checklist.** Every printed question number appears exactly once; ranges are contiguous; every blank has a token; every option answer exists in its bank; no answer came from the audioscript; output is one JSON object and nothing else.

`LISTENING_V2_IMPORT_PROMPT_VERSION` is bumped on any spec change and recorded in eval reports and `Copy Prompt` tracking metadata, so a quality change can be tied to a prompt change.

**`response_format`:** the model card lists the parameter, but Gemma is not on Cloudflare's JSON Mode model list (checked 2026-12-05). Probe it in §9.3; adopt only if honored, map `JSON Mode couldn't be met` to `ai_incomplete`, and keep the tolerant envelope either way.

---

## 8. Entry-Point & Review UX [v3]

Reading V2 offers import as a first-class choice in the Teacher Lobby (`Paste Text` with Copy Prompt / `Auto` / `Create New Test`). LisV2 sends the teacher straight to an empty Studio where Import is one small top-bar button beside Save and History.

1. **Empty-draft start panel (in Studio, not in the 3,150-line `TestCreationModal`).** When no Part has groups: three choices — *Import with your AI* (any file, screenshots, scans), *Import from text or file* (in-app, text only; capability-routed per §4.6), *Build manually*. Same mental model as Reading V2, zero lobby coupling.
2. **Per-Part CTA.** An empty Part pane shows "Import into Part N", opening the modal preset to `{ mode: 'slot', targetSlot: N }`. Audio-first drafts keep their audio (decision 4).
3. **Modal flow: Source → Review Parts → Apply.** Both tabs feed `ListeningV2ImportPartStatusList`: per-Part status, question count, missing-key count, located issues, AI notes, routing hint. Per failed Part: **Copy fix prompt** (errors in source terms, asks the same external chat for corrected JSON for that Part: the External-AI equivalent of the in-app repair, at $0), or **Paste JSON for this Part**. Apply is enabled as soon as one Part is ready; closing with ready-but-unapplied Parts asks for confirmation.
4. **After apply: one issue surface.** Session import report rows join `ListeningV2ReviewIssuesPanel` (§3.6). No second banner, no acceptance step.
5. **Deep link.** `/teacher/listening-v2/create?import=1` opens the modal on arrival, so a later lobby card is a one-line navigation change.
6. **Announcements and tracking.** Outcomes use the shared `toast` system only after save resolves; new actions are registered in `featureRegistry.ts` (`…ImportFixPromptCopy`, `…ImportPartApply`, `…ImportRouteExternal`, `…ImportQuotaHalt`). Read `rules/announcements.md`, `rules/observability.md`, and `rules/react-patterns.md` before implementing.

---

## 9. Evaluation Harness & In-App Qualification [v3]

Reading V2's durable asset was not its parser but its Clippings harness. LisV2 gets the same three tiers at a fraction of the size.

1. **Gold fixtures (`import/fixtures/gold/` — [v3.1] lean 4–6 rich synthetic Parts).** Hand-authored, non-copyrighted IELTS-style multi-group Parts: `{ id, tags, sourceText, answerKeyText, goldIr }`. Together these **4–6 rich fixtures** cover all 13 task types plus key messy variants (web clipping noise, DOCX pipe table, PDF line-wrapped notes, `Section` headings, mixed key formats `1. A` / `Q1: A` / `11&12 B, E` / `flavour / flavor` / `(the) library`, audioscript zone present, key absent) — keeping the harness lean without 16 separate fixture files.
2. **Offline gates (CI, $0, deterministic).**
   - Round trip: `goldIr` → parse → hygiene → compile → validate (no blockers other than audio/image) → grade the gold answers → full marks.
   - Recorded-bad outputs: dropped trailing questions, duplicate token, prose-wrapped JSON, unsplit alternatives, impossible key, wrong `wordLimitRule` → assert the exact degrade/repair behavior.
   - Zones/ledger over every fixture's `sourceText` → expected ranges and zone cuts.
3. **Live probe (`npm run listening-v2:import-eval`, never in CI).** Requires `--allow-live-workers-ai`; `--live-limit` default 8 calls, hard cap 16; `--tags`; `--endpoint` (spare Worker or `wrangler dev --remote`). Prints the Neuron estimate before running and measured `usage` after. Scores with the same field-level scorer: question coverage, task-type accuracy, blank placement, option-bank equality, `wordLimitRule` / `allowReuse` / `selectionLimit`, answer-binding exactness, instruction cleanliness, latency p50/p95, repair success. Also probes `response_format`, the 3036 error shape (if safely observable), and CPU/`wrangler tail` warnings. Report goes to git-ignored `output/listening-v2-import-eval/`: ids, codes, counts, hashes; no source text, no provider output.
4. **External prompt scoring.** Once per prompt version, run the `external` prompt on the fixture set in each recommended chat product, save outputs locally, score with `--score-dir`. Manual, about 30 minutes, and the only evidence that the Copy-Prompt path works on tables and flowcharts.
5. **Real tests.** Copyrighted material may be probed only from local uncommitted paths (`--source`), as with Reading V2 Clippings. Raw inputs and outputs are never committed.
6. **[v3.1] Qualification rule for In-App capability routing (Owner-locked: structural fidelity).** Per task family, over the lean fixture set after at most one repair: **100% question coverage** and **≥ 90% structural fidelity** (task type, blank placement, option banks, word-limit / reuse / selection metadata). Do **not** disqualify a whole task family solely because of a minor answer-key mismatch that §3.3 already clears cleanly to an editable Studio review item; only families whose **structure** breaks from flattened text go into `LISTENING_V2_IN_APP_UNSUPPORTED_TASK_TYPES` and pre-route to External AI (§4.6). A priori risk order to verify, not assume: low — multiple-choice, sentence, short-answer, form, note; medium — matching, multiple-select, summary; high — table, flowchart; out of scope without an image — visual-labelling.

---

## 10. Real Infrastructure Budget [v3]

Facts checked against Cloudflare documentation on 2026-12-05; estimates are marked and must be replaced by measured `usage` from §9.3.

| Fact | Value | Consequence |
|---|---|---|
| Free allocation | 10,000 Neurons/day, resets 00:00 UTC; on Workers Free, exceeding it fails the call (error 3036, HTTP 429) | Needs `ai_quota_exhausted` and External fallback |
| Gemma 4 26B price | 9,091 Neurons / M input tokens; 27,273 Neurons / M output tokens | Output is 3× input: rich prompt is cheap, verbose output and thinking are not |
| Context window | 256,000 tokens | Never the constraint; the caps exist for quota, not context |
| JSON Mode | Gemma not on the supported list; `response_format` listed on the model card | Probe, do not depend |
| Vision | Listed as supported | P2C needs no new provider |
| Capacity error | 3040, HTTP 429 | `ai_busy`, teacher retry |
| Pool scope | Per Cloudflare account, shared by every `env.AI` caller: today also the `/thcs/gemma` route in the same Worker (16,384 output-token cap, 180 KB body; no in-repo client caller found in this worktree) | LisV2 availability is not under LisV2's sole control |
| Rate limiter | One shared binding, 30 req / 60 s, keyed `group:uid:ipClass` | Bounds bursts, not the day |
| Workers Free | 10 ms CPU, 50 subrequests per invocation | Endpoint is I/O-bound (2–3 RTDB reads + 1 AI call); keep parsing client-side |

**Estimated spend (v3 prompt ≈ 2.5K tokens):**

| Case | Input | Output | Neurons |
|---|---|---|---|
| Typical Part | ≈ 3.5K tokens | ≈ 2K tokens | ≈ 90 |
| Typical full test (4 calls) | | | ≈ 350 |
| Full test, every Part repaired (8 calls) | | | ≈ 750 |
| Worst case per call with v3 caps | ≈ 15.5K | 8,192 | ≈ 365 |
| Worst case per call today (100 KB body) | ≈ 25K + prompt | 8,192 | ≈ 450 |

So an idle pool supports roughly 28 clean full-test imports a day, about 13 if every Part needs its repair. That is enough for a pilot and not enough to leave unguarded.

---

## 11. Reading V2 Lessons Ledger [v3]

| Reading V2 asset | Decision | LisV2 form |
|---|---|---|
| Source is authority; provider is a bounded witness | **Adapt** | §4.4 zones + redacted ledger of printed ranges (≤ 240 lines, advisory) |
| Verify coverage against the source before hand-off | **Adapt** | §4.5 evidence check; IELTS 10-per-Part prior as a warning |
| `ready` / `editable-needs-review` / `blocked-before-studio` | **Adapt** | §3.3 two-tier + §3.4 per-Part isolation; Studio's existing blockers are the review state |
| Never persist duplicate anchors; never pick one of two conflicting cells | **Adopt** | Already enforced by single-owner parsing; reuse conflicts clear both owners |
| Bounded repair, failing scope only, precise feedback | **Adapt** | §4.2 `previousOutput` + source-term errors; §8.3 External fix prompt |
| External prompt engineering (inventory, recognition table, mini examples, preflight, uncertainty) | **Adopt** | §7, as data in one spec module |
| Instruction cleanup; word-limit and reuse fidelity checks | **Adapt** | §2.4 rule 2: closed-vocabulary, deterministic |
| Answer-format plan 2026-11-09 (raw vs accepted; context-aware separators) | **Adopt** | §2.4 rules 4–5, §7.6; IR already has the two representations |
| Preserve source Markdown marks | **Invert** | §2.4 rule 1: LisV2 runtime renders plain text |
| One issue surface with jump targets; diagnostics redacted | **Adopt** | §3.6, §8.4 |
| Clippings harness: offline modes, opt-in capped live probes, redacted reports | **Adapt** | §9, synthetic gold fixtures instead of a private corpus |
| Lobby-level import choice | **Adapt** | §8.1 Studio empty-state panel + deep link |
| Malformed-JSON recovery | **Adapt, minimal** | §3.5 envelope tolerance only |
| Narrow Markdown pipe-table rehydration | **Replace** | Keep pipe tables intact on the way *in* (§4.6 DOCX fix); no local table rebuilder |
| Browser Gemini key rotation, Groq provider, shared AI router | **Reject** | Decision 2; External AI is the fallback (decision 7) |
| Multi-provider staged pipeline (topology marker → per-passage normalizer → assembler) | **Reject** | One call per Part; a Part is already a small chunk |
| Persisted source artifact, private source facts, source-link/"Use this answer bank" correction flows | **Reject** | Decision 9; session-only report |
| Raw-vs-Studio field-compare panel | **Defer** | Scorer covers it offline; UI only if pilot shows need |
| 4,000-line normalization service; candidate/accept ceremony | **Reject** | Strict IR + compiler; direct empty-slot apply |

---

## 12. v3 Change Log (for Manager Review)

| # | Section | Change | Flag |
|---|---|---|---|
| 1 | Title, status block | Retitled v3; added live-code note and legend | |
| 2 | §0 | New audit verdict tables | |
| 3 | §1.2 | P2B ships after qualification, per task type; P2C note that Gemma 4 26B is vision-capable | |
| 4 | §1.6–1.9 | Four proposed decisions: two-tier failure, External AI as universal fallback, capability gating, privacy boundary | ⚑ 1.6, 1.8 |
| 5 | §2.1 | Contract for `notes` (located prefix) and `raw` (required when interpreted); schema id unchanged | |
| 6 | §2.2 row 11 | Reuse-conflict wording now points to §3.3 instead of "compiler rejects" | ⚑ with #9 |
| 7 | §2.3 | Deterministic plain-script transcript paste | ⚑ extends decision 5 |
| 8 | §2.4 | New text & answer fidelity rules (plain text, instruction cleanup, blank tokens, answer interpretation, unsplit-alternative hint, no answers from audioscript) | |
| 9 | §3.3 | Answer-key violations clear the owner and report, instead of rejecting the import | ⚑ changes Sol-reviewed behavior |
| 10 | §3.4–3.6 | Per-Part isolation; tolerant JSON envelope; session-only import report in the Review Issues panel | |
| 11 | §4.1 | Request fields `expectedQuestions`, `previousOutput`; semantic caps; tagged source; `usage`; error taxonomy with `ai_quota_exhausted` / `ai_busy` / `ai_timeout`; quota guards replacing the "no counter needed" note; CPU discipline | ⚑ dedicated limiter, per-teacher budget |
| 12 | §4.2 | Repair carries previous output and source-term errors; 120 s client timeout; per-Part answer rows | |
| 13 | §4.3 | PDF.js fix marked done in live code | |
| 14 | §4.4–4.6 | Source zones + ledger; evidence check narrowed and applied to all checkpoints; capability routing incl. DOCX table preservation | |
| 15 | §5 | Module map rewritten with live sizes, splits (Client is over budget at 384 lines), new modules, sequencing P2A.1 → P2B.0 → P2B.1 → P2B.2 | |
| 16 | §6 | P2A gate no longer asserts answer-key *rejection*; new P2A.1 gates; extended P2B gates; live qualification report required | ⚑ with #9 |
| 17 | §7 | New prompt contract: two profiles from one spec, nine required sections, prompt version, `response_format` probe | |
| 18 | §8 | New entry-point and review UX: Studio empty state, per-Part CTA, fix prompt, deep link, tracking | |
| 19 | §9 | New evaluation harness and in-app qualification rule | ⚑ thresholds |
| 20 | §10 | New real-infra budget with documented prices, limits, and spend estimates | |
| 21 | §11 | New Reading V2 lessons ledger (adopt / adapt / invert / reject / defer) | |
