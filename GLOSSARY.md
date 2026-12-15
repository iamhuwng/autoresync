# LuyenTap Product Language

This glossary defines the product language for LuyenTap. It describes product concepts and avoids implementation details.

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

## Student workspace

**Agenda**:
A student's personal schedule combining read-only homework deadline markers, read-only assigned teacher schedule events (projected from `luyentap-teacher-schedule`), and student-created personal study events.
_Avoid_: Editable teacher calendar, assignment list

**Attention item**:
An urgent or actionable academic obligation or feedback—such as a joinable live session, overdue or due-today homework, or unreviewed feedback—derived from current state and surfaced on Home for immediate action, distinct from a recorded notification event.
_Avoid_: Notification card, alert, activity item

**Personal event**:
A student-created timed study block or schedule entry in the Agenda that records personal study intent and may link to an accessible study material; it never changes homework completion, attempts, or grades.
_Avoid_: Teacher schedule, study task, assignment

**Effective deadline**:
The authoritative due time that applies to an individual student for a homework assignment, accounting for extensions or exemptions.
_Avoid_: Raw due date, global deadline

**Deadline marker**:
A read-only point-in-time indicator in the Agenda derived from a student's effective deadline; it marks when work is due without occupying a time interval.
_Avoid_: Calendar block, scheduled event

**Study reminder**:
An optional, student-configured in-app notification scheduled before a personal event or academic obligation, delivered through the notification inbox rather than push, email, or Zalo, and distinct from a teacher-configured deadline reminder.
_Avoid_: Alarm, teacher reminder, deadline reminder

**Notification inbox**:
The shared in-app surface where a student views and tracks read state for notification events and study reminders.
_Avoid_: Parallel inbox, alert feed

**Study material**:
An independently discoverable practice test, passage, or book in the Library that a student is authorized to preview and open for self-study.
_Avoid_: Raw payload, database test

**Assessment**:
A distinct homework or self-study test identity across which a student may record one or more attempts.
_Avoid_: Attempt, submission copy

**Attempt**:
A single numbered submission or in-progress run of an assignment or self-study assessment, carrying its own status, answers, and native-scale outcome when available.
_Avoid_: Retake copy, duplicate assignment, content version

**Native scale**:
The authentic scoring system belonging to an assessment family—such as IELTS band, THCS out-of-10 score, or book activity numeric score—kept distinct rather than merged into one universal score; when no score applies, a non-numeric status such as Pending review is shown instead.
_Avoid_: Combined score, overall grade, unified average

**Lens**:
A focused Academic Record view (Overview, THCS, IELTS, Course progress, or Book activities) that frames a student's authorized results without hiding history from other tracks.
_Avoid_: Track lock, mode, filter tab

**Result panel**:
The specialized contextual viewer that presents an exact panel-eligible attempt's overview, answer review, recordings, annotations, and teacher-released feedback; Book Activity results keep their own dedicated page.
_Avoid_: Result modal, detail popup

**Profile**:
A student's personal identity page holding avatar, name, school and optional personal details, private contact information, and earned achievements, edited in place.
_Avoid_: Account settings, onboarding form

**Settings**:
A student's account-management page holding sign-in details, the assigned Student ID, linked Google account, teacher invitation redemption, external notification consent and opt-out preferences, study reminder defaults, and scheduled account deletion.
_Avoid_: Profile settings, preferences tab
