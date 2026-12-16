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

## 5. Compliance & External Registry Sign-Offs

- **Vietnam Decree 13/2023/ND-CP (Articles 20 & 25 — Minor & Cross-Border Data):**
  - *Sentry (prefer EU region + DPA):* **PENDING** — Production Sentry (`temp-a1437`) stays disabled until `iamhuwng` signs off this gate in Phase 0B (local `preview:spare` testing with dev/synthetic accounts is permitted beforehand).
  - *Google / Firebase Analytics (Google Cloud DPA):* **PENDING** — gates Phase 2B GA4 enablement.
- **Historical R2 Backup Archives (`/reports` & pre-scrub `/audit_logs`):** Record bucket lifecycle expiry date during Phase 0B cleanup.
- **GCP Synthetic Uptime Check Registry (Phase 3A):** Record actual GCP-generated `check_id` values here upon creation (`Check 1a`, `Check 1b`, `Check 2`, `Check 3`) for the `"LuyenTap Synthetic Heartbeat Missing"` (`conditionAbsent`) alert policy.
