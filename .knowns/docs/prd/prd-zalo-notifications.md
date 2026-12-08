---
title: Shared Zalo Notification PRD
description: Product requirements for teacher-controlled Zalo notifications, beginning with homework across all homework flows and leaving room for later lesson, fee, feedback, and announcement events.
createdAt: '2026-11-25'
updatedAt: '2026-12-08'
tags:
  - prd
  - notifications
  - zalo
  - homework
  - product-discovery
---

# Shared Zalo Notification PRD

> **Status:** Updated 2026-12-08 for BYO Teacher Zalo Bot + Auto-Managed Per-Bot Webhooks + Code-Based 2-Step Group & Student Linking (reviewed with Sol/High). Live production RTDB `/external_notifications` is empty at cutover, so no legacy shared-bot link migration is required. Empirical Gate 0 checks (2-bot `setWebhook`/`getWebhookInfo`/`deleteWebhook`, `PRIVATE` vs `GROUP` callback schemas, cross-bot `chat.id` scoping, and >24h recipient-visible delivery) remain mandatory before enabling live webhook capture.
>
> **Purpose:** Turn the existing Zalo notification idea into user stories and product decisions before implementation.
>
> **Source:** User-provided notification architecture and homework notification notes, reviewed 2026-11-25 and refined 2026-11-26.

## 1. Product intent

Teachers should be able to assign homework and, when they choose, notify the correct Zalo audience without copying messages between systems. The application should show the teacher when a destination is missing or unusable, help resolve teacher-owned gaps in context, use email when Zalo cannot safely reach an intended individual recipient, and keep the homework assignment itself reliable when external delivery is unavailable.

Homework is the first event. The product should establish a shared notification path that later events can reuse for general announcements, lessons, course-fee announcements, graded submissions, and feedback.

## 2. Scope for this PRD

### In scope

- Teacher-facing Zalo notification choices across **all three V1 homework assignment flows** (Standard Homework, THCS Homework, and Book Homework) via one shared notification panel, plus a unified in-app assignment notification baseline across all three flows.
- Class groups, persistent saved student groups, individual students, selected students, and combined group-plus-individual delivery.
- Promoting saved student groups to persistent homework targets so a saved group can hold a linked Zalo group and notification defaults—with automatic Zalo-group detachment if the teacher modifies the student selection.
- Zalo group and private destinations (1 private destination per student account in V1), subject to verified product eligibility.
- Official Zalo Bot Platform Basic as the initial personal-use delivery candidate, operating as **BYO-only (1 dedicated bot per teacher)** with auto-managed per-bot webhooks and zero shared platform fallback bot at cutover.
- Code-based 2-step destination linking (12-character Base32 one-time link codes, 5-minute TTL, authenticated in-app confirmation for both teacher class/saved groups and student private DMs), eliminating manual `chat.id` / `user.id` entry.
- Per-teacher student private DM connections (`1 private DM link per (teacherBot, student)`), reused across all of that teacher's classes while preserving each student's global mute and independent disconnect control.
- Compact readiness confirmation when ready, and clear warnings for missing, unverified, expired, or unsuitable destinations.
- In-context repair for teacher-owned class/saved-group connections, and async connection invites plus fallback options for unconfirmed student connections—preserving the homework draft and selected audience.
- Teacher-authored notification templates with event-specific values (subject to official Zalo template rules where required).
- Student-controlled connection confirmation, disconnection, and opt-out/mute settings for Zalo and email notifications.
- Honest assignment-level summaries and per-destination delivery outcomes on **Teacher Homework Detail**, with safe retry for failed or skipped destinations and at most a single failure summary alert in the teacher's notification bell.
- A shared notification path that future product events can reuse.

### Out of scope

- Box or browser-driven Zalo automation.
- Unofficial personal-account automation.
- Course-level homework notification targets (courses are not a homework assignment target).
- Separate parent/guardian contact slots (deferred until course-fee and grade events; in V1 each student account holds one private destination).
- Cross-channel group-roster deduplication (LuyenTap does not claim to inspect live Zalo group membership).
- Implementing other messaging platforms.
- Implementing future event types before their own product decisions are made.
- Treating Bot Basic's beta group support or proactive private sends as guaranteed before account-level confirmation.

