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
A student's personal schedule combining read-only homework deadline markers with student-created personal events; it never includes teacher timetables or pre-scheduled live sessions.
_Avoid_: Class schedule, teacher calendar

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

## Class schedule & attendance

**Class term**:
The bounded start and end dates (`Asia/Ho_Chi_Minh`) defining when a class runs, how many regular sessions are planned, and when new student joins close; can be extended or carried forward via Smart Reuse.
_Avoid_: Subscription period, class expiry

**Studying schedule**:
A class's weekly timetable of one or more recurring day-and-time slots across its class term, generating the class's regular sessions on the teacher calendar and enrolled students' views.
_Avoid_: Ad-hoc event list, personal agenda

**Schedule exception**:
A single-session adjustment to a class's studying schedule: **Day off** (canceling a regular session, optionally paired with a make-up), **Rescheduled** (moving a session to a different date or time), **Make-up** (a session added to replace a Day off), or **Extra** (an additional class session).
_Avoid_: Timetable override, ad-hoc deletion

**Class attendance**:
The per-session record of student participation in a class, recorded through **Roll-call** (marking each student Present, Late, Absent, or Excused, with optional per-student notes) and summarized in the ledger by **Attendance rate** (`(Present + Late) / (Present + Late + Absent)`) alongside explicit `P / L / A / E` counts.
_Avoid_: Module attendance, participation score

**Completed class**:
A term-managed class whose class term end date has passed; new student joins and new assignments stop while past results, delivered books, in-flight homework submissions, feedback, attendance history, and extend or reuse actions remain available.
_Avoid_: Archived class, expired class

**Smart Reuse**:
The two-step flow for starting a class's next term by creating a new class with an updated term and studying schedule while selectively carrying forward linked courses (with fresh progress) and registered students.
_Avoid_: Class clone, duplicate class

**Session lesson note**:
A short, optional teacher note attached to one scheduled class session (such as lesson topic or materials covered), hidden on canceled Day off sessions and shown read-only to enrolled students and on archived classes.
_Avoid_: Student attendance note, class description

## Retirement & review boundaries

**Retired Feature**:
A former product capability that cannot create, assign, launch, or review new work. Historical records may remain for retention purposes.
_Avoid_: Removed feature, deprecated feature

**Retirement Notice**:
A static page explaining that a requested feature is retired and directing the user to a supported destination.
_Avoid_: Error page, tombstone

**Obsolete Source**:
A stored media source that is no longer authorized for upload, playback, validation, or new use.
_Avoid_: Deprecated source, legacy source

**Application Purge**:
Permanent deletion of a material and its references from LuyenTap-owned storage. Externally owned source files are outside this boundary.
_Avoid_: Asset purge, provider cleanup

**Reading V1**:
The retired IELTS Reading implementation that predates the explicit Reading V2 delivery engine.
_Avoid_: Reading, legacy Reading

**Reading V2**:
The supported IELTS Reading implementation identified by an explicit Reading V2 source or delivery-engine marker.
_Avoid_: New Reading, current Reading

**Historical Record**:
Retained data from a retired feature that is not available through active product runtime or result-review flows.
_Avoid_: Orphaned data, dead data

**Academic Result**:
A completed student submission retained as an academic record independently of the continued availability of its source material.
_Avoid_: Material result, session artifact

**Session Closure**:
The transition of an active live session to its normal ended state without deleting its record or completed results.
_Avoid_: Session purge, session deletion

**Answer Review**:
A review reconstructed from a saved academic result, including recorded answers, correctness, scores, and feedback.
_Avoid_: Full review, source review

**Source Review**:
A review that also requires original material context such as passages, question wording, options, images, or audio.
_Avoid_: Answer review, result review

## Assessment integrity

**Assessment Integrity**:
The safeguards that protect fair scoring and record quiet activity context for teacher review without automatically failing students.
_Avoid_: Anti-cheat, proctoring

**Integrity Mode**:
The policy frozen onto an Attempt when a student starts: `Open` (unmonitored self-study or open-book homework), `Monitored` (quiet homework recording with an external paste guard), or `Exam` (reserved for future Live Sessions).
_Avoid_: Anti-cheat preset, proctoring level, security mode

**Integrity Summary**:
The teacher-only post-submission record of a Monitored Attempt's activity level and supporting timeline, kept private from students, peers, and external notifications.
_Avoid_: Cheat report, violation log, student penalty record

**Integrity Level**:
The compact three-tier teacher indicator (`Clear`, `Notice`, or `High`) shown on a Monitored submission row to signal whether recorded activity warrants a closer look; `Clear` means no recorded signals, never proof of clean conduct, and `High` never proves misconduct.
_Avoid_: Violation level, cheat score, risk flag

**Integrity Report**:
The full teacher-only breakdown opened on demand from an Integrity Level indicator, showing recorded away-time, Extended Exits, total exits, blocked paste/input events, telemetry completeness, and any Writing Timeline.
_Avoid_: Violation detail modal, cheat audit

**Writing Timeline**:
A coarse sequence of periodic word-count and active-typing snapshots shown inside a Monitored IELTS Writing Integrity Report as drafting context, without storing keystrokes or essay drafts.
_Avoid_: Keystroke log, session replay, authorship proof

**Integrity Accommodation**:
A teacher-assigned exemption for a student who requires assistive or external tools, relaxing input/paste guards and marking the teacher-only Integrity Report with accommodation context while keeping accommodation labels hidden from student UI and student-readable records.
_Avoid_: Cheat bypass, whitelist, disability tag

**Extended Exit**:
A continuous absence of 10 seconds or longer from a Monitored homework screen, tracked separately from brief accidental notification slips (1.5–9.9 seconds) and total exits.
_Avoid_: Tab violation, screen-leave strike
