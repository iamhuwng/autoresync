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

Code, TypeScript types, ESLint AST rules, and CI tests enforce security, routing, observability, restore-guard, and doc-bloat invariants mechanically:

- **Typecheck:** `npm.cmd run typecheck` (`FeatureId`, `RouteName`, strict TS)
- **Lint & policy AST rules:** `npm.cmd run lint` (`luyentap/*` security/runtime-trap AST rules + `check:teacher-legacy`)
- **Rule 15 — No Mantine (permanent):** `@mantine/*` is permanently banned from imports and `package.json` (enforced by `repo-policy-guardrails.test.mjs` and TypeScript/Vite).
- **Doc hygiene & links:** `npm.cmd run check:doc-hygiene` (blocks tracked plan/archive/artifact/screenshot folders, duplicate root docs, broken links, and unlinked docs)
- **Tests & build:** `npx.cmd vitest run <path>`, `npm.cmd run test:scripts:node`, `npm.cmd run build` (includes bundle budget)

## High-Trigger Doc Router

Load ONLY the doc matching your task surface:

| When your change touches... | Read |
|---|---|
| Any UI/UX surface, `.student-view-root` Warm Ambient tokens, Teacher/Admin Warm-Matte shells (`TeacherShellRoute`, `AdminShellRoute`), `NativeDialog`, copy/Self-Evident UI, `toast` honesty, touch targets (`>= 44px`), input-mode CSS, or overlays | [`DESIGN.md`](DESIGN.md) |
| Product terms, user-facing labels, notification outcomes (`completed`/`partial`/`skipped`/`failed`), or student/retirement copy (`Attention item`, `Deadline marker`, `Attempt`, `Native scale`, `Answer Review` vs `Source Review`) | [`GLOSSARY.md`](GLOSSARY.md) |
| `setInterval` refs / `'pending'` resolution, `withRestoreGuard`, RTDB ancestor `.write` traps, `result.visibility` (`classifyTeacherResultVisibility` / `isStrictTeacherVisibleResult`) / `isPermissionDeniedError`, `StudentShellDataProvider` fail-closed allowlists / `Asia/Ho_Chi_Minh`, `notifyCommittedEvent`, Reading V2 `reviewLabel` / `reading_v2/audit_events`, or retired-feature deletion boundaries | [`documentation/rules/traps-and-invariants.md`](documentation/rules/traps-and-invariants.md) |
| Local Spare QA (`luyentap-pdf-qa-20261021`), `gcloud` diagnostics, Cloudflare Workers (`deploy:worker`, 50-subrequest / 10ms CPU limits, `thcs-gemma` DO rollback floor), static asset hosting/caching (`luyentap-web-prod` on `hocthem.net`, `25 MiB`/file, `404` + `no-store`), strict R2 storage boundaries (`media.hocthem.net`), Firebase rules (`deploy:rules`), Hosting promotion, or remote-state claims | [`documentation/ops/release-and-environments.md`](documentation/ops/release-and-environments.md) |
| Telemetry redaction, data classes, vendor retention, `/reports/config/mode` kill switch, `AdminReportsPage` 4-state semantics, or Decree 13 compliance gate | [`documentation/ops/observability-and-privacy.md`](documentation/ops/observability-and-privacy.md) |
| Admin console (`AdminShellRoute`), `adminCapabilityRegistry` postures, `AdminDangerConfirmDialog` Tier-1/Tier-2 confirmations, `ADMIN_UID` backup boundary, `/audit_logs`, or `AiGatewayControlsPanel` | [`documentation/ops/admin-operations.md`](documentation/ops/admin-operations.md) |
| Full release/rollback command checklists or multi-slice manager orchestration | [`.agents/skills/release-safety/SKILL.md`](.agents/skills/release-safety/SKILL.md) · [`.agents/skills/imamanager/SKILL.md`](.agents/skills/imamanager/SKILL.md) · [`documentation/README.md`](documentation/README.md) |

## Core Working Rules

- **Working plans (`.plans/` strictly, never committed):** Write and refine working Markdown plans **strictly inside `.plans/`** (gitignored—never repo root, `tasks/`, `documentation/tasks/`, or `docs/plans/`). Track long-term follow-ups in GitHub Issues; never commit plans, changelogs, handoff logs, or PR screenshots (`check:doc-hygiene` blocks them). Git history is the archive.
- **Environments & cleanup discipline:** Deployed app: `https://hocthem.net` (`luyentap-web-prod`, Cloudflare Workers Static Assets; `https://kahut1.web.app` 301-redirects; Firebase `temp-a1437`). Spare QA: `luyentap-pdf-qa-20261021`. Keep the codebase small and free of obsolete residue under the active **Project Lifecycle Posture** above.
- **Static asset & R2 storage boundary:** R2 is metered past free allowances with no hard stop—NEVER store frontend bundles, fonts, icons, or repo-shipped UI/3D assets in R2. Ship frontend static assets in `dist/` (`luyentap-web-prod` on Cloudflare Workers Static Assets: `<= 25 MiB`/file, `0` Worker invocations without `run_worker_first`, `404` + `no-store` on missing `/assets/*` & `/fonts/*`, never mark overwritable/unhashed paths `immutable`); reserve R2 strictly for low-volume user-uploaded images (`media.hocthem.net`), scoped private listening audio, and backups, and keep heavy Book PDFs / external audio in OCI/B2 (see [`documentation/ops/release-and-environments.md`](documentation/ops/release-and-environments.md)).
- **Live state before claims:** Inspect current files, git diff, test output, and real browser behavior before claiming completion or fixes. Never substitute local tests or dry-runs for deployed remote state.
- **Local browser QA & Dev Quick Login:** Always open `http://localhost:<port>/login` (never `127.0.0.1`; `5173` teacher default, `5174` student default, or `npm.cmd run dev -- --port auto` for `5173–5182`). Click the bottom-right settings icon on `/login` for `Teacher` (`teacher@test.com`) and `Student` (`student@test.com`) quick login. If quick login fails after a Spare Auth sync, run `npm.cmd run spare:provision-dev-accounts`.
- **Escalation limit:** Make at most 3 focused retries testing materially new hypotheses before sending one concise state report (exact repro, error, attempts, ruled-out causes, touched files) and pausing only the blocked slice.