## 3. People and needs

### Teacher

Needs to assign work once across any homework flow, know which destinations are ready, fix teacher-owned gaps without losing the assignment, retry failed sends safely, and see per-student delivery outcomes where they manage homework.

### Student

Needs to receive class-safe or private information through an approved destination, control their own private connection and opt-out preferences, and avoid having private work, grades, feedback, or payment information exposed to a group.

### School owner or super administrator

Needs confidence that destinations belong to the intended classes, saved groups, or students, that messaging can be withdrawn, and that usage remains understandable as the school grows.

The existing `super_admin` role is platform-global and may view, audit, or revoke connections across teachers while teachers retain ownership of their own preferences. Administrators cannot force-confirm a student's private connection without student consent, and any admin change to a teacher's class or saved-group connection is audited and notifies the owning teacher.

## 4. User stories

### Assignment and audience

**US-01 — Notify a class**

As a teacher, I want to assign homework to a class and notify its connected Zalo group so that students see the announcement in the place they already use.

**US-02 — Notify one student privately**

As a teacher, I want an individual assignment to use that student's verified private destination so that the message reaches the intended student without exposing the assignment to a class group.

**US-03 — Notify selected students**

As a teacher, I want an assignment to selected students to reach only those students, with a clear account of anyone who cannot be reached.

**US-04 — Respect persistent saved student groups**

As a teacher, I want a saved student group to persist as a homework target with its own connected Zalo group and defaults, while immediately disabling that Zalo group (falling back to individual delivery with an explanation) if I add or remove any student for that assignment, so I never expose work to an excluded student by accident.

**US-05 — Choose group, individual, or both**

As a teacher, I want to choose whether a class or saved-group assignment uses its connected Zalo group, individual destinations, or both (an intentional dual-send of one group post plus individual messages to every connected student, with no claimed group-roster deduplication), so that the notification plan matches how my class communicates.

### Readiness and recovery

**US-06 — See readiness before committing to Zalo**

As a teacher, I want the assignment flow to show a compact readiness confirmation (naming the target group or ready count) when everything is ready, and expand clear warnings for any missing, unverified, expired, or unavailable destinations before I rely on Zalo delivery.

**US-07 — Repair destinations in context**

As a teacher, I want to repair a missing or stale class or saved-group Zalo connection right from the warning step, and for unconfirmed student connections send a connection invite or rely on email/in-app fallback, without rebuilding the homework or reselecting the audience.

**US-08 — Choose a truthful email fallback**

As a teacher, I want email fallback enabled by default for individual delivery (with a visible toggle to turn it off per assignment) so that LuyenTap emails a student's verified address when Zalo is unavailable before send or fails at runtime—while retaining the normal in-app notification, never sending fallback email when I intentionally skip Zalo, and alerting me instead of surprise-emailing the whole class if a group-only post fails.

**US-09 — Understand partial outcomes and retry safely**

As a teacher, I want to see the assignment notification summary and exact per-student/per-destination outcomes on **Teacher Homework Detail**, receive at most one bell summary alert if a scheduled send or reminder partially or fully fails, and retry only failed or skipped destinations without double-sending to recipients who already succeeded.

### Message and timing

**US-10 — Customize the announcement**

As a teacher, I want to edit a reusable notification template and insert supported values such as class name, homework title, due date, and authenticated homework link, within the limits of the selected delivery option (using provider-approved parameterized templates if official Zalo rules restrict free-form text).

**US-11 — Preview the resolved message**

As a teacher, I want to preview the rendered message with real authorized values before sending it, including any restriction that affects the selected Zalo destination and an explicit notice that group posts are visible to all members of that Zalo chat.

**US-12 — Set group notification preferences**

As a teacher, I want default notification choices (delivery mode, email fallback, assignment-time send, and deadline reminder) for each class or saved student group, so that I do not have to repeat the same setup for every assignment.

**US-13 — Override notification plan for one assignment**

