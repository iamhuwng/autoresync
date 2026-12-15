# LuyenTap Agent Instructions

`AGENTS.md` is the single canonical instruction file for all AI coding agents working in this repository (Codex, Gemini, Claude, etc.).

## Documentation workflow

Use repository-native Markdown under `documentation/` for living documentation, specifications, and architecture contracts. Knowns is retired; do not install, invoke, configure or recreate it.

## Integration Safety Rules (ZERO BYPASS)

When your action matches a trigger below, pause editing and read every
applicable linked instruction before continuing. Do NOT load unrelated files;
this pause is an instruction lookup, not a request for user confirmation.

For multi-topic rule files, read the relevant sections and their required
dependencies. Preserve every applicable safeguard without loading unrelated workflows.

## Living Architecture & Cleanup Discipline

Production is live at `https://kahut1.web.app` (`temp-a1437`), with Spare QA on `luyentap-pdf-qa-20261021`. Keep the codebase small, coherent, and free of obsolete residue while protecting production data, security rules, and live user workflows.

- Optimize for the smallest coherent design that represents the product today.
- Remove obsolete code, dead views, unused configuration, and retired transitional paths once their live callers and migrations are verified clean.
- Do not add speculative backward-compatibility shims, legacy aliases, or dual-read/dual-write paths unless live production data or an explicit rollout contract requires them.
- Internal UI/service interfaces are not public compatibility contracts; update their callers and tests atomically when they change.
- Local emulator and spare QA data are disposable; never test destructive or speculative mutations against production `temp-a1437`.
- Preserve database invariants, transactional safety, restore-guard safety, migration idempotence, and deterministic setup.

## Implementor Escalation Protocol

Resolve straightforward issues locally. While evidence still suggests a viable
local fix, make at most three focused retries; a retry must test a materially
new hypothesis, not repeat the same action.

After one to three failed attempts with no optimistic next step, send the coordinating
task or user one comprehensive state report containing the exact reproduction and
current error, relevant source/data/deployment state, attempt chronology,
tests/logs, touched files and configuration, deployed version, observed side
effects, ruled-out causes, remaining uncertainty, and a request for a one-pass
plan. Pause only the affected work until guidance is received, then work within that
plan for up to three focused retries before reporting the complete state again.
Continue independent authorized work while waiting.

## Live State Before Claims (MANDATORY)

Before claiming repo state, task completion, blocker resolution, test proof, browser behavior, staging, commit readiness, or handoff readiness, inspect the current live source of truth: relevant files, current diff/status, task docs, and runtime behavior when the claim depends on product behavior.

Do not rely only on memory, pasted summaries, old handoffs, old findings, prior reviewer PASS, taskboxes, or green unit tests. For user-facing UI, routing, auth, upload, assignment, student/teacher workflow, notifications, results, or browser-only behavior, verify the real browser flow unless explicitly scoped out or blocked by environment.

If source, tests, browser behavior, task docs, findings, traceability, or handoff state disagree, report the disagreement instead of normalizing it away.

## Design Gate (MANDATORY)

Before any UI or UX work, read [`DESIGN.md`](DESIGN.md) and [`documentation/architecture/ui-design-standards.md`](documentation/architecture/ui-design-standards.md) plus the matching rule-linked architecture doc for the surface being edited. For teacher workspace surfaces, read [`documentation/teacher-view/README.md`](documentation/teacher-view/README.md) and its relevant domain guide first. For student workspace surfaces, read [`documentation/student-view/README.md`](documentation/student-view/README.md) first alongside root [`DESIGN.md`](DESIGN.md).

## Implementation & Verification Procedure (MANDATORY — 5-Stage Zero-Backtrack Slice Protocol)

Every implementation slice (direct or delegated) MUST execute these 5 sequential stages cleanly before claiming completion:

