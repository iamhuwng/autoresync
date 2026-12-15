# AI gateway ("one port") plan

> **Status (2026-12-16): Shipped to production (`POST /ai/run`, `AiQuotaLedger`, `cloudflare/src/ai-gateway/tasks/`, and `src/services/ai-port/` landed in PRs `#382`–`#404` and rolled out on 2026-12-15; Track A bake gates #6–#7 remain tracked in [`2026-12-15-teacher-overhaul-and-ai-gateway-production-rollout.md`](../release-audits/2026-12-15-teacher-overhaul-and-ai-gateway-production-rollout.md) before retiring legacy direct-provider callers).**
>
> **Scope:** Every current LuyenTap AI workflow, including Reading V2 auto-import, THCS import and editor tools, answer-key tools, grading, writing suggestions, formative feedback, progressive feedback, AI status, and Listening V2 AI calls. The final cleanup completes when legacy compatibility routes and direct browser provider callers are retired after production bake verification.

See the [app-wide implementation notes](./ai-gateway-app-wide-implementation-notes.md) for implementation details.

## 1. Purpose

LuyenTap uses several free-tier AI providers: Gemini, Groq and Cloudflare Workers AI. Free tiers shrink, models get deprecated, and new providers appear. Today each feature is wired to providers in its own way, so every provider change means editing feature code.

This plan puts every provider behind one application port:

- Features ask for a **named task** (`thcs.repair`, `reading.questions`). They never name a provider or a model.
- **One routing file** in the repo says which models serve which tasks, in which order.
- **One quota ledger** on the server knows which keys are usable right now.

When a provider changes, the edit is one routing or adapter change, tested and redeployed. Feature code does not change. A provider outage, quota change, model deprecation, or key rotation therefore stays inside the gateway boundary instead of becoming a feature-by-feature repair.

The product outcome is workflow continuity. Teachers and students continue to use grading, feedback, imports, answer-key assistance, and editor suggestions while the gateway chooses a usable provider. A caller receives a stable task result or a structured recoverable failure, and each workflow keeps its existing manual correction or retry path.

## 2. Owner decisions

These are settled. Do not reopen them without the owner.

| Topic | Decision |
|---|---|
| Prompts | Stored next to each task, versioned in Git, rendered on the server. |
| API shape | Named tasks only. Text or JSON output only. No general-purpose "call any model" endpoint, no vision, no audio for now. |
| Routing config | A file in the repo. Git is the history; a redeploy is the rollback. The admin page gets **on/off switches per model** only. |
| Model grouping | Models are grouped by capability. Light work goes to Groq first; heavy work goes to the large-context Gemini model. |
| Scope | Every current AI workflow moves behind the port. Migration order may leave temporary compatibility paths, but no workflow remains permanently outside the boundary. |
| Quota pools | Each Gemini key is from a separate Google project and each Groq key from a separate Groq organisation, so every key is its own quota pool. |
| Raw `/ai/*` abuse | Raw provider routes are temporary compatibility paths only. They are removed after all callers migrate and gateway task authorization covers the former use cases. |
| Gemini relay | The Deno relay exists for geo-location and stays in the Gemini path. Deno Deploy shuts down around April 2027, so replacing it is a **required** step (§8, step 9). |
| Heavy model | `gemini-3.5-flash-lite` (PR #373), chosen for the most generous free tier among large-context models. |

## 3. Pre-migration baseline (historical context)

> The items below describe the pre-migration direct-provider paths that `POST /ai/run`, `AiQuotaLedger`, `cloudflare/src/ai-gateway/tasks/`, and `src/services/ai-port/` replaced in PRs `#382`–`#404`. Legacy compatibility routes remain only until Track A bake checks (`#6`–`#7`) complete.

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
| Answer-key tools (`MassAnswerImportPanel`, `MissingAnswerKeyDialog`) | `aiService.parseAnswerKeyOnly` (raw text + `startQuestion`/`endQuestion` bounds), `aiService.generateAnswersFromContent` (Gemini-only; `MissingAnswerKeyDialog` currently forwards `{ number, questionText, type, options }`, while the provider signature also accepts optional `labeledOptions`) |
| THCS editor blocks (`THCSFillInBlock`, `THCSWritingBlock`) | `aiService.suggestAlternativeAnswers` (`originalSentence` / `sentenceTemplate`, `fill-in` or `writing`, existing answers, optional `sentenceStarter`/`keyword`, returning `{ answer, confidence }[]`) |
| THCS import | Chains in [`thcs-retry-manager.ts`](../../src/services/test-creation/thcs-retry-manager.ts): `REPAIR_CHAIN` and `COMPROMISE_CHAIN` run Groq → Workers AI Gemma → Gemini; `ANSWER_INFERENCE_CHAIN` runs Gemini → Gemma → Groq, sharing a 12-call session budget (`DEFAULT_MAX_SESSION_AI_CALLS`). `thcsDocumentParser.service.ts` calls Groq, Gemini and `/thcs/gemma` directly. Output is **plain text**. When Groq truncates (`finish_reason === 'length'`) or a candidate fails the feature's checks (dropped questions, altered text), the chain advances to the next model. |
| Reading V2 auto-import | [`readingV2AutoImport.service.ts`](../../src/services/reading-v2/readingV2AutoImport.service.ts) uses Gemini only. Production is pinned to the `v4-full-doc` lane (`READING_V2_AUTO_ACTIVE_PIPELINE_LANE` in [`TestCreationModal.tsx`](../../src/components/test-creation/TestCreationModal.tsx)): full-document passages run first and return early on failure, followed by full-document questions (both requesting up to 65,536 output tokens), plus per-chunk recovery on questions when multiple chunks have disjoint question ownership (`autoV4ChunksHaveDisjointQuestionOwnership`). The `legacy-gemini-chunk` lane is unreachable from the UI. |
| Grading, writing suggestions, formative and progressive feedback | `aiService`, `gemini-key-rotation`, and direct provider wrappers. These callers are included in the app-wide migration and move to the named learning tasks in §9. |

### 3.3 Problems this plan fixes

1. Adding or replacing a provider means editing the Worker allowlist, client wrappers, type unions, the cooldown service and each feature's own call code.
2. Key rotation is implemented several times in the browser, and each tab has its own view of which keys are exhausted.
3. Errors are classified by searching message text.
4. Model IDs are hardcoded across many files. The December 2026 deprecation of `gemini-2.5-flash` needed a 15-file change (PR #373).

### 3.4 Dead code (Removed)

`src/services/ai/section-extractor.service.ts`, `src/services/ai/providers/hybrid.gemini.provider.ts`, and `src/services/ai/providers/hybrid.gemini.provider.test.ts` have been removed from the repository.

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

Google also hosts Gemma on the Gemini API (`gemma-4-26b-a4b-it`: 14,400 requests/day, about 16k input tokens/min per project). It is a different deployment from Cloudflare's and is **not part of v1** (§10).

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

Pure TypeScript with no DOM, Firebase, Node or Workers APIs. The Worker, `scripts/local-ai-gateway.mjs`, and the client all import it. Because `scripts/local-dev.mjs` runs `local-ai-gateway.mjs` with plain `node`, files shared with `local-ai-gateway.mjs` (the task module and pure router) must use Node type-strippable syntax (`import type`, no `enum` or constructor parameter properties) and explicit `.ts` relative extensions—enforced with `cloudflare/src/ai-gateway/tsconfig.json` (kept under `cloudflare/src/ai-gateway/` so `release-hosting-dependencies.mjs` scopes it strictly to `thcs-gemma`) setting `erasableSyntaxOnly: true` and `verbatimModuleSyntax: true` (the repo uses TypeScript 5.9). Worker-only modules that import `cloudflare:workers` (such as `AiQuotaLedger`) live outside the files imported by `local-ai-gateway.mjs`.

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
- **Pre-dispatch shell boundary and routing order:**
  - In **both** `thcs-gemma-worker.js` (auth, profile, env checks) and `routes.js` (`handleAiGatewayRequest` top-level `ai_unavailable` / `account_disabled` guards), pre-dispatch failures emit `/ai/run`'s envelope (`{ error: 'denied' | 'unavailable', meta: { attempts: [] } }`) **only when `path === '/ai/run'`**, preserving existing verbatim strings (`'Unauthorized'`, `'account_disabled'`, `'profile_unavailable'`, `'ai_unavailable'`) on legacy `/ai/gemini`, `/ai/groq`, and `/ai/keys` (which `browser-provider-clients.ts` matches).
  - In `routes.js`, dispatch `GET /ai/health`, `GET /ai/switches`, and `PATCH /ai/switches` **before** the non-POST 405 guard (`request.method !== 'POST'`), and match `POST /ai/keys/reconcile` **before** the `:id` UUID regex inside `manageKeys`.
- **Inbound size and validation:** check `Content-Length` and UTF-8 byte length against the 180 KB inbound cap *before* JSON parsing and return **413 `too_large`** when exceeded. Malformed JSON or an invalid `input` shape returns **400 `invalid_request`**. An unknown `taskId` or disallowed role returns **403 `denied`**. Note that for Reading V2, an oversized full-document input fails at `reading.passages` and ends the import; question-stage chunk recovery handles size or truncation failures during `reading.questions` (§6).
- **Request:** `{ taskId, input, exclude?: string[] }`, where `exclude` holds the model IDs already tried. There is no task version in the request: the Worker always runs its deployed prompt. For backwards-compatible or additive input changes, deploy the Worker before Hosting; for incompatible input changes, either keep old fields accepted until rollback-eligible Hosting releases are retired or introduce a new `taskId`.
- **Response envelopes:**
  - Success (200): `{ text, meta: { provider, model, taskVersion, usage, attempts: [{ model, outcome }] } }`.
  - Error (4xx/5xx): `{ error, retryAfter?, meta: { attempts: [{ model, outcome }] } }`.
  - `meta.attempts` lists every upstream attempt and ledger-skipped candidate in this call. Callers deduplicate model IDs from `meta.attempts` when building `exclude`, since same-model retries record multiple entries for one model.
- The Worker reads the provider's response envelope once to extract the text, finish reason and usage counts. Key values are redacted from error bodies only.
- **Finish reason:** only `STOP` / `stop` is success. `MAX_TOKENS` / `length` returns `truncated` immediately with `meta.attempts` (never repaired). Any other finish (`RECITATION`, `SAFETY`, an empty candidate) is a failed attempt and the router advances to the next model (`blocked` if none remain).
- **Attempts:** at most three **upstream** attempts per `/ai/run` call (ledger-only `acquire()` denials and `key_unavailable` skips do not consume an upstream attempt). **A timeout** (relay `504 provider_timeout` or Worker `TimeoutError`) **ends the call immediately** with `unavailable` (504) and is never retried.
- **One structured log line per call** (`console.log` JSON: task, role, attempts, input bytes, token counts, outcome, excluded models; no source text). This is the record of which model handled what, and the data for calibrating the token estimate.

### 5.3 Router — a pure function

The Worker and `scripts/local-ai-gateway.mjs` import the same router.

1. **Candidates:** the task's routing list in order, minus models switched off (read from `AiQuotaLedger`), minus every model in `exclude`. An empty list returns `unavailable` (503).
2. **Fit:** estimated input tokens = `ceil(renderedUtf8Bytes × TOKENS_PER_BYTE)`. `TOKENS_PER_BYTE` is one constant in the routing file, starting at 0.5 and calibrated from the per-call log lines. A model fits when `estimate + minOutputTokens` is within its context **and** within `tokensPerMinute`, `minOutputTokens ≤ maxOutputTokens`, and rendered bytes are within the transport cap. The estimate is never used to exclude the **route's** largest-context model (this exemption applies to the route's full model list, never bypassing Groq's `tokensPerMinute` headroom check when larger models are disabled or excluded). Let `fittingModels` be the resulting ordered list; if empty, return `too_large` (413).
3. **Dispatch rules:** total cap is **3 upstream attempts** per call. The per-model cap is fixed once at dispatch start from `fittingModels.length`: **2** when `fittingModels.length > 1`, or **3** when `fittingModels.length === 1`.

   | Outcome | Action |
   |---|---|
   | Ledger `acquire()` → `no_keys` (empty, disabled, or all active keys in `auth` / `key_unavailable` cooldown) | Does not count as an upstream attempt. Record `{ model, outcome: 'no_keys' }`, advance to next model in `fittingModels`. |
   | Ledger `acquire()` → `rate_limited` | Does not count as an upstream attempt. Record `{ model, outcome: 'rate_limited' }`, track soonest `retryAfter`, advance to next model in `fittingModels`. |
   | Dispatch KV secret missing (`!entry?.key`) | Does not count as an upstream attempt. Call `report(pool, 'key_unavailable')` (60 s temporary cooldown, never changes `isActive`), record `{ model, outcome: 'key_unavailable' }`, try another key for the same model or advance. |
   | `rate_limited` (429) or provider-origin `auth` (401/403) on a key-pooled model (Gemini, Groq) | Call `report()` on that key; `acquire()` another key for the **same model** up to the per-model cap before advancing to the next model. |
   | `daily_exhausted` on a key-pooled model | Call `report()` on that key (cooldown until reset); try another key for the same model up to the per-model cap before advancing. |
   | `daily_exhausted` on an account-wide model (Workers AI `3036`) | Call `report()` on `'account'` (cooldown until 00:00 UTC) and advance immediately to the next model. |
   | `too_large` (provider context-too-long, Groq 413, or relay `413 request_too_large`) | Skip this model immediately and advance to the next model. |
   | `invalid_provider_output` (e.g. Groq `400 json_validate_failed`) | Do not call `report()`; advance to the next model. |
   | `config_error` (relay `401` token mismatch, relay `400`/`404`, non-size provider `400`) | Do not call `report()`. Advance if an unvisited model on a different provider remains ahead in `fittingModels`; otherwise stop immediately with `unavailable` (503) without retrying. |
   | `server` (non-timeout 5xx / transient network error) | If an **unvisited** model remains ahead in `fittingModels`, advance to it. If no unvisited model remains ahead (e.g. `heavy` or the last model in `fittingModels`), retry the same model up to the per-model cap (another key if available, else a 1–2 s jittered backoff). |
   | Non-`STOP` finish (`RECITATION`, `SAFETY`, empty) | Advance to the next model. |
   | `truncated` (`MAX_TOKENS` / `length`) | Stop immediately and return `truncated` (422) with `meta.attempts`. |
   | Timeout (relay `504` or Worker `TimeoutError`) | Stop immediately and return `unavailable` (504) with `meta.attempts` (never retried). |

   - The Groq adapter sets `max_tokens` to `min(task.requestedOutputTokens, model.maxOutputTokens, tokensPerMinute − estimate)`. This replaces the THCS parser's reactive 4096 / 2048 / 1024 step-down.
   - Gemini and Workers AI adapters pass `min(task.requestedOutputTokens, model.maxOutputTokens)`.
4. **Terminal error precedence** when the loop finishes without success (either all candidates visited or the 3-attempt cap reached), evaluated strictly over the **recorded outcomes** in `meta.attempts`:
   1. No model fit pre-dispatch, or every recorded outcome is `too_large` → `too_large` (413).
   2. At least one recorded outcome is `rate_limited` or `daily_exhausted`, and every other recorded outcome is in `{ too_large, rate_limited, daily_exhausted }` (no `no_keys`, `key_unavailable`, `auth`, `config_error`, `invalid_provider_output`, `server`, `blocked`, or `timeout`) → `rate_limited` (429) with the soonest known `retryAfter`.
   3. The last **upstream** recorded outcome is a non-`STOP` finish (`RECITATION`, `SAFETY`, empty) → `blocked` (422).
   4. Otherwise (timeout → 504; `no_keys`, `key_unavailable`, `config_error`, `auth`, `server`, `invalid_provider_output`, or empty candidate list → 503) → `unavailable`.
5. **Asking for a stronger model is the caller's job.** When a feature rejects an output (or THCS receives `truncated`), it calls again with a cumulative, deduplicated `exclude` list built from `meta.attempts` of every earlier call. When the list is exhausted the port returns `unavailable` and the feature falls back to its teacher or manual path.

### 5.4 Adapters

- **`gemini` → the relay.**
  - The model travels in an `X-Gemini-Model` request header; the body is still forwarded unchanged. With no header the relay uses its current default, so legacy routes keep working during rollout. The relay accepts only IDs matching `^gemini-[a-z0-9.-]+$`; the Worker is the trust boundary, so adding a Gemini model is still one routing-file edit.
  - The relay's byte cap rises to 320 KB (provisional: the 180 KB inbound cap plus JSON escaping and prompt overhead). Its `413 request_too_large` maps to adapter `too_large` (skipping Gemini; returns `too_large` if no other model fits).
  - **Timeout ordering and body read:** the relay's upstream timeout is shorter than the Worker's (**110 s** in Deno vs **120 s** in the Worker), and the relay buffers/consumes `upstream.text()` inside the same timeout guard rather than returning an unguarded `upstream.body` stream. On abort (`DOMException` with `name === 'TimeoutError'` in Deno), the relay returns **504 `provider_timeout`**, distinct from 503 `provider_unavailable`. The relay forwards `retry-after` from Google's response alongside status and body. Both relay `504` and a Worker-side `TimeoutError` are treated as non-retryable `unavailable` (504).
  - **Relay auth vs. provider auth:** the relay's own `401 { error: "unauthorized" }` (mismatched `RELAY_TOKEN` before Google is called) and relay `400`/`404` map to `config_error` (never calling `report()` on Gemini keys and never retrying with backoff on `heavy`). Provider-origin `401`/`403` responses **and** Gemini `400` responses with structured reason `API_KEY_INVALID` (e.g. expired or invalid keys, checked before generic `400 → config_error`) map to `auth` (24 h key cooldown, retrying the next Gemini key).
- **`openai-compatible` → Groq.** A future provider that speaks the OpenAI format is a profile entry plus a key. Groq `400 json_validate_failed` maps to `invalid_provider_output`; Groq `413` maps to `too_large`.
- **`workers-ai` → the `env.AI` binding.**
- **Error classification:** each adapter maps provider errors to `{ kind: 'rate_limited' | 'daily_exhausted' | 'too_large' | 'auth' | 'invalid_provider_output' | 'config_error' | 'server' | 'timeout', retryAfter? }` primarily from structured fields (HTTP status, Gemini `RetryInfo` and `API_KEY_INVALID` error reason, `retry-after`, Workers AI error codes, Groq `error.code`). Two narrow message-text fallbacks are permitted where providers omit structured sub-codes: Gemini HTTP `400 INVALID_ARGUMENT` context-length errors, and Workers AI error `3036` / daily-allocation errors surfaced inside `Error.message` (matching [`listening-v2-import.ts`](../../cloudflare/src/upload-worker/listening-v2-import.ts)). Remaining non-context-length, non-`API_KEY_INVALID` provider `400`s map to `config_error`.

### 5.5 Quota ledger, key metadata, and switches — `AiQuotaLedger`, one SQLite Durable Object

Deliberately simple, single-writer, strongly consistent.

- **Pool rows** — keyed by `(provider, keyId or 'account', model)`: `requestsThisMinute`, `requestsToday`, `cooldownUntil`, `cooldownReason`.
- **Key metadata table** — keyed by `id`: `provider`, `label`, `keyPreview`, `keyHash` (`sha256(provider + ':' + key)` — never the raw secret), `isActive`, `createdAt`, `createdBy`. Secret key values remain in `AI_KEYS` KV under `ai-key:<id>`.
  - **One-time bootstrap sentinel:** gated on a persisted SQLite flag (`bootstrapped = 1`), never on `COUNT(*) === 0` (so deleting the last API key cannot re-seed a ghost key from lagging `AI_KEYS.list()`). On first run before `bootstrapped = 1`, `AiQuotaLedger` seeds its table once from `AI_KEYS.list()`, reading each legacy KV entry once to compute and store `keyHash` while preserving its existing random UUID `id`.
  - **Serialized mutations across external KV I/O & idempotent create:** because a Durable Object's input gate releases during external `await`s (such as `AI_KEYS.put`/`delete`), all admin key mutations (`POST`/`PATCH`/`DELETE /ai/keys` and `POST /ai/keys/reconcile`) serialize inside `AiQuotaLedger` behind an **in-DO promise-chain mutex** (not `ctx.blockConcurrencyWhile`, so admin KV I/O never stalls `acquire()` or resets the DO on KV errors). Inside the mutex, the DO writes/deletes `AI_KEYS` KV first and commits SQLite only after KV succeeds:
    - `POST /ai/keys` computes `keyHash = sha256(provider + ':' + key)` and first checks for an existing `(provider, keyHash)` row in SQLite: if one exists (including bootstrapped legacy keys with random UUIDs), it returns that existing row idempotently without overwriting metadata or creating a second KV/quota entry. Otherwise it derives a deterministic 36-char UUID `id` from `keyHash` (matching `routes.js`'s UUID regex without changing `api-keys.service.ts`'s `{ provider, label, key }` request body): if KV succeeds and the Worker stops before SQLite commits, retrying `POST /ai/keys` reuses the exact same `id`, overwrites the same KV entry, and commits a single DO row.
    - `PATCH` and `DELETE` are idempotent on retry (a retry after partial failure converges the DO row even if KV already applied the change).
  - **DO is the sole authority for `isActive`:** at `/ai/run` dispatch time, ignore stale `entry.isActive === false` in KV when `entry.key` is present; only a missing KV record/secret (`!entry?.key`, e.g. during KV's ~60 s propagation window after add) triggers `report(pool, 'key_unavailable')` (60 s temporary cooldown, **never** modifying `isActive`, recorded as `key_unavailable` in `meta.attempts`) and moves to the next key.
  - **Post-rollback reconcile:** immediately after redeploying the gateway Worker from the behaviour-free DO floor (after KV propagation settles and without adding/editing keys during the reconcile window, before re-enabling Hosting traffic), an admin calls `POST /ai/keys/reconcile` (inside the same DO mutex). Reconcile syncs both ways against `AI_KEYS.list()` (hashing secrets for any legacy entries lacking `keyHash`): inserts/updates rows present in KV (deduplicating by `(provider, keyHash)`) and removes DO rows missing from KV (such as keys deleted while rolled back to the floor).
  - **`GET /ai/keys`:** served directly from `AiQuotaLedger` (strongly consistent, no isolate cache), preserving current projections: super admins see full metadata including inactive keys; other signed-in users see only active `{ id, provider }`. This keeps `api-keys.service.ts`'s immediate `refresh()` read-after-write consistent.
- **Model switches table** — stored in `AiQuotaLedger` (`modelId`, `disabled`), avoiding KV eventual consistency on admin toggles and keeping admin `GET`/`PATCH /ai/switches` strongly consistent.
- **`acquire(provider, model, limits, keyId?)`** — one atomic call before every upstream attempt.
  - **Workers AI (`env.AI` binding, no KV keys):** checks only the `'account'` pool cooldown (set on error `3036`), returning `{ keyId: 'account' }` or `{ error: 'rate_limited', retryAfter }`.
  - **Key-pooled providers when `keyId` is omitted (`/ai/run`):** if no active keys exist for `provider`, or every active key is cooling down solely for `auth` or `key_unavailable` (not quota), returns `{ error: 'no_keys' }` (preserving `503 unavailable` during KV propagation or auth failure rather than false `429 rate_limited`). Otherwise picks the least-used active key that is not cooling down and is under its per-minute and per-day limits, **charges one request immediately**, and returns `{ keyId }`, or `{ error: 'rate_limited', retryAfter }` if all remaining usable keys are cooling down or at quota limit.
  - **Key-pooled providers when `keyId` is supplied (legacy `/ai/*` routes):** checks the DO's `isActive` for `keyId` first—if missing or inactive in the DO, returns `{ error: 'key_unavailable' }` (which legacy `proxyProvider` maps to existing `404 key_unavailable`, removing its stale KV `!entry.isActive` check while still returning `404` if KV has no secret). Otherwise checks/charges that key and returns `{ keyId }` or `{ error: 'rate_limited', retryAfter }`.
  - There is no reservation, settlement, expiry or refund: a timed-out or disconnected call stays charged.
- **`report(pool, outcome)`** — called after `rate_limited` (429), `daily_exhausted`, provider-origin `auth` (401/403 or Gemini `400 API_KEY_INVALID`), or `key_unavailable` (missing KV secret) to set `cooldownUntil` (from `RetryInfo` or `retry-after`; midnight Pacific for Gemini daily limits; 00:00 UTC for Workers AI; 24 h for `auth`; 60 s for `key_unavailable`). Token-per-minute limits are handled reactively through `rate_limited`.
- **Workers AI is reactive only.** Listening V2 import and `/thcs/gemma` spend the same account-wide neuron allowance outside the ledger, so the ledger does not count neurons. On error 3036 it sets a cooldown on `'account'` until 00:00 UTC. The provider's answer is authoritative.
- **Legacy `/ai/gemini` and `/ai/groq` routes go through the same ledger.** They call `acquire(provider, model, limits, keyId)` before every upstream attempt, and `report()` on 429, daily exhaustion, and provider-origin `auth` (401/403 or Gemini `400 API_KEY_INVALID`). Who may call them does not change, and success bodies are not parsed.
  - A denied acquire returns 429 with the **distinct error `key_rate_limited`**. It must not reuse `rate_limited`: `browser-provider-clients.ts` rewrites `rate_limited` to `user_rate_limited`, which `groq.provider.ts`, `gemini.provider.ts` and `key-cooldown.service.ts` deliberately do not rotate on. With `key_rate_limited`, looping legacy callers (`groq.provider.ts`, `gemini.provider.ts`, `gemini-key-rotation.service.ts`, and inline Groq loops) bench that key and rotate to the next; single-shot Gemini `generateWritingSuggestionBatch` benches the selected key and returns failure for that batch, matching its current behavior on upstream 429 (Groq's `generateWritingSuggestionBatch` rotates normally).
  - The legacy Gemini 503 retry loop stays for these routes only, with two changes: each retry calls `acquire()`, and thrown errors (including timeouts) are no longer retried.
- **`GET /ai/health`** (super admin only) returns pool state for the admin page. The teacher and student "AI unavailable" banner (`ai-status.service.ts`) is not changed by this plan.
- There is no usage table. Usage numbers come from the pool rows and the per-call log line.

### 5.6 Client port — `src/services/ai-port/`

- `run(taskId, input, opts)` calls `POST /ai/run`.
- For `responseFormat: 'json'` it strips code fences, trims to the outer JSON value, parses, and runs the task's validator. It never closes brackets or otherwise repairs output, so a cut-off response cannot be mistaken for a complete one. When `JSON.parse` fails, a lightweight structural check (unclosed string, brace, or bracket — not browser-specific error message matching) sets `truncatedJson: true` on `invalid_output` so Reading V2 can trigger chunk recovery without repairing the JSON. For `'text'` it returns the text untouched.
- Client-side `invalid_output` preserves `meta.attempts` from the 200 response so callers (such as THCS) can build their cumulative `exclude` list after validation fails. The port never loops on its own.
- Every caller keeps its non-AI fallback (teacher review or the manual path).

### 5.7 Admin page

- Key management keeps its existing UI and routes (`/ai/keys`, `/ai/keys/:id`), backed by `AI_KEYS` KV (secrets) + `AiQuotaLedger` (metadata), plus `POST /ai/keys/reconcile` for post-rollback sync.
- New: an on/off switch per model via `GET /ai/switches` and `PATCH /ai/switches` (both methods are already permitted by CORS `AI_METHODS` in `thcs-gemma-worker.js`; super-admin authorization is enforced inside the `/ai/switches` handler), stored in `AiQuotaLedger`, plus pool health (requests today, cooldowns) from `GET /ai/health`.

### 5.8 Checking a model before a routing change

Keep saved fixtures per task: Reading V2 and THCS documents with expected results. Before adding or reordering a model in the routing file, run that task's fixtures against the model and compare dropped questions, altered text and wrong answers. The runner script is written when the first such change happens. It is not part of the gateway core.

## 6. Error contract

Every `/ai/run` error returns `{ error, retryAfter?, meta: { attempts: [{ model, outcome }] } }`.

| Error | HTTP | Meaning | Raised by |
|---|---|---|---|
| `denied` | 401/403 | Not signed in, account disabled, role not allowed for the task, or unknown task. | Worker |
| `invalid_request` | 400 | Malformed JSON body or invalid task `input` shape. | Worker |
| `too_large` | 413 | Inbound body > 180 KB, no model fits pre-dispatch, or every recorded outcome failed on size (including Groq/relay 413). | Worker |
| `rate_limited` (+ `retryAfter`) | 429 | Per-user `THCS_RATE_LIMITER` throttle, or recorded outcomes were solely rate-limit / daily-exhaustion (+ size) failures. | Worker |
| `unavailable` | 503/504 | 504 for timeouts; 503 for empty/disabled/auth-only key pool (`no_keys`), `config_error`, no enabled candidate left, or mixed provider failure. | Worker |
| `truncated` | 422 | The model stopped at its output limit (`MAX_TOKENS` / `length`). Never repaired. | Worker |
| `blocked` | 422 | The model stopped for another non-normal reason (`RECITATION`, `SAFETY`, empty) on the last candidate. | Worker |
| `invalid_output` | — | Output did not pass JSON parse or the task's validator (`truncatedJson?: boolean`, preserving `meta.attempts` from the 200 response). | Client port |
| `key_rate_limited` | 429 | Legacy `/ai/gemini` and `/ai/groq` routes only: the ledger denied the caller-chosen key. | Worker |

**Feature recovery mappings:**
- **Reading V2 (`reading.passages`, `reading.questions`):** `reading.passages` runs first on the full document; an inbound >180 KB, `too_large`, or `truncated` failure there ends the import with today's failure handling. Once passages succeed, `reading.questions` runs chunk recovery only when multiple chunks have disjoint question ownership (`autoV4ChunksHaveDisjointQuestionOwnership`), triggered by `truncated`, `too_large`, or `invalid_output` with `truncatedJson: true`. Each chunk starts with a fresh `exclude` list. Map `rate_limited` with recorded pool/provider outcomes (`meta.attempts` non-empty) to Reading V2's `provider-quota-exhausted` diagnostic; `rate_limited` with empty `meta.attempts` indicates per-user `THCS_RATE_LIMITER` throttling (show the 60 s wait), and `unavailable` never maps to quota exhaustion.
- **THCS import:** treats both `truncated` and `invalid_output` as retryable by calling again with a cumulative deduplicated `exclude` list built from `meta.attempts`, bounded by the shared 12-call import session budget (`DEFAULT_MAX_SESSION_AI_CALLS`, counting `/ai/run` calls across repair, compromise, and answer inference).
- **Answer-key tools (`answerKey.*`):** on `truncated`, `invalid_output`, or any other error, surface the failure and fall back to manual teacher entry without an automatic retry loop.

## 7. Release and test plumbing

Phase 0.1 observed `thcs-gemma` version `09d2b77a-03ec-40ff-b0c9-933a9b007325`,
`migrationTag: null` and zero Durable Object bindings. The Worker exists and
`v1-ai-quota-ledger` was unapplied. Recheck before release. Do not use
`--bootstrap-new-worker` for this existing service.

1. **Establish the behaviour-free floor.** From a clean checkout of `5a0bd540`, run
   `npm run deploy:worker -- thcs-gemma --apply-do-migration v1-ai-quota-ledger --allow-non-main`.
   This commit is an ancestor of `origin/main`. Even its deploy script requires
   `HEAD === origin/main` for production, so the explicit exception is necessary.
   The script uses `wrangler deploy` directly, bypassing `versions upload` and
   `versions deploy`. Verify `AI_QUOTA_LEDGER` binds `AiQuotaLedger` and the tag
   reads `v1-ai-quota-ledger`. Record `rollbackFloorVersionId`. The script suppresses
   rollback commands even on readback or smoke failure. Never roll back past this floor.
2. **Deploy the gateway.** From a clean checkout at protected `origin/main`, run
   `npm run deploy:worker -- thcs-gemma` using standard version promotion. Before
   Hosting promotion, require the authenticated `POST /ai/run` and maximum-size
   Reading V2 checks below, with `cpuTime <= 10ms` and duration safely below both
   timeouts. The preflight probe alone cannot establish task compatibility.

- **Task-compatible rollback boundary across Hosting cutovers.** Every Hosting release requires a deployed Worker that implements **every `taskId` and input shape** called by that Hosting build (an earlier `/ai/run` Worker missing a later step's `taskId`, such as `reading.questions`, returns `403 denied`). Record the compatible Worker/Hosting version pair at each step's cutover (Steps 3, 4, and 5). Because [`scripts/deploy-live.mjs`](../../scripts/deploy-live.mjs)'s rollback command targets the immediately preceding Hosting version—which may itself call `/ai/run`—always verify the selected Hosting version's required `taskId`s before rolling the Worker back, and roll Hosting back to a compatible (or pre-`/ai/run`) release **first** before rolling the Worker back to an earlier release or the behaviour-free floor. After any redeployment back onto the gateway release from the floor, run `POST /ai/keys/reconcile` (after KV propagation settles) before re-enabling Hosting traffic.
- **Smoke, cutover, and Reading V2 acceptance checks (strictly Worker-before-Hosting).** Today `WORKER_REGISTRY['thcs-gemma'].smokeProbe` is an unauthenticated `OPTIONS /ai/health` preflight that succeeds before route dispatch (`thcs-gemma-worker.js`).
  - **Step 2 (Core Worker):** verify DO binding, `GET /ai/health`, `GET`/`PATCH /ai/switches`, and legacy `/ai/*` routes (no Hosting callers use `/ai/run` yet).
  - **Step 3 (first `/ai/run` cutover):** deploy Worker with `answerKey.*` tasks first, then a super-admin operator runs a manual authenticated `POST /ai/run` check (production Firebase ID token on `answerKey.parse`, spending one light-tier call) before promoting Step 3 Hosting.
  - **Step 5 (Reading V2 acceptance check):** deploy Worker with `reading.passages` and `reading.questions` first, then measure Worker `cpuTime` (via `wrangler tail`) and end-to-end duration on a maximum-size Vietnamese Reading V2 fixture near 65k output tokens before promoting Step 5 Hosting. If CPU exceeds 10 ms or duration approaches the 110 s / 120 s timeouts, fix that before cutting Hosting over.
- **Worker tests.** The registry runs `cloudflare/vitest.thcs-gemma.config.mjs`
  against `wrangler.thcs-gemma.jsonc` for Worker, gateway and quota ledger tests
  with `fileParallelism: false` and `maxWorkers: 1`.

- **Local development.** `scripts/local-ai-gateway.mjs` imports the pure router with an in-memory ledger, so there is one router implementation. Its **inbound** request cap stays 180 KB (matching `/ai/run`), while its **outbound rendered-body transport cap** matches the relay's 320 KB. Its Gemini transport calls Google directly (no relay) and it has no `env.AI`, so Workers AI models are treated as switched off locally.

## 8. Migration plan

Each step deletes the old path for the callers it moves. No compatibility layer is kept for moved callers. Every step that adds or changes a task deploys the Worker first and runs its verification check before promoting Hosting.

| Step | Work |
|---|---|
| 0. Cleanup | Delete `section-extractor.service.ts`, `providers/hybrid.gemini.provider.ts` and `providers/hybrid.gemini.provider.test.ts`. |
| 1. Relay | `X-Gemini-Model` header, 320 KB byte cap, 110 s timeout guarding upstream body read with `504 provider_timeout`, forward `retry-after`. |
| 2. Core | `AiQuotaLedger` (behaviour-free first release with rollback-floor plumbing), task module scaffold + gateway `tsconfig` (`erasableSyntaxOnly`, `verbatimModuleSyntax`), `POST /ai/run`, router, adapters, legacy routes through the ledger (`key_rate_limited` + provider-origin `401`/`403` reporting), DO-backed key metadata (mutex-serialized, deterministic `id` from `keyHash`, two-way `/ai/keys/reconcile`) + switches (`GET`/`PATCH /ai/switches`), `/ai/health`, client port, local harness, `tsconfig.json` + both `release-check.mjs` updates, and `vitest.thcs-gemma.config.mjs`. |
| 3. Answer-key tools | Three JSON tasks: `answerKey.parse` (`light`, preserving `startQuestion`/`endQuestion` bounds), `answerKey.infer` (`heavyThenLight`, preserving passage text, questions, `options` and optional `labeledOptions`), and `answerKey.suggestAlternatives` (`light`, preserving `originalSentence` / `sentenceTemplate`, `questionType`, existing answers, `sentenceStarter`/`keyword` context, and `{ answer, confidence }[]` output). Deploy Worker first, run authenticated `POST /ai/run` cutover check on `answerKey.parse`, then promote Hosting and record the compatible pair. |
| 4. THCS | Repair and compromise on `light` (dropping the second Gemini attempt that differs only by temperature), answer inference on `heavyThenLight`, and the parser's direct calls, preserving the shared 12-call import session budget (`DEFAULT_MAX_SESSION_AI_CALLS` counting `/ai/run` calls) and retrying `truncated` via `exclude`. Start after the THCS parser work in progress has landed. Deploy Worker first, then Hosting (recording the compatible pair). Retain `/thcs/gemma` until the last Hosting release still calling it (including any rollback-eligible Hosting release) is retired; then delete `/thcs/gemma` from the gateway Worker and the duplicate in `cloudflare/worker.js` after confirming nothing else calls it. |
| 5. Reading V2 | Two JSON tasks on `heavy` (`requestedOutputTokens: 65_536`): `reading.passages` and `reading.questions` (chunk recovery reuses `reading.questions` with fresh `exclude` per chunk, preserving disjoint-chunk guard, structural `truncatedJson` recovery, and `rate_limited`-only quota diagnostics). Deploy Worker first, run the §7 max-size CPU/duration acceptance check, then promote Hosting (recording the compatible pair) and delete the unreachable `legacy-gemini-chunk` lane after confirming its callers. |
| 6. Writing and feedback | Add `thcs.writing.grade`, `writing.suggestions`, `feedback.formative`, and `feedback.progressive`; migrate grading, suggestions, formative feedback, and progressive feedback while preserving existing rubric, draft, result, and student-facing contracts. |
| 7. Status and Listening | Add `ai.status` and `listening.import`; route Listening V2 through the gateway and replace direct provider health probes. |
| 8. Boundary removal | Remove raw `/ai/*` provider routes, browser key rotation and cooldown services, direct provider imports, duplicate `/thcs/gemma` handlers, and unused compatibility code after release checks prove no rollback-eligible Hosting caller needs them. |
| 9. Relay replacement | Find and test a geo-safe replacement for the Deno relay, with acceptance tests for both explicit `X-Gemini-Model` and legacy no-header requests before Deno Deploy shuts down. |

**Temporary compatibility paths.** The legacy provider clients, raw `/ai/*` routes, duplicate `/thcs/gemma` handlers, and browser-side cooldown code may remain only while a rollback-eligible Hosting release still calls them. Each path gets a named retirement condition in the release record. Once its last caller moves, delete the path and its tests in the same slice.
## 9. App-wide caller inventory and migration completion

The existing slices cover only the first three caller families. The app-wide migration must also move every current AI entry point below. Each row becomes a named task with a typed input contract, server-rendered prompt, route authorization, provider-independent client helper, and caller-specific validation or recovery.

| Caller family | Current app surface | Target task family | Completion condition |
|---|---|---|---|
| Reading V2 | `readingV2AutoImport.service.ts`, Test Creation Modal, Reading Studio | `reading.passages`, `reading.questions` | No direct Gemini or legacy chunk calls remain; source review, manual creation, undo and redo remain available. |
| THCS import | `thcsDocumentParser.service.ts`, retry manager, THCS Studio | `thcs.repair`, `thcs.compromise`, `thcs.answerInference` | Parser and retry manager call only `aiPort`; the 12-call budget counts gateway calls and partial imports remain editable. |
| Answer-key tools | Mass import, missing-answer dialog, THCS editor suggestions | `answerKey.parse`, `answerKey.infer`, `answerKey.suggestAlternatives` | No `aiService` answer-key methods or provider-specific callers remain. |
| IELTS writing grading | `thcsWritingGrading.service.ts`, grading queues and result views | `thcs.writing.grade` | Rubric output, mark composition, teacher draft save, publish and student result contracts remain unchanged. |
| Writing suggestions | `writingSuggestionService.ts`, `writingSuggestionKeyLease.service.ts` | `writing.suggestions` | Suggestions use the port and preserve lease, retry, timeout and manual-edit behavior. |
| Formative feedback | `formativeFeedback.service.ts` and result panels | `feedback.formative` | Feedback generation and failure announcements use the port without exposing provider or key details. |
| Progressive feedback | `progressiveFeedback.service.ts` and live writing flows | `feedback.progressive` | Incremental feedback remains bounded, cancellable and safe to abandon without corrupting drafts. |
| AI status | `ai-status.service.ts`, `useAIStatus` and unavailable banners | `ai.status` | Status reads the gateway health contract and does not make feature code probe providers directly. |
| Listening V2 | `cloudflare/src/upload-worker/listening-v2-import.ts` and any client caller | `listening.import` | The direct Workers AI call is removed or routed through the same task and quota contract. |
| Legacy provider clients | `browser-provider-clients.ts`, key rotation, cooldown service, raw `/ai/*` routes | Gateway-owned adapters and error contract | Browser key selection, provider model unions, cooldown state, and raw provider endpoints are deleted after caller migration. |

The routing must preserve the app's resource-efficient capability split. Light tasks try Groq first, heavy tasks require a model with sufficient context and output capacity, and a light task never falls back to a model that cannot satisfy its contract. Heavy-tier quota remains reserved for heavy work. Provider account or project pools, rather than browser-visible key positions, determine capacity.

Temporary compatibility endpoints may remain only while an older Hosting release can call them. Every compatibility path must name its retirement condition and be covered by release checks.

### App-wide acceptance gates

The migration is complete only when all current callers satisfy these repository checks:

1. A repository search finds no feature-owned provider, model, key selection, or provider-specific retry for migrated workflows.
2. A caller-level test proves each task's success, provider fallback, quota exhaustion, timeout, malformed output, and total-unavailable behavior.
3. Browser flows prove manual recovery and preserve existing teacher and student result contracts.
4. Gateway authorization prevents a caller from invoking another workflow's task or arbitrary provider prompt.
5. The single quota ledger is the only source of key health and cooldown state.
6. Raw provider routes, browser rotation, and compatibility code are deleted once their retirement conditions are met.
7. `release-check.mjs` rejects new direct provider imports and rejects task or caller cutovers that would leave a Hosting release without its required task IDs.
8. The final release record includes per-workflow evidence and a complete list of retired paths.

## 10. Out of scope for the app-wide migration

- An admin editor for routing.
- Per-user or per-role token budgets, a per-call usage log, a usage totals table, and counting of rejected outputs.
- Token or neuron reservation with settlement and expiry.
- Automated evaluation gates.
- Per-model prompt variants. Add one only when a second model needs it.
- Rules for light tasks "borrowing" Gemini, and any "is the heavy model available" pre-check.
- Streaming.
- Output schemas in the shared task module.
- Google-hosted Gemma. Add it later as a routing entry after a fixture run, once its system-prompt and JSON-mode support are checked.
- Vision, audio, streaming, and general-purpose provider prompts.\n- Paid-provider cost accounting, token reservation with settlement, and automated model-quality promotion.

## 11. Open items to verify during implementation

These are stated in the plan but not yet measured or tested.

1. Worker CPU time and call duration for a maximum-size Reading V2 import (§7, gated before Step 5 Hosting cutover). Reading V2 asks for up to 65,536 output tokens and the relay/Worker timeouts are 110 s / 120 s; nobody has measured whether very long outputs complete today.
2. Step 2 acceptance tests verifying both legacy 429 codes on the retained legacy client paths (`browser-provider-clients.ts`, `key-cooldown.service.ts`, `gemini.provider.ts`, `groq.provider.ts`, `gemini-key-rotation.service.ts`): `429 key_rate_limited` benches the key and rotates on looping callers (and benches on single-shot Gemini `generateWritingSuggestionBatch`), while `429 rate_limited` still maps to `user_rate_limited` and does not rotate (§5.5). Note: `thcsDocumentParser.service.ts`'s inline Groq loop currently benches on any `429` without excluding `user_rate_limited`; that loop is deleted in Step 4.
3. `TOKENS_PER_BYTE = 0.5` and the 320 KB relay cap are starting values.
4. Whether anything besides the THCS parser calls `/thcs/gemma` on either Worker, before deleting it.
5. The effect of the `gemini-2.5-flash` → `gemini-3.5-flash-lite` change on real Reading V2 and THCS imports has not been evaluated against fixtures.
6. Gemini free-tier limits were read from one of the Google projects; the others are assumed to match.
7. Which platform replaces the Deno relay while keeping Gemini requests in an allowed region.

## 12. Review record

Read-only design and document audits on 2026-12-08/09. Rounds 1–3 reviewed the design drafts (Claude seat: Opus 5.5 in Round 1, Fable 5.2 in Rounds 2–3). Round 4 audited the committed plan (Claude Fable failed with `403 INSUFFICIENT_POINTS` and was omitted by the owner). Round 5 used Claude Opus 5.5 via Antigravity. Rounds 6–7 used Claude Opus 5.5 (`claudeAgent`), GPT 6.2 Astra (`codex`), and Gemini 4 Neon (`antigravity`).

| Reviewer | Round 1 | Round 2 | Round 3 | Round 4 (doc) | Round 5 (doc) | Round 6 (doc) | Round 7 (doc) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Claude | 6/10 | 7.5/10 | 8.5/10 | no score | 8.0/10 | 8.6/10 | 9.2/10 |
| GPT (Sol R1–5 / Astra R6–7) | 7/10 | 7.5/10 | 8/10 | 6.5/10 | 7.0/10 | 8.0/10 | 8.6/10 |
| Gemini 4 Neon | 6.5/10 | 8/10 | 8.5/10 | 8.0/10 | 9.2/10 | 9.3/10 | 9.5/10 |

This final revision incorporates all verified Round 7 polish items (not re-scored, per owner stop): classifying Gemini `400 API_KEY_INVALID` as `auth` before generic `400 → config_error`, hashing legacy KV secrets on bootstrap/reconcile with `(provider, keyHash)` deduplication on `POST /ai/keys`, returning `no_keys` when every active key is cooling down solely for `auth` or `key_unavailable`, explicit Workers AI `'account'` branch and legacy DO `isActive` check in `acquire()`, promise-chain mutex only (dropping `ctx.blockConcurrencyWhile`), `cloudflare/src/ai-gateway/tsconfig.json` placement, and distinguishing empty-`attempts` user throttling in Reading V2 diagnostics.
