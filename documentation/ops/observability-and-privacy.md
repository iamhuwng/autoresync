# Observability, Telemetry Privacy & Operational Governance

Living operational boundary for LuyenTap observability, PII redaction, retention schedules, compliance gates, and runtime pipeline controls. For Worker/Hosting/Rules deployment mechanics, see [`release-and-environments.md`](release-and-environments.md).

## 1. Ownership, Budget Cap & Monthly Review

- **Primary Owner:** `iamhuwng` (`iamhuwng@gmail.com`).
- **Hard Spend Cap:** `$0–$50/mo` across managed services (zero self-hosted stack; Session Replay permanently **OFF**).
- **Canonical Production Probe Origin:** `https://kahut1.web.app` (with custom domain `https://hocthem.net` serving the same `temp-a1437` Firebase Hosting site).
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
| **Sentry** | Developer Free (upgrade to Team when paging/metric alerts are needed) | **30 days** (Free) / **90 days** (Team) | Live on `hocthem/luyentap-web` (US region); Session Replay `0%`; `sendDefaultPii: false`; server IP scrubbing ON |
| **Cloudflare Workers Logs** | Free plan (50 subreq / 10ms CPU) | **3 days** | Updates to **7 days** only if Workers Paid (`$5/mo`) is deliberately enabled |
| **Interim RTDB `/reports/errors`** | Firebase RTDB | **30 days** | Append-only leaf writes (`userId === auth.uid`); in 7-day 0-write soak (`2026-12-16` → `2026-12-23`, `#464`) before rule deletion |
| **Legacy RTDB `/reports/events`** | Firebase RTDB | **0 days** | Client writes disabled and historical rows purged (`0` rows) |
| **Legacy R2 `diagnostic-reports/`** | Cloudflare R2 | **0 days** | Routes & `DIAGNOSTIC_TOKEN` removed; temporary 1-day lifecycle rule (`expire-diagnostic-reports-after-one-day`) active for final cleanup (`#462`) |
| **Durable RTDB `/audit_logs`** | Firebase RTDB | **365 days** | Append-only leaf writes; zero emails (nested PII negated in rules; historical emails scrubbed) |
| **Firebase Analytics (GA4)** | Parked (`#466`) | **2 months** | Google Signals & Ads Personalization **OFF**; disabled on `isSyntheticProbe === true`; gated on Google Cloud DPA sign-off |

## 4. Runtime Kill Switch & `AdminReportsPage` Semantics

- **Single Authoritative Kill Switch:** RTDB `/reports/config/mode` (`'full' | 'errors-only' | 'off'`), writable only by `super_admin` without redeploy. Defaults to **`'errors-only'`** whenever unreadable, unset, pre-auth, or offline.
- **4-State Pipeline Status (`AdminReportsPage.tsx`, `Asia/Ho_Chi_Minh` timestamps, 60s live clock tick):**
  1. **`Reporting unavailable`:** `mode === 'off'` OR RTDB read error on `/reports/config/mode`, `/reports/synthetic_status`, or `/reports/errors`.
  2. **`Degraded`:** `mode !== 'off'` AND (`check2` or `check3` under `/reports/synthetic_status` is not `'passing'`, OR rolling 24h UTC interim error count `>= 1`).
  3. **`No telemetry` (neutral — never green):** `mode !== 'off'`, not Degraded, AND (`check2` missing/`> 15m` old OR `check3` missing/`> 30m` old).
  4. **`Healthy`:** `mode !== 'off'`, `0` rolling 24h UTC interim errors, AND both `check2` (`<= 15m`) and `check3` (`<= 30m`) passing.
- **Preserved Domain Monitors:** `/reports/result_visibility/unresolved` and `reading_v2/audit_events` remain first-class surfaces in `AdminReportsPage.tsx`; `r2-backup-worker` backs up only `/reports/config` and `/reports/result_visibility`.

## 5. Sentry Capture, Debug-ID Hidden Source Maps & Kill-Switch Behavior

