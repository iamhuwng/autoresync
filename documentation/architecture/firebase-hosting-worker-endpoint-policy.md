# Firebase Hosting And Worker Endpoint Policy

Status: Active
Last Updated: 2026-12-16
Owner: Frontend Platform

## Decision

Firebase Hosting serves the React app only. Cloudflare Workers own trusted backend calls across upload/Listening media, AI Gateway ("One Port"), Book PDF delivery, RTDB backup/restore, in-app notification commands, external notifications (Zalo/email), student personal agenda/study reminders, and teacher schedule projection.

```text
Frontend hosts: https://kahut1.web.app and https://hocthem.net (spare QA: https://luyentap-pdf-qa-20261021.web.app)
Firebase project: temp-a1437
Firebase Hosting target: kahut1
Upload/listening Worker: https://r2-upload-signer.iamhuwng.workers.dev (`cloudflare/wrangler.jsonc`)
AI Gateway Worker ("One Port"): thcs-gemma (`cloudflare/wrangler.thcs-gemma.jsonc`)
Book PDF Worker: luyentap-book-pdf-prod (`cloudflare/wrangler.book-pdf.jsonc`)
Backup & Reading V2 submit Worker: r2-backup-worker (`r2-backup-worker/wrangler.toml`)
Notification command bridge Worker: luyentap-notification-command (`cloudflare/wrangler.notifications.jsonc`)
External notifications Worker: https://luyentap-external-notifications.iamhuwng.workers.dev (`cloudflare/wrangler.external-notifications.jsonc`)
Student agenda Worker (PRD 0064): luyentap-student-agenda (`cloudflare/wrangler.student-agenda.jsonc`)
Teacher schedule Worker: luyentap-teacher-schedule (`cloudflare/wrangler.teacher-schedule.jsonc`)
```

The browser app must use the deployed Worker URL for local dev and hosted builds. Do not use `http://localhost:8787` as an app/runtime fallback.
Worker CORS policies must allow each hosted app origin exactly, including `https://hocthem.net`; adding a Hosting domain alone does not update Worker CORS.

## Why

`localhost` always means the current user's own computer. If a Firebase Hosting bundle points upload traffic to `http://localhost:8787`, every teacher or student tries to reach a Worker on their own laptop. They do not have that Worker, so upload, authoring, and delivery calls fail.

The 2026-07-07 teacher-lobby incident proved this exact path. The Audio upload step showed `Failed to upload audio file. Please try again.` because local config and app fallback targeted `http://localhost:8787`, no process listened there, and local Wrangler/workerd could not run on the current Windows ARM64 machine (`Unsupported platform: win32 arm64 LE`). The deployed Worker accepted CORS from `http://localhost:5173`, so the repair is deployed Worker by default.

## Current Browser Env Contract

Set these to `https://r2-upload-signer.iamhuwng.workers.dev` for local Vite and Firebase Hosting builds:

```env
VITE_R2_UPLOAD_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
VITE_LISTENING_AUTHORING_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
VITE_LISTENING_UPLOAD_SESSION_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
VITE_LISTENING_LIVE_DELIVERY_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
VITE_LISTENING_SOLO_DELIVERY_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
VITE_LISTENING_RESULT_REVIEW_DELIVERY_WORKER_URL=https://r2-upload-signer.iamhuwng.workers.dev
```

`env.example.txt` must mirror this contract.

## Source Owners

- `src/services/r2WorkerEndpoint.ts` owns the deployed default Worker URL.
- `src/services/r2UploadClient.ts` owns generic upload endpoint resolution.
- `src/features/assessment/listening/authoring/listeningAuthoringWorkflow.ts` owns Listening authoring endpoint resolution.
- Listening upload-session, live-delivery, solo-delivery, and result-review clients must keep the same deployed-default behavior.

## Allowed Local Worker Use

`http://localhost:8787` is allowed only for Worker-local contract tests, e2e fixtures, or manual Worker development where the local Worker is intentionally started and the scope is clearly local.

It is not allowed as:

- default browser app configuration;
- Firebase Hosting build configuration;
- fallback behavior when a browser env var is absent;
- documentation advice for real teacher/student usage.

## Student Personal Agenda & External Notification Workers (PRD 0064 / Zalo)

