---
title: Notification System
createdAt: '2026-02-27T17:02:37.381Z'
updatedAt: '2026-12-05T16:20:00.000Z'
description: >-
  In-app and email notifications: server-owned /events delivery, shared
  templates, real-time inbox listeners, and RTDB security boundaries.
tags:
  - architecture
  - notifications
  - realtime
  - student
  - teacher
---
# Notification System Architecture

## Overview

In-app notifications for students and teachers cover Homework, solo Writing submissions, class membership, teacher-student assignments, course type/enrollment decisions, course announcements, and test result completion/review/feedback. Notifications are stored in Firebase RTDB at `/notifications/{userId}/{notificationId}` and read in real time by the bell/panel and Student Dashboard.

## Architecture

```
┌────────────────────────────────────────────────────────────────────┐
│                    UI Consumers (Zero Extra Reads)                 │
│  ├── NotificationBell.tsx    — Header bell icon + unread badge     │
│  ├── NotificationPanel.tsx   — Dropdown notification list          │
│  └── StudentDashboardPage.jsx — Categorized student activity feed  │
├────────────────────────────────────────────────────────────────────┤
│                    Client Ports                                    │
│  ├── notificationProducerClient.ts — Sole ordinary event port      │
│  ├── ordinaryNotificationEventsClient.ts — POST /events transport  │
│  ├── homeworkNotificationClient.ts / writingNotificationClient.ts  │
│  ├── courseAnnouncementActionClient.ts — Paged /events fanout      │
│  ├── notificationService.ts — Inbox reads & recipient read: true   │
│  ├── notificationDestinationResolver.ts — Role/state link gate     │
│  └── notificationTemplates.ts — Shared pure copy & sanitization    │
├────────────────────────────────────────────────────────────────────┤
│                    Server Delivery (Cloudflare Worker)             │
│  ├── NotificationBridgeObject (luyentap-notification-command)      │
│  │   ├── homework-notification.ts                                  │
│  │   ├── ordinary-rtdb-notifications.ts                            │
│  │   └── notification-firestore-bridge.ts                          │
│  └── Book Worker (separate route: book-homework / book-updates)    │
├────────────────────────────────────────────────────────────────────┤
│                    RTDB Storage & Security                         │
│  /notifications/{userId}/{notificationId}                          │
│    • Writes: Worker service account only (browser writes denied)   │
│    • Reads: recipient auth.uid === $userId                         │
│    • Mutations: recipient read: true leaf only (+ admin deletion)  │
└────────────────────────────────────────────────────────────────────┘
```

## Canonical Delivery Contract

1. **Identity-only client calls:** Product services call `notifyCommittedEvent({ eventKind, ... })` in `src/services/notificationProducerClient.ts` AFTER the primary domain action commits. Callers never supply inbox copy or recipient lists.
2. **Server-owned verification & copy:** `NotificationBridgeObject` verifies Firebase ID token, rate limit, restore guard, actor role, authoritative RTDB/Firestore source state, and recipient role before rendering personalized copy via `src/services/notificationTemplates.ts` (control/quote/bidi stripping including `U+061C`, email-as-name rejection, `80 B` name / `120 B` label UTF-8 caps, `<= 1024 B` total JSON).
3. **Conditional `PUT` idempotency:** Every inbox write uses `If-Match: null_etag`. On `412`, occurrence-invariant replay preserves `read: true` without rewriting even if display names changed between retries.

## RTDB Schema

```
/notifications/{userId}/{notificationId}/
  ├── id: string            — Deterministic event notification ID
  ├── type: string          — 'info' | 'success' | 'warning' | 'error' | 'feedback' | 'homework_reminder'
  ├── title: string         — Canonical server-owned title
  ├── message: string       — Sanitized personalized sentence (<= 1024 B record)
  ├── link: string          — Registered internal route path
  ├── createdAt: number     — Authoritative event timestamp (ms)
  └── read: boolean         — Initial false; recipient may set true
```

*(Book notifications emitted by the separate Book Worker may also include structured `metadata: { schemaVersion: 1, kind: 'book', ... }`.)*

## Related Docs

- `documentation/rules/shared-feature-integration.md` — Shared feature integration contract
- `documentation/tasks/notification-content-overhaul-design-2026-12-05.md` — Complete producer/consumer inventory and design
- @doc/patterns/pattern-fire-and-forget-notification-wiring — Non-blocking call-site wiring