- **Environment Gating (`src/services/sentryClient.ts`):** `@sentry/react` is dynamically imported ONLY in `production` and `spare` modes when a valid HTTPS `VITE_SENTRY_DSN` is set (live in Production on `hocthem/luyentap-web`). It stays hard-disabled (`0` SDK loads, `0` network calls) in `test`, local dev (`DEV && MODE !== 'spare'`), `zalo-spare`, and `acceptance` builds. Always access `import.meta.env.<KEY>` directly (enforced by `luyentap/no-aliased-import-meta` and `assertProductionBundle()`).
- **Privacy & Integration Defaults:** `sendDefaultPii: false`, Session Replay `0%`, `BrowserSession` removed (guaranteeing zero session envelopes when `mode === 'off'`, trading off Sentry Release Health session metrics), `traceLifecycle: 'static'` (required under `@sentry/react@11+` so `beforeSendTransaction` is not ignored), `browserTracingIntegration()` with live `tracesSampler` (`0.05` in `full`, `0` in `errors-only`/`off`), and `beforeSend` / `beforeSendTransaction` / `beforeBreadcrumb` redaction via `src/services/telemetryRedaction.ts` (never redacting stack frame filenames with user display names).
- **Pre-Auth & Interim `/reports/errors` Fallback:** Before sign-in (and for public/login/guest surfaces), Sentry runs at `'errors-only'` (the RTDB `/reports/config/mode` kill switch syncs after authentication). With Production `VITE_SENTRY_DSN` active, Sentry is the sole browser crash sink with zero duplicate `/reports/errors` writes; React 19 root callbacks (`src/main.jsx`) and `reportingService.initCore()` retain the `/reports/errors` fallback only if Sentry initialization fails or a build omits `VITE_SENTRY_DSN`.
- **Debug-ID Hidden Source Maps & Non-Blocking CI Upload:**
  - `buildProductionBundle()` (`scripts/deploy-live.mjs`) and `finalizeSpareSourcemaps()` (`scripts/spare-dev.mjs`, opted in via `LUYENTAP_SPARE_SOURCEMAPS=1`) run `scripts/sentry-sourcemaps.mjs` locally after Vite hidden-sourcemap compilation to inject matching RFC-0081/Sentry Debug IDs (`_sentryDebugIds` + `//# debugId=` in JS bundles and `"debugId"` in `.map` JSON) with zero network access, assert `>= 1` `.map` file emitted, optionally copy maps to `LUYENTAP_SAVE_SOURCEMAPS_DIR`, and delete every `.map` file before bundle-budget, `assertProductionBundle()`, and Hosting manifest checks.
  - `.github/workflows/release-promotion-phase3.yml` materializes `vars.VITE_SENTRY_DSN` into the isolated production build env, trims CR/LF from Sentry CLI credentials, uploads `$RUNNER_TEMP/sourcemaps` as an RFC-0081 Artifact Bundle after localhost artifact verification ONLY when `secrets.SENTRY_AUTH_TOKEN`, `vars.SENTRY_ORG`, and `vars.SENTRY_PROJECT` are configured, runs with `continue-on-error: true` so a Sentry outage never blocks Hosting publication, and cleans up `$RUNNER_TEMP/sourcemaps` unconditionally (`if: always()`).

## 6. Telemetry Correlation, Core-4 Worker Logging & Rollback Floor

- **Typed Adapter (`src/services/telemetryAdapter.ts`):** Enforces `<= 30` canonical actions across the 7 critical journeys, strict `TelemetryEventV1` envelopes, primitive allowlisted attributes (max 10 keys, 128 chars), and Sentry Metric Alert tags `{ action: 'attempt_submit', outcome: 'failure', engine }` on `recordAttemptSubmitFailure`.
- **Proxy Exemption & CORS Rollback Floor:** `withCorrelatedRequestHeaders()` explicitly omits `X-Request-Id` on all 4 Production proxy URLs targeting `luyentap-notification-firestore-qa.iamhuwng.workers.dev`. All 4 core prod Workers (`r2-backup-worker`, `r2-upload-signer`, `luyentap-book-pdf-prod`, `luyentap-notification-command`) MUST preserve `expectedAllowHeaders: ['x-request-id']` CORS support; pre-correlation Worker versions are an incompatible CORS rollback floor.
- **Worker Structured Logging Privacy (`TELEMETRY_HMAC_SECRET` & `invocation_logs: false`):**
  - Bundled TS Workers (`cloudflare/src/shared/structuredLogger.ts`) and `r2-backup-worker/src/utils/structured-logger.ts` compute keyed HMAC-SHA256 `actorHash` via `TELEMETRY_HMAC_SECRET` (90-day rotated Worker secret; falls back to per-isolate CSPRNG `ephemeral:` HMAC key when unset — never logs raw Firebase UIDs).
  - Query-token/grant Workers (`r2-upload-signer`, `luyentap-book-pdf-prod`, `luyentap-qualification-upload-signer`, `r2-backup-worker`) set `observability.logs.invocation_logs = false` and `observability.traces.enabled = false` so `?token=`, `?grant=`, and `?key=` query strings are never persisted in automatic Cloudflare invocation logs.
- **7-Day `/reports/errors` 0-Write Soak Boundary (`#464`):** Deleting `reports/errors/$date/$errorId/.write` in `database.rules.json` and removing legacy RTDB write code from `reportingService.ts` is gated on 7 consecutive clean Production days (`2026-12-16` → `2026-12-23`) with 0 `/reports/errors` writes from Workers and browser callers.

## 7. SLOs, Synthetics, Regime A Alerting & Game-Day Drills

