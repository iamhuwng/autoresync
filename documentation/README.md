# LuyenTap Documentation Hub

Canonical repository-native documentation hub for **LuyenTap**.

> **Key Anchors:**
> - **Production:** `https://kahut1.web.app` (`temp-a1437`) · **Spare / QA:** `luyentap-pdf-qa-20261021`
> - **Single Agent Instruction Authority:** [`AGENTS.md`](../AGENTS.md)
> - **App-Level Design Authority:** [`DESIGN.md`](../DESIGN.md)
> - **Repository Entrypoint:** [`README.md`](../README.md)

Keep current contracts, policies, ownership rules, and system boundaries in their owning architecture or rules document.

---

## Start Here by Role / Task

| What you are trying to do | Start here |
|---|---|
| **Run locally on Windows x64 / fix tooling** | [Native Development](./system/native-development.md) · [Local Tooling Layout](./system/local-tooling-layout.md) |
| **Build or modify Teacher Workspace** | [Teacher View Hub](./teacher-view/README.md) · [Teacher Overhaul Playbook](./design/teacher-overhaul-playbook.md) |
| **Build or modify Student Workspace** | [Student View Hub](./student-view/README.md) · [Student Mobile Design Rule](./rules/student-mobile-design.md) · [Student Data Loading Rule](./rules/student-data-loading.md) |
| **Work on Reading V2, Listening V2, or Books** | [Reading V2 & Listening Unification](./architecture/ielts-reading-v2-listening-unification.md) · [Reading V2 Runtime Integrations](./architecture/reading-v2-runtime-integrations.md) · [Listening V2 Architecture](./architecture/listening-v2-architecture.md) · [Book Activity Runtime & Assembly](./architecture/book-activity-runtime-and-assembly.md) |
| **Work on AI extraction, grading, or gateway** | [AI Gateway Hub ("One Port")](./architecture/ai-gateway-one-port-plan.md) · [AI Gateway Implementation Notes](./architecture/ai-gateway-app-wide-implementation-notes.md) |
| **Work on IELTS Writing** | [IELTS Writing Hub](./architecture/ielts-writing/README.md) |
| **Work on Saved Results or Result Visibility** | [Result View Hub](./architecture/result-view/README.md) · [Result View Reuse Rule](./rules/result-view-reuse.md) · [Result Visibility Review Checklist](./rules/result-visibility-review-checklist.md) · [Result Surface Map](./architecture/result-view/surface-map.md) · [Result Visibility Policy](./architecture/result-view/visibility-policy.md) |
| **Work on Cloudflare Workers, R2, or RTDB Rules** | [Infrastructure Rules](./rules/infrastructure.md) · [Hosting & Worker Endpoint Policy](./architecture/firebase-hosting-worker-endpoint-policy.md) · [Upload & Storage Authority](./architecture/upload-storage-authority.md) · [File Upload Patterns & R2 SOP](./SOP/file-upload-patterns-r2-storage.md) |
| **Qualify on Spare or Ship to Production** | [LuyenTap Release Architecture Plan](./architecture/luyentap-release-architecture-plan.md) · [Release Safety](./system/release-safety.md) · [Integration Releases](./system/integration-releases.md) · [Qualification Foundation Runbook](./system/qualification-foundation-runbook.md) |
| **Inspect Repo Systemization & Audit Ledger** | [Track B Systemization Ledger](./audits/repo-systemization-ledger.md) · [2026-12-15 Teacher Overhaul and AI Gateway Production Audit](./release-audits/2026-12-15-teacher-overhaul-and-ai-gateway-production-rollout.md) · [Release Audits (`release-audits/`)](./release-audits/) |

---

## 1. Design & Workspace References

- **App-Level Design Authority:** [`DESIGN.md`](../DESIGN.md) · [Unified Design System](./design/luyentap-unified-design-system.md) · [UI Design Standards](./architecture/ui-design-standards.md) · [TavrixUI Reference](./architecture/tavrixui.md)
- **Teacher Workspace:**
  - [Teacher View Hub](./teacher-view/README.md) · [Teacher Overhaul Playbook](./design/teacher-overhaul-playbook.md) · [Teacher Lobby Authoring & Navigation](./architecture/teacher-lobby-authoring-and-navigation.md)
- **Student Workspace:**
  - [Design System & Tokens](./student-view/design-system-and-tokens.md) · [Shell, Navigation & Overlays](./student-view/shell-navigation-and-overlays.md) · [Pages & Journeys](./student-view/pages-and-journeys.md) · [Data Loading, Caching & Security](./student-view/data-loading-caching-and-security.md)

---

## Repository skills

Keep both skill roots in place for Codex, Gemini/Antigravity and Claude. Agent loaders and direct instructions depend on these paths.

- `.agents/skills/` contains [imamanager](../.agents/skills/imamanager/SKILL.md) and [release-safety](../.agents/skills/release-safety/SKILL.md).
- `.agent/skills/` contains [observability-tracking](../.agent/skills/observability-tracking/SKILL.md). `AGENTS.md` points here for page and action tracking.

## 2. Active Integration Safety Rules (`documentation/rules/`)

Triggered automatically from the table in [`AGENTS.md`](../AGENTS.md). Read the matching rule file before editing code in its domain.

