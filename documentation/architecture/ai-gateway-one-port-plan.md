# AI gateway ("one port") plan

> **Status (2026-12-08): proposed, not implemented.** The owner has approved the decisions in §2. The design went through three read-only council review rounds (§11). No code in this plan exists yet. The only related change in flight is PR #373, which switches the Gemini model ID.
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
  - `GET /ai/keys` runs `AI_KEYS.list` on every call (`listKeys`).
- **Gemini relay** — [`deno/gemini-relay/main.ts`](../../deno/gemini-relay/main.ts), deployed as `gemini-us-relay` on Deno Deploy. It hardcodes the model (`MODEL`), forwards the request body unchanged, passes Google's status and body back, drops response headers, caps requests at 180 KB and times out at 120 s. A timeout and any other fetch failure both return 503 `provider_unavailable`.
- **Workers AI Gemma** (`@cf/google/gemma-4-26b-a4b-it`) is called from three places: `/thcs/gemma` in the gateway Worker, a duplicate `handleThcsGemma` in the main Worker ([`cloudflare/worker.js`](../../cloudflare/worker.js)), and Listening V2 import ([`cloudflare/src/upload-worker/listening-v2-import.ts`](../../cloudflare/src/upload-worker/listening-v2-import.ts)).
- **Client-side routing and key rotation** — `src/services/ai/router.service.ts` (`aiService`), `gemini.provider.ts`, `groq.provider.ts`, `gemini-key-rotation.service.ts`, `browser-provider-clients.ts`, `writingSuggestionKeyLease.service.ts`, and `src/services/key-cooldown.service.ts`. Key health lives in each browser tab's memory.

### 3.2 How features reach AI today

| Feature | Path today |
|---|---|
| Answer-key tools (`MassAnswerImportPanel`, `MissingAnswerKeyDialog`) | `aiService.parseAnswerKeyOnly`, `aiService.generateAnswersFromContent` |
| THCS editor blocks (`THCSFillInBlock`, `THCSWritingBlock`) | `aiService.suggestAlternativeAnswers` |
| THCS import | Chains in [`thcs-retry-manager.ts`](../../src/services/test-creation/thcs-retry-manager.ts): `REPAIR_CHAIN` and `COMPROMISE_CHAIN` run Groq → Workers AI Gemma → Gemini; `ANSWER_INFERENCE_CHAIN` runs Gemini → Gemma → Groq. `thcsDocumentParser.service.ts` calls Groq, Gemini and `/thcs/gemma` directly. Output is **plain text**. A candidate that is well-formed but fails the feature's own checks (dropped questions, altered text) is rejected and the next model is tried. |
| Reading V2 auto-import | [`readingV2AutoImport.service.ts`](../../src/services/reading-v2/readingV2AutoImport.service.ts) uses Gemini only. Production is pinned to the `v4-full-doc` lane (`READING_V2_AUTO_ACTIVE_PIPELINE_LANE`): one call for passages, one for questions (up to 65,536 output tokens), and per-chunk recovery that reuses the questions call. The `legacy-gemini-chunk` lane is unreachable from the UI. |
| Grading, writing suggestions, formative and progressive feedback | `aiService`, `gemini-key-rotation`, and direct provider wrappers. **Not in this plan's scope.** |

### 3.3 Problems this plan fixes