1. **Stage 1 — Pre-Code Contract Lock:** Before editing, list every PRD requirement, numbered `Q#` user decision, and **every approved mockup PNG** (default, overlays, filters, secondary tabs, phone `375px`) for the slice; inspect each mockup PNG directly; consult `documentation/architecture/tavrixui.md` / `https://tavrixui.vercel.app/r/registry.json` (`@tavrixui`) for nontrivial UI; and grep **100% of callers** for any shared component or service being changed.
2. **Stage 2 — Invariant-First Implementation:**
   - *Auth & Data:* Enforce fail-closed positive allowlists (`ready && allowedIds.has(id)`) inside shared boundaries; clear cached rows on `PERMISSION_DENIED` (preserve cache + Retry only on transient errors); reconcile/close stale open previews on refresh; keep period-independent features independent of period filters; update 100% of callers atomically.
   - *Navigation, Time & State:* Use explicit `Asia/Ho_Chi_Minh` formatting/grouping on Vietnam-time views; use React state (never silent `useRef`) for post-hydration effects; force same-URL intent handoffs (`force: true`); preserve `returnContext`; never ship stub/nonfunctional controls (`PR-4`).
   - *Overlays & Shell:* Anchor desktop popovers to trigger `getBoundingClientRect()` with `max-height: calc(100dvh - ...)` scrollable body; filter CSS-hidden elements out of Tab/Shift+Tab traps; bind global `Escape` + focus restore; blur focus before applying `inert`; close parent overlays before opening sibling panels; enforce `>= 44px` touch targets.
3. **Stage 3 — Code & Adversarial Test Gate:** Add adversarial unit tests for slice invariants (auth/permission loss, locked siblings, timezone boundary, focus trap/Escape, repeat intent, short viewports), then run `npx tsc --noEmit` (0 errors in touched/imported files), the **full domain Vitest suite**, and `npm.cmd run build` (including bundle budget).
4. **Stage 4 — Live Browser Visual & Geometry Gate:** Start spare Vite via `node scripts/spare-dev.mjs dev --port <port>` (`http://localhost:<port>/login`, Dev Quick Login, never `127.0.0.1`), run a `.mjs` Playwright check (never inline PowerShell `node -e`) waiting past spinners and animations to verify **0px overflow**, **0px floating-box bounding-box collision**, and **0 page errors** across `1440×900`, `1366×768`, `1366×650`, `1024×768`, `768×1024`, `375×812`, `320×812` plus slice interactions, capture every slice state, open EVERY live PNG side-by-side against its exact mockup PNG to fix any craft/legacy-style leaks before handback, and stop Vite afterward.
5. **Stage 5 — Single-Pass Manager & Independent Audit Sign-Off:** Manager independently inspects every live PNG, verifies full build/test/collision proof, and runs one read-only traceability audit against the slice's `Q#` contract before marking taskboxes complete.

## Teacher Workspace Shell Boundary (MANDATORY)

All migrated teacher workspace pages mount inside `TeacherShellRoute` (`TeacherWorkspaceShell` + `TeacherWorkspaceHeader`), never direct legacy `<TeacherHeader>`. Shared header/shell chrome stays attached to the top page/shell edge with `ResizeObserver`-measured clearance; put page padding, max-width, and content spacing inside `main` or a content wrapper, never around `TeacherWorkspaceHeader` (or `TeacherHeader` on legacy/admin surfaces). See [`documentation/teacher-view/shell-navigation-search-and-notifications.md`](documentation/teacher-view/shell-navigation-search-and-notifications.md).

## User Action Announcements (MANDATORY)

Before adding or modifying user-facing create, save, update, publish, assign, enroll, restore, archive, remove, or delete announcements, read [`rules/announcements.md`](documentation/rules/announcements.md). These outcomes must use the shared announcement system: bottom-right rectangular notifications that slowly fade/disappear after a readable duration, with `role="status"` for success/info/warning and `role="alert"` for failures. Do not add one-off page banners, `alert()`, or silent success states for these workflows. This applies across tests, homework, Reading V2 masters/passages, students, courses/classes, books, and future material types.

## Authority Sync and Closure Gate (MANDATORY)

