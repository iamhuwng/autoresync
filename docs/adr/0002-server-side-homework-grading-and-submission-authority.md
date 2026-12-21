---
status: accepted
date: 2026-12-17
---

# Server-Side Homework Grading and Submission Authority

> **Lifecycle posture note:** Rollout staging vs direct cutover (such as the historical `24h client-version drain` or transitional legacy-row backfill) follows the active **Project Lifecycle Posture** in [`AGENTS.md`](../../AGENTS.md); keep security-boundary rule ordering intact.

All new Homework attempt lifecycle, integrity batching, submission, teacher reset, THCS student delivery/grading, and `super_admin`-only GDPR purge routes live on **`r2-upload-signer`** (with Spare twin `luyentap-qualification-upload-signer`) rather than Production-only `r2-backup-worker`.

## Key Architectural Decisions ("Why")

- **Why `r2-upload-signer` (not `r2-backup-worker`):** `r2-backup-worker` is Production-only (no Spare QA twin); `wrangler.qualification.jsonc` is at Cloudflare's `64/64` Free binding cap, so beacon signing derives keys via HKDF-SHA256 from existing `LISTENING_DELIVERY_SECRET` with zero new vars/secrets.
- **Security lockout ordering:** Cut all student THCS read/grading flows (Homework, Course, Solo, post-submit `resultId`-authorized Source Review) over to key-stripped Worker routes and key-free `material_catalog` summaries **before** locking students out of RTDB `tests/.read` (`isPublic`) and `tests/$testId/.read` (`THCS-THPT`).
- **Cross-DB sealing & receipt authority:** Because Firestore and RTDB lack shared transactions, terminal sealing uses a deterministic per-attempt `resultId` (preserving existing Listening ID conventions), commits Firestore `submitted` + `sealed` + unique-student stats atomically first, then writes idempotent keyed RTDB projections. Listening receipts remain owned by `r2-upload-signer`; Writing/THCS/Reading V2 receipts remain owned by `luyentap-notification-firestore-qa`.
- **Spark `$0` 90-day purge (not Native TTL):** Firestore Native TTL requires paid Blaze billing; `temp-a1437` stays on Spark `$0`, so `.github/workflows/rtdb-retention-purge.yml` runs `scripts/purge-integrity-timelines.mjs` weekly (`expireAt` initialized at start and refreshed at seal so abandoned attempts expire too; both `homework_integrity_timelines` and `homework_start_idempotency` stay in `FIRESTORE_EXCLUDE`).
- **GDPR purge authority:** `/api/account/purge-student-integrity` is strictly `super_admin`-only (gated on `deleted_users/{targetUid}/status`) so students cannot erase their own active integrity reports.
