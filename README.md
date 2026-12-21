# LuyenTap — Learning & Assessment Platform

> **Deployed App:** `https://hocthem.net` (Firebase `temp-a1437`; legacy `https://kahut1.web.app` 301-redirects; active lifecycle posture in [`AGENTS.md`](AGENTS.md)). Local development and QA default to the isolated Spare project **`luyentap-pdf-qa-20261021`**.
> - **Agent Instructions:** [`AGENTS.md`](AGENTS.md)
> - **Design & Copy Standards:** [`DESIGN.md`](DESIGN.md) · **Product Language:** [`GLOSSARY.md`](GLOSSARY.md)
> - **Documentation Index:** [`documentation/README.md`](documentation/README.md)

LuyenTap is a React 19 + Vite 7 + TypeScript 5.9 + Firebase + Cloudflare Workers academic workspace for teachers, students, and admins covering IELTS (Reading V2, Listening V2, Writing), THCS/THPT assessments, interactive Books, homework, scheduling, and academic progress tracking.

## Quick Start (Native Windows x64)

```powershell
npm.cmd ci
npm.cmd run tooling:doctor
npm.cmd run dev                   # Teacher default: http://localhost:5173/login
npm.cmd run dev -- --port 5174    # Student default: http://localhost:5174/login
npm.cmd run dev:emulators         # Fully local Firebase emulators
```

Open `http://localhost:<port>/login` (never `127.0.0.1`), click the bottom-right settings icon for localhost-only **Teacher** (`teacher@test.com`) and **Student** (`student@test.com`) quick login. Restore passwords after a Spare Auth sync with `npm.cmd run spare:provision-dev-accounts`.

## Core Commands

| Intent | Command |
|---|---|
| Typecheck | `npm.cmd run typecheck` |
| Lint & policy AST rules | `npm.cmd run lint` (`luyentap/*` security/runtime-trap AST rules + `check:teacher-legacy`) |
| Doc hygiene & links | `npm.cmd run check:doc-hygiene` |
| Production build + budget | `npm.cmd run build` |
| Unit & script tests | `npm.cmd test` · `npm.cmd run test:scripts:node` · `npm.cmd run test:r2` |
| Spare build & readback | `npm.cmd run build:spare` · `npm.cmd run preview:spare -- --port auto` |
| Release preflight / deploy | `npm.cmd run release:check` · `npm.cmd run deploy:worker -- --list` · `npm.cmd run deploy:rules` |

## Hard Boundaries

- **Styling:** Vanilla CSS and scoped tokens under `src/styles/`. `@mantine/*` is permanently retired and banned (`repo-policy-guardrails.test.mjs`).
- **Releases:** Production Hosting publishes exclusively from protected `main` via `.github/workflows/release-promotion-phase3.yml`. See [`documentation/ops/release-and-environments.md`](documentation/ops/release-and-environments.md) and [`.agents/skills/release-safety/SKILL.md`](.agents/skills/release-safety/SKILL.md).
- **Domain traps & deletion boundaries:** See [`documentation/rules/traps-and-invariants.md`](documentation/rules/traps-and-invariants.md).

## License

Private project. All rights reserved.