Read [Infrastructure Rule 19](documentation/rules/infrastructure.md#rule-19) for packet/taskbox/findings/traceability reconciliation, exact-path staging, remote-state proof, or formal milestone/packet closure (including its commit or handoff). Ordinary implementation, review, or correction triggers this rule only when it includes one of those operations.

## Dev Login Shortcuts (MANDATORY)

When testing authenticated teacher or student flows locally (`npm run dev`, `npm run preview:spare`, or `npm run dev:emulators`):
- Always open the login route at `/login` first. Do not substitute `/`, a role route, or a deep link as the login entry point.
- Prefer the built-in dev quick-login buttons on `/login` before asking for credentials.
- After a confirmed spare RTDB sync, restore spare Dev Quick Login accounts with `npm.cmd run spare:provision-dev-accounts`.
- First click the subtle settings icon in the bottom-right corner of `/login` to reveal the hidden dev quick-login buttons (`allowDevQuickLogin` enables them strictly on `http://localhost:<port>` in `spare` and `development` modes; they are never exposed on deployed `luyentap-pdf-qa-20261021.web.app` or production `kahut1.web.app`).
- Use the `Teacher` quick-login button for the teacher dev account (`teacher@test.com`).
- Use the `Student` quick-login button for the student dev account (`student@test.com`).
- Treat these buttons as the default path for browser verification unless the task explicitly requires manual credential entry or a different account.
- `npm run dev:emulators` auto-seeds `teacher@test.com` / `student@test.com` in local Firebase emulators (`scripts/local-firebase.mjs`). `npm run dev` and `npm run preview:spare` authenticate against the spare project (`luyentap-pdf-qa-20261021`), avoiding Google OAuth headless-browser blocks. Because `spare:sync-from-live --only auth` intentionally strips `passwordHash` and `salt` for all synced live accounts, if quick-login returns `auth/invalid-credential` after an Auth sync or fresh spare setup, re-provision/reset the spare-only `teacher@test.com` / `student@test.com` passwords and `/users/{uid}` profiles on `luyentap-pdf-qa-20261021` (never on `temp-a1437`) or use `npm run dev:emulators`.
- If the quick-login buttons fail for another reason, check app/runtime configuration first (for example Firebase API key referrer restrictions) before assuming the accounts are broken.

For local browser verification, use `http://localhost:5173/login` as the teacher-flow
role default and `http://localhost:5174/login` as the student-flow role default.

## Live Browser Testing URLs (MANDATORY)

When opening, probing, or reporting live browser QA URLs in this repo:
- Use `http://localhost:<port>`, never `http://127.0.0.1:<port>`.
- Use port `5173` as the role default for teacher flows.
- Use port `5174` as the role default for student flows.
- For concurrent worktrees, `npm run dev -- --port auto` or `npm run preview:spare -- --port auto` allocates the first free port from the whitelisted `5173–5182` pool on `http://localhost:<port>`.
- Keep browser sessions, dev-server commands, logs, and final reported URLs aligned with the active port.

## Google Cloud CLI First (MANDATORY)

When the task involves Google Cloud, Gemini, Vertex AI, Google AI Studio, Google developer APIs, API keys, service enablement, project/account mismatch, IAM, or MCP authentication:
- Prefer `gcloud` as the first diagnostic surface before web research, console clicking, or speculative fixes.
- Start by checking active auth and project context with `gcloud auth list` and `gcloud config get-value project`.
- For API-key problems, inspect restrictions and targets with `gcloud services api-keys list`, `describe`, and `get-key-string` before assuming the key value itself is bad.
- For service availability problems, inspect enablement with `gcloud services list --enabled` before changing code or rotating secrets.

### Universal Integration Safety Rules

When your action matches a trigger below, pause editing and read every
applicable linked instruction before continuing. Do NOT load unrelated files;
this pause is an instruction lookup, not a request for user confirmation.

| When you are... | READ this file |
|----------------|----------------|
| Creating or changing a feature/workflow, or replacing its backend, when shared notifications, announcements, reporting, or admin monitoring may apply | [`rules/shared-feature-integration.md`](documentation/rules/shared-feature-integration.md) |
| Writing `navigate()`, `<Link>`, redirect URLs, notification links, or adding/modifying routes in `App.jsx`, `PublicRoutes.tsx`, `AuthenticatedRoutes.tsx`, `studentRoutes.tsx`, `ROUTES`, or `routeSecurity.ts` | [`rules/navigation.md`](documentation/rules/navigation.md) + [`architecture/app-routing-architecture.md`](documentation/architecture/app-routing-architecture.md) |
| Writing `useEffect` with `setInterval`/`setTimeout` + state deps | [`rules/react-patterns.md`](documentation/rules/react-patterns.md) |
| Creating state initialized as `'pending'` or `'loading'` | [`rules/react-patterns.md`](documentation/rules/react-patterns.md) |
| Creating a new component for use in another page | [`rules/react-patterns.md`](documentation/rules/react-patterns.md) |
| Before `git pull`, `git fetch + merge`, or sync operations | [`rules/infrastructure.md`](documentation/rules/infrastructure.md) |
| Adding new RTDB node or Firestore collection | [`rules/infrastructure.md`](documentation/rules/infrastructure.md) |
| Adding or modifying Firebase RTDB rules, nested write restrictions, or protected descendants under an allowed ancestor path | [`rules/infrastructure.md`](documentation/rules/infrastructure.md) |
| Adding or modifying Reading V2 audit events, audit service, audit path, or audit rules | [`architecture/reading-v2-audit-trail.md`](documentation/architecture/reading-v2-audit-trail.md) |
| Changing Reading V2 runtime host integration with anti-cheat, trusted submit, AI feedback payloads, or admin monitoring | [`architecture/reading-v2-runtime-integrations.md`](documentation/architecture/reading-v2-runtime-integrations.md) |
| Changing IELTS Listening V2 Studio, Student Runtime, AI/Transcript Import, Master/Part library, Worker endpoints, or Listening V2 RTDB rules | [`architecture/listening-v2-architecture.md`](documentation/architecture/listening-v2-architecture.md) |
| Writing a service that writes to DB on data events | [`rules/infrastructure.md`](documentation/rules/infrastructure.md) |
| Building, testing, deploying, dry-running, or debugging Cloudflare Workers, Wrangler, workerd, R2 uploads, signed URLs, Worker bindings, `StudentAgendaObject` / `student_agenda`, or backup Workers | [`rules/infrastructure.md`](documentation/rules/infrastructure.md) |
| PRD says "replace ALL", "every", or "replaces existing" | [`rules/codebase-hygiene.md`](documentation/rules/codebase-hygiene.md) |
| Installing or importing any `@mantine/*` package — Mantine is **permanently retired and uninstalled**; do not add or use it | [`rules/codebase-hygiene.md`](documentation/rules/codebase-hygiene.md#rule-15--no-mantine) |
| Writing data to a path where existing code reads | [`rules/codebase-hygiene.md`](documentation/rules/codebase-hygiene.md) |
| Changing any teacher workspace surface or journey | [Teacher View](documentation/teacher-view/README.md) |
| Changing teacher shell, Teacher Lobby, or teacher result/history/detail pages | [`architecture/ui-design-standards.md`](documentation/architecture/ui-design-standards.md) |
| Changing `TeacherWorkspaceHeader`, `TeacherShellRoute`, `TeacherHeader` placement, or teacher page shell spacing | [`teacher-view/shell-navigation-search-and-notifications.md`](documentation/teacher-view/shell-navigation-search-and-notifications.md) |
| Creating a new page component or route | [`rules/observability.md`](documentation/rules/observability.md) |
| Adding or modifying user-facing actions (buttons, forms, workflows) | [`rules/observability.md`](documentation/rules/observability.md) |
| Adding or modifying create/save/update/publish/assign/enroll/restore/archive/remove/delete announcements | [`rules/announcements.md`](documentation/rules/announcements.md) |
| Reporting test, build, emulator, Worker, or verification failure as product behavior | [`rules/infrastructure.md`](documentation/rules/infrastructure.md) |
| Making deployed/current-state claims for Firebase, Hosting, Cloudflare Workers, Wrangler, R2, or remote data | [`rules/infrastructure.md`](documentation/rules/infrastructure.md) |
| Preparing or assessing a release, publishing, deploying, recovering, or verifying a live service | [`.agents/skills/release-safety/SKILL.md`](.agents/skills/release-safety/SKILL.md) |
| Reconciling main with deployed source, or selecting or integrating changes intended for production | [`documentation/system/integration-releases.md`](documentation/system/integration-releases.md) |
| Packet/taskbox/findings/traceability reconciliation, exact-path staging, remote-state proof, or formal milestone/packet closure (including its commit or handoff) | [Infrastructure Rule 19](documentation/rules/infrastructure.md#rule-19) |
| Renaming, moving, or deleting a feature/page | [`rules/observability.md`](documentation/rules/observability.md) |
| Writing `localStorage`, `sessionStorage`, or `IndexedDB` | [`rules/mobile-portability.md`](documentation/rules/mobile-portability.md) |
| Writing cross-cutting browser capability hooks (`online`, `screenSize`, `lifecycle`, `clipboard`, `documentTitle`) or touching `window.*`/`document.*`/`navigator.*` | [`rules/mobile-portability.md`](documentation/rules/mobile-portability.md) |
| Writing `dangerouslySetInnerHTML` | [`rules/mobile-portability.md`](documentation/rules/mobile-portability.md) |
| Writing `useNavigate()` from `react-router-dom` directly | [`rules/mobile-portability.md`](documentation/rules/mobile-portability.md) |
| Writing `window.innerWidth` or `window.matchMedia()` | [`rules/mobile-portability.md`](documentation/rules/mobile-portability.md) |
| Changing saved-result panels/modals, Academic Record/History result viewers, post-test/guest result pages, or writing result surfaces | [`rules/result-view-reuse.md`](documentation/rules/result-view-reuse.md) |
| Changing result ownership, teacher result visibility, `teacher_result_keys` indexes, or homework feedback release checks | [`rules/result-visibility-review-checklist.md`](documentation/rules/result-visibility-review-checklist.md) |
| Changing any student workspace surface, tokens, shell, agenda, or student journey | [`student-view/README.md`](documentation/student-view/README.md) |
| Changing student shell layout, routed shell composition, floating bar, mobile bottom dock/sheets, responsive headers, cards/lists, or overlays | [`rules/student-mobile-design.md`](documentation/rules/student-mobile-design.md) |
| Changing student mobile tabs/filters, overlays, touch targets, overflow, bottom dock, or sheet/popover behavior | [`rules/student-mobile-design.md`](documentation/rules/student-mobile-design.md) |
| Changing student shell pages, Home, Agenda, Academic Record, Library, All Books, Homework, Courses, Class Detail, Profile, Settings, Global Search, or any student tab/list/cache/allowlist data-loading path | [`rules/student-data-loading.md`](documentation/rules/student-data-loading.md) |

---

## Repo Skills

- Canonical LuyenTap release architecture plan: [`documentation/architecture/luyentap-release-architecture-plan.md`](documentation/architecture/luyentap-release-architecture-plan.md). Read it before release-architecture implementation, qualification, or handoff work; verify live state via direct provider readbacks and keep deployment evidence in PR/workflow outputs rather than appending dated logs to the active plan.
- Observability/page-action work: load `.agent/skills/observability-tracking/SKILL.md` so feature registry and tracking stay synchronized.
- Local development and testing use native Node and the active checkout's own lockfile and dependencies. See [native development](documentation/system/native-development.md) for commands.
- With the DevSpace plugin, open the canonical checkout using `mode="checkout"` and reuse the returned `workspaceId`. Use `mode="worktree"` only when the user explicitly needs parallel isolation.

---
