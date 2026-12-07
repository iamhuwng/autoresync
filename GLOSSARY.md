# LuyenTap Product Language

This glossary defines the product language for shared notifications and Zalo delivery. It describes product concepts and avoids implementation details.

## Notification domain

**Notification event**:
A meaningful product occurrence that may inform one or more people, such as homework being assigned, a deadline approaching, or feedback being released.
_Avoid_: Trigger, webhook

**Message**:
The rendered text and link sent to a destination for a notification event.
_Avoid_: Payload, raw event

**Audience**:
The people or group that an event is intended to reach.
_Avoid_: Target list, recipient dump

**Destination**:
A specific conversation or delivery address associated with an audience, such as a linked Zalo group, a student's verified private Zalo account, or a verified email address.
_Avoid_: Channel, endpoint

**Connection**:
A verified relationship between an app entity (class, saved student group, or student account) and a destination that permits an approved notification to be sent.
_Avoid_: Zalo address, contact field

**Contact detail**:
Information entered to help identify a possible destination. A contact detail is not proof that messaging is permitted or available.
_Avoid_: Verified connection

**Readiness**:
The current answer to whether the intended audience's selected destinations can receive a chosen notification before sending.
_Avoid_: Availability check, delivery proof

**Group notification**:
A notification sent to a teacher-linked shared Zalo conversation. Group messages are visible to everyone currently in that Zalo chat and are reserved for class-safe or saved-group-safe content.
_Avoid_: Broadcast, verified roster blast

**Private notification**:
A notification intended for one student account's verified private destination (or verified email fallback), used for individual/selected-student homework and sensitive events.
_Avoid_: Direct message, personal alert

**Combined delivery**:
An intentional dual-send on a class or saved student group that posts once to the linked Zalo group and sends individual notifications to every connected student, without claiming cross-channel deduplication.
_Avoid_: Deduplicated broadcast

**Saved student group**:
A teacher-defined persistent group of students that can hold its own linked Zalo group and notification defaults. Editing its student selection during assignment detaches its Zalo group so excluded students are never notified.
_Avoid_: Ad-hoc selection

**Notification template**:
Editable message content with approved event values (such as class name, homework title, due date, and authenticated link), constrained by the selected delivery option's rules.
_Avoid_: Homework template

**Assignment notification summary**:
The overall notification status for one homework assignment: `completed`, `partial`, `skipped`, or `failed`.
_Avoid_: Sent to everyone

**Delivery outcome**:
The recorded per-destination result on Teacher Homework Detail: `accepted`, `fallback_email`, `skipped`, `failed`, `unavailable`, or `opted_out`.
_Avoid_: Delivered to everyone, read receipt

**Email fallback**:
An email notification sent to a student's verified email address (when not opted out) when individual Zalo delivery is unavailable before send or fails at runtime, unless the teacher intentionally skipped Zalo.
_Avoid_: Silent fallback, backup message

**Notification preference**:
A teacher's saved default for a class or saved student group, covering delivery mode (group, individual, both, or none), email fallback, assignment-time send, and deadline reminder.
_Avoid_: Global notification setting

**Deadline reminder**:
A single follow-up notification sent 24 hours before a homework deadline (`finalDueAt` for Book Homework). Group plans send a generic reminder while at least one eligible student has not submitted; individual plans remind only eligible unsubmitted students.
_Avoid_: Repeated alert, overdue notice

**Pilot allowlist**:
An explicit list of consenting test Zalo destinations and team-controlled email inboxes permitted to receive outbound messages during a local pilot, preventing any send to `@test.com` or synced live accounts.
_Avoid_: Dev bypass

**Local pilot**:
A controlled trial using seeded development accounts (at least 3 test students), consenting test destinations on a pilot allowlist, and non-production data before wider classroom use.
_Avoid_: Production rollout, live classroom test
