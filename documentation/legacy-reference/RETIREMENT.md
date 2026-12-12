# Historical Reference & Archive (`documentation/legacy-reference/`)

> **NOT ACTIVE INSTRUCTIONS:** Every file under `documentation/legacy-reference/` is a historical record, retired specification, exploration artifact, backup, or past session log. Do **not** treat anything in this directory as current product architecture, active coding rules, or proof of live runtime behavior.
>
> For current authority, start at [`AGENTS.md`](../../AGENTS.md), [`DESIGN.md`](../../DESIGN.md), [`documentation/README.md`](../README.md), and [`documentation/student-view/README.md`](../student-view/README.md).

---

## Archive Organization

| Subfolder | Contents |
|---|---|
| `conversation-logs/` | Historical 2025–2026 agent session conversation logs (`conversation_*_log.md`) relocated from top-level `documentation/` |
| `retired-student-docs/` | Pre-PRD-0064 student shell architecture docs (retired fixed 3-column shell, right rail, Stitch dashboard feed, PRD-0044 mobile drawer shell, legacy shell data-loading doc) |
| `prd0064-design-exploration/` | Pre-implementation PRD 0064 grilling/discovery logs, per-page design handoffs, `student-mobile-round40` baseline captures, temporary `*-qa.cjs` mockup scripts, and unembedded exploration screenshots *(canonical Design Lab remains at `documentation/mockups/student-design-lab.html`)* |
| `retired-sops/` | Obsolete 2025–early-2026 SOPs, Mantine testing guides, and retired Quiz / Reading V1 / Google Drive session logs |
| `retired-system-docs/` | Superseded point-in-time system assessments, Feb 2026 schema drafts, and closed Oct 2026 baseline/reconstruction snapshots |
| `loose-historical-docs/` | One-off historical audits, research notes, knowledge extracts, retired checklists, and superseded non-student mockups |
| `samples-historical/` | Non-CI-referenced historical sample files and scratch `.txt`/`.docx` prompt drafts *(CI/test-referenced IELTS sample files remain in `documentation/samples/`)* |
| `archive/` | Retired WebMCP backup snapshot (`webmcp-final-backup-2026-03-14`, ignored by `eslint.config.js`) |
| `backups/` | Retired `.bak` and old grading backup files (`BatchGradingPanel.tsx.bak`, `THCSHomeworkLayout.tsx.bak`, `backup_old_grading/`, ignored by `eslint.config.js`) |
| `migration/`, `architecture/`, `design/`, `guides/`, `prd/`, `reference/`, `retrospectives/`, `sop/`, `specs/`, `system/`, `troubleshooting/`, `extractions/`, `patterns/` | Historical reference docs migrated from the retired Knowns store (PR #380) and deduplicated historical migration records |
