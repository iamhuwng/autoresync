# Observability, Telemetry Privacy & Operational Governance

External privacy, spend, retention, compliance, and runtime telemetry boundaries. Inherits [`AGENTS.md`](../../AGENTS.md): PII redaction, zero-client-secrets, `$0/mo` free tiers, and Decree 13 boundaries apply in **every posture**. For deploy mechanics, see [`release-and-environments.md`](release-and-environments.md).

## 1. Ownership & Budget Cap

- **Primary Owner:** `iamhuwng` (`iamhuwng@gmail.com`).
- **Hard Spend Cap:** **`$0/mo` strict free tiers only** (zero paid plans, zero metered overages, Session Replay permanently **OFF**; any paid tier requires explicit owner approval).
- **Probe Origin & Solo-Owner Alerting:** `https://hocthem.net`; business-hours dual-channel (`07:00–22:00 Asia/Ho_Chi_Minh`), email-only overnight until a second owner exists.

## 2. Telemetry Data Classes & Redaction Boundary

| Class | Permitted Fields | Enforced Rule |
|---|---|---|
| **Allowed** | Structured event envelope, parameterized route templates (`/courses/:id`), allowlisted enums, bounded counts/timings, element `role` + `data-testid` | Scrubbed via `src/services/telemetryRedaction.ts` before any sink write |
| **Pseudonymous** | Opaque Firebase UID in `/audit_logs` and Sentry (`sendDefaultPii: false`, IP scrubbing ON); **server-side keyed HMAC-SHA256 `actorHash`** in Cloudflare Workers (90-day rotated Worker secret) | Workers never log raw UIDs (`actorId`) or unsalted client hashes |
| **Forbidden** | Names (`userName`, `playerName`, `studentName`), emails, phone numbers, query strings (`searchParams`), raw DOM text, answers/essays/prompts, Bearer/JWT tokens, `diagnosticUrl`, console/`localStorage` dumps, IP addresses | Blocked in client redaction, Worker logs, and `database.rules.json` `.validate` rules |

## 3. Retention Schedule

| Surface / Vendor | Active Tier | Retention | Notes |
|---|---|---|---|
| **Sentry** (`hocthem/luyentap-web`, US) | Developer Free | **30 days** | Replay `0%`; `sendDefaultPii: false`; server IP scrubbing ON |
| **Cloudflare Workers Logs** | Free plan | **3 days** | Query-token/AI Workers disable `invocation_logs` & `traces` (`repo-policy-guardrails.test.mjs`) |
| **Interim RTDB `/reports/errors`** | Firebase Spark | **30 days** | Fallback-only; ready for direct deletion once writers absent & verified (`#464`) |
| **Durable RTDB `/audit_logs`** | Firebase Spark | **365 days** | Append-only; zero-PII enforced in `database.rules.json` |
| **Homework Integrity Timelines** | Firebase Spark | **90 days** | Weekly Spark purge (`scripts/purge-integrity-timelines.mjs`); excluded from R2 backups/restores |
| **AI Sub-Processors** (Workers AI, Gemini `iad1`/direct, Groq) | Transient | **Zero app retention** | De-identified text only; `thcs-gemma` uses `actorHash`, omits payloads |
| **Firebase Analytics (GA4)** | Parked (`#466`) | **2 months** | Signals/Ads OFF; disabled for `isSyntheticProbe`; gated on Google Cloud DPA |

## 4. Runtime Kill Switch & `AdminReportsPage` Semantics

- **Kill Switch:** RTDB `/reports/config/mode` (`'full' | 'errors-only' | 'off'`, `super_admin`-only; defaults to `'errors-only'` when unreadable/pre-auth/offline).
- **4-State Status (`AdminReportsPage.tsx`, `Asia/Ho_Chi_Minh`, 60s live clock tick):**
  1. **`Reporting unavailable`:** `mode === 'off'` OR RTDB read error on `/reports/config/mode`, `/reports/synthetic_status`, or `/reports/errors`.
  2. **`Degraded`:** `check2`/`check3` under `/reports/synthetic_status` not `'passing'` OR rolling 24h UTC interim errors `>= 1`.
  3. **`No telemetry` (neutral, never green):** not Degraded, AND `check2 > 15m` or `check3 > 30m` old/missing.
  4. **`Healthy`:** `mode !== 'off'`, `0` interim errors, AND both checks fresh & passing.
- **Domain monitors:** Keep `/reports/result_visibility/unresolved` and `reading_v2/audit_events` in `AdminReportsPage.tsx`; `r2-backup-worker` backs up only `/reports/config` and `/reports/result_visibility`.

