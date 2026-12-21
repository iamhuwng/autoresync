# LuyenTap Documentation Index

Code, TypeScript types, ESLint rules (`scripts/eslint-plugin-luyentap.mjs`), and tests own feature behavior and mechanical guardrails. Git history is the archive; GitHub Issues track plans and follow-ups.

Only irreducible non-lintable design taste, domain traps, ADRs, and external ops boundaries live in Markdown:

| Document | Purpose |
|---|---|
| [`AGENTS.md`](../AGENTS.md) | Single canonical agent instruction router and Project Lifecycle Posture switch |
| [`DESIGN.md`](../DESIGN.md) | Visual tokens, workspace taste, copy, and overlay standards |
| [`GLOSSARY.md`](../GLOSSARY.md) | Canonical product language (notifications, student workspace, retirement/review) |
| [`documentation/rules/traps-and-invariants.md`](rules/traps-and-invariants.md) | Non-lintable domain traps & retired-feature deletion boundaries |
| [`documentation/ops/release-and-environments.md`](ops/release-and-environments.md) | External Firebase/Cloudflare boundaries, Spare QA, quotas, DO rollback floor, and remote-state proof |
| [`documentation/ops/observability-and-privacy.md`](ops/observability-and-privacy.md) | Telemetry data classes, redaction, vendor retention, runtime kill switch, `AdminReportsPage` semantics, and Decree 13 sign-off gate |
| [`documentation/ops/admin-operations.md`](ops/admin-operations.md) | Admin console privilege boundaries, governance postures, Tier-1/Tier-2 danger confirmations, `/audit_logs` contract, and backup/AI controls |
| [`.agents/skills/release-safety/SKILL.md`](../.agents/skills/release-safety/SKILL.md) | Executable Hosting, Worker, Rules, and Spare release/rollback commands |
| [`.agents/skills/imamanager/SKILL.md`](../.agents/skills/imamanager/SKILL.md) | Multi-slice implementation orchestration & independent review skill |

## Architecture Decision Records (`docs/adr/`)

ADRs record architectural decisions. [`AGENTS.md`](../AGENTS.md) controls active lifecycle and proportionality; an ADR cannot make optional rollout ceremony mandatory.

| ADR | Decision |
|---|---|
| [`0001-homework-first-assessment-integrity-v2.md`](../docs/adr/0001-homework-first-assessment-integrity-v2.md) | Homework-first two-mode (`Open`/`Monitored` + reserved `Exam`) Assessment Integrity v2 replacing PRD-0036 while keeping Live Sessions & Books parked |
| [`0002-server-side-homework-grading-and-submission-authority.md`](../docs/adr/0002-server-side-homework-grading-and-submission-authority.md) | Server-side THCS grading, Worker-owned Homework submission authority, batched append-only integrity ledger, and safe rule-lockout sequencing |
