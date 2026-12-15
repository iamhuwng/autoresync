const encoder = new TextEncoder();

export const NOTIFICATION_MAX_BYTES = 1024;
export const PERSON_NAME_MAX_BYTES = 80;
export const LABEL_MAX_BYTES = 120;

export const SAFE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
export const RESULT_ID_PATTERN = /^[A-Za-z0-9_%!~*'()-]{1,280}$/u;
export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

// Strips ASCII/Unicode controls, line separators, double quotes, and bidi controls including Arabic Letter Mark (U+061C).
const UNSAFE_DISPLAY_CHARS = /[\u0000-\u001F\u007F\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069\u2028\u2029"]+/gu;

const UTC_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export type CanonicalNotificationType = 'info' | 'success' | 'warning' | 'error' | 'feedback' | 'homework_reminder';

export interface CanonicalNotificationRecord {
    readonly id: string;
    readonly type: CanonicalNotificationType;
    readonly title: string;
    readonly message: string;
    readonly link: string;
    readonly createdAt: number;
    readonly read: boolean;
}

export const utf8ByteLength = (value: string): number => encoder.encode(value).byteLength;

export function truncateUtf8(value: string, maxBytes: number): string {
    if (maxBytes <= 0 || !value) return '';
    let bytes = 0;
    let out = '';
    for (const ch of value) {
        const chBytes = encoder.encode(ch).byteLength;
        if (bytes + chBytes > maxBytes) break;
        out += ch;
        bytes += chBytes;
    }
    return out.trim();
}

export function sanitizeDisplayText(value: unknown, maxBytes = LABEL_MAX_BYTES): string {
    if (typeof value !== 'string' || maxBytes <= 0) return '';
    const cleaned = value.replace(UNSAFE_DISPLAY_CHARS, ' ').replace(/\s+/gu, ' ').trim();
    return truncateUtf8(cleaned, maxBytes);
}

export function sanitizePersonName(value: unknown, maxBytes = PERSON_NAME_MAX_BYTES): string {
    if (typeof value !== 'string' || value.includes('@')) return '';
    return sanitizeDisplayText(value, maxBytes);
}

export function firstDisplayText(values: readonly unknown[], maxBytes = LABEL_MAX_BYTES): string {
    for (const value of values) {
        const cleaned = sanitizeDisplayText(value, maxBytes);
        if (cleaned) return cleaned;
    }
    return '';
}

export function firstPersonName(values: readonly unknown[], maxBytes = PERSON_NAME_MAX_BYTES): string {
    for (const value of values) {
        const cleaned = sanitizePersonName(value, maxBytes);
        if (cleaned) return cleaned;
    }
    return '';
}

export function formatUtcDate(timestampMs: unknown): string {
    if (typeof timestampMs !== 'number' || !Number.isSafeInteger(timestampMs) || timestampMs <= 0) return '';
    const date = new Date(timestampMs);
    if (Number.isNaN(date.getTime())) return '';
    return `${UTC_MONTHS[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

export function buildBoundedNotificationRecord(input: {
    id: string;
    type: CanonicalNotificationType;
    title: string;
    link: string;
    createdAt: number;
    renderMessage: (limits: { nameMaxBytes: number; labelMaxBytes: number }) => string;
}): CanonicalNotificationRecord | null {
    const tiers = [
        { nameMaxBytes: PERSON_NAME_MAX_BYTES, labelMaxBytes: LABEL_MAX_BYTES },
        { nameMaxBytes: 60, labelMaxBytes: 80 },
        { nameMaxBytes: 40, labelMaxBytes: 48 },
        { nameMaxBytes: 24, labelMaxBytes: 24 },
        { nameMaxBytes: 0, labelMaxBytes: 0 },
    ];
    for (const limits of tiers) {
        const record: CanonicalNotificationRecord = {
            id: input.id,
            type: input.type,
            title: input.title,
            message: input.renderMessage(limits),
            link: input.link,
            createdAt: input.createdAt,
            read: false,
        };
        if (utf8ByteLength(JSON.stringify(record)) <= NOTIFICATION_MAX_BYTES) {
            return record;
        }
    }
    return null;
}

export type NotificationTemplateInput =
    | { kind: 'homework-submitted'; studentName?: unknown; homeworkTitle?: unknown; sourceNameSnapshot?: unknown }
    | { kind: 'homework-reset'; homeworkTitle?: unknown; materialTitle?: unknown }
    | { kind: 'homework-reminder'; homeworkTitle?: unknown; materialTitle?: unknown }
    | {
        kind: 'study-reminder';
        targetKind: 'personal_event' | 'academic_obligation';
        title?: unknown;
        fallbackTitle?: unknown;
        leadMinutes?: number;
    }
    | { kind: 'teacher-schedule'; action: 'created' | 'updated' | 'canceled' | 'reminder'; eventTitle?: unknown; startAtMs: number }
    | { kind: 'thcs-homework-assigned'; homeworkTitle?: unknown; materialTitle?: unknown; dueDate?: unknown }
    | { kind: 'writing-submitted-teacher'; studentName?: unknown; fallbackStudentName?: unknown; taskTitle?: unknown; fallbackTaskTitle?: unknown }
    | { kind: 'writing-submitted-student'; taskTitle?: unknown; fallbackTaskTitle?: unknown }
    | { kind: 'class-join-pending-teacher'; studentName?: unknown; fallbackStudentName?: unknown; className?: unknown; classCode?: unknown }
    | { kind: 'class-join-pending-student'; className?: unknown; classCode?: unknown }
    | { kind: 'class-direct-add'; className?: unknown; classCode?: unknown }
    | { kind: 'class-approved'; className?: unknown; classCode?: unknown }
    | { kind: 'class-rejected'; className?: unknown; classCode?: unknown }
    | { kind: 'assignment-approved-teacher'; studentName?: unknown; fallbackStudentName?: unknown }
    | { kind: 'assignment-approved-student'; teacherName?: unknown; fallbackTeacherName?: unknown }
    | { kind: 'course-type-decided'; decision: 'approved' | 'rejected'; typeName?: unknown }
    | { kind: 'course-request-decided'; decision: 'approved' | 'denied'; requestType: 'join' | 'unenroll'; courseName?: unknown; fallbackCourseName?: unknown }
    | { kind: 'course-announcement-posted'; teacherName?: unknown; fallbackTeacherName?: unknown; announcementTitle?: unknown; courseName?: unknown }
    | { kind: 'result-completed'; testTitle?: unknown; sourceNameSnapshot?: unknown }
    | { kind: 'result-reviewed'; testTitle?: unknown; sourceNameSnapshot?: unknown }
    | { kind: 'feedback-saved'; teacherName?: unknown; testTitle?: unknown; sourceNameSnapshot?: unknown };

export type NotificationTemplateKind = NotificationTemplateInput['kind'];

export function getNotificationTemplateMeta(input: NotificationTemplateInput): {
    type: CanonicalNotificationType;
    title: string;
} {
    switch (input.kind) {
        case 'homework-submitted':
            return { type: 'info', title: 'Homework submitted' };
        case 'homework-reset':
            return { type: 'info', title: 'Homework reset' };
        case 'homework-reminder':
            return { type: 'homework_reminder', title: 'Homework reminder' };
        case 'study-reminder':
            return { type: 'info', title: 'Study reminder' };
        case 'teacher-schedule':
            return { type: 'info', title: {
                created: 'New scheduled event',
                updated: 'Scheduled event updated',
                canceled: 'Scheduled event canceled',
                reminder: 'Scheduled event reminder',
            }[input.action] };
        case 'thcs-homework-assigned':
            return { type: 'info', title: 'New THCS homework' };
        case 'writing-submitted-teacher':
            return { type: 'info', title: 'New writing submission' };
        case 'writing-submitted-student':
            return { type: 'success', title: 'Writing submitted' };
        case 'class-join-pending-teacher':
            return { type: 'info', title: 'New class request' };
        case 'class-join-pending-student':
            return { type: 'info', title: 'Class request pending' };
        case 'class-direct-add':
            return { type: 'info', title: 'Added to class' };
        case 'class-approved':
            return { type: 'info', title: 'Class request approved' };
        case 'class-rejected':
            return { type: 'info', title: 'Class request declined' };
        case 'assignment-approved-teacher':
            return { type: 'info', title: 'Student Request Approved' };
        case 'assignment-approved-student':
            return { type: 'info', title: 'New Teacher Assigned' };
        case 'course-type-decided':
            return {
                type: 'info',
                title: input.decision === 'approved' ? 'Course Type Approved' : 'Course Type Rejected',
            };
        case 'course-request-decided':
            return {
                type: 'info',
                title: input.decision === 'approved' ? 'Course Request Approved' : 'Course Request Declined',
            };
        case 'course-announcement-posted':
            return { type: 'info', title: 'New course announcement' };
        case 'result-completed':
            return { type: 'success', title: 'Test Complete' };
        case 'result-reviewed':
            return { type: 'success', title: 'Test Reviewed' };
        case 'feedback-saved':
            return { type: 'info', title: 'New Teacher Feedback' };
    }
}

export function renderNotificationMessage(
    input: NotificationTemplateInput,
    limits: { nameMaxBytes?: number; labelMaxBytes?: number } = {},
): string {
    const nameMax = limits.nameMaxBytes ?? PERSON_NAME_MAX_BYTES;
    const labelMax = limits.labelMaxBytes ?? LABEL_MAX_BYTES;

    switch (input.kind) {
        case 'homework-submitted': {
            const student = firstPersonName([input.studentName], nameMax) || 'A student';
            const title = firstDisplayText([input.homeworkTitle, input.sourceNameSnapshot], labelMax) || 'Homework';
            return `${student} submitted "${title}".`;
        }
        case 'homework-reset': {
            const title = firstDisplayText([input.homeworkTitle, input.materialTitle], labelMax) || 'Homework';
            return `Your teacher removed a homework attempt for "${title}". Open Homework to check your current status.`;
        }
        case 'homework-reminder': {
            const title = firstDisplayText([input.homeworkTitle, input.materialTitle], labelMax) || 'Homework';
            return `Your teacher reminded you to complete "${title}".`;
        }
        case 'study-reminder': {
            const title = firstDisplayText([input.title, input.fallbackTitle], labelMax);
            const isEvent = input.targetKind === 'personal_event';
            const verb = isEvent ? 'starts' : 'is due';
            let timing = 'is coming up';
            if (input.leadMinutes === 0) {
                timing = `${verb} now`;
            } else if (input.leadMinutes === 60) {
                timing = `${verb} in 1 hour`;
            } else if (typeof input.leadMinutes === 'number' && Number.isSafeInteger(input.leadMinutes) && input.leadMinutes > 0) {
                timing = `${verb} in ${input.leadMinutes} min`;
            }
            if (isEvent) {
                return title
                    ? `Study block "${title}" ${timing}.`
                    : `Your planned study session ${timing}.`;
            }
            return title
                ? `Homework "${title}" ${timing}.`
                : `Your homework ${timing}.`;
        }
        case 'teacher-schedule': {
            const title = firstDisplayText([input.eventTitle], labelMax) || 'Scheduled event';
            const when = new Intl.DateTimeFormat('en-GB', {
                timeZone: 'Asia/Ho_Chi_Minh', day: 'numeric', month: 'short', year: 'numeric',
                hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
            }).format(input.startAtMs);
            return input.action === 'canceled'
                ? `"${title}" on ${when} (Vietnam time) was canceled.`
                : `"${title}" starts on ${when} (Vietnam time).`;
        }
        case 'thcs-homework-assigned': {
            const title = firstDisplayText([input.homeworkTitle, input.materialTitle], labelMax) || 'THCS homework';
            const due = labelMax > 0 ? formatUtcDate(input.dueDate) : '';
            return due
                ? `Your teacher assigned "${title}" (due ${due}).`
                : `Your teacher assigned "${title}".`;
        }
        case 'writing-submitted-teacher': {
            const student = firstPersonName([input.studentName, input.fallbackStudentName], nameMax) || 'A student';
            const task = firstDisplayText([input.taskTitle, input.fallbackTaskTitle], labelMax) || 'Writing task';
            return `${student} submitted writing for "${task}".`;
        }
        case 'writing-submitted-student': {
            const task = firstDisplayText([input.taskTitle, input.fallbackTaskTitle], labelMax) || 'Writing task';
            return `Your writing submission for "${task}" has been received for review.`;
        }
        case 'class-join-pending-teacher': {
            const student = firstPersonName([input.studentName, input.fallbackStudentName], nameMax) || 'A student';
            const cls = firstDisplayText([input.className, input.classCode], labelMax);
            return cls ? `${student} requested to join "${cls}".` : `${student} requested to join a class.`;
        }
        case 'class-join-pending-student': {
            const cls = firstDisplayText([input.className, input.classCode], labelMax);
            return cls
                ? `Your request to join "${cls}" is awaiting approval.`
                : 'Your request to join this class is awaiting approval.';
        }
        case 'class-direct-add': {
            const cls = firstDisplayText([input.className, input.classCode], labelMax);
            return cls ? `You were added to "${cls}".` : 'You were added to a class.';
        }
        case 'class-approved': {
            const cls = firstDisplayText([input.className, input.classCode], labelMax);
            return cls
                ? `Your request to join "${cls}" was approved.`
                : 'Your request to join this class was approved.';
        }
        case 'class-rejected': {
            const cls = firstDisplayText([input.className, input.classCode], labelMax);
            return cls
                ? `Your request to join "${cls}" was declined.`
                : 'Your request to join this class was declined.';
        }
        case 'assignment-approved-teacher': {
            const student = firstPersonName([input.studentName, input.fallbackStudentName], nameMax);
            return student
                ? `Your request for ${student} was approved.`
                : 'Your request for a student was approved.';
        }
        case 'assignment-approved-student': {
            const teacher = firstPersonName([input.teacherName, input.fallbackTeacherName], nameMax);
            return teacher
                ? `${teacher} has been assigned as your teacher.`
                : 'A new teacher has been assigned to you.';
        }
        case 'course-type-decided': {
            const typeName = firstDisplayText([input.typeName], labelMax);
            const verdict = input.decision === 'approved' ? 'approved' : 'rejected';
            return typeName
                ? `Your course type request for "${typeName}" was ${verdict}.`
                : `Your request for a course type was ${verdict}.`;
        }
        case 'course-request-decided': {
            const course = firstDisplayText([input.courseName, input.fallbackCourseName], labelMax);
            const verb = input.requestType === 'join' ? 'join' : 'leave';
            const verdict = input.decision === 'approved' ? 'approved' : 'declined';
            return course
                ? `Your request to ${verb} "${course}" was ${verdict}.`
                : `Your request to ${verb} this course was ${verdict}.`;
        }
        case 'course-announcement-posted': {
            const teacher = firstPersonName([input.teacherName, input.fallbackTeacherName], nameMax) || 'Your teacher';
            const announcement = firstDisplayText([input.announcementTitle], labelMax);
            const course = firstDisplayText([input.courseName], labelMax);
            const announcementPart = announcement ? `"${announcement}"` : 'an announcement';
            const coursePart = course ? `"${course}"` : 'your course';
            return `${teacher} posted ${announcementPart} in ${coursePart}.`;
        }
        case 'result-completed': {
            const title = firstDisplayText([input.testTitle, input.sourceNameSnapshot], labelMax);
            return title ? `You completed "${title}". View your result.` : 'You completed this test. View your result.';
        }
        case 'result-reviewed': {
            const title = firstDisplayText([input.testTitle, input.sourceNameSnapshot], labelMax);
            return title
                ? `Your teacher reviewed your result for "${title}". View your score.`
                : 'Your teacher reviewed your test result. View your score.';
        }
        case 'feedback-saved': {
            const teacher = firstPersonName([input.teacherName], nameMax) || 'Your teacher';
            const title = firstDisplayText([input.testTitle, input.sourceNameSnapshot], labelMax);
            return title
                ? `${teacher} left feedback on "${title}".`
                : `${teacher} left feedback on your result.`;
        }
    }
}

export function buildCanonicalNotification(input: {
    id: string;
    link: string;
    createdAt: number;
    template: NotificationTemplateInput;
}): CanonicalNotificationRecord | null {
    const meta = getNotificationTemplateMeta(input.template);
    return buildBoundedNotificationRecord({
        id: input.id,
        type: meta.type,
        title: meta.title,
        link: input.link,
        createdAt: input.createdAt,
        renderMessage: limits => renderNotificationMessage(input.template, limits),
    });
}

const CANONICAL_KEYS = new Set(['id', 'type', 'title', 'message', 'link', 'createdAt', 'read']);

const MESSAGE_PATTERNS: Record<NotificationTemplateKind, RegExp> = {
    'teacher-schedule': /^"[^"]+" (?:starts on .+ \(Vietnam time\)|on .+ \(Vietnam time\) was canceled)\.$/u,
    'homework-submitted': /^.+ submitted ".+"\.$/u,
    'homework-reset': /^Your teacher removed a homework attempt(?: for ".+")?\. Open Homework to check your current status\.$/u,
    'homework-reminder': /^Your teacher reminded you to complete (?:"[^"]+"|your homework)\.$/u,
    'study-reminder': /^(?:Study block "[^"]+"|Your planned study session|Homework "[^"]+"|Your homework) (?:starts now|starts in \d+ min|starts in 1 hour|is due now|is due in \d+ min|is due in 1 hour|is coming up)\.$/u,
    'thcs-homework-assigned': /^Your teacher assigned (?:"[^"]+"(?: \(due [A-Z][a-z]{2} \d{1,2}, \d{4}\))?|new THCS homework)\.$/u,
    'writing-submitted-teacher': /^.+ submitted writing for (?:".+"|review)\.$/u,
    'writing-submitted-student': /^Your writing submission(?: for ".+")? has been received for review\.$/u,
    'class-join-pending-teacher': /^.+ requested to join (?:".+"|a class|your class)\.$/u,
    'class-join-pending-student': /^Your (?:request to join (?:".+"|this class)|class request) is awaiting approval\.$/u,
    'class-direct-add': /^You were added to (?:".+"|a class)\.$/u,
    'class-approved': /^Your (?:request to join (?:".+"|this class)|class request) was approved\.$/u,
    'class-rejected': /^Your (?:request to join (?:".+"|this class)|class request) was declined\.$/u,
    'assignment-approved-teacher': /^Your (?:request for .+|student request) was approved\.$/u,
    'assignment-approved-student': /^(?:.+ has been assigned as your teacher|A (?:new )?teacher has been assigned to you)\.$/u,
    'course-type-decided': /^Your (?:course type request(?: for ".+")?|request for a course type) was (?:approved|rejected)\.$/u,
    'course-request-decided': /^Your request to (?:join|leave) (?:".+"|this course|the course) was (?:approved|declined)\.$/u,
    'course-announcement-posted': /^.+ posted (?:".+"|an announcement) in (?:".+"|your course)\.$/u,
    'result-completed': /^You completed (?:".+"|this test|a test)\. View your result\.$/u,
    'result-reviewed': /^Your teacher reviewed your (?:result(?: for ".+")?|test result)\. View your score\.$/u,
    'feedback-saved': /^.+ left feedback on (?:".+"|your result)\.$/u,
};

/**
 * Verifies whether an existing RTDB inbox record after a 412 conditional PUT represents
 * a safe replay of the exact same occurrence (including entity renames between retries,
 * pre-cutover #303 rows before bidi hardening, or pre-cutover browser rows with legacy metadata),
 * without ever rewriting the record or clobbering `read: true`.
 */
export function isCompatibleNotificationReplay(
    saved: Record<string, unknown> | null,
    expected: CanonicalNotificationRecord,
    templateKind: NotificationTemplateKind,
): boolean {
    if (!saved) return false;
    if (saved.id !== expected.id
        || saved.type !== expected.type
        || saved.title !== expected.title
        || saved.link !== expected.link
        || saved.createdAt !== expected.createdAt
        || typeof saved.message !== 'string'
        || saved.message.length === 0
        || utf8ByteLength(saved.message) > NOTIFICATION_MAX_BYTES) {
        return false;
    }

    const keys = Object.keys(saved);
    const hasOnlyCanonicalKeys = keys.every(key => CANONICAL_KEYS.has(key));
    if (hasOnlyCanonicalKeys) {
        if (typeof saved.read !== 'boolean') return false;
        if (saved.message === expected.message) return true;
        return MESSAGE_PATTERNS[templateKind].test(saved.message);
    }

    // Pre-cutover browser-written RTDB row: carried `metadata` (with optional `read` boolean).
    const allowedLegacyKeys = keys.every(key => CANONICAL_KEYS.has(key) || key === 'metadata');
    if (!allowedLegacyKeys) return false;
    if (saved.read !== undefined && typeof saved.read !== 'boolean') return false;
    const metadata = saved.metadata;
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return false;
    return MESSAGE_PATTERNS[templateKind].test(saved.message);
}
