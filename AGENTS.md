# LuyenTap Agent Instructions

Single canonical instruction router for all coding agents in this repository.

## Project Lifecycle Posture

**Current posture: `Pre-Launch Development`.** This is the only lifecycle switch; at public launch, change only this value to `Live Production`—every downstream doc and skill inherits it.

- **Tier 1 (non-negotiable in every posture):** (1) **Strict `$0` free tiers only** (zero paid billing—stay on Firebase Spark, Cloudflare Workers Free, R2 free quotas, and free Sentry/GHA; never design around paid plans or risk metered overages); (2) **Security & privacy boundaries** (Firebase rules, zero answer-key or student/teacher private data leaks, zero client API secrets, zero-PII telemetry/audit); (3) **Working live site after deploy** (every deployed feature on `hocthem.net` works cleanly for the owner and testers; run destructive experiments on local emulators or Spare QA `luyentap-pdf-qa-20261021`, never `temp-a1437`).
- **Tier 2 (disposable while posture is `Pre-Launch Development`):** Test/authoring content, database shapes, student attempts, historical results, analytics, telemetry, retired-feature DB roots, orphan/legacy rows, and stale open browser tabs. Expect breaking schema/data changes—never build backward-compatibility shims, data migrations, or preservation scaffolding to keep old test data alive across rewrites unless explicitly asked.
- **Delete means delete:** Cleanly delete dead code, routes, rules, and posture-disposable data; never invent backup, export, archival, legacy-row adjudication, or compatibility machinery unless Tier 1, a hard platform limit, or the owner requires it.
- **Direct cutover:** Default to one PR verified on emulators/Spare QA; stage work only for a hard platform constraint (e.g., Cloudflare DO migration floor) or explicit owner request.
- **Proportionality gate:** If migration, backup, export, rollback, or preservation scaffolding would dominate a plan or leave lasting code complexity, **stop and ask the owner** before designing or building it.

## Mechanical Guardrails (Run, Don't Memorize)

- **Typecheck & Lint:** `npm.cmd run typecheck` · `npm.cmd run lint` (`luyentap/*` AST rules + `check:teacher-legacy`)
- **Rule 15 — No Mantine (permanent):** `@mantine/*` is banned (`repo-policy-guardrails.test.mjs`).
- **Doc hygiene & tests:** `npm.cmd run check:doc-hygiene` · `npx.cmd vitest run <path>` · `npm.cmd run test:scripts:node` · `npm.cmd run build`

## High-Trigger Doc Router

Load ONLY the doc matching your exact task surface:

| When your change touches... | Read |
|---|---|
| UI/UX, `.student-view-root` / Warm-Matte tokens, `NativeDialog`, copy/Self-Evident UI, `toast`, `>= 44px`, overlays | [`DESIGN.md`](DESIGN.md) |
| User-facing product terms, notification outcomes, or student/integrity/review copy | [`GLOSSARY.md`](GLOSSARY.md) |
| Timers/`useRef`, `withRestoreGuard`, RTDB ancestor `.write`, `result.visibility`, `StudentShellDataProvider`, `notifyCommittedEvent`, Reading V2, retired deletion, or class schedule/attendance | [`documentation/rules/traps-and-invariants.md`](documentation/rules/traps-and-invariants.md) |
| Spare QA (`luyentap-pdf-qa-20261021`), Cloudflare Workers / DO floor, R2 vs OCI/B2 storage, Hosting/rules promotion, `gcloud`, or remote-state proof | [`documentation/ops/release-and-environments.md`](documentation/ops/release-and-environments.md) |
| Telemetry redaction, `$0/mo` spend/retention, `/reports/config/mode` kill switch, `AdminReportsPage`, or Decree 13 | [`documentation/ops/observability-and-privacy.md`](documentation/ops/observability-and-privacy.md) |
| `/admin/*` (`AdminShellRoute`), `AdminDangerConfirmDialog`, `ADMIN_UID` backup boundary, `/audit_logs`, or `AiGatewayControlsPanel` | [`documentation/ops/admin-operations.md`](documentation/ops/admin-operations.md) |
| Deploy/rollback commands, opt-in `$imamanager`, or ADRs | [`.agents/skills/release-safety/SKILL.md`](.agents/skills/release-safety/SKILL.md) · [`.agents/skills/imamanager/SKILL.md`](.agents/skills/imamanager/SKILL.md) · [`documentation/README.md`](documentation/README.md) |

## Core Working Rules

- **Working plans (`.plans/` strictly, never committed):** Write and refine working Markdown plans **strictly inside `.plans/`** (gitignored—never repo root, `tasks/`, `documentation/tasks/`, or `docs/plans/`). Track long-term follow-ups in GitHub Issues; never commit plans, changelogs, handoff logs, or PR screenshots (`check:doc-hygiene` blocks them). Git history is the archive.
- **Environments & cleanup discipline:** Deployed app: `https://hocthem.net` (`luyentap-web-prod`, Cloudflare Workers Static Assets; `https://kahut1.web.app` 301-redirects; Firebase `temp-a1437`). Spare QA: `luyentap-pdf-qa-20261021`. Keep the codebase small and free of obsolete residue under the active **Project Lifecycle Posture** above.
- **R2 & static storage boundary:** R2 bills overage with no hard stop—NEVER store frontend bundles, fonts, icons, repo-shipped UI/3D assets, or heavy Book PDFs/audio in R2. Ship static frontend assets in `dist/` (cache/404/`25 MiB` enforced by tests); reserve R2 strictly for low-volume user images (`media.hocthem.net`), scoped private listening audio, and backups; keep heavy Book PDFs & external audio in OCI/B2 (see [`release-and-environments.md`](documentation/ops/release-and-environments.md)).
- **Live state before claims:** Inspect current files, git diff, test output, and real browser behavior before claiming completion or fixes. Never substitute local tests or dry-runs for deployed remote state.
- **Local browser QA:** Open `http://localhost:<port>/login` (never `127.0.0.1`; `5173` teacher, `5174` student, or `--port auto` for `5173–5182`) and use the bottom-right quick-login icon (`teacher@test.com` / `student@test.com`; restore after Spare Auth sync via `npm.cmd run spare:provision-dev-accounts`).
- **Escalation limit:** At most 3 focused retries on materially new hypotheses before sending a concise state report and pausing the blocked slice.
