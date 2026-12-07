# AI gateway ("one port") plan

> **Status (2026-12-08): proposed, not implemented.** The owner has approved the decisions in §2. The design went through three read-only council review rounds plus a document audit (§11). No code in this plan exists yet. The only related change in flight is PR #373, which switches the Gemini model ID.
>
> **Scope:** Reading V2 auto-import, THCS test import and editor tools, and the answer-key tools. Grading and feedback are deliberately left on the current path (§8).

## 1. Purpose

LuyenTap uses several free-tier AI providers: Gemini, Groq and Cloudflare Workers AI. Free tiers shrink, models get deprecated, and new providers appear. Today each feature is wired to providers in its own way, so every provider change means editing feature code.

This plan puts every provider behind one port:

- Features ask for a **named task** (`thcs.repair`, `reading.questions`). They never name a provider or a model.
- **One routing file** in the repo says which models serve which tasks, in which order.
- **One quota ledger** on the server knows which keys are usable right now.

When a provider changes, the edit is one line in the routing file, tested and redeployed. Feature code does not change.

## 2. Owner decisions

These are settled. Do not reopen them without the owner.

| Topic | Decision |
|---|---|
| Prompts | Stored next to each task, versioned in Git, rendered on the server. |
| API shape | Named tasks only. Text or JSON output only. No general-purpose "call any model" endpoint, no vision, no audio for now. |
| Routing config | A file in the repo. Git is the history; a redeploy is the rollback. The admin page gets **on/off switches per model** only. |
| Model grouping | Models are grouped by capability. Light work goes to Groq first; heavy work goes to the large-context Gemini model. |
| Scope | Grading and feedback are excluded from this migration. |
| Quota pools | Each Gemini key is from a separate Google project and each Groq key from a separate Groq organisation, so every key is its own quota pool. |
| Raw `/ai/*` abuse | No standalone fix now. Any signed-in user can still call the raw routes until grading and feedback migrate. This is accepted risk. |
| Gemini relay | The Deno relay exists for geo-location and stays in the Gemini path. Deno Deploy shuts down around April 2027, so replacing it is a **required** step (§8, step 6). |
| Heavy model | `gemini-3.5-flash-lite` (PR #373), chosen for the most generous free tier among large-context models. |

## 3. Current state

### 3.1 What exists

- **Worker gateway** — [`cloudflare/src/ai-gateway/routes.js`](../../cloudflare/src/ai-gateway/routes.js), served by the `thcs-gemma` Worker ([`cloudflare/thcs-gemma-worker.js`](../../cloudflare/thcs-gemma-worker.js), [`cloudflare/wrangler.thcs-gemma.jsonc`](../../cloudflare/wrangler.thcs-gemma.jsonc)).
  - Holds API keys in the `AI_KEYS` KV namespace. Key values never reach the browser.
  - `/ai/gemini` and `/ai/groq` are passthrough proxies (`proxyProvider`). **The browser picks the key** (`keyId` in the request body) and the model, from a hardcoded allowlist (`MODELS`).
  - Any active student, teacher or admin may call them with any prompt. The only limit is `THCS_RATE_LIMITER` (30 requests per minute per user).
  - Gemini 503s are retried inside the Worker, and thrown errors (including timeouts) are retried too. Provider calls time out at 120 s. Requests are capped at 180 KB (`MAX_REQUEST_BYTES`).
  - `GET /ai/keys` runs `AI_KEYS.list` on every call (`listKeys`), returning full metadata (including inactive keys) to super admins and active `{ id, provider }` entries to other signed-in users.
- **Gemini relay** — [`deno/gemini-relay/main.ts`](../../deno/gemini-relay/main.ts), deployed as `gemini-us-relay` on Deno Deploy. It hardcodes the model (`MODEL`), forwards the request body unchanged, streams Google's body back with its status, drops response headers, caps requests at 180 KB and times out at 120 s. A timeout and any other fetch failure both return 503 `provider_unavailable`.
- **Workers AI Gemma** (`@cf/google/gemma-4-26b-a4b-it`) is called from three places: `/thcs/gemma` in the gateway Worker, a duplicate `handleThcsGemma` in the main Worker ([`cloudflare/worker.js`](../../cloudflare/worker.js)), and Listening V2 import ([`cloudflare/src/upload-worker/listening-v2-import.ts`](../../cloudflare/src/upload-worker/listening-v2-import.ts)).
- **Client-side routing and key rotation** — `src/services/ai/router.service.ts` (`aiService`), `gemini.provider.ts`, `groq.provider.ts`, `gemini-key-rotation.service.ts`, `browser-provider-clients.ts`, `writingSuggestionKeyLease.service.ts`, and `src/services/key-cooldown.service.ts`. Key health lives in each browser tab's memory.

### 3.2 How features reach AI today

| Feature | Path today |
|---|---|
| Answer-key tools (`MassAnswerImportPanel`, `MissingAnswerKeyDialog`) | `aiService.parseAnswerKeyOnly` (raw text + `startQuestion`/`endQuestion` bounds), `aiService.generateAnswersFromContent` (Gemini-only, full passage text + questions with `labeledOptions`) |
| THCS editor blocks (`THCSFillInBlock`, `THCSWritingBlock`) | `aiService.suggestAlternativeAnswers` (`fill-in` or `writing`, existing answers, optional `sentenceStarter`/`keyword`) |
| THCS import | Chains in [`thcs-retry-manager.ts`](../../src/services/test-creation/thcs-retry-manager.ts): `REPAIR_CHAIN` and `COMPROMISE_CHAIN` run Groq → Workers AI Gemma → Gemini; `ANSWER_INFERENCE_CHAIN` runs Gemini → Gemma → Groq, sharing a 12-call session budget (`DEFAULT_MAX_SESSION_AI_CALLS`). `thcsDocumentParser.service.ts` calls Groq, Gemini and `/thcs/gemma` directly. Output is **plain text**. When Groq truncates (`finish_reason === 'length'`) or a candidate fails the feature's checks (dropped questions, altered text), the chain advances to the next model. |
| Reading V2 auto-import | [`readingV2AutoImport.service.ts`](../../src/services/reading-v2/readingV2AutoImport.service.ts) uses Gemini only. Production is pinned to the `v4-full-doc` lane (`READING_V2_AUTO_ACTIVE_PIPELINE_LANE` in [`TestCreationModal.tsx`](../../src/components/test-creation/TestCreationModal.tsx)): one call for passages and one for questions (both requesting up to 65,536 output tokens), plus per-chunk recovery on questions when multiple chunks have disjoint question ownership (`autoV4ChunksHaveDisjointQuestionOwnership`). The `legacy-gemini-chunk` lane is unreachable from the UI. |
| Grading, writing suggestions, formative and progressive feedback | `aiService`, `gemini-key-rotation`, and direct provider wrappers. **Not in this plan's scope.** |

### 3.3 Problems this plan fixes

1. Adding or replacing a provider means editing the Worker allowlist, client wrappers, type unions, the cooldown service and each feature's own call code.
2. Key rotation is implemented several times in the browser, and each tab has its own view of which keys are exhausted.
3. Errors are classified by searching message text.
4. Model IDs are hardcoded across many files. The December 2026 deprecation of `gemini-2.5-flash` needed a 15-file change (PR #373).

### 3.4 Dead code

`src/services/ai/section-extractor.service.ts`, `src/services/ai/providers/hybrid.gemini.provider.ts`, and `src/services/ai/providers/hybrid.gemini.provider.test.ts` have no callers outside this 3-file cleanup group (`section-extractor.service.ts` and the test import `hybrid.gemini.provider.ts`).

## 4. Constraints

**Cloudflare Workers Free**
- 10 ms CPU per request. Waiting on a network call does not count, and a connected request has no wall-clock cap.
- 50 subrequests per invocation.
- SQLite-backed Durable Objects are available.
- KV: 100,000 reads and 1,000 writes per day, with roughly 60 s of eventual consistency.
- A Durable Object migration can only be applied with `wrangler deploy`, not `wrangler versions upload`, and a rollback cannot go back past it. The release script deploys `thcs-gemma` with `versions upload` + `versions deploy` (`WORKER_REGISTRY` in [`scripts/deploy-worker.mjs`](../../scripts/deploy-worker.mjs)).

**Providers** (free-tier numbers read on 2026-12-08; Gemini numbers come from one AI Studio project through the Service Usage API)

| Model | Limits | Notes |
|---|---|---|
| `gemini-3.5-flash-lite` | 500 requests/day, 15/min, 250k input tokens/min, per project. 1M context, 65,536 output. | Daily quota resets at midnight Pacific. Google's Gemini 3.6 notes say `temperature`, `top_p` and `top_k` are "deprecated and ignored" on Gemini 3.x. |
| Groq `qwen/qwen3.8-27b` | Per-organisation request and token limits per minute and per day. | Returns `retry-after` and `x-ratelimit-remaining-*` headers. |
| Workers AI `@cf/google/gemma-4-26b-a4b-it` | 10,000 neurons/day **for the whole Cloudflare account**, reset at 00:00 UTC. 256k context. | Shared with Listening V2 import and `/thcs/gemma`. Exhaustion is reported as error 3036. |

Google also hosts Gemma on the Gemini API (`gemma-4-26b-a4b-it`: 14,400 requests/day, about 16k input tokens/min per project). It is a different deployment from Cloudflare's and is **not part of v1** (§9).

## 5. Target architecture

```
Feature ──aiPort.run(taskId, input, { exclude })──▶ Worker  POST /ai/run
                                                      │ auth + task role check
                                                      │ render prompt (task module)
                                                      │ walk the task's ordered model list
                                                      ├─▶ AiQuotaLedger (Durable Object): acquire() before EVERY upstream attempt
                                                      └─▶ adapter ─▶ Gemini (via relay) │ Groq │ Workers AI binding
             ◀── { text, meta }  or  { error, retryAfter?, meta }
client: parse and validate → feature's own checks → maybe call again with a longer exclude list
```

The Worker picks the model and the key and checks that the response finished normally. It does not parse or validate the model's output. That work stays in the browser, which keeps each Worker request inside the 10 ms CPU limit.

### 5.1 Task module — `cloudflare/src/ai-gateway/tasks/`

Pure TypeScript with no DOM, Firebase, Node or Workers APIs. The Worker, `scripts/local-ai-gateway.mjs`, and the client all import it. Because `scripts/local-dev.mjs` runs `local-ai-gateway.mjs` with plain `node`, files under `cloudflare/src/ai-gateway/` must use Node type-strippable syntax (no `enum` or constructor parameter properties) and explicit `.ts` relative extensions.

- **Task definition:** `id`, `version` (bumped on prompt edits and echoed as `meta.taskVersion`), `roles` (who may call it), `route` (the name of a routing list), `responseFormat: 'text' | 'json'`, `minOutputTokens` (minimum output headroom required for a model to fit), `requestedOutputTokens` (output budget requested from the provider, clamped by the chosen model's `maxOutputTokens` and Groq's TPM headroom; 65,536 for both Reading V2 stages), and `buildPrompt(input)` → `{ system, user }`.
- **Routing lists** — the one file to edit when providers change. Lists are named and ordered, defined once, and referenced by tasks:
  ```ts
  routes: {
    light:          ['groq/qwen3.8-27b', 'cf/gemma-4-26b-a4b-it', 'gemini/gemini-3.5-flash-lite'],
    heavy:          ['gemini/gemini-3.5-flash-lite'],
    heavyThenLight: ['gemini/gemini-3.5-flash-lite', 'cf/gemma-4-26b-a4b-it', 'groq/qwen3.8-27b'],
  }
  ```
  Light work reaches Groq first. A request too large for Groq skips to the next model that fits. THCS answer inference uses `heavyThenLight`. There are no tier, escalation or demotion flags.
- **Model profiles:** `id` (routing name), `providerModel` (the ID the provider's API expects, e.g. `qwen/qwen3.8-27b`, `@cf/google/gemma-4-26b-a4b-it`), `provider`, `maxInputTokens`, `maxOutputTokens`, `json` (native JSON mode), `requestsPerMinute`, `requestsPerDay`, `tokensPerMinute` (used for the fit check only), `dailyReset` (`'pacific-midnight' | 'utc-midnight'`), and `providerParams` (e.g. Groq `reasoning_effort: 'none'`, Workers AI `chat_template_kwargs: { enable_thinking: false }`, temperature where the provider honours it).
- Output validators stay on the client (`src/services/ai-port/`), because the Worker never validates output.
- Client tests snapshot-test the rendered prompts, so a prompt change can be tested locally without a deploy.

This is the first production `src/` import from `cloudflare/src` (today only tests and scripts do it). Release and typecheck rules must change with it:
- Add `cloudflare/src/ai-gateway/tasks/` to `tsconfig.json` `include`.
- Update **both** `rules` (`hosting`) **and** `applicationFrontendChange` in [`scripts/release-check.mjs`](../../scripts/release-check.mjs) so shared-task-only and routing-file-only diffs are classified as Hosting as well as Worker.
- [`scripts/release-hosting-dependencies.mjs`](../../scripts/release-hosting-dependencies.mjs) already selects `thcs-gemma` for `cloudflare/src/ai-gateway/` changes; cover both shared-task-only and caller-only frontend migration diffs in release checks (frontend-only diffs that call `/ai/run` do not select `thcs-gemma` automatically and must verify the deployed Worker contract separately).

### 5.2 Endpoint — `POST /ai/run` in the `thcs-gemma` Worker

- Verifies the Firebase ID token, loads the user's role, checks `task.roles`, and applies `THCS_RATE_LIMITER`. Per-user throttling returns 429 `rate_limited` with a fixed `retryAfter` (60 s, since Cloudflare's `ratelimits` binding returns only `{ success }`).
- **Inbound size and validation:** check `Content-Length` and UTF-8 byte length against the 180 KB inbound cap *before* JSON parsing and return **413 `too_large`** when exceeded (so Reading V2 chunk recovery can fire on near-120k-char Vietnamese UTF-8 inputs). Malformed JSON or an invalid `input` shape returns **400 `invalid_request`**. An unknown `taskId` or disallowed role returns **403 `denied`**.
- **Request:** `{ taskId, input, exclude?: string[] }`, where `exclude` holds the model IDs already tried. There is no task version in the request: the Worker always runs its deployed prompt. For backwards-compatible or additive input changes, deploy the Worker before Hosting; for incompatible input changes, either keep old fields accepted until rollback-eligible Hosting releases are retired or introduce a new `taskId`.
- **Response envelopes:**
  - Success (200): `{ text, meta: { provider, model, taskVersion, usage, attempts: [{ model, outcome }] } }`.
  - Error (4xx/5xx): `{ error, retryAfter?, meta: { attempts: [{ model, outcome }] } }`.
  - `meta.attempts` lists every upstream attempt (and ledger-skipped candidate) in this call. Callers deduplicate model IDs from `meta.attempts` when building `exclude`, since same-model key retries record multiple entries for one model.
- The Worker reads the provider's response envelope once to extract the text, finish reason and usage counts. Key values are redacted from error bodies only.
- **Finish reason:** only `STOP` / `stop` is success. `MAX_TOKENS` / `length` returns `truncated` immediately with `meta.attempts` (never repaired). Any other finish (`RECITATION`, `SAFETY`, an empty candidate) is a failed attempt and the router advances to the next model (`blocked` if none remain).
- **Attempts:** at most three **upstream** attempts per `/ai/run` call (ledger-only `acquire()` denials do not consume an upstream attempt). **A timeout** (relay `504 provider_timeout` or Worker `TimeoutError`) **ends the call immediately** with `unavailable` and is never retried.
- **One structured log line per call** (`console.log` JSON: task, role, attempts, input bytes, token counts, outcome, excluded models; no source text). This is the record of which model handled what, and the data for calibrating the token estimate.

### 5.3 Router — a pure function

The Worker and `scripts/local-ai-gateway.mjs` import the same router.

1. **Candidates:** the task's routing list in order, minus models switched off (`ai:switches` KV document, cached in Worker memory for 60 s), minus every model in `exclude`. An empty list returns `unavailable`.
2. **Fit:** estimated input tokens = `ceil(renderedUtf8Bytes × TOKENS_PER_BYTE)`. `TOKENS_PER_BYTE` is one constant in the routing file, starting at 0.5 and calibrated from the per-call log lines. A model fits when `estimate + minOutputTokens` is within its context **and** within `tokensPerMinute`, `minOutputTokens ≤ maxOutputTokens`, and rendered bytes are within the transport cap. The estimate is never used to exclude the model with the largest context. If nothing fits, return `too_large`.
3. **Dispatch rules** (within the 3-upstream-attempt total cap; max **2** upstream attempts on one model when other fitting candidate models remain, or **3** on a single-model route such as `heavy`):

   | Outcome | Action |
   |---|---|
   | Ledger `acquire()` denied (`rate_limited`) | Does not count as an upstream attempt. Record `{ model, outcome: 'rate_limited' }`, track soonest `retryAfter`, advance to next fitting model. |
   | `rate_limited` (429) or `auth` (401/403) on a key-pooled model (Gemini, Groq) | Call `report()` on that key; `acquire()` another key for the **same model** up to the per-model cap before advancing to the next model. |
   | `daily_exhausted` on a key-pooled model | Call `report()` on that key (cooldown until reset); try another key for the same model up to the per-model cap before advancing. |
   | `daily_exhausted` on an account-wide model (Workers AI `3036`) | Call `report()` on `'account'` (cooldown until 00:00 UTC) and advance immediately to the next model. |
   | `too_large` (provider context-too-long or relay `413 request_too_large`) | Skip this model immediately and advance to the next candidate. |
   | `server` (5xx / non-timeout network error) or non-`STOP` finish (`RECITATION`, `SAFETY`, empty) | Advance to the next model. |
   | `truncated` (`MAX_TOKENS` / `length`) | Stop immediately and return `truncated` with `meta.attempts`. |
   | Timeout (relay `504` or Worker `TimeoutError`) | Stop immediately and return `unavailable` with `meta.attempts` (never retried). |

   - The Groq adapter sets `max_tokens` to `min(task.requestedOutputTokens, model.maxOutputTokens, tokensPerMinute − estimate)`. This replaces the THCS parser's reactive 4096 / 2048 / 1024 step-down.
   - Gemini and Workers AI adapters pass `min(task.requestedOutputTokens, model.maxOutputTokens)`.
4. **Terminal error precedence** when the loop finishes without success (either all candidates exhausted or the 3-attempt cap reached):
   1. Every fitting candidate failed on size (or none fit pre-dispatch) → `too_large`.
   2. Every remaining candidate failed or was skipped due to rate limits / daily exhaustion (including hitting the 3-attempt cap on 429s while other keys or models remain) → `rate_limited` with the soonest known `retryAfter`.
   3. The last failing attempt was a non-`STOP` finish (`RECITATION`, `SAFETY`, empty) → `blocked`.
   4. Otherwise (mixed `server`/`auth` failures, timeouts, or no enabled candidates left) → `unavailable`.
5. **Asking for a stronger model is the caller's job.** When a feature rejects an output (or THCS receives `truncated`), it calls again with a cumulative, deduplicated `exclude` list built from `meta.attempts` of every earlier call. When the list is exhausted the port returns `unavailable` and the feature falls back to its teacher or manual path.

### 5.4 Adapters

- **`gemini` → the relay.**
  - The model travels in an `X-Gemini-Model` request header; the body is still forwarded unchanged. With no header the relay uses its current default, so legacy routes keep working during rollout. The relay accepts only IDs matching `^gemini-[a-z0-9.-]+$`; the Worker is the trust boundary, so adding a Gemini model is still one routing-file edit.
  - The relay's byte cap rises to 320 KB (provisional: the 180 KB inbound cap plus JSON escaping and prompt overhead). Its `413 request_too_large` maps to adapter `too_large` (skipping Gemini; returns `too_large` if no other model fits).
  - **Timeout ordering and body read:** the relay's upstream timeout is shorter than the Worker's (**110 s** in Deno vs **120 s** in the Worker), and the relay buffers/consumes `upstream.text()` inside the same timeout guard rather than returning an unguarded `upstream.body` stream. On abort (`DOMException` with `name === 'TimeoutError'` in Deno), the relay returns **504 `provider_timeout`**, distinct from 503 `provider_unavailable`. The relay forwards `retry-after` from Google's response alongside status and body. Both relay `504` and a Worker-side `TimeoutError` are treated as non-retryable `unavailable`.
- **`openai-compatible` → Groq.** A future provider that speaks the OpenAI format is a profile entry plus a key.
- **`workers-ai` → the `env.AI` binding.**
- **Error classification:** each adapter maps provider errors to `{ kind: 'rate_limited' | 'daily_exhausted' | 'too_large' | 'auth' | 'server' | 'timeout', retryAfter? }` primarily from structured fields (HTTP status, Gemini `RetryInfo`, `retry-after`, Workers AI error codes). Two narrow message-text fallbacks are permitted where providers omit structured sub-codes: Gemini HTTP `400 INVALID_ARGUMENT` context-length errors, and Workers AI error `3036` / daily-allocation errors surfaced inside `Error.message` (matching [`listening-v2-import.ts`](../../cloudflare/src/upload-worker/listening-v2-import.ts)).

### 5.5 Quota ledger and key metadata — `AiQuotaLedger`, one SQLite Durable Object

Deliberately simple, single-writer, strongly consistent.

- **Pool rows** — keyed by `(provider, keyId or 'account', model)`: `requestsThisMinute`, `requestsToday`, `cooldownUntil`, `cooldownReason`.
- **Key metadata table** — keyed by `id`: `provider`, `label`, `keyPreview`, `isActive`, `createdAt`, `createdBy` (no secret key values; secrets remain in `AI_KEYS` KV under `ai-key:<id>`).
  - **Bootstrap and reconciliation:** when the metadata table is empty on first use, `AiQuotaLedger` seeds it once from `AI_KEYS.list()`. Before reactivating the gateway after any rollback to the behavior-free Worker (whose admin handlers do not write to the DO), run an explicit admin reconcile (`POST /ai/keys/reconcile`) so the DO table matches `AI_KEYS`.
  - **Mutation ordering:** admin `POST`/`PATCH`/`DELETE /ai/keys` writes/deletes the secret record in `AI_KEYS` KV first, then applies the exact upsert/delete to `AiQuotaLedger` (never rebuilding from eventually consistent `AI_KEYS.list()`). If the DO update fails, the handler retries once and otherwise returns 503 so the admin knows to retry or reconcile. If a key fetched from `AI_KEYS` at dispatch time is missing or inactive, the Worker marks it inactive in `AiQuotaLedger` and takes the next key.
  - **`GET /ai/keys`:** served directly from `AiQuotaLedger` (no 60 s isolate cache), preserving current projections: super admins see full metadata including inactive keys; other signed-in users see only active `{ id, provider }`. This keeps `api-keys.service.ts`'s immediate `refresh()` read-after-write consistent.
- **`acquire(provider, model, limits)`** — one atomic call before every upstream attempt. Using its own active key list for `provider`, it picks the least-used key that is not cooling down and is under its per-minute and per-day request limits, **charges one request immediately**, and returns `{ keyId }`, or `{ error: 'rate_limited', retryAfter }`. There is no reservation, settlement, expiry or refund: a timed-out or disconnected call stays charged.
- **`report(pool, outcome)`** — called after `rate_limited` (429), `daily_exhausted`, or `auth` (401/403) to set `cooldownUntil` (from `RetryInfo` or `retry-after`; midnight Pacific for Gemini daily limits; 00:00 UTC for Workers AI; 24 h for an invalid key). Token-per-minute limits are handled this way, reactively.
- **Workers AI is reactive only.** Listening V2 import and `/thcs/gemma` spend the same account-wide neuron allowance outside the ledger, so the ledger does not count neurons. On error 3036 it sets a cooldown on `'account'` until 00:00 UTC. The provider's answer is authoritative.
- **Legacy `/ai/gemini` and `/ai/groq` routes go through the same ledger.** They call `acquire()` for the caller-chosen key before every upstream attempt, and `report()` on 429, daily exhaustion, and 401/403 (`auth`). Who may call them does not change, and success bodies are not parsed.
  - A denied acquire returns 429 with the **distinct error `key_rate_limited`**. It must not reuse `rate_limited`: `browser-provider-clients.ts` rewrites `rate_limited` to `user_rate_limited`, which `groq.provider.ts`, `gemini.provider.ts` and `key-cooldown.service.ts` deliberately do not rotate on. With `key_rate_limited`, looping legacy callers (`groq.provider.ts`, `gemini.provider.ts`, `gemini-key-rotation.service.ts`, and inline Groq loops) bench that key and rotate to the next; single-shot `generateWritingSuggestionBatch` benches the selected key and returns failure for that batch, matching its current behavior on upstream 429.
  - The legacy Gemini 503 retry loop stays for these routes only, with two changes: each retry calls `acquire()`, and thrown errors (including timeouts) are no longer retried.
- **`GET /ai/health`** (super admin only) returns pool state for the admin page. The teacher and student "AI unavailable" banner (`ai-status.service.ts`) is not changed by this plan.
- There is no usage table. Usage numbers come from the pool rows and the per-call log line.

### 5.6 Client port — `src/services/ai-port/`

- `run(taskId, input, opts)` calls `POST /ai/run`.
- For `responseFormat: 'json'` it strips code fences, trims to the outer JSON value, parses, and runs the task's validator. It never closes brackets or otherwise repairs output, so a cut-off response cannot be mistaken for a complete one. When `JSON.parse` fails due to structurally incomplete/truncated JSON (unexpected EOF, unterminated string/container), `invalid_output` carries `truncatedJson: true` so Reading V2 can still trigger chunk recovery without repairing the JSON. For `'text'` it returns the text untouched.
- A failed validation is `invalid_output`. The feature decides whether to call again with a longer deduplicated `exclude` list. The port never loops on its own.
- Every caller keeps its non-AI fallback (teacher review or the manual path).

### 5.7 Admin page

- Key management keeps its existing UI and routes (`/ai/keys`, `/ai/keys/:id`), backed by `AI_KEYS` KV (secrets) + `AiQuotaLedger` (metadata), plus `POST /ai/keys/reconcile` for post-rollback repair.
- New: an on/off switch per model via `GET /ai/switches` and `PATCH /ai/switches` (super admin only, matching `AI_METHODS` in `thcs-gemma-worker.js`), stored in `ai:switches` KV (cached 60 s in Worker memory for routing; bypassed on admin `GET` and invalidated locally on `PATCH`), plus pool health (requests today, cooldowns) from `GET /ai/health`.

### 5.8 Checking a model before a routing change

Keep saved fixtures per task: Reading V2 and THCS documents with expected results. Before adding or reordering a model in the routing file, run that task's fixtures against the model and compare dropped questions, altered text and wrong answers. The runner script is written when the first such change happens. It is not part of the gateway core.

## 6. Error contract

Every `/ai/run` error returns `{ error, retryAfter?, meta: { attempts: [{ model, outcome }] } }`.

| Error | HTTP | Meaning | Raised by |
|---|---|---|---|
| `denied` | 401/403 | Not signed in, account disabled, role not allowed for the task, or unknown task. | Worker |
| `invalid_request` | 400 | Malformed JSON body or invalid task `input` shape. | Worker |
| `too_large` | 413 | Inbound body > 180 KB, no model fits pre-dispatch, or every candidate failed on size (including relay `413 request_too_large`). | Worker |
| `rate_limited` (+ `retryAfter`) | 429 | Per-user `THCS_RATE_LIMITER` throttle, all remaining keys/models rate-limited or cooling down, or 3-attempt cap hit on 429s. | Worker |
| `unavailable` | 502/503/504 | No enabled candidate left, mixed provider/auth failure, or a timeout. | Worker |
| `truncated` | 422 | The model stopped at its output limit (`MAX_TOKENS` / `length`). Never repaired. | Worker |
| `blocked` | 422 | The model stopped for another non-normal reason (`RECITATION`, `SAFETY`, empty) on the last candidate. | Worker |
| `invalid_output` | — | Output did not pass JSON parse or the task's validator (`truncatedJson?: boolean`). | Client port |
| `key_rate_limited` | 429 | Legacy `/ai/gemini` and `/ai/groq` routes only: the ledger denied the caller-chosen key. | Worker |

**Feature recovery mappings:**
- **Reading V2 (`reading.questions`):** chunk recovery runs only when multiple chunks have disjoint question ownership (`autoV4ChunksHaveDisjointQuestionOwnership`), triggered by `truncated`, `too_large`, or `invalid_output` with `truncatedJson: true`. Each chunk starts with a fresh `exclude` list. Quota diagnostics map from typed `rate_limited` / `unavailable` codes. In `reading.passages`, the same errors end the import with today's failure handling.
- **THCS import:** treats both `truncated` and `invalid_output` as retryable by calling again with a cumulative deduplicated `exclude` list built from `meta.attempts`, bounded by the shared 12-call import session budget (`DEFAULT_MAX_SESSION_AI_CALLS` across repair, compromise, and answer inference).

## 7. Release and test plumbing

- **First deploy of the Durable Object.** It needs `wrangler deploy` with a `new_sqlite_classes: ["AiQuotaLedger"]` migration in `wrangler.thcs-gemma.jsonc`, and `scripts/deploy-worker.mjs` needs a guarded one-time migration path that:
  1. bypasses `versions upload` / `versions deploy`,
  2. verifies the deployed DO migration and binding in readback,
  3. records the post-migration version ID as the new rollback floor, and
  4. suppresses `buildWorkerRollbackCommand()` so it never emits an unusable `versions deploy <priorVersionId>@100%` command (including on readback or smoke failure).
  Rollback cannot go back past that deploy, so `AiQuotaLedger` ships first in a behaviour-free release (the class exists and nothing routes through it yet). Behaviour changes follow in later releases that roll back cleanly to that post-migration floor.
- **Smoke and cutover verification.** Today `WORKER_REGISTRY['thcs-gemma'].smokeProbe` is an unauthenticated `OPTIONS /ai/health` preflight that succeeds before route dispatch (`thcs-gemma-worker.js`). Before Hosting cuts over to `/ai/run`, require an authenticated `POST /ai/run` verification against the deployed Worker (not just the `OPTIONS` preflight).
- **Worker tests.** `cloudflare/vitest.config.mjs` loads `wrangler.jsonc`, so the gateway's Durable Object tests need their own config at `cloudflare/vitest.thcs-gemma.config.mjs` (`.mjs` so `release-check.mjs` and `release-hosting-dependencies.mjs` automatically exclude it from Hosting impact paths), pointing at `wrangler.thcs-gemma.jsonc` and mirroring [`cloudflare/vitest.notifications.config.mjs`](../../cloudflare/vitest.notifications.config.mjs) (`fileParallelism: false, maxWorkers: 1` for SQLite DO tests). Wire it into `WORKER_REGISTRY['thcs-gemma'].testArgs`, and exclude gateway DO tests from `cloudflare/vitest.config.mjs`.
- **Local development.** `scripts/local-ai-gateway.mjs` imports the pure router with an in-memory ledger, so there is one router implementation. Its **inbound** request cap stays 180 KB (matching `/ai/run`), while its **outbound rendered-body transport cap** matches the relay's 320 KB. Its Gemini transport calls Google directly (no relay) and it has no `env.AI`, so Workers AI models are treated as switched off locally.
- **Acceptance check before any feature migrates.** Measure the Worker's `cpuTime` (with `wrangler tail`) and end-to-end duration for a maximum-size Vietnamese Reading V2 fixture near 65k output tokens. If CPU exceeds 10 ms, or duration approaches the 110 s / 120 s timeouts, fix that first.

## 8. Migration plan

Each step deletes the old path for the callers it moves. No compatibility layer is kept for moved callers.

| Step | Work |
|---|---|
| 0. Cleanup | Delete `section-extractor.service.ts`, `providers/hybrid.gemini.provider.ts` and `providers/hybrid.gemini.provider.test.ts`. |
| 1. Relay | `X-Gemini-Model` header, 320 KB byte cap, 110 s timeout guarding upstream body read with `504 provider_timeout`, forward `retry-after`. |
| 2. Core | `AiQuotaLedger` (behaviour-free first release with rollback-floor plumbing), task module, `POST /ai/run`, router, adapters, legacy routes through the ledger (`key_rate_limited` + `401`/`403` reporting), DO-backed key metadata + `/ai/keys/reconcile`, admin `/ai/switches` and `/ai/health`, client port, local harness, `tsconfig.json` + both `release-check.mjs` updates, authenticated `/ai/run` cutover check, and the §7 acceptance check. |
| 3. Answer-key tools | Three JSON tasks: `answerKey.parse` (`light`, preserving `startQuestion`/`endQuestion` bounds), `answerKey.infer` (`heavyThenLight`, preserving passage text, questions and `labeledOptions`), and `answerKey.suggestAlternatives` (`light`, preserving `questionType`, existing answers and `sentenceStarter`/`keyword` context). |
| 4. THCS | Repair and compromise on `light` (dropping the second Gemini attempt that differs only by temperature), answer inference on `heavyThenLight`, and the parser's direct calls, preserving the shared 12-call import session budget (`DEFAULT_MAX_SESSION_AI_CALLS`) across `/ai/run` calls and retrying `truncated` via `exclude`. Start after the THCS parser work in progress has landed. Retain `/thcs/gemma` until the last Hosting release still calling it (including any rollback-eligible Hosting release) is retired; then delete `/thcs/gemma` from the gateway Worker and the duplicate in `cloudflare/worker.js` after confirming nothing else calls it. |
| 5. Reading V2 | Two JSON tasks on `heavy` (`requestedOutputTokens: 65_536`): `reading.passages` and `reading.questions` (chunk recovery reuses `reading.questions` with fresh `exclude` per chunk, preserving disjoint-chunk guard, `truncatedJson` recovery, and typed quota diagnostics). Delete the unreachable `legacy-gemini-chunk` lane after confirming its callers. |
| 6. Relay replacement | Find and test a geo-safe replacement for the Deno relay, with its own acceptance test verifying **both** explicit `X-Gemini-Model` and legacy no-header requests, live before Deno Deploy shuts down (around April 2027). Scheduled independently of steps 2–5. |

**Not migrated now.** `thcsWritingGrading.service.ts`, `writingSuggestionService.ts` (with `writingSuggestionKeyLease`), `formativeFeedback.service.ts`, `progressiveFeedback.service.ts`, and `ai-status.service.ts` / `useAIStatus`. Because they still have callers, `router.service.ts`, `gemini.provider.ts`, `groq.provider.ts`, `gemini-key-rotation.service.ts`, `key-cooldown.service.ts`, `browser-provider-clients.ts` and the raw `/ai/*` routes stay until those features move.

> **Dated exception (2026-12-08):** two AI paths will exist side by side until grading and feedback migrate. This is an explicit, owner-approved exception to the pre-launch "no dual paths" rule in [`AGENTS.md`](../../AGENTS.md). Exit condition: grading and feedback are migrated and the old client rotation code and raw `/ai/*` routes are deleted.

## 9. Out of scope for v1

- An admin editor for routing.
- Per-user or per-role token budgets, a per-call usage log, a usage totals table, and counting of rejected outputs.
- Token or neuron reservation with settlement and expiry.
- Automated evaluation gates.
- Per-model prompt variants. Add one only when a second model needs it.
- Rules for light tasks "borrowing" Gemini, and any "is the heavy model available" pre-check.
- Streaming.
- Output schemas in the shared task module.
- Google-hosted Gemma. Add it later as a routing entry after a fixture run, once its system-prompt and JSON-mode support are checked.
- Connecting the "AI unavailable" banner to the new health endpoint.

## 10. Open items to verify during implementation

These are stated in the plan but not yet measured or tested.

1. Worker CPU time and call duration for a maximum-size Reading V2 import (§7). Reading V2 asks for up to 65,536 output tokens and the relay/Worker timeouts are 110 s / 120 s; nobody has measured whether very long outputs complete today.
2. Step 2 acceptance tests verifying both legacy 429 codes: `429 key_rate_limited` benches the key and rotates on looping callers (and benches on `generateWritingSuggestionBatch`), while `429 rate_limited` still maps to `user_rate_limited` and does not rotate (§5.5).
3. `TOKENS_PER_BYTE = 0.5` and the 320 KB relay cap are starting values.
4. Whether anything besides the THCS parser calls `/thcs/gemma` on either Worker, before deleting it.
5. The effect of the `gemini-2.5-flash` → `gemini-3.5-flash-lite` change on real Reading V2 and THCS imports has not been evaluated against fixtures.
6. Gemini free-tier limits were read from one of the Google projects; the others are assumed to match.
7. Which platform replaces the Deno relay while keeping Gemini requests in an allowed region.

## 11. Review record

Read-only design and document audits on 2026-12-08. Rounds 1–3 reviewed the design drafts (Claude seat: Opus 5.5 in Round 1, Fable 5.2 in Rounds 2–3). Round 4 audited the committed architecture plan; Claude Fable failed (`403 INSUFFICIENT_POINTS`) and was omitted by the owner.

| Reviewer | Round 1 | Round 2 | Round 3 | Round 4 (doc audit) |
| --- | --- | --- | --- | --- |
| Claude | 6/10 | 7.5/10 | 8.5/10 | no score |
| GPT 6.2 Sol | 7/10 | 7.5/10 | 8/10 | 6.5/10 |
| Gemini 4 Neon | 6.5/10 | 8/10 | 8.5/10 | 8.0/10 |

This revision incorporates all verified Round 4 findings: DO-backed key metadata with reconcile path, dispatch matrix with per-model retry cap and terminal error precedence, `requestedOutputTokens`, THCS `truncated` retry and 12-call session budget, Reading V2 disjoint-chunk and `truncatedJson` recovery, 110 s / 120 s relay/Worker timeout ordering with guarded body read, DO migration rollback floor and authenticated `/ai/run` cutover check, Step 3 task contracts, `invalid_request` / error envelope, and release/Vitest/local-dev plumbing details.