1. Adding or replacing a provider means editing the Worker allowlist, client wrappers, type unions, the cooldown service and each feature's own call code.
2. Key rotation is implemented several times in the browser, and each tab has its own view of which keys are exhausted.
3. Errors are classified by searching message text.
4. Model IDs are hardcoded across many files. The December 2026 deprecation of `gemini-2.5-flash` needed a 15-file change (PR #373).

### 3.4 Dead code

`src/services/ai/section-extractor.service.ts` and `src/services/ai/providers/hybrid.gemini.provider.ts` (with its test) are referenced by nothing else.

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
             ◀── { text, meta }  or a typed error
client: parse and validate → feature's own checks → maybe call again with a longer exclude list
```

The Worker picks the model and the key and checks that the response finished normally. It does not parse or validate the model's output. That work stays in the browser, which keeps each Worker request inside the 10 ms CPU limit.

### 5.1 Task module — `cloudflare/src/ai-gateway/tasks/`

Pure TypeScript with no DOM, Firebase, Node or Workers APIs. The Worker and the client both import it.

- **Task definition:** `id`, `roles` (who may call it), `route` (the name of a routing list), `responseFormat: 'text' | 'json'`, `minOutputTokens`, and `buildPrompt(input)` → `{ system, user }`.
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

This is the first production `src/` import from `cloudflare/src` (today only tests and scripts do it). Two rules must change with it: add the folder to `tsconfig.json` `include`, and classify it as Hosting as well as Worker in [`scripts/release-check.mjs`](../../scripts/release-check.mjs). [`scripts/release-hosting-dependencies.mjs`](../../scripts/release-hosting-dependencies.mjs) already marks `thcs-gemma` as affected by changes under `cloudflare/src/ai-gateway/`.

### 5.2 Endpoint — `POST /ai/run` in the `thcs-gemma` Worker

- Verifies the Firebase ID token, loads the user's role, checks `task.roles`, and applies `THCS_RATE_LIMITER`.
- **Request:** `{ taskId, input, exclude?: string[] }`, where `exclude` holds the model IDs already tried. The inbound cap stays 180 KB. There is no task version in the request: the Worker always runs its deployed prompt. When a task's input shape changes, deploy the Worker before Hosting. An unknown `taskId` returns `denied`.
- **Response:** `{ text, meta: { provider, model, taskVersion, usage, attempts: [{ model, outcome }] } }`. `attempts` lists every model tried in this call, and is returned on errors too, so the caller can exclude all of them next time.
- The Worker reads the provider's response envelope once to extract the text, the finish reason and the usage counts. Key values are redacted from error bodies only.
- **Finish reason:** only `STOP` / `stop` is success. `MAX_TOKENS` / `length` returns `truncated` at once. Any other finish (`RECITATION`, `SAFETY`, an empty candidate) is a failed attempt and the router moves to the next model; if none is left the error is `blocked`.
- **Attempts:** at most three upstream attempts per call. The router continues only after fast failures (429, 503, 413, a non-`STOP` finish). **A timeout ends the call** with `unavailable` and is never retried.
- **One structured log line per call** (`console.log` JSON: task, role, attempts, input bytes, token counts, outcome, excluded models; no source text). This is the record of which model handled what, and the data for calibrating the token estimate.

### 5.3 Router — a pure function

The Worker and the local harness import the same router.

1. **Candidates:** the task's routing list in order, minus models switched off (`ai:switches` KV document, cached in Worker memory for 60 s), minus every model in `exclude`. An empty list returns `unavailable`.
2. **Fit:** estimated input tokens = `ceil(renderedUtf8Bytes × TOKENS_PER_BYTE)`. `TOKENS_PER_BYTE` is one constant in the routing file, starting at 0.5 and calibrated from the per-call log lines. A model fits when the estimate plus `minOutputTokens` is within its context **and** within `tokensPerMinute`, `minOutputTokens ≤ maxOutputTokens`, and the rendered bytes are within the transport cap. The estimate is never used to exclude the model with the largest context. If nothing fits, the error is `too_large`.
3. **Dispatch:** for each fitting candidate, `acquire()` from the ledger, then call the adapter.
   - **429:** report the cooldown, then acquire again **for the same model** (another key) before moving to the next model, within the three-attempt cap. A rate limit on one Gemini key must not end a `heavy` call while other keys are healthy.
   - **Provider "context too long", or the relay's 413:** that model does not fit; continue. If every candidate fails on size, the error is `too_large`.
   - The Groq adapter sets `max_tokens` to `min(maxOutputTokens, tokensPerMinute − estimate)`. This replaces the THCS parser's reactive 4096 / 2048 / 1024 step-down.
4. **Asking for a stronger model is the caller's job.** When a feature rejects an output, it calls again with a cumulative `exclude` list built from `meta.attempts` of every earlier call. When the list is exhausted the port returns `unavailable` and the feature falls back to its teacher or manual path.

### 5.4 Adapters

- **`gemini` → the relay.** The model travels in an `X-Gemini-Model` request header, and the body is still forwarded unchanged. With no header the relay uses its current default, so the legacy routes keep working during rollout. The relay accepts only IDs matching `^gemini-[a-z0-9.-]+$`; the Worker is the trust boundary, so adding a Gemini model is still one routing-file edit. The relay's byte cap rises to 320 KB (provisional: the 180 KB inbound cap plus JSON escaping and prompt overhead). The relay returns **504 `provider_timeout`** when its own abort fires, separate from 503 `provider_unavailable`, and its 413 (`request_too_large`) is told apart from a Google context-length error.
- **`openai-compatible` → Groq.** A future provider that speaks the OpenAI format is a profile entry plus a key.
- **`workers-ai` → the `env.AI` binding.**
- Each adapter maps provider errors to `{ kind: 'rate_limited' | 'daily_exhausted' | 'too_large' | 'auth' | 'server', retryAfter? }` from structured fields (status code, Gemini `RetryInfo`, `retry-after`, Workers AI error 3036), not from searching message text.

### 5.5 Quota ledger — `AiQuotaLedger`, one SQLite Durable Object

Deliberately simple.

- **Pool row** = (provider, keyId or `'account'`, model): `requestsThisMinute`, `requestsToday`, `cooldownUntil`, `cooldownReason`.
- **`acquire(provider, model, keyIds, limits)`** — one atomic call before every upstream attempt. It picks the least-used key that is not cooling down and is under its per-minute and per-day request limits, **charges one request immediately**, and returns the keyId, or `rate_limited` with the soonest `retryAfter`. There is no reservation, settlement, expiry or refund: a timed-out or disconnected call stays charged.
- **`report(pool, outcome)`** — only after a 429, a daily-exhausted error or an auth error, to set `cooldownUntil` (from `RetryInfo` or `retry-after`; midnight Pacific for a Gemini daily limit; 24 h for an invalid key). Token-per-minute limits are handled this way, reactively.
- **Key inventory:** the Worker passes the active keyIds into `acquire()`. It reads them from one KV index document (`ai:key-index`, cached in Worker memory for 60 s), never from `AI_KEYS.list` per request. The index is rebuilt whole from `AI_KEYS.list` in two cases: when it is missing (first deploy, so existing keys are picked up) and after every admin add, update or delete. `GET /ai/keys` is served from the index as well. If a fetched key is no longer active, the Worker reports it and takes the next one.
- **Workers AI is reactive only.** Listening V2 import and `/thcs/gemma` spend the same account-wide neuron allowance outside the ledger, so the ledger does not count neurons. On error 3036 it sets a cooldown until 00:00 UTC. The provider's answer is authoritative.
- **The legacy `/ai/gemini` and `/ai/groq` routes go through the same ledger.** They call `acquire()` for the caller-chosen key before every upstream attempt and `report()` on 429. Who may call them does not change, and success bodies are not parsed.
  - A denied acquire returns 429 with the **distinct error `key_rate_limited`**. It must not reuse `rate_limited`: `browser-provider-clients.ts` rewrites that to `user_rate_limited`, which `groq.provider.ts`, `gemini.provider.ts` and `key-cooldown.service.ts` deliberately do not rotate on. With the new name the old code benches that key and moves to the next.
  - The legacy Gemini 503 retry loop stays for these routes only, with two changes: each retry calls `acquire()`, and thrown errors (including timeouts) are no longer retried.
- **`GET /ai/health`** (super admin only) returns pool state for the admin page. The teacher and student "AI unavailable" banner (`ai-status.service.ts`) is not changed by this plan.
- There is no usage table. Usage numbers come from the pool rows and the per-call log line.

### 5.6 Client port — `src/services/ai-port/`

- `run(taskId, input, opts)` calls `/ai/run`.
- For `responseFormat: 'json'` it strips code fences, trims to the outer JSON value, parses, and runs the task's validator. It never closes brackets or otherwise repairs output, so a cut-off response cannot be mistaken for a complete one. For `'text'` it returns the text untouched.
- A failed validation is `invalid_output`. The feature decides whether to call again with a longer `exclude` list. The port never loops on its own.
- Every caller keeps its non-AI fallback (teacher review or the manual path).

### 5.7 Admin page

- Key management is unchanged, except that the handlers also rebuild `ai:key-index`.
- New: an on/off switch per model (`ai:switches`), and pool health (requests today, cooldowns) from `/ai/health`.

### 5.8 Checking a model before a routing change

Keep saved fixtures per task: Reading V2 and THCS documents with expected results. Before adding or reordering a model in the routing file, run that task's fixtures against the model and compare dropped questions, altered text and wrong answers. The runner script is written when the first such change happens. It is not part of the gateway core.

## 6. Error contract

| Error | Meaning | Raised by |
|---|---|---|
| `denied` | Not signed in, role not allowed for the task, or unknown task. | Worker |
| `too_large` | No model in the list can take this request, before or after dispatch. | Worker |
| `rate_limited` (+ `retryAfter`) | Every usable key for the remaining models is rate-limited or cooling down. | Worker |
| `unavailable` | No candidate left, a provider failure, or a timeout. | Worker |
| `truncated` | The model stopped at its output limit. Never repaired. | Worker |
| `blocked` | The model stopped for another non-normal reason (recitation, safety, empty). | Worker |
| `invalid_output` | The response did not pass the task's validator. | Client port |
| `key_rate_limited` | Legacy routes only: the ledger denied the caller-chosen key. | Worker |

Reading V2 mapping: chunk recovery exists only in the questions stage, where `truncated` and `too_large` trigger it. In the passages stage the same errors end the import with today's failure handling. `rate_limited` and `unavailable` keep their current handling in both stages.

## 7. Release and test plumbing

- **First deploy of the Durable Object.** It needs `wrangler deploy` with a `new_sqlite_classes: ["AiQuotaLedger"]` migration in `wrangler.thcs-gemma.jsonc`, and `scripts/deploy-worker.mjs` needs a guarded one-time path for it. Rollback cannot go back past that deploy, so the Durable Object ships first in a release that changes no behaviour: the class exists and nothing uses it yet. Behaviour changes follow in later releases that can be rolled back normally.
- **Worker tests.** `cloudflare/vitest.config.mjs` loads `wrangler.jsonc`, so the gateway's Durable Object tests need their own config pointing at `wrangler.thcs-gemma.jsonc`. That config must be wired into the `thcs-gemma` entry of `WORKER_REGISTRY` (its test arguments), and the Durable Object tests excluded from the default config.
- **Local development.** `scripts/local-ai-gateway.mjs` imports the pure router with an in-memory ledger, so there is one router implementation. Its Gemini transport differs (it calls Google directly, with no relay) and it has no `env.AI`, so Workers AI models are treated as switched off locally. Its byte cap follows the relay's.
- **Acceptance check before any feature migrates.** Measure the Worker's `cpuTime` (with `wrangler tail`) and the end-to-end duration for a maximum-size Vietnamese Reading V2 fixture near 65k output tokens. If CPU exceeds 10 ms, or the duration approaches the 120 s timeouts, fix that first.

## 8. Migration plan

Each step deletes the old path for the callers it moves. No compatibility layer is kept for moved callers.

| Step | Work |
|---|---|
| 0. Cleanup | Delete `section-extractor.service.ts`, `providers/hybrid.gemini.provider.ts` and its test. |
| 1. Relay | `X-Gemini-Model` header, larger byte cap, distinct timeout response. |
| 2. Core | Durable Object (behaviour-free first release), task module, `/ai/run`, router, adapters, legacy routes through the ledger, key index, admin switches and health, client port, local harness, the acceptance check in §7. |
| 3. Answer-key tools | `parseAnswerKeyOnly`, `generateAnswersFromContent`, `suggestAlternativeAnswers`. |
| 4. THCS | Repair and compromise on `light` (dropping the second Gemini attempt that differs only by temperature), answer inference on `heavyThenLight`, and the parser's direct calls. Then delete `/thcs/gemma` from the gateway Worker, and the duplicate in `cloudflare/worker.js` after confirming nothing else calls it. Start after the THCS parser work in progress has landed. |
| 5. Reading V2 | Two tasks: `reading.passages` and `reading.questions` (chunk recovery reuses `reading.questions`). Delete the unreachable `legacy-gemini-chunk` lane after confirming its callers. |
| 6. Relay replacement | Find and test a geo-safe replacement for the Deno relay, with its own acceptance test, live before Deno Deploy shuts down (around April 2027). Scheduled independently of steps 2–5. |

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

1. Worker CPU time and call duration for a maximum-size Reading V2 import (§7). Reading V2 asks for up to 65,536 output tokens and both hops time out at 120 s; nobody has measured whether very long outputs complete today.
2. That the old client rotation really benches a key and rotates on `429 key_rate_limited` (§5.5).
3. `TOKENS_PER_BYTE = 0.5` and the 320 KB relay cap are starting values.
4. Whether anything besides the THCS parser calls `/thcs/gemma` on either Worker, before deleting it.
5. The effect of the `gemini-2.5-flash` → `gemini-3.5-flash-lite` change on real Reading V2 and THCS imports has not been evaluated against fixtures.
6. Gemini free-tier limits were read from one of the Google projects; the others are assumed to match.
7. Which platform replaces the Deno relay while keeping Gemini requests in an allowed region.

## 11. Review record

Three read-only design review rounds on 2026-12-08, one reviewer per provider. The Claude seat was Opus 5.5 in round 1 and Fable 5.2 in rounds 2 and 3.

| Reviewer | Round 1 | Round 2 | Round 3 |
| --- | --- | --- | --- |
| Claude | 6/10 | 7.5/10 | 8.5/10 |
| GPT 6.2 Sol | 7/10 | 7.5/10 | 8/10 |
| Gemini 4 Neon | 6.5/10 | 8/10 | 8.5/10 |

Round 3 asked for small contract fixes and no further round. Those fixes are included here (the `key_rate_limited` name, same-model key retry, key-index bootstrap, the relay's timeout response, `meta.attempts`, the Reading V2 stage mapping, and dropping the totals table). This final text has not been re-scored.
