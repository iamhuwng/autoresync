# Observability, Telemetry Privacy & Operational Governance

Living operational boundary for LuyenTap observability, PII redaction, retention schedules, compliance gates, and runtime pipeline controls. For Worker/Hosting/Rules deployment mechanics, see [`release-and-environments.md`](release-and-environments.md).

## 1. Ownership, Budget Cap & Monthly Review

- **Primary Owner:** `iamhuwng` (`iamhuwng@gmail.com`).
- **Hard Spend Cap:** `$0–$50/mo` across managed services (zero self-hosted stack; Session Replay permanently **OFF**).
- **Canonical Production Probe Origin:** `https://kahut1.web.app` (with custom domain `https://hocthem.net` on the same `temp-a1437` Firebase Hosting site; confirm canonical user-facing redirect target before enabling Phase 1/3A external probes).
- **Alerting Posture (Pre-Launch Solo Owner):** Business-hours dual-channel (`07:00–22:00 Asia/Ho_Chi_Minh`); email-only overnight until a second human backup owner is assigned.
- **15-Minute Monthly Review (1st Monday):** Audit spend vs `$50/mo` cap, alert false-positive rate, synthetic pass rates, weekly RTDB retention purge logs, and scale triggers (`>= 50 DAU` / `>= 100 DAU` / `>= 1,000 eligible attempts/28d`).

## 2. Telemetry Data Classes & Redaction Boundary

| Class | Permitted Fields | Enforced Rule |
|---|---|---|
| **Allowed** | Structured event envelope, parameterized route templates (`/courses/:id`), allowlisted enums, bounded counts/timings, element `role` + `data-testid` | Scrubbed via `src/services/telemetryRedaction.ts` before any sink write |
| **Pseudonymous** | Opaque Firebase UID in `/audit_logs` and Sentry (`sendDefaultPii: false`, IP scrubbing ON); **server-side keyed HMAC-SHA256 `actorHash`** in Cloudflare Workers (90-day rotated Worker secret) | Workers never log raw UIDs (`actorId`) or unsalted client hashes |
| **Forbidden** | Names (`userName`, `playerName`, `studentName`), emails, phone numbers, query strings (`searchParams`), raw DOM text, answers/essays/prompts, Bearer/JWT tokens, `diagnosticUrl`, console/`localStorage` dumps, IP addresses | Blocked in client redaction, Worker logs, and `database.rules.json` `.validate` rules |

## 3. Vendor-Accurate Retention Schedule

| Surface / Vendor | Active Tier | Retention | Notes |
|---|---|---|---|
| **Sentry** | Developer Free (Phases 1–2A) → Team (Phase 3A) | **30 days** (Free) / **90 days** (Team) | Session Replay `0%`; `sendDefaultPii: false`; server IP scrubbing ON |
| **Cloudflare Workers Logs** | Free plan (50 subreq / 10ms CPU) | **3 days** | Updates to **7 days** only if Workers Paid (`$5/mo`) is deliberately enabled |
| **Interim RTDB `/reports/errors`** | Firebase RTDB | **30 days** | Append-only leaf writes (`userId === auth.uid`); retired in Phase 2A |
| **Legacy RTDB `/reports/events`** | Firebase RTDB | **0 days** | Client writes disabled in Phase 0A; purged in Phase 0B |
| **Legacy R2 `diagnostic-reports/`** | Cloudflare R2 | **0 days** | Routes & `DIAGNOSTIC_TOKEN` removed in Phase 0A; objects deleted via lifecycle rule in Phase 0B |
| **Durable RTDB `/audit_logs`** | Firebase RTDB | **365 days** | Append-only leaf writes; zero emails (nested PII negated in rules; historical scrub in Phase 0B) |
| **Firebase Analytics (GA4)** | Deferred (Phase 2B) | **2 months** | Google Signals & Ads Personalization **OFF**; disabled on `isSyntheticProbe === true` |

## 4. Runtime Kill Switch & `AdminReportsPage` Semantics

