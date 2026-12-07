# Notification Content Overhaul

- **Changelog ID:** `CL-20261205-NOTIFICATION-CONTENT-OVERHAUL`
- **Date:** 2026-12-05
- **Area:** Notifications / Cloudflare Worker / RTDB Rules / Student Dashboard
- **Type:** Changed
- **Status:** Unreleased (local branch `agent/notification-content-overhaul`; no production deploy performed)

## Summary

Replaced generic-only in-app notification sentences (such as `"A student requested to join your class."`) across all 20 active ordinary teacher and student notification variants with target-specific, server-owned copy naming the relevant student, teacher, class, course, announcement, homework, or test (with safe bounded fallbacks).

## What Changed

1. **Single template module (`src/services/notificationTemplates.ts`):**
   - Centralized all 20 active ordinary notification templates with ASCII/Unicode control, quote, and bidi (`U+061C` included) stripping, email-as-name rejection (`@`), `80 B` person-name / `120 B` label UTF-8 caps, guaranteed `<= 1024 B` serialized JSON fitting, and occurrence-invariant `412` replay matching.
2. **Server-owned `/events` delivery (`cloudflare/ordinary-rtdb-notifications.ts`, `cloudflare/homework-notification.ts`, `cloudflare/notification-firestore-bridge.ts`, synced into `cloudflare/notification-release/notification-command-active.mjs`):**
   - Personalized `homework-reset`, `homework-reminder`, `thcs-homework-assigned` (with UTC due date), `writing-submitted-teacher` (reading authoritative `users/{studentId}/displayName`), and `writing-submitted-student`.
   - Migrated `class-membership`, `assignment-approved`, `course-type-decided`, `course-request-decided`, `course-announcement-posted` (bounded keyed `enrollmentIds` pages `<= 8`, conditional `PUT`, per-enrollment outcomes), `result-completed`, `result-reviewed`, and `feedback-saved` (full 3-branch teacher authority without reading feedback body) onto `/events`.
   - Added PII-free structured `/events` outcome telemetry (`{ event: 'notification_event', kind, outcome, status }`).
3. **Browser clients, Result ID alignment, and Dashboard classification:**
   - Routed `src/services/notificationProducerClient.ts` and `src/services/courseAnnouncementActionClient.ts` through `src/services/ordinaryNotificationEventsClient.ts` -> `/events`, eliminating all browser RTDB content writes.
   - Standardized `RESULT_ID` (`<= 280 B`, `[A-Za-z0-9_%!~*'()-]`) across producer, Worker `/events`, and `src/services/notificationDestinationResolver.ts` to support multi-segment Listening solo result IDs containing `%2E`.
   - Updated `src/pages/StudentDashboardPage.jsx` filter tabs (`Homework`, `Tests`, `Classes`), eyebrows, and slide-panel routing to classify metadata-free Worker notifications using registered destination links and canonical titles while preserving legacy `metadata` fallback.
   - Updated `src/services/courseAnnouncementService.ts` to persist `createdAt: serverTimestamp()`.
4. **RTDB Lockdown & PR #303 Phase 4 Legacy Cleanup:**
   - Replaced the 87.7 KB browser content `.write` rule under `notifications/$userId/$notificationId` in `database.rules.json` with a recipient-`read: true`-only rule compatible with metadata-free Worker rows, Book rows, and legacy rows (retaining `super_admin` pending account deletion cleanup).
   - Added full-candidate `database.rules.json` security emulator test `src/__tests__/security/notificationLockdownRules.emulator.test.ts` to `vitest.security-emulator.config.ts` and `scripts/deploy-firebase-rules.mjs`.
   - Closed the raw-write allowlist in `src/services/notificationProducerInventory.test.ts`, removed dead `sendTrustedHomeworkReminderNotification`, removed unused `cloudflare/src/upload-worker/notifications/homework-submission-worker.ts`, and replaced active `/events` generic templates in `notification-command-active.mjs` (preserving unrelated gated routes intact).
   - Updated `scripts/release-hosting-dependencies.mjs` so `ordinary-rtdb-notifications.ts`, `notification-firestore-bridge.ts`, `notification-firestore-auth.ts`, and `src/services/notificationTemplates.ts` map accurately to `luyentap-notification-command`.

## Required Production Rollout Order (Not Yet Executed)

1. Pre-release read-only verification of `luyentap-notification-firestore-qa` `/events` forwarding/CORS/512 B body limit, `luyentap-notification-command` active version/bindings, and live RTDB ruleset SHA.
2. Deploy `luyentap-notification-command` Worker first (additive).
3. Deploy Firebase Hosting second (switches browser clients to `/events`).
4. Verify live Hosting manifest + observed `200 created`/`replayed` structured `/events` telemetry and inbox readbacks across migrated event kinds + drain window.
5. Deploy `database.rules.json` RTDB lockdown third.

## References

- Design & audit doc: [`documentation/tasks/notification-content-overhaul-design-2026-12-05.md`](../../tasks/notification-content-overhaul-design-2026-12-05.md)
- Supersedes PR #303 Phase 4 backlog in [`documentation/tasks/teacher-homework-notification-investigation-2026-11-19.md`](../../tasks/teacher-homework-notification-investigation-2026-11-19.md)