As a teacher, I want to change the default notification plan (delivery mode, email fallback, message, or timing) for a particular assignment, so that an important or unusual assignment can use a different plan.

**US-14 — Notify at the right time**

As a teacher, I want to choose whether to send after assignment (respecting scheduled availability time), send a 24-hour pre-deadline reminder, or do both—with group plans posting a generic reminder while at least one eligible student has not submitted, and individual plans reminding only eligible students who have not submitted.

**US-15 — Keep assignment success independent**

As a teacher, I want homework to remain assigned (with its in-app notification) when Zalo and email are unavailable, so that an external messaging problem does not undo or duplicate the core classroom action.

### Connection ownership, consent, and trust

**US-16 — Manage approved connections**

As an authorized teacher or `super_admin`, I want to view, connect, recheck, and revoke managed destinations with an audit trail, while never bypassing student confirmation for private connections and always notifying the owning teacher when an admin modifies a class or saved-group connection.

**US-17 — Protect private information**

As a student, I want individual/selected-student assignments, private grades, detailed feedback, and payment information kept out of class groups, even when a group is the easiest available destination.

**US-20 — Control personal notification consent and opt-out**

As a student, I want to confirm my own private Zalo connection, view its status, disconnect it at any time, and opt out of or mute Zalo and email notifications from my settings, so that messaging always reflects my active consent.

### Shared product path

**US-18 — Add future notification events consistently**

As a future feature owner, I want to describe an event, its audience, privacy class, timing, and message values once, so that I do not build a separate Zalo workflow inside each feature.

**US-19 — Keep Zalo details out of features**

As a future feature owner, I want the shared notification path to decide how an approved event reaches Zalo or email fallback, so that homework, announcements, lessons, fees, and grading do not each learn Zalo-specific rules.

## 5. Product rules