- **Single Authoritative Kill Switch:** RTDB `/reports/config/mode` (`'full' | 'errors-only' | 'off'`), writable only by `super_admin` without redeploy. Defaults to **`'errors-only'`** whenever unreadable, unset, pre-auth, or offline.
- **4-State Pipeline Status (`AdminReportsPage.tsx`, `Asia/Ho_Chi_Minh` timestamps, 60s live clock tick):**
  1. **`Reporting unavailable`:** `mode === 'off'` OR RTDB read error on `/reports/config/mode`, `/reports/synthetic_status`, or `/reports/errors`.
  2. **`Degraded`:** `mode !== 'off'` AND (`check2` or `check3` under `/reports/synthetic_status` is not `'passing'`, OR rolling 24h UTC interim error count `>= 1`).
  3. **`No telemetry` (neutral — never green):** `mode !== 'off'`, not Degraded, AND (`check2` missing/`> 15m` old OR `check3` missing/`> 30m` old).
  4. **`Healthy`:** `mode !== 'off'`, `0` rolling 24h UTC interim errors, AND both `check2` (`<= 15m`) and `check3` (`<= 30m`) passing.
- **Preserved Domain Monitors:** `/reports/result_visibility/unresolved` and `reading_v2/audit_events` remain first-class surfaces in `AdminReportsPage.tsx`; `r2-backup-worker` backs up only `/reports/config` and `/reports/result_visibility`.

## 5. Phase 1 Sentry Capture, Debug-ID Hidden Source Maps & Kill-Switch Behavior

- **Environment Gating (`src/services/sentryClient.ts`):** `@sentry/react` is dynamically imported ONLY in `production` and `spare` modes when a valid HTTPS `VITE_SENTRY_DSN` is set. It stays hard-disabled (`0` SDK loads, `0` network calls) in `test`, local dev (`DEV && MODE !== 'spare'`), `zalo-spare`, and `acceptance` builds.
- **Privacy & Integration Defaults:** `sendDefaultPii: false`, Session Replay `0%`, `BrowserSession` removed (guaranteeing zero session envelopes when `mode === 'off'`, trading off Sentry Release Health session metrics), `browserTracingIntegration()` enabled with live `tracesSampler` (`0.05` in `full`, `0` in `errors-only`/`off`), and `beforeSend` / `beforeSendTransaction` / `beforeBreadcrumb` redaction via `src/services/telemetryRedaction.ts` (never redacting stack frame filenames with user display names).
- **Pre-Auth & Interim `/reports/errors` Fallback:** Before sign-in (and for public/login/guest surfaces), Sentry runs at `'errors-only'` (the RTDB `/reports/config/mode` kill switch syncs after authentication). While `VITE_SENTRY_DSN` is unset in Production (pending Decree 13 sign-off), React 19 root error callbacks (`src/main.jsx`) and `reportingService.initCore()` global handlers continue falling back to interim RTDB `/reports/errors` so Production never goes blind; once Sentry is enabled, Sentry becomes the single owner with zero duplicate `/reports/errors` crash writes.
- **Debug-ID Hidden Source Maps & Non-Blocking CI Upload:**
  - `buildProductionBundle()` (`scripts/deploy-live.mjs`) and `finalizeSpareSourcemaps()` (`scripts/spare-dev.mjs`, opted in via `LUYENTAP_SPARE_SOURCEMAPS=1`) run `scripts/sentry-sourcemaps.mjs` locally after Vite hidden-sourcemap compilation to inject matching RFC-0081/Sentry Debug IDs (`_sentryDebugIds` + `//# debugId=` in JS bundles and `"debugId"` in `.map` JSON) with zero network access, assert `>= 1` `.map` file emitted, optionally copy maps to `LUYENTAP_SAVE_SOURCEMAPS_DIR`, and delete every `.map` file before bundle-budget, `assertProductionBundle()`, and Hosting manifest checks.
  - `.github/workflows/release-promotion-phase3.yml` uploads `$RUNNER_TEMP/sourcemaps` after localhost artifact verification ONLY when `secrets.SENTRY_AUTH_TOKEN`, `vars.SENTRY_ORG`, and `vars.SENTRY_PROJECT` are configured, runs with `continue-on-error: true` so a Sentry outage never blocks Hosting publication, and cleans up `$RUNNER_TEMP/sourcemaps` unconditionally (`if: always()`).

## 6. Phase 2A Telemetry Correlation, Core-4 Worker Logging & Rollback Floor

