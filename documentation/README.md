# LuyenTap Documentation Hub

Canonical repository-native documentation index. For agent entry instructions, start at root [`AGENTS.md`](../AGENTS.md) and [`DESIGN.md`](../DESIGN.md).

Documentation maintenance

Keep current contracts, policies, ownership rules, and system boundaries in their owning architecture or rules document. Historical changelog records are read-only context and are not a required maintenance ledger.

---

## 1. Student View Documentation System (PRD 0064)

- **[Student View Hub](./student-view/README.md)** — Canonical entry point for the shipped Warm Ambient Editorial Minimalism student workspace
- **[Design System & Tokens](./student-view/design-system-and-tokens.md)** — `.student-view-root` scoping, palette, WCAG AA contrast, typography, `768px` breakpoint, touch targets
- **[Shell, Navigation & Overlays](./student-view/shell-navigation-and-overlays.md)** — `StudentLayout`, floating desktop chrome, right-side `Classes` flyout, mobile dock/sheets, `StudentOverlaySurface`, route map
- **[Pages & Journeys](./student-view/pages-and-journeys.md)** — Home, Homework, Library & All Books, Academic Record & `ResultSlidePanel`, Personal Agenda & Study Reminders, Profile, Settings (Zalo), Courses & Classes
- **[Data Loading, Caching & Security](./student-view/data-loading-caching-and-security.md)** — Shared shell provider, fail-closed allowlists, `PERMISSION_DENIED` cache eviction, `Asia/Ho_Chi_Minh` time authority, `StudentAgendaObject` & `/student_agenda/$studentId` RTDB rules

---

## 2. Active Integration Safety Rules (`documentation/rules/`)

- **[Student Mobile Design](./rules/student-mobile-design.md)** & **[Student Data Loading](./rules/student-data-loading.md)**
- **[Navigation](./rules/navigation.md)**, **[Observability](./rules/observability.md)**, **[Announcements](./rules/announcements.md)**
- **[Codebase Hygiene (No-Mantine Rule 15)](./rules/codebase-hygiene.md)**, **[React Patterns](./rules/react-patterns.md)**, **[Mobile Portability](./rules/mobile-portability.md)**
- **[Shared Feature Integration](./rules/shared-feature-integration.md)** & **[Infrastructure (Git Sync, RTDB, Workers, Backup/Restore)](./rules/infrastructure.md)**
- **[Result View Reuse (PRD-0040)](./rules/result-view-reuse.md)** & **[Result Visibility Review Checklist](./rules/result-visibility-review-checklist.md)**
- **[Repo Branch Source of Truth](./rules/repo-branch-source-of-truth.md)** & **[Temporary PRD-0055 Closure Lessons](./rules/temporary-prd0055-authority-sync-closure-lessons.md)**

---

## 3. Active Architecture & Governance (`documentation/architecture/`)

- **UI, Routing & Design:** [Central App Routing Architecture](./architecture/app-routing-architecture.md), [UI Design Standards](./architecture/ui-design-standards.md), [TavrixUI Reference](./architecture/tavrixui.md), [Browser Document Title Architecture](./architecture/browser-document-title-architecture.md)
- **Teacher & Assessment:** [Teacher Lobby Authoring & Navigation](./architecture/teacher-lobby-authoring-and-navigation.md), [IELTS Reading V2 & Listening Unification](./architecture/ielts-reading-v2-listening-unification.md), [Reading V2 Runtime Integrations](./architecture/reading-v2-runtime-integrations.md), [Listening V2 Architecture](./architecture/listening-v2-architecture.md), [Book Activity Runtime & Assembly](./architecture/book-activity-runtime-and-assembly.md)
- **Result View Governance (PRD-0040/0041):** [Surface Map](./architecture/result-view/surface-map.md), [Visibility Policy](./architecture/result-view/visibility-policy.md), [FR Closure Matrix](./architecture/changelog/result-view-fr-closure-matrix.md), [Preflight Ledger](./architecture/changelog/prd0040-preflight-ledger.md), [Producer-Consumer Contract](./result-visibility-producer-consumer-contract.md)
- **Student Domain & Shared Infra:** [Results & Academic Record](./architecture/results-academic-record.md), [Homework & Solo Practice](./architecture/homework-solo-practice-architecture.md), [Course & Class Management](./architecture/course-class-management.md), [Student Startup Bundle Segmentation](./architecture/student-startup-bundle-segmentation.md), [Student Test Delivery Projections](./architecture/student-test-delivery-projections.md), [Firebase Hosting & Worker Endpoint Policy](./architecture/firebase-hosting-worker-endpoint-policy.md), [Session Lifecycle Authority](./architecture/session-lifecycle-authority.md), [Upload & Storage Authority](./architecture/upload-storage-authority.md)
- **Changelog:** [Master Changelog](./architecture/master_changelog.md) & [Changelog Lane (`architecture/changelog/`)](./architecture/changelog/README.md)

---

## 4. System Runbooks, Active SOP & Release Evidence

- **System Runbooks (`documentation/system/`):** [Release Safety](./system/release-safety.md), [Integration Releases](./system/integration-releases.md), [Native Development](./system/native-development.md), [Qualification Foundation (Spare)](./system/qualification-foundation-runbook.md), [Cloudflare Workers Subrequest Limits](./system/cloudflare-workers-subrequest-limits-runbook.md), [Navigation UX Guide](./system/navigation-ux-guide.md), [No-Mantine Rule](./system/NO-MANTINE-RULE.md)
- **Active SOP (`documentation/SOP/`):** [File Upload Patterns & R2 Storage Strategy](./SOP/file-upload-patterns-r2-storage.md)
- **Active Feature PRD & Research:** [Zalo Notifications PRD](./prd/prd-zalo-notifications.md), [Zalo Capability Spike](./research/zalo-capability-spike-2026-11-26.md)
- **Release Evidence:** [`documentation/release-audits/`](./release-audits/) (dated provider readbacks, deployment manifests, and verification logs)

---

## 5. Central Historical Record Folder (`documentation/legacy-reference/`)

All retired architecture docs, obsolete SOPs, historical system baselines, old backups, working design explorations, non-CI sample scratch files, and session conversation logs live in:

- **[`documentation/legacy-reference/RETIREMENT.md`](./legacy-reference/RETIREMENT.md)** — *Historical records only; never active instructions or proof of current runtime behavior.*