1. **Contact detail is not a connection (and raw chat IDs stay server-side).** The product distinguishes entered contact details from verified, usable connections. Raw Zalo `chat.id` / `user.id` values are never entered manually by teachers or students and are never exposed to client RTDB reads. Linking uses a 12-character Base32 one-time code (5-minute TTL) captured via the teacher's bot webhook and completed only after authenticated in-app confirmation: teachers confirm that the bot's generic receipt appeared in the intended group, and students click an explicit one-step **"Turn on private Zalo notifications"** confirmation in LuyenTap (stamping `confirmedByStudentAt`). Each student holds at most one private DM link per teacher bot, reused across all classes taught by that teacher.
1a. **BYO teacher bot ownership and credential isolation.** Each teacher connects their own Zalo Bot (from Zalo Bot Manager) via encrypted Worker-only storage in a **dedicated Zalo credential-store Firebase RTDB project** (isolated from app backups, restores, and spare sync, matching LuyenTap's `external-audio` credential-store architecture). The Worker reserves the canonical `getMe.id` before registering a webhook so two teachers cannot claim the same bot, inspects `getWebhookInfo` first and refuses to overwrite any foreign webhook URL, verifies webhook readback before activating the bot, and revokes locally before calling `deleteWebhook` only if the registered URL still belongs to that connection. Teachers without a connected bot can still assign homework normally with in-app notifications and see a clear "Zalo setup required" state.
1b. **Bot-scoped connections and pinned delivery runs.** Group links are keyed by `(teacherBotConnectionId, entityKind, entityId)` and private links by `(teacherBotConnectionId, studentId)`. Readiness, dispatch, reminders, and retries resolve the bot from the authoritative homework owner and pin `(teacherBotConnectionId, destinationRevision)` on each delivery run so retries never silently retarget after a relink or bot rotation. Claims, link confirmations, and dispatches fail closed while a database restore is in progress.
2. **Audience safety and no accidental expansion.** The intended audience comes strictly from the homework assignment. Individual and selected-student assignments are private-only and must never expand to a class or saved-group Zalo chat. Modifying the student list after picking a saved student group immediately detaches that saved group's Zalo group.
3. **Honest group suitability.** LuyenTap verifies that an authorized teacher linked a Zalo group to a class or saved group, not the live roster inside Zalo. The UI explicitly warns teachers that group messages are visible to everyone currently in that Zalo chat.
4. **Assignment independence and in-app baseline.** The homework assignment and its in-app notification succeed across all three homework flows even when Zalo and email delivery are unavailable.
5. **Preserve work during warnings and repair.** Warnings preserve the homework draft, selected audience, and message content. Teachers can repair class/saved-group connections synchronously in context, and send async invites or use fallback for unconfirmed students.
6. **Intentional skip vs. fallback.** The teacher can deliberately continue without external messaging. Skipping Zalo does not trigger email fallback.
7. **Truthful delivery reporting.** External sends report acceptance or attempt unless recipient-level delivery proof exists. Assignment-level summaries (`completed`, `partial`, `skipped`, `failed`) are kept distinct from per-destination delivery outcomes (`accepted`, `fallback_email`, `skipped`, `failed`, `unavailable`, `opted_out`).
8. **Email fallback rules.** For individual delivery, email fallback is **ON by default** with a visible per-assignment toggle, and triggers on both pre-send readiness gaps and runtime Zalo failures (including at scheduled availability or reminder time) for students with a verified email who have not opted out. For **Group-only** plans, if the group post fails, LuyenTap notifies the teacher instead of surprise-emailing the class. Private events never fall back to a group.
9. **Combined delivery ("Both").** Selecting "Both" on a class or saved group is an **intentional dual-send**: one post to the linked Zalo group plus individual messages to every connected student. LuyenTap does not claim cross-channel group-roster deduplication.
10. **Template and link rules.** Teachers customize messages only within the rules of the selected delivery option (falling back to approved parameterized templates if official Zalo rules disallow free-form private text). All homework links are standard role-authenticated app URLs—never pre-authenticated or student-identifying tokens.
11. **Teacher preferences and overrides.** Class and saved-group defaults (delivery mode, email fallback, assignment-time send, deadline reminder) belong to the teacher's preferences, preselect during assignment, and remain freely editable per assignment. Ad-hoc/individual assignments default to individual delivery with email fallback ON.
12. **Shared notification path.** One shared notification module owns event policy, audience safety, readiness, templates, and outcomes across Standard, THCS, and Book Homework, and future events. Feature workflows supply event and audience data rather than delivery-platform instructions.
13. **Deadline reminders.** One reminder is sent by default 24 hours before the deadline (`finalDueAt` for Book Homework):
    - **Group plans:** If at least one eligible student has not submitted, post a generic group reminder (*"Reminder: [title] is due tomorrow at [time]. Please ignore if you already submitted."*). If all eligible students have submitted, skip the group reminder.
    - **Individual plans:** Send only to eligible students who have not submitted (and are not exempted).
    - **Combined ("Both") plans:** Apply the group reminder rule to the group and the individual exclusion rule to individual destinations.
    - If a homework has no deadline or is due in less than 24 hours from assignment/availability, the 24-hour reminder is disabled/skipped.
14. **Live eligibility and lifecycle mutations.** Class homework reminders evaluate active class membership at reminder time (excluding `pending_approval`, removed, and `exempted` students), matching LuyenTap's live class-homework model. Selected-student and saved-group assignments keep their assigned student set (excluding removed/exempted students). Archiving or deleting homework cancels pending scheduled notices and reminders. Editing the deadline or granting per-student extensions updates reminder timing for affected students. Manual **Remind / Remind All** on Teacher Homework Detail remains a separate, explicit teacher action.
15. **Outbound delivery history and safe retry.** Per-assignment and per-student outbound delivery outcomes live on **Teacher Homework Detail**, with a retry action restricted to failed or skipped destinations. The teacher's notification bell receives at most one summary alert when a scheduled send or reminder partially or fully fails.

## 6. First-release experience

1. Across Standard, THCS, or Book Homework creation, the teacher selects the audience (class, persistent saved student group, or selected/individual students). The shared notification panel preselects delivery mode, email fallback, assignment-time send, and deadline reminder from the class/saved-group default (or individual defaults for ad-hoc picks). If the teacher edits students after picking a saved group, the saved group's Zalo group is automatically disabled with an explanation.
2. The panel shows a compact readiness summary (target group name / ready count) when ready, and expands warnings when any destination needs attention.
3. From the warning state, the teacher can synchronously repair a class or saved-group Zalo connection, send a connection invite to unconfirmed students, toggle email fallback, or skip external notification—without losing the draft.
4. The teacher reviews or edits the message template and checks the resolved preview (including the group-visibility notice when posting to a group).
5. The teacher confirms timing (send on assignment/availability, 24h deadline reminder, or both) and assigns the homework.
6. The homework is saved and in-app notifications are recorded regardless of external status. A concise assignment summary shows Zalo, email-fallback, and in-app results with a link to **Teacher Homework Detail** for per-student outcomes and safe retry.
7. Scheduled availability notices and 24-hour deadline reminders run with a final eligibility, submission, and opt-out check; any partial or full failure posts one summary alert to the teacher's notification bell linking back to **Teacher Homework Detail**.

This sequence is a product outline. It does not prescribe the implementation shape.

## 7. Success measures to confirm

- Teachers can complete a class assignment across Standard, THCS, or Book Homework without leaving the workflow when all destinations are ready.
- Teachers can identify every missing or unusable destination before depending on Zalo delivery.
- No test scenario sends an individual, selected-student, or edited-saved-group assignment to a Zalo group.
- Teachers understand the assignment notification summary (`completed`, `partial`, `skipped`, `failed`) and per-student delivery outcomes on **Teacher Homework Detail**, and can retry failed destinations without double-sending.
- A Zalo or email failure never creates a duplicate homework or removes a successful assignment.
- Future event owners can reuse the shared notification path without adding Zalo logic to their feature.

Numeric targets and the acceptable rate of unresolved destinations remain open until after the local pilot.

## 8. Product decisions resolved

- **Group deadline reminders (1A):** Group plans send a generic group reminder (*"please ignore if you already submitted"*) while at least one eligible student remains unsubmitted, and skip if everyone submitted. Individual reminders exclude submitted and exempted students.
- **Combined "Both" delivery (2B):** Intentional dual-send (1 group post + individual messages to connected students), with zero claimed group-roster deduplication and an explicit group-visibility notice.
- **Saved groups and homework flows (3B + Flow B):** Promote saved student groups to persistent targets in V1 (auto-detaching their Zalo group if membership is edited during assignment), remove phantom course targets, and cover all three homework creation flows (Standard, THCS, Book) with a unified in-app baseline.
- **Email fallback and student consent (4):** Email fallback is ON by default for individual delivery with a visible toggle, fires on pre-send gaps and runtime Zalo failures (never on deliberate skip), and notifies the teacher rather than mass-emailing if a Group-only post fails. Students manage their own connection confirmation, disconnect, and opt-out/mute settings (1 private destination per student account in V1).
- **Outbound delivery history (5A):** Per-assignment and per-student outcomes plus safe retry live on **Teacher Homework Detail**; the teacher's notification bell receives at most one failure summary alert.
- **Local pilot shape (5B):** Expand dev seeding to **at least 3 seeded dev student accounts** (1 Zalo-linked early submitter, 1 Zalo-linked unsubmitted student, 1 email-only student using a controlled team test inbox) across 1–2 test classes, gated by an explicit **pilot destination allowlist** that blocks `@test.com` and any synced live accounts.
- **Super administrator governance:** `super_admin` is platform-global, may audit/revoke connections without bypassing student consent, and triggers an audit entry + teacher notification when modifying a teacher's class/group connection.
- **BYO-only bot model & dedicated credential store (2026-12-08):** Remove the shared platform `ZALO_BOT_TOKEN` at BYO cutover (no shared fallback bot). Store encrypted teacher bot tokens (AES-256-GCM envelope with AAD bound to environment, store origin, teacherId, connectionId, and `providerBotId`) and SHA-256 webhook-secret digests in a dedicated Zalo credential-store RTDB project (`*-zalo-prod` / `*-zalo-qa` / `*-zalo-local`), never inside the primary app RTDB (`temp-a1437`). Use a stable app-owned Cloudflare custom domain (e.g. `notifications.hocthem.net`) for production webhooks.
- **High-entropy code linking with 2-step authenticated confirmation (2026-12-08):** Replace raw `chat.id` inputs with 12-character Base32 codes (`HT-XXXX-XXXX-XXXX`, 60 bits entropy, 5-minute TTL, 1 active code per target, per-bot + per-sender rate limits). Authenticate `X-Bot-Api-Secret-Token` via constant-time hash comparison before parsing bounded webhook JSON, deduplicate by `(botId, messageId)`, capture a pending candidate chat plus a generic receipt message in Zalo, and activate only after authenticated in-app confirmation (teacher confirms receipt in intended group; student clicks explicit consent confirmation). Desktop QR code linking is deferred until official Bot Manager deep-link behavior is verified across Android, iOS, and desktop.

## 9. Evidence and validation gates

These are not product decisions. They must be verified before any production rollout.

- **Public documentation evidence completed 2026-11-26:** Zalo documents the Bot Basic plan, Bot group interaction, and `sendMessage` delivery by conversation ID. The evidence and source links are recorded in [zalo-capability-spike-2026-11-26.md](../research/zalo-capability-spike-2026-11-26.md), and `npm run zalo:capability-spike` refreshes the check.
- Create a Zalo Bot Basic bot through Zalo Bot Manager, invite it to the teacher-controlled ordinary group, complete the group-owner confirmation, and confirm that a group interaction exposes `chat.id` for a send.
- Confirm that each pilot student can initiate a private Bot interaction, that the resulting chat identity can be linked with consent, and whether scheduled proactive private sends are accepted after that interaction.
- **Local preparation completed 2026-11-26:** Three pilot student fixtures and a deny-by-default spare-project destination allowlist are checked in. Zalo user and group entries remain empty until the intended account and controlled group are verified. Run `npm run spare:provision-dev-accounts` only against the spare project, then add the consented destination identifiers to `config/pilot-destination-allowlist.json`.
- Confirm that the local pilot can link the teacher dev account, the Zalo-linked student dev accounts, and the teacher-controlled Zalo group.
- Confirm that Bot Basic's 50-user, three-group, and 3,000-message limits cover the controlled pilot. Larger classes require a separate plan decision.
- Confirm that email fallback reports truthful acceptance/failure using controlled test inboxes (not swallowed queue errors or unverified `@test.com` fixtures).
- Confirm that the local pilot exercises: class group delivery, saved-group delivery (including detachment on student edit), individual delivery, intentional dual-send ("Both"), pre-send + runtime email fallback, student opt-out, assignment-time notification, 24h deadline reminder (with 1 submitted + 1 unsubmitted student), and safe retry on Teacher Homework Detail.
- **Gate 0 — Live 2-Bot Webhook & Cross-Bot Identity Check (Mandatory before live webhook parser activation):** Using 2 disposable test Zalo Bots, verify: (1) `setWebhook`, `getWebhookInfo`, `deleteWebhook`, and `X-Bot-Api-Secret-Token` header delivery; (2) exact webhook callback JSON payloads for `PRIVATE` text messages and `GROUP` `@mention` text messages (including `message_id`, `chat.id`, `chat.chat_type`, `from.id`, and text shape); (3) whether `chat.id` differs across 2 different bots for the same student and same group, and whether `chat.id` remains stable after token rotation on the same bot; (4) recipient-visible delayed delivery (>24h) in the Zalo app (beyond API acceptance) and Bot Basic group/user limits; (5) official Bot Manager link behavior across Android, iOS, and desktop (gating any future desktop QR shortcut).
- Keep production accounts, real student data, and production groups strictly out of the pilot.

## 10. Architecture guardrails for later design

These are deliberately small product-level constraints rather than an implementation plan.

- The shared notification module owns event policy, audience safety, readiness, templates, and outcomes behind a small interface.
- Feature modules (Standard, THCS, Book Homework, and future events) emit an approved notification event and do not contain Zalo rules.
- Zalo-specific connection and delivery behavior stays behind a Zalo adapter at the shared seam.
- Adding a future event should require event policy and message content decisions, not edits to every existing feature.
- The Box route is excluded from this product and architecture.

## 11. Decision log

| Date | Decision | Status |
|---|---|---|
| 2026-11-25 | Homework is the first product event, followed by general announcements and lesson publication. | Confirmed by user |
| 2026-11-25 | Future lesson, fee, feedback, and announcement events reuse a shared notification path. | Confirmed by user |
| 2026-11-25 | Box-based and unofficial personal-account Zalo automation are excluded. | Confirmed by request |
| 2026-11-26 | Zalo OA is excluded from the personal-use pilot. Official Zalo Bot Basic is the initial feasibility route; its group support remains an account-level beta gate. | Confirmed by user |
| 2026-11-25 | Product wording leads; technical details appear only where they change user-visible behavior or safety. | Confirmed by request |
| 2026-11-26 | Class and persistent saved-group delivery may use group, individual, or both; "Both" is intentional dual-send with no claimed group-roster deduplication. | Confirmed by user (revised) |
| 2026-11-26 | Saved student groups become persistent homework targets in V1; editing students during assignment automatically detaches the saved group's Zalo group. Courses are out of scope. | Confirmed by user |
| 2026-11-26 | All three homework flows (Standard, THCS, Book Homework) are in V1 with a unified in-app assignment notification baseline. | Confirmed by user |
| 2026-11-26 | Teachers hold class/saved-group defaults (delivery mode, email fallback, timing) and may override them per assignment. | Confirmed by user |
| 2026-11-26 | Assignment-time notification and 24h pre-deadline reminder are separate choices. Group plans send a generic reminder while >=1 eligible student is unsubmitted; individual plans exclude submitted/exempted students. | Confirmed by user (revised) |
| 2026-11-26 | Class homework reminders follow live active class enrollment (excluding `pending_approval`, removed, and `exempted` students). | Accepted after review |
| 2026-11-26 | Email fallback is ON by default for individual delivery with a per-assignment toggle, triggers on pre-send gaps and runtime Zalo failures (not on deliberate skip), and notifies the teacher instead of mass-emailing if a Group-only post fails. | Confirmed by user (revised) |
| 2026-11-26 | Students confirm their own private Zalo connection (1 slot per student account in V1) and can disconnect or opt out/mute Zalo and email notifications. | Confirmed by user |
| 2026-11-26 | Teachers repair class/saved-group connections synchronously in context; unconfirmed student connections use async invites plus fallback. | Accepted after review |
| 2026-11-26 | Outbound delivery outcomes and safe retry live on Teacher Homework Detail; the teacher's notification bell receives at most one failure summary alert. | Confirmed by user (revised) |
| 2026-11-26 | Platform-global `super_admin` may audit/revoke connections without bypassing student consent; edits to teacher class/group connections are audited and notify the owning teacher. | Accepted after review |
| 2026-11-26 | Local pilot requires >=3 seeded dev student accounts, controlled test email inboxes, a teacher-controlled Zalo group, and an explicit pilot destination allowlist blocking `@test.com` and synced live data. | Confirmed by user (revised) |
| 2026-12-08 | BYO-only teacher Zalo Bot model (1 dedicated bot per teacher, shared `ZALO_BOT_TOKEN` removed at cutover) with encrypted credentials isolated in a dedicated Zalo credential-store RTDB project (`*-zalo-prod`/`-qa`/`-local`) and stable custom-domain webhooks. | Confirmed after Sol/High review |
| 2026-12-08 | Replace manual raw `chat.id` entry with 12-char Base32 one-time link codes (`HT-XXXX-XXXX-XXXX`, 5-min TTL) + webhook capture + authenticated 2-step confirmation (teacher group receipt confirmation; student one-click private DM consent). Key student DMs per `(teacherBotConnectionId, studentId)`. Defer desktop QR until official bot deep links are verified. | Confirmed after Sol/High review |

## 12. Evidence boundary

The supplied notes contain a useful architecture assessment and several Zalo capability claims. This PRD does not treat plan limits, group support, private messaging eligibility, free-form template support, or pricing as settled product promises. Those facts need a separate evidence check before a launch decision.