| Domain | Rule Files |
|---|---|
| **Navigation & Routing** | [Navigation](./rules/navigation.md) |
| **UI, Hygiene & Portability** | [Codebase Hygiene (No-Mantine Rule 15)](./rules/codebase-hygiene.md) · [React Patterns](./rules/react-patterns.md) · [Mobile Portability](./rules/mobile-portability.md) |
| **Student Workspace** | [Student Mobile Design](./rules/student-mobile-design.md) · [Student Data Loading](./rules/student-data-loading.md) |
| **Shared UX & Telemetry** | [Announcements](./rules/announcements.md) · [Observability](./rules/observability.md) · [Shared Feature Integration](./rules/shared-feature-integration.md) |
| **Saved Results & Visibility** | [Result View Reuse](./rules/result-view-reuse.md) · [Result Visibility Review Checklist](./rules/result-visibility-review-checklist.md) |
| **Infrastructure & Repo Ops** | [Infrastructure (Git Sync, RTDB, Workers, Backup/Restore)](./rules/infrastructure.md) · [Repo Branch Source of Truth](./rules/repo-branch-source-of-truth.md) · [Rule 19 — Exact-Path Staging, Authority Sync & Milestone Closure](./rules/infrastructure.md#rule-19) |

---

## 3. Active Architecture & Governance (`documentation/architecture/`)

| Area | Authoritative Documents |
|---|---|
| **Routing & Shared UI** | [Central App Routing Architecture](./architecture/app-routing-architecture.md) · [UI Design Standards](./architecture/ui-design-standards.md) · [Browser Document Title Architecture](./architecture/browser-document-title-architecture.md) |
| **Teacher & Materials** | [Teacher Lobby Authoring & Navigation](./architecture/teacher-lobby-authoring-and-navigation.md) · [Materials Listing & Diagnostics](./architecture/teacher-materials-listing-and-diagnostics.md) · [Materials List View Contract](./architecture/teacher-materials-list-view-contract.md) · [Bulk Selection Actions](./architecture/teacher-materials-bulk-selection-actions.md) · [Material Visual Taxonomy](./architecture/teacher-material-visual-taxonomy.md) · [Universal Material Summary Integration](./architecture/universal-material-summary-integration.md) · [Book Editor Authoring Modal](./architecture/book-editor-authoring-modal-architecture.md) · [Teacher Route Runtime Resilience](./architecture/teacher-route-runtime-resilience.md) · [Teacher Class Management Lifecycle](./architecture/teacher-class-management-lifecycle.md) · [Retired Features Current State](./architecture/retired-features-current-state.md) |
| **Assessment & Books** | [IELTS Reading V2 & Listening Unification](./architecture/ielts-reading-v2-listening-unification.md) · [Reading V2 Runtime Integrations](./architecture/reading-v2-runtime-integrations.md) · [Reading V2 Audit Trail](./architecture/reading-v2-audit-trail.md) · [Reading V2 Publish & Passage Library](./architecture/reading-v2-material-publish-and-passage-library.md) · [Reading V2 Removal Lifecycle](./architecture/reading-v2-material-removal-lifecycle.md) · [Reading V2 Studio Review Issues](./architecture/reading-v2-studio-review-issues-contract.md) · [Reading V2 Auto V4 Provider Review](./architecture/reading-v2-auto-v4-provider-review-contract.md) · [Listening V2 Architecture](./architecture/listening-v2-architecture.md) · [Book Activity Runtime & Assembly](./architecture/book-activity-runtime-and-assembly.md) |
| **Results & Academic Record** | [Result Surface Map](./architecture/result-view/surface-map.md) · [Result Visibility Policy](./architecture/result-view/visibility-policy.md) · [Results & Academic Record](./architecture/results-academic-record.md) · [Academic Record Hub](./architecture/academic-record/README.md) · [Producer-Consumer Contract](./result-visibility-producer-consumer-contract.md) · [Notification Producer Inventory](./architecture/notification-producer-inventory.md) |
| **Student & Delivery** | [Homework & Solo Practice](./architecture/homework-solo-practice-architecture.md) · [Course & Class Management](./architecture/course-class-management.md) · [Class Code Join Approval Gating](./architecture/class-code-join-approval-gating.md) · [Student Startup Bundle Segmentation](./architecture/student-startup-bundle-segmentation.md) · [Student Test Delivery Projections](./architecture/student-test-delivery-projections.md) |
| **Platform Infrastructure** | [Hosting & Worker Endpoint Policy](./architecture/firebase-hosting-worker-endpoint-policy.md) · [Session Lifecycle Authority](./architecture/session-lifecycle-authority.md) · [Upload & Storage Authority](./architecture/upload-storage-authority.md) |

---

## 4. System Runbooks, Active SOPs & Research

- **System Runbooks (`documentation/system/`):** [Release Safety](./system/release-safety.md) · [Integration Releases](./system/integration-releases.md) · [Native Development](./system/native-development.md) · [Local Tooling Layout](./system/local-tooling-layout.md) · [Qualification Foundation (Spare)](./system/qualification-foundation-runbook.md) · [Cloudflare Workers Subrequest Limits](./system/cloudflare-workers-subrequest-limits-runbook.md) · [Navigation UX Guide](./system/navigation-ux-guide.md) · [No-Mantine Rule](./system/NO-MANTINE-RULE.md)
- **Active SOP (`documentation/SOP/`):** [File Upload Patterns & R2 Storage Strategy](./SOP/file-upload-patterns-r2-storage.md)
- **Active Feature PRD & Research:** [Zalo Notifications PRD](./prd/prd-zalo-notifications.md) · [Zalo Capability Spike](./research/zalo-capability-spike-2026-11-26.md)
