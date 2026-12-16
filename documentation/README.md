# LuyenTap Documentation Index

Code, TypeScript types, ESLint rules (`scripts/eslint-plugin-luyentap.mjs`), and tests own feature behavior and mechanical guardrails. Git history is the archive; GitHub Issues track plans and follow-ups.

Only irreducible non-lintable design taste, domain traps, ADRs, and external ops boundaries live in Markdown:

| Document | Purpose |
|---|---|
| [`AGENTS.md`](../AGENTS.md) | Single canonical agent instruction router |
| [`DESIGN.md`](../DESIGN.md) | Visual tokens, workspace taste, copy, and overlay standards |
| [`GLOSSARY.md`](../GLOSSARY.md) | Canonical product language (notifications, student workspace, retirement/review) |
| [`documentation/rules/traps-and-invariants.md`](rules/traps-and-invariants.md) | Non-lintable domain traps & retired-material purge boundary |
| [`documentation/ops/release-and-environments.md`](ops/release-and-environments.md) | External Firebase/Cloudflare boundaries, Spare QA, quotas, DO rollback floor, and remote-state proof |
| [`documentation/ops/observability-and-privacy.md`](ops/observability-and-privacy.md) | Telemetry data classes, redaction, vendor retention, runtime kill switch, `AdminReportsPage` semantics, and Decree 13 sign-off gate |
| [`documentation/ops/admin-operations.md`](ops/admin-operations.md) | Admin console privilege boundaries, governance postures, Tier-1/Tier-2 danger confirmations, `/audit_logs` contract, and backup/AI controls |
| [`.agents/skills/release-safety/SKILL.md`](../.agents/skills/release-safety/SKILL.md) | Executable Hosting, Worker, Rules, and Spare release/rollback commands |
| [`.agents/skills/imamanager/SKILL.md`](../.agents/skills/imamanager/SKILL.md) | Multi-slice implementation orchestration & independent review skill |
