# LuyenTap — Learning & Assessment Platform

> **Start here:** Production runs at **https://kahut1.web.app** (Firebase `temp-a1437`). Local development and QA default to the isolated Spare project **`luyentap-pdf-qa-20261021`**.
> - **Agent & Coding Rules:** [`AGENTS.md`](./AGENTS.md) (single canonical instruction authority)
> - **Design System Authority:** [`DESIGN.md`](./DESIGN.md)
> - **Documentation Hub:** [`documentation/README.md`](./documentation/README.md)

LuyenTap is a React 19 + Firebase + Cloudflare Workers academic workspace for teachers, students, and admins covering IELTS (Reading V2, Listening V2, Writing), THCS/THPT assessments, interactive Books, homework, scheduling, and academic progress tracking.

---

## Product Surfaces

| Surface | What it covers | Living Hub / Authority |
|---|---|---|
| **Teacher Workspace** | Persistent `TeacherShellRoute`, Warm-Matte UI Kit & `NativeDialog`, Home, Schedule (`luyentap-teacher-schedule` Worker), Global Search, Materials, Homework, Courses, Classes, Students (`teacher_student_done`), Grading Queue, Student History & Full Report, Notifications, Profile & Settings | [`documentation/teacher-view/README.md`](./documentation/teacher-view/README.md) |
| **Student Workspace** | Warm Ambient Editorial Minimalism, Home Attention Pyramid, Personal Agenda (`StudentAgendaObject` + read-only teacher schedule events), Homework, Library & All Books, Academic Record & `ResultSlidePanel`, Courses & Classes, Profile & Settings (Zalo) | [`documentation/student-view/README.md`](./documentation/student-view/README.md) |
| **Assessment & Books** | IELTS Reading V2 (Master-as-Collection, Passage Library, Studio, trusted Worker submit), IELTS Listening V2 (Master/Part Studio & R2 audio), IELTS Writing (TipTap + rubric grading), THCS/THPT Tests, Book Activity Runtime | [`documentation/architecture/ielts-reading-v2-listening-unification.md`](./documentation/architecture/ielts-reading-v2-listening-unification.md) · [`listening-v2-architecture.md`](./documentation/architecture/listening-v2-architecture.md) · [`book-activity-runtime-and-assembly.md`](./documentation/architecture/book-activity-runtime-and-assembly.md) |
| **AI Gateway ("One Port")** | App-wide target consolidating Gemini, Groq, and Cloudflare Workers AI behind named server tasks (`thcs-gemma` Worker) | [`documentation/architecture/ai-gateway-one-port-plan.md`](./documentation/architecture/ai-gateway-one-port-plan.md) |
| **Admin & Operations** | RBAC user management, session oversight, RTDB backup/restore (`r2-backup-worker` + restore guard), Cloudflare Workers fleet | [`documentation/rules/infrastructure.md`](./documentation/rules/infrastructure.md) · [`documentation/architecture/firebase-hosting-worker-endpoint-policy.md`](./documentation/architecture/firebase-hosting-worker-endpoint-policy.md) |

---

## Quick Start (Native Windows x64)

Full setup, environment variables, and troubleshooting live in [`documentation/system/native-development.md`](./documentation/system/native-development.md).

```powershell
# 1. Install dependencies from the checked-in lockfile
npm.cmd ci

# 2. Verify local Node, Firebase, and Wrangler tooling
npm.cmd run tooling:doctor

# 3. Start local Vite against Spare Firebase + upload Worker
#    Teacher default: http://localhost:5173/login
#    Student default: http://localhost:5174/login (pass -- --port 5174 or -- --port auto)
npm.cmd run dev

# Optional: run fully local Firebase emulators + local Workers
npm.cmd run dev:emulators
```

**Local Dev Login:** Always open `http://localhost:<port>/login` (never `127.0.0.1`), click the bottom-right settings icon to reveal the localhost-only **Teacher** (`teacher@test.com`) and **Student** (`student@test.com`) Dev Quick Login buttons. If a Spare Auth sync resets passwords, restore them with `npm.cmd run spare:provision-dev-accounts`.

---

## Core Commands

