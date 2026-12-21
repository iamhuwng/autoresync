# Admin Operations & Governance Boundaries

Non-lintable safety boundaries for `/admin/*` (`AdminShellRoute`). Inherits [`AGENTS.md`](../../AGENTS.md): keep privilege, self-lockout, `ADMIN_UID`, danger-confirmation, and zero-PII `/audit_logs` rules strict in every posture; do not build unrequested archive, export, or legacy-migration UIs for posture-disposable data or retired features. Route/capability bindings live in `src/config/adminCapabilityRegistry.ts` (enforced by `repo-policy-guardrails.test.mjs`); visual tokens live in [`DESIGN.md`](../../DESIGN.md); telemetry semantics live in [`observability-and-privacy.md`](observability-and-privacy.md).

## 1. Privilege & Bootstrap Boundaries

- **CLI-only initial bootstrap:** Never grant `super_admin` via `VITE_*` browser env vars; initial provisioning is out-of-band Firebase admin only.
- **Self-account lockout:** A signed-in `super_admin` must stay blocked from changing their own role, blocking themselves, or scheduling their own deletion (`AdminPeopleWorkspace`, `AdminPersonInspector`).
- **Owner-only Backup Worker (`ADMIN_UID`):** `r2-backup-worker` checks `ADMIN_UID` (stricter than `super_admin`). Non-owner `super_admin` accounts receive HTTP `403` and must see the explicit `ADMIN_UID` owner-mismatch alert in `AdminBackupPage.tsx`.
- **Retired capabilities:** Never add creation, launch, reactivation, or unrequested archival controls for retired families (see [`traps-and-invariants.md`](../rules/traps-and-invariants.md)).

## 2. Confirmations (`AdminDangerConfirmDialog`) & Audit Logging

- **Confirmations:** Use `AdminDangerConfirmDialog` (built on `NativeDialog`, backdrop click locked, **Cancel** autofocused, fixed-height busy slot so buttons never shift under the pointer).
  - **Tier 1 (`standard`):** Reversible/scoped mutations (roles, block/unblock, invites, AI toggle, non-off telemetry mode) with structured `impactItems` + honest `safetyNotice`.
  - **Tier 2 (`high-impact` + monospace `confirmationPhrase`):** `SCHEDULE DELETE <target>` (`AdminPeopleWorkspace`/`AdminPersonInspector`), `DELETE <target>` (`AdminDeletionsTab` — `safetyNotice` must honestly state RTDB nodes only, NOT Firebase Auth, Firestore, or R2/B2 media), `DELETE <name>` (`AdminAcademicsWorkspace`), `DELETE <rawId>` (`AdminMaterialsWorkspace`), `DISABLE REPORTING` (`AdminReportsPage`), `RESTORE <backupId>` (`AdminBackupPage`, only after Restore Preview), `RECONCILE KEYS` (`AiGatewayControlsPanel`), `MIGRATE LEGACY OWNERSHIP` (`AdminSettingsPage`).
- **Mandatory `/audit_logs`:** Every state-changing Admin mutation must call `logAuditEvent(..., authContext)`. Strictly **zero-PII** (opaque UIDs/IDs only; `database.rules.json` rejects nested PII keys).
- **Operator traps:**
  - `AdminBackupPage`: always run Restore Preview before restore; relies on `withRestoreGuard`.
  - `AiGatewayControlsPanel`: guard stale async reads against newer writes (`writeGeneration` ref); never expose provider keys in `VITE_*` or browser storage.
  - `AdminShellContext.setBadges`: return unchanged state reference (`changed ? next : current`) to prevent child `useEffect` render loops.