- **Typed Adapter (`src/services/telemetryAdapter.ts`):** Enforces `<= 30` canonical actions across the 7 critical journeys, strict `TelemetryEventV1` envelopes, primitive allowlisted attributes (max 10 keys, 128 chars), and Sentry Metric Alert tags `{ action: 'attempt_submit', outcome: 'failure', engine }` on `recordAttemptSubmitFailure`.
- **Proxy Exemption & CORS Rollback Floor:** `withCorrelatedRequestHeaders()` explicitly omits `X-Request-Id` on all 4 Production proxy URLs targeting `luyentap-notification-firestore-qa.iamhuwng.workers.dev`. All 4 core prod Workers (`r2-backup-worker`, `r2-upload-signer`, `luyentap-book-pdf-prod`, `luyentap-notification-command`) MUST deploy and pass `expectedAllowHeaders: ['x-request-id']` smoke probes BEFORE Hosting promotion; once Phase 2A Hosting ships, pre-2A Worker versions become an incompatible CORS rollback floor.
- **Worker Structured Logging Privacy (`TELEMETRY_HMAC_SECRET` & `invocation_logs: false`):**
  - Bundled TS Workers (`cloudflare/src/shared/structuredLogger.ts`) and `r2-backup-worker/src/utils/structured-logger.ts` compute keyed HMAC-SHA256 `actorHash` via `TELEMETRY_HMAC_SECRET` (90-day rotated Worker secret; falls back to per-isolate CSPRNG `ephemeral:` HMAC key when unset — never logs raw Firebase UIDs).
  - Query-token/grant Workers (`r2-upload-signer`, `luyentap-book-pdf-prod`, `luyentap-qualification-upload-signer`, `r2-backup-worker`) set `observability.logs.invocation_logs = false` and `observability.traces.enabled = false` so `?token=`, `?grant=`, and `?key=` query strings are never persisted in automatic Cloudflare invocation logs.
- **7-Day `/reports/errors` 0-Write Soak Boundary:** Deleting `reports/errors/$date/$errorId/.write` in `database.rules.json` and removing legacy RTDB write code from `reportingService.ts` remains gated on 7 consecutive clean Production days with 0 `/reports/errors` writes from Workers and migrated callers (exempting the intentional pre-Decree-13 `main.jsx`/`reportingService.initCore()` crash fallback while Production `VITE_SENTRY_DSN` is unset).

## 7. Compliance & External Registry Sign-Offs

- **Vietnam Decree 13/2023/ND-CP (Articles 20 & 25 — Minor & Cross-Border Data):**
  - *Sentry (prefer EU region + DPA):* **PENDING** — Production Sentry (`temp-a1437`) stays disabled until `iamhuwng` signs off this gate in Phase 0B (local `preview:spare` testing with dev/synthetic accounts is permitted beforehand).
  - *Google / Firebase Analytics (Google Cloud DPA):* **PENDING** — gates Phase 2B GA4 enablement.
- **Historical R2 Backup Archives (`/reports` & pre-scrub `/audit_logs`):** Temporary lifecycle rule `expire-diagnostic-reports-after-one-day` active on `kahoot-media` prefix `diagnostic-reports/` (added 2026-12-16; verify 0 objects and remove rule after 24h). Production RTDB purge & historical `audit_logs/*/details/email` scrub verified via GitHub Actions run `49708738104` (`0` `/reports/events`, `0` expired `/reports/errors`, `0` remaining emails).
- **GCP Synthetic Uptime Check Registry (Phase 1 / Phase 3A):** Record actual GCP-generated `check_id` values here upon creation (`Check 1a`, `Check 1b`, `Check 2`, `Check 3`) for the `"LuyenTap Synthetic Heartbeat Missing"` (`conditionAbsent`) alert policy.
  - *Billing gate observed 2026-12-16:* `gcloud monitoring uptime create` on `temp-a1437` (`171016256749`) returned `Project 171016256749 is not billable: This API method requires billing to be enabled`. Link a billing account on `temp-a1437` (with budget alerts at `$15 / $30 / $45`) to provision Checks 1a/1b/2/3 via GCP Cloud Monitoring, or run the `$0/mo` GitHub Actions synthetic fallback.