- **Rolling 28-Day SLOs (`scripts/observability/gcp-monitoring-config.mjs`):**
  - **SLO 1 — Hosting Shell Availability (`>= 99.5%`):** `40,320` evaluated minutes / 28d (`201` bad-minute error budget). Both Check 1a (`GET /` HTTP `200` + `<div id="root">`) and Check 1b (`GET /.well-known/luyentap-release.json` HTTP `200` + `schemaVersion === 1`, `project === "temp-a1437"`, 40-hex `revision`) must pass in `>= 2/3` regions (`asia-pacific`, `usa-iowa`, `europe`) within `5s`. Note: GCP Cloud Monitoring HTTP Uptime Checks support at most one content matcher, so GCP Check 1b asserts `$.project == "temp-a1437"` (`MATCHES_JSON_PATH`), while `scripts/observability/synthetics.mjs --check 1b` verifies all three manifest fields. Honest counting applies (use GCP Alert Snoozes; never subtract maintenance windows from the SLO denominator).
  - **SLO 2 — Core Test Launch (`>= 99.5%`):** `8,064` Check 2 runs / 28d at 5-minute cadence (`40` failed-run budget; interactive render `<= 15s`). Transitions to RUM measurement once traffic reaches `>= 1,000` eligible attempts / 28d.
  - **SLO 3 — Submission Integrity (`>= 99.0%`):** `2,688` Check 3 runs / 28d at 15-minute cadence (`26` strict-floor failed-run budget from `floor(2,688 × 1%) = 26`, holding `>= 99.03%`; the rounded `~27` figure yields `98.996%`), including client transport failures across the 5-engine matrix:
    - *Tier 1 (Worker-backed):* Reading V2 (`r2-backup-worker`, `POST /api/reading-v2/submit`), Listening V2 (`r2-upload-signer`), Book Activity (`luyentap-book-pdf-prod`).
    - *Tier 2 (Client RTDB + `recordAttemptSubmitFailure`):* THCS-THPT, Writing.
- **Regime A Alerting Posture (`iamhuwng`, `Asia/Ho_Chi_Minh`):**
  - **Routing & Budget:** Business hours `07:00–22:00 Asia/Ho_Chi_Minh` use `email` + `mobile_push_or_sms`; overnight (`22:00–07:00`) is `email_only` (`pagingEnabled: false`). Configure GCP Cloud Billing budget alerts at `$15 / $30 / $45` under the `$50/mo` hard cap once billing is linked (`gcp-monitoring-config.mjs --dry-run` is a read-only preview generator and does not enforce billing limits).
  - **Active Thresholds & Metric Producer Prerequisite:** Checks 1a/1b `>= 2/3` regions failing for `180s` (`<= 10m` alert latency); Check 2 fails `2` consecutive 5-minute runs (`<= 12m`); Check 3 fails `2` consecutive 15-minute runs; `"LuyenTap Synthetic Heartbeat Missing"` (`conditionAbsent`, `duration: 900s`, `alignmentPeriod: 300s`). Enable Check 2/3 & Heartbeat policies ONLY after their matching metric producer is live: `--synthetic-metric-mode gcp-uptime` requires GCP Synthetic Monitors emitting `monitoring.googleapis.com/uptime_check/check_passed` with recorded `check2Id`/`check3Id`, whereas `--synthetic-metric-mode gha-custom` requires a scheduled GitHub Actions custom-metric publisher emitting `custom.googleapis.com/luyentap/synthetic/{login_launch_heartbeat,reading_v2_submit}` — do not enable these policies while running only the manual GHA RTDB shadow runner.
  - **Dormant Burn-Rate Alerts:** `burnRateAlertsActive: false` until expansion triggers (`#466`) are met (a 2nd human backup owner OR `>= 100 DAU` + `>= 1,000` eligible attempts / 28d + Tier 2 parity detector).
  - **Sentry Team Metric Alert (`$26/mo` annual / `$29/mo` monthly):** Dataset `errors`, aggregate `count()`, query `event.type:error environment:production action:attempt_submit outcome:failure`, `15m` window, critical threshold `>= 3`, owner `iamhuwng`.