| Intent | Command | Notes |
|---|---|---|
| **Local dev (Spare)** | `npm.cmd run dev` | Uses Spare Firebase (`luyentap-pdf-qa-20261021`); `-- --port auto` picks a free port in `5173–5182` |
| **Local dev (Emulators)** | `npm.cmd run dev:emulators` | Disposable local data (`npm.cmd run firebase:bootstrap-local` to initialize) |
| **Spare build & preview** | `npm.cmd run build:spare` / `npm.cmd run preview:spare` | Qualify built output against Spare services |
| **Lint & guardrails** | `npm.cmd run lint` | Runs ESLint + `lint:mantine` (Rule 15) + `check:teacher-legacy` |
| **Production build** | `npm.cmd run build` | Direct Vite build + bundle-budget check (`scripts/check-bundle-budget.mjs`) |
| **Unit & script tests** | `npm.cmd test` / `npm.cmd run test:scripts` / `npm.cmd run test:r2` | Or `npm.cmd run test:all` (sequential, memory-safe) |
| **Release preflight** | `npm.cmd run release:check` | Read-only release assessment against explicit reviewed base |
| **Deploy Worker** | `npm.cmd run deploy:worker -- <service>` | Run with `--list` to view registered production & spare Workers |
| **Deploy Firebase rules** | `npm.cmd run deploy:rules` | Guarded RTDB/Firestore rules & index deployment |

---

## Tech Stack & Hard Boundaries

| Layer | Technology / Policy |
|---|---|
| **Frontend** | React 19, Vite 7, TypeScript 5.9, React Router 7, Zustand 5, Zod 4 |
| **Styling** | Vanilla CSS & scoped design tokens (`src/styles/`). **No new `@mantine/*` imports** (Rule 15 ban enforced via `npm.cmd run lint:mantine`; remaining legacy Mantine files are being retired) and **No Tailwind**. |
| **Backend & Data** | Firebase Auth, Realtime Database, Hosting; Cloudflare R2 & Workers (`r2-upload-signer`, `r2-backup-worker`, `luyentap-book-pdf-prod`, `luyentap-student-agenda`, `luyentap-teacher-schedule`, `luyentap-external-notifications`, `luyentap-notification-command`, `thcs-gemma`) |
| **Rich Media & Docs** | TipTap, dnd-kit, Recharts, `pdfjs-dist`, `pdf-lib`, `jspdf`, `mammoth`, `perfect-freehand`, Tabler Icons |
| **Testing** | Vitest, React Testing Library, Playwright, Firebase Rules Emulator |

### Release Safety Boundary

> **Do not deploy directly to production from a feature branch.**
> - Production Hosting (`https://kahut1.web.app`) publishes exclusively through the protected `main` workflow (`.github/workflows/release-promotion-phase3.yml`).
> - Workers and Firebase rules/indexes use their guarded scripts (`deploy:worker`, `deploy:rules`) with explicit verification and rollback evidence.
> - Read [`documentation/architecture/luyentap-release-architecture-plan.md`](./documentation/architecture/luyentap-release-architecture-plan.md) and [`documentation/system/release-safety.md`](./documentation/system/release-safety.md) before any release work.

---

## Architecture & Documentation Map

| Need | Go to |
|---|---|
| Agent instructions & safety triggers | [`AGENTS.md`](./AGENTS.md) |
| App-level design system & conflict hierarchy | [`DESIGN.md`](./DESIGN.md) |
| Intent-based documentation hub | [`documentation/README.md`](./documentation/README.md) |
| Teacher Workspace hub (shell, archetypes, surfaces, guardrails) | [`documentation/teacher-view/README.md`](./documentation/teacher-view/README.md) |
| Student Workspace hub (tokens, shell, journeys, data/security) | [`documentation/student-view/README.md`](./documentation/student-view/README.md) |
| Central app routing (`ROUTES`, `routeSecurity.ts`, lazy splits) | [`documentation/architecture/app-routing-architecture.md`](./documentation/architecture/app-routing-architecture.md) |
| Release architecture & Hosting/Worker/Rules publication | [`documentation/architecture/luyentap-release-architecture-plan.md`](./documentation/architecture/luyentap-release-architecture-plan.md) |
| Release safety & integration procedures | [`documentation/system/release-safety.md`](./documentation/system/release-safety.md) · [`documentation/system/integration-releases.md`](./documentation/system/integration-releases.md) |
| Native Windows x64 dev & Spare QA | [`documentation/system/native-development.md`](./documentation/system/native-development.md) |
| Dated release proofs & provider readbacks | [`documentation/release-audits/`](./documentation/release-audits/) |
| Historical archive (read-only, never active instructions) | [`documentation/legacy-reference/RETIREMENT.md`](./documentation/legacy-reference/RETIREMENT.md) |

---

## License

Private project. All rights reserved.