## 5. Sentry & Source-Map Security Boundaries

- **Sentry (`src/services/sentryClient.ts`):** Dynamic load ONLY in `production`/`spare` with `VITE_SENTRY_DSN` (disabled in dev/test). Keep `sendDefaultPii: false`, Replay `0%`, `BrowserSession` removed, and `traceLifecycle: 'static'` (`@sentry/react@11+` ignores `beforeSendTransaction` otherwise).
- **Hidden source maps:** `scripts/sentry-sourcemaps.mjs` injects Debug IDs and deletes `.map` files from `dist/` before deploy; CI upload stays `continue-on-error: true`.

## 6. Worker Correlation & Logging Privacy

- **CORS & proxy boundary:** Never send `X-Request-Id` to `luyentap-notification-firestore-qa.iamhuwng.workers.dev`. Core prod Workers (`r2-backup-worker`, `r2-upload-signer`, `luyentap-book-pdf-prod`, `luyentap-notification-command`, `thcs-gemma`) must preserve `x-request-id` CORS allow-headers.
- **Zero raw UIDs in Worker logs:** Workers log keyed HMAC-SHA256 `actorHash` via `TELEMETRY_HMAC_SECRET` (ephemeral CSPRNG HMAC fallback when unset); sensitive-Worker `invocation_logs: false` / `traces.enabled: false` are enforced by `repo-policy-guardrails.test.mjs`.

## 7. Launch-Readiness Reference: Synthetics & Monitoring

Launch-readiness reference only—not a routine-change gate unless the active posture in [`AGENTS.md`](../../AGENTS.md) or the owner requires it. Exact SLO formulas, alert policies, and Check 3 cleanup code live in `scripts/observability/gcp-monitoring-config.mjs` and `scripts/observability/synthetics.mjs`.

- **Dedicated synthetic student (`temp-a1437`):** `synthetic-probe@hocthem.net` (`uid: LpT7xXFztjaaeigqMs1K1rxluWM2`, `isSyntheticProbe: true` suppressing GA4 and `/audit_logs`), fixture `studio-material-mucugtdm`. Credentials live exclusively in GitHub `production-maintenance` Secrets (`SYNTHETIC_STUDENT_EMAIL`, `SYNTHETIC_STUDENT_PASSWORD`) + vars (`LUYENTAP_SYNTHETIC_MATERIAL_ID`, `LUYENTAP_SYNTHETIC_PROBE_UID`).
- **Active runner:** `.github/workflows/synthetics-shadow.yml` runs `$0/mo` scheduled Checks 1–3 on `main` while GCP billing remains unlinked on `temp-a1437` (GCP WIF provider `luyentap-production/providers/maintenance`). Do not enable GCP Cloud Monitoring Check 2/3 or Heartbeat alert policies until a Cloud Monitoring metric producer (`gcp-uptime` or `gha-custom`) is live.
- **Operator commands:** `node scripts/observability/synthetics.mjs --check 1` · `node scripts/observability/gcp-monitoring-config.mjs --dry-run`.

## 8. Compliance & External Registry Sign-Offs

- **Vietnam Decree 13/2023/ND-CP (Articles 20 & 25 — Minor & Cross-Border Data):**
  - *Sentry (`hocthem/luyentap-web`, US + DPA):* **SIGNED OFF & LIVE (`2026-12-16`, owner `iamhuwng`)** (`#463` closed).
  - *AI Inference Sub-Processors (`thcs-gemma` → Gemini via `iad1` Relay / `GEMINI_DIRECT`, Groq, Workers AI):* **INVENTORIED (DPA / cross-border tracking)** — de-identified text only; secrets stay server-side in `AI_KEYS` KV.
  - *Homework Assessment Integrity v2 (`homework_integrity_reports`, `homework_integrity_timelines`, `teacher_student_accommodations`, `homework_integrity_overrides`):* **SIGNED OFF (`2026-12-21`, owner `iamhuwng`) under Decree 13 Art. 20 & Law 91/2025** — `/privacy` notice published before enabling `VITE_HOMEWORK_SERVER_AUTHORITY=enabled`; teacher-only timestamps/counts/coarse word-count checkpoints (zero keystrokes, zero draft text, zero student-readable leaks, zero automated punitive penalties); 90-day timeline purge via `scripts/purge-integrity-timelines.mjs` (excluded from R2 backups & restores); account hard deletion purges all 10 student-linked Firestore collections before RTDB `users/{uid}` removal.
  - *Google / Firebase Analytics (Google Cloud DPA):* **PENDING** — parked under `#466`.
