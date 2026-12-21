# Admin Operations & Governance Boundaries

Operational safety contract for the LuyenTap Admin console (`AdminShellRoute`, `/admin/*`). Inherits [`AGENTS.md`](../../AGENTS.md): keep privilege, self-lockout, `ADMIN_UID`, danger-confirmation, and zero-PII `/audit_logs` boundaries strict in every posture, and do not build unrequested archive, export, or legacy-migration UIs for posture-disposable data or retired features. Structural bindings live in `src/config/adminCapabilityRegistry.ts` (enforced by `repo-policy-guardrails.test.mjs`); tokens live in [`DESIGN.md`](../../DESIGN.md); telemetry semantics live in [`observability-and-privacy.md`](observability-and-privacy.md).

## 1. Access, Bootstrap & Privilege Boundaries

- **Explicit `super_admin`-only routes:** Every Admin canonical route and alias must be explicitly declared in `ROUTES`, `ROUTE_SECURITY_CONFIG` (`allowedRoles: ['super_admin']`), `FEATURE_REGISTRY`, and `ADMIN_NAV_GROUPS`. Never introduce `/admin/*` wildcard policies.
- **CLI-only initial bootstrap:** Browser environment variables cannot grant `super_admin` privileges. Initial `super_admin` provisioning happens exclusively out-of-band via trusted Firebase administration.
- **Self-account protection:** In `AdminPeopleWorkspace` and `AdminPersonInspector`, a signed-in `super_admin` must remain blocked from changing their own role, blocking themselves, or scheduling their own deletion.
- **Owner-only Backup Worker boundary (`ADMIN_UID`):** `r2-backup-worker` enforces an `ADMIN_UID` owner match stricter than the `super_admin` role. Other `super_admin` accounts receive HTTP `403` on backup/restore calls and must see the explicit `ADMIN_UID` owner-mismatch alert in `AdminBackupPage.tsx` rather than a generic failure.

## 2. Feature Governance Posture Contract (`adminCapabilityRegistry.ts`)

Every `FeatureId` must declare an explicit posture and accurate `backupCovered` flag in `ADMIN_DOMAIN_CAPABILITY_REGISTRY`:

| Posture | When to assign | Admin surface rule |
|---|---|---|
| `managed` | Feature requires central super-admin CRUD, moderation, or lifecycle control | Must bind to a concrete workspace (`overview`, `people`, `academics`, `materials`, `sessions`, `backup`, `settings`) |
| `monitored` | Feature is owned elsewhere or automated, but operators need read-only health/visibility diagnostics | Surface diagnostics in `health` or `academics`; avoid duplicating domain authoring UIs |
| `teacher-owned` / `student-owned` | Day-to-day workflows belong strictly to Teacher or Student shells | Do not build parallel authoring, grading, or student runtime forms in Admin |
| `cli-only` | High-risk infrastructure or bootstrap actions intentionally kept out of browser UI | Keep in reviewed CLI scripts/workflows (rules deploys, Worker deploys, initial `super_admin` bootstrap) |
| `retired` | Permanently retired product family (Quiz, dedicated Live Sessions, Reading V1, Google Drive, Legacy Listening Text) | Never add creation, launch, reactivation, or unrequested archival controls (see [`traps-and-invariants.md`](../rules/traps-and-invariants.md)) |

## 3. Two-Tier Confirmation Contract (`AdminDangerConfirmDialog`)

All state-changing Admin confirmations must use `AdminDangerConfirmDialog` (built on `NativeDialog`, backdrop click locked, **Cancel** autofocused, fixed-height busy slot so buttons never shift under the pointer). Never use browser `alert()`/`confirm()`/`prompt()` (blocked by `check:teacher-legacy`).

- **Tier 1 (`tier="standard"`):** Reversible or narrowly scoped privilege actions (role changes, block/unblock, revoke invitation, approve/reject request, disable an AI model switch, non-off telemetry mode switches). Always show structured `impactItems` and an honest `safetyNotice` when side effects cross boundaries.
- **Tier 2 (`tier="high-impact"` + exact monospace `confirmationPhrase`):** Required for irreversible, wide-blast-radius, or destructive operations:
  - **Schedule user deletion:** `SCHEDULE DELETE <target>` (`AdminPeopleWorkspace` / `AdminPersonInspector`).
  - **RTDB hard delete (`AdminDeletionsTab`):** `DELETE <target>` — `safetyNotice` must honestly state that execution purges RTDB nodes only (`users`, `notifications`, etc.) and does **not** delete Firebase Auth accounts, Firestore homework/submissions, or R2/B2 media.
  - **Permanent entity deletion:** `DELETE <name>` (`AdminAcademicsWorkspace`), `DELETE <rawId>` (`AdminMaterialsWorkspace`).
  - **Disable telemetry kill switch (`AdminReportsPage`):** `DISABLE REPORTING` (sets `/reports/config/mode` to `'off'`).
  - **Backup restore (`AdminBackupPage`):** `RESTORE <backupId>` (only after inspecting Restore Preview counts, GDPR exclusions, and Firestore merge availability).
  - **AI Gateway & migrations (`AiGatewayControlsPanel` / `AdminSettingsPage`):** `RECONCILE KEYS` (`POST /ai/keys/reconcile` on `thcs-gemma`) and `MIGRATE LEGACY OWNERSHIP`.

## 4. Mandatory Audit Logging (`/audit_logs`)

- Every state-changing Admin mutation (access/role changes, deletions, moderation, session closure/deletion, telemetry mode toggles, backup/restore runs, AI model switches, key reconciliation, config migrations) must invoke `logAuditEvent(..., authContext)` (`src/services/auditService.ts`).
- `/audit_logs` is append-only (365-day retention) and **strictly zero-PII**: never write emails, display names, phone numbers, tokens, or raw content into `details` (`database.rules.json` rejects nested PII keys; store opaque UIDs, target IDs, and bounded metadata only).

## 5. Operator Controls: Backups, AI Gateway & Workspace Patterns

- **Backup & Restore (`AdminBackupPage`):** Always run Restore Preview before executing a restore; Worker restore execution relies on client-side `withRestoreGuard` protection and preserves selective pre-restore `/reports` snapshots (see [`traps-and-invariants.md`](../rules/traps-and-invariants.md) and [`observability-and-privacy.md`](observability-and-privacy.md)).
- **AI Gateway (`AiGatewayControlsPanel`):** Model kill switches and key reconciliation (`POST /ai/keys/reconcile`) run against `thcs-gemma` and must guard against stale async reads overwriting newer writes (`writeGeneration` ref) and never expose provider API keys in `VITE_*` variables or browser storage.
- **Workspace interaction & shell state:** Use `AdminContextualInspector` (`<dialog>` slide-over, deep-linkable via `?inspect=<id>`) for record inspection, inline row quick actions + viewport-aware `AdminRowActionMenu` for single-row actions, and `TeacherBulkDock` for multi-select batches. Keep `AdminShellContext.setBadges` referentially stable when values are unchanged (`changed ? next : current`) to prevent render-loop freezes.
