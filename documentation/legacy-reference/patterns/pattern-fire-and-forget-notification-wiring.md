---
title: 'Pattern: Fire-and-Forget Notification Wiring'
createdAt: '2026-02-28T03:52:49.793Z'
updatedAt: '2026-12-05T16:20:00.000Z'
description: >-
  How to wire non-blocking fire-and-forget notification calls at committed
  event call-sites through notifyCommittedEvent without blocking primary actions.
tags:
  - pattern
  - notifications
  - services
  - integration
---
# Pattern: Fire-and-Forget Notification Wiring

## Problem

Notification handlers can be omitted at event call-sites, or mistakenly awaited in ways that block or fail primary user actions (submitting homework/writing, approving class requests, posting announcements).

## Solution

Wire `notifyCommittedEvent(...)` from `src/services/notificationProducerClient.ts` at the **committed event source**, strictly **after** the primary domain write succeeds, using a **non-blocking** detached call.

### Key Principles

1. **Notifications are detached side-effects** — never let notification failure or latency block or roll back the committed product action.
2. **Pass identity only — never author copy in callers** — `NotificationBridgeObject` (`POST /events`) verifies authoritative RTDB/Firestore state and renders sanitized, personalized copy via `src/services/notificationTemplates.ts`.
3. **No direct browser RTDB inbox writes** — `database.rules.json` denies browser content writes under `notifications/$userId/$notificationId`.

## Code Pattern

### ✅ Correct: Non-blocking committed-event call

```typescript
import { notifyCommittedEvent } from './notificationProducerClient';

// 1. Primary action commits first
await commitClassJoinRequest(classId, studentId, occurredAt);

// 2. Fire detached committed-event notification (identity only; errors are reported internally)
void notifyCommittedEvent({
  eventKind: 'class-membership',
  action: 'join-pending',
  classId,
  studentId,
  occurredAt,
});
```

### ❌ Wrong: Blocking primary flow or passing caller-authored copy

```typescript
// DON'T DO THIS — blocks primary submit and bypasses server-owned templates
await createNotification(teacherId, {
  title: 'New class request',
  message: `${studentName} requested to join`,
});
```

## Destination Route Validation

All links in `src/services/notificationTemplates.ts` / Worker handlers must use `buildRoute(...)` from `src/constants/routes.ts` and be registered in `src/services/notificationDestinationResolver.ts`.

## Historical Note (2026-12-05)

Earlier versions of this document showed legacy `notifyWritingSubmitted(studentId, resultId, testTitle, 'solo-practice')` examples from the February 2026 Writing audit. Those caller-authored helpers were superseded by `notifyCommittedEvent({ eventKind: 'writing-submitted', ... })` and the 2026-12-05 server-owned `/events` notification overhaul (`documentation/tasks/notification-content-overhaul-design-2026-12-05.md`).

## Related

- `documentation/rules/shared-feature-integration.md`
- @doc/architecture/notification-system
- @doc/integration-safety-rules — Rule 11 (Restore Guard Middleware)