Two additional Cloudflare Workers serve student workspace capabilities and follow the same no-`localhost:8787`-fallback rule:

### 1. Student Agenda & Study Reminders (`luyentap-student-agenda`)

- **Source & config:** `cloudflare/student-agenda-worker.ts`, `cloudflare/student-agenda-object.ts` (`StudentAgendaObject` SQLite Durable Object), `cloudflare/wrangler.student-agenda.jsonc`.
- **Browser env var:** `VITE_STUDENT_AGENDA_WORKER_URL` (resolved in `src/services/studentAgenda.service.ts`). The production build defaults to `https://luyentap-student-agenda.iamhuwng.workers.dev`. Spare dev and preview builds use `https://luyentap-student-agenda-spare.iamhuwng.workers.dev` with its own Durable Objects, service identity, and Firebase project.
- **Fail-closed capability contract:** Unlike the R2 upload Worker, `getAgendaWorkerBaseUrl()` intentionally has **no default URL** when `VITE_STUDENT_AGENDA_WORKER_URL` is unset. `checkAgendaCapability()` probes `GET /health` and fails closed to `{ agendaAvailable: false, remindersEnabled: false }` so `/student/agenda` and `/student/settings` never expose nonfunctional personal-event or study-reminder controls before Worker deployment.
- **CORS origins:** Allows production (`https://kahut1.web.app`, `https://hocthem.net`), local dev (`http://localhost:5173`–`5182`), plus comma-separated `STUDENT_AGENDA_ALLOWED_ORIGINS`. The spare Worker adds `https://luyentap-pdf-qa-20261021.web.app` and accepts Firebase tokens only from the spare project.
- **Internal study-reminder bridge:** `StudentAgendaObject` dispatches in-app study reminders via Durable Object binding `NOTIFICATION_BRIDGE_OBJECT` (`luyentap-notification-command`) to `/internal/study-reminder` and probes `/internal/study-reminder/health` using `X-Internal-Study-Reminder-Secret` (`STUDY_REMINDER_INTERNAL_SECRET`). Browser `Origin` headers are rejected (`403 origin_denied`).
- **Release order:** Qualify personal-event creation, persistence, editing, overlap rejection, and deletion on spare before deploying the production Worker and Hosting. The Agenda Worker can serve personal events while the separate study-reminder readiness probe reports unavailable.
- **RTDB mirror & backup:** The Worker mirrors student agenda snapshots to `/student_agenda/$studentId` (`database.rules.json`: owner `.read`, browser `.write: false`). `r2-backup-worker` includes `student_agenda` in `RTDB_REQUIRED_NODES`.

### 2. External Notifications (`luyentap-external-notifications`)

- **Source & config:** `cloudflare/external-notifications-worker.ts`, `cloudflare/wrangler.external-notifications.jsonc`.
- **Browser env vars:** `VITE_EXTERNAL_NOTIFICATIONS_ENABLED`, `VITE_EXTERNAL_NOTIFICATION_WORKER_URL` (resolved in `src/services/externalNotifications/clientTransport.ts`).
- **Default behavior:** Enabled by default for production builds targeting `temp-a1437` (`https://luyentap-external-notifications.iamhuwng.workers.dev`) unless `VITE_EXTERNAL_NOTIFICATIONS_ENABLED=false`; disabled on local/spare builds unless explicitly enabled.

> **Env template reminder:** Keep `env.example.txt` synchronized with `VITE_STUDENT_AGENDA_WORKER_URL`, `VITE_EXTERNAL_NOTIFICATIONS_ENABLED`, and `VITE_EXTERNAL_NOTIFICATION_WORKER_URL`.

## Deploy Note

Changing local `.env` or app code does not update Firebase Hosting by itself. Production Hosting (`https://kahut1.web.app`) publishes exclusively through the protected `main` workflow (`.github/workflows/release-promotion-phase3.yml`) per [`luyentap-release-architecture-plan.md`](./luyentap-release-architecture-plan.md) and [`release-safety.md`](../system/release-safety.md). Do not deploy production Hosting directly from a feature branch.

## Related Docs

- `documentation/student-view/README.md`
- `documentation/student-view/data-loading-caching-and-security.md`
- `documentation/prd/prd-zalo-notifications.md`