- **Synthetic Student Prerequisites, 7-Path Cleanup & Shadow Soak Promotion:**
  - **Dedicated Account:** Provision a dedicated synthetic student with `emailVerified: true` and RTDB `users/{uid}/isSyntheticProbe: true` (suppressing GA4; Playwright probes also abort `googletagmanager.com`, `google-analytics.com`, and `analytics.google.com` before navigation). Store credentials exclusively in GCP Secret Manager / GitHub `production-maintenance` Secrets (`SYNTHETIC_STUDENT_EMAIL`, `SYNTHETIC_STUDENT_PASSWORD`) plus required vars `LUYENTAP_SYNTHETIC_MATERIAL_ID` / `LUYENTAP_SYNTHETIC_PROBE_UID` and optional overrides `LUYENTAP_SYNTHETIC_PROJECTION_ID`, `LUYENTAP_SYNTHETIC_SNAPSHOT_VERSION_ID`, `LUYENTAP_SYNTHETIC_CHECK2_ID`, and `LUYENTAP_SYNTHETIC_CHECK3_ID`.
  - **Check 3 `solo_practice`-Only 7-Path Cleanup Contract (`scripts/observability/synthetics.mjs`):** Before submitting, Check 3 verifies the authenticated Firebase ID token `user_id`/`sub` matches `SYNTHETIC_PROBE_UID` and resolves missing snapshot/projection IDs from `reading_v2/material_metadata/{materialId}`. In its `finally` block (running after both successful and failed submit readbacks), Check 3 sends one authenticated RTDB root `PATCH` (`/.json`) nulling `test_results/{resultId}`, `reading_v2/attempts/{attemptId}`, `reading_v2/results/{resultId}`, `reading_v2/review_indexes/{resultId}`, `test_results_by_session/reading-v2/{resultId}`, `test_results_by_student/{syntheticUid}/{resultId}`, and `test_results_solo_practice_by_student/{syntheticUid}/{resultId}`, then verifies `test_results_by_student/{syntheticUid}/{resultId}`, `test_results_by_session/reading-v2/{resultId}`, and `reading_v2/attempts/{attemptId}` read back `null`; if a submit fails or times out without returning IDs, `finally` sweeps recent `solo_practice` orphans for `syntheticUid` across indexed `test_results` and `reading_v2/attempts`. Check 2 and Check 3 write strictly to keyed `/reports/synthetic_status/check2` and `/reports/synthetic_status/check3` (zero PII).
  - **7-Day Shadow Soak Promotion Criteria:** `.github/workflows/synthetics-shadow.yml` runs scheduled Checks 1 + 2 + 3 every 10 minutes (`$0/mo` GHA runner on `refs/heads/main`, plus manual `workflow_dispatch`) to keep `/reports/synthetic_status/{check2,check3}` fresh while GCP billing remains unlinked. Before enabling paging on Checks 2/3, complete 7 consecutive shadow days via `.github/workflows/synthetics-shadow.yml` or GCP Cloud Monitoring with `>= 99%` pass rate, `0` orphans across `test_results_by_student/{syntheticUid}`, `test_results_by_session/reading-v2/`, and `reading_v2/attempts`, and `0` synthetic `/audit_logs` rows.
- **Game-Day Drills:**
  1. **Drill 1 — Submission Failure Alerting:** Simulate an outage / emit 3 distinct `recordAttemptSubmitFailure` events in `production` (with `action:attempt_submit` and `outcome:failure`) and verify the Sentry Team Metric Alert fires within `<= 5m`.
  2. **Drill 2 — Heartbeat Silence & Recovery:** Temporarily pause Check 2 and verify `"LuyenTap Synthetic Heartbeat Missing"` (`conditionAbsent`, `900s`) fires within `<= 20m`, then resume Check 2 and confirm auto-resolve.
- **Operator Commands:**
  - Local read-only Check 1a/1b probe: `node scripts/observability/synthetics.mjs --check 1`
  - Dry-run GCP Cloud Monitoring Regime A plan (0 mutations): `node scripts/observability/gcp-monitoring-config.mjs --dry-run`

## 8. Compliance & External Registry Sign-Offs

- **Vietnam Decree 13/2023/ND-CP (Articles 20 & 25 — Minor & Cross-Border Data):**
  - *Sentry (`hocthem/luyentap-web`, US region + Sentry DPA, `sendDefaultPii: false`, server IP scrubbing ON, Session Replay `0%`):* **SIGNED OFF & LIVE (`2026-12-16`, owner `iamhuwng`)** — active on Production (`temp-a1437`, `o4512611361488896.ingest.us.sentry.io/4512611973857280`, `#463` closed).
  - *Google / Firebase Analytics (Google Cloud DPA):* **PENDING** — parked under `#466`.
- **Historical R2 Diagnostic Cleanup (`#462`):** Temporary lifecycle rule `expire-diagnostic-reports-after-one-day` active on `kahoot-media` prefix `diagnostic-reports/` (added `2026-12-16`; verify `0` objects and delete the rule after 24h).
- **GCP Synthetic Uptime Check Registry:** Record actual GCP-generated `check_id` values here (`Check 1a`, `Check 1b`, `Check 2`, `Check 3`) if GCP Cloud Monitoring is enabled later for `"LuyenTap Synthetic Heartbeat Missing"` (`conditionAbsent`). Currently `$0/mo` `.github/workflows/synthetics-shadow.yml` runs scheduled Checks 1–3 on `main` while GCP billing remains unlinked on `temp-a1437`.
