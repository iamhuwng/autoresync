import { describe, expect, it } from 'vitest';
import {
    buildCanonicalNotification,
    formatUtcDate,
    isCompatibleNotificationReplay,
    LABEL_MAX_BYTES,
    NOTIFICATION_MAX_BYTES,
    PERSON_NAME_MAX_BYTES,
    renderNotificationMessage,
    RESULT_ID_PATTERN,
    sanitizeDisplayText,
    sanitizePersonName,
    utf8ByteLength,
} from './notificationTemplates';

describe('notificationTemplates', () => {
    describe('sanitization and byte bounds', () => {
        it('strips control characters, quotes, line separators, and bidi controls including U+061C', () => {
            const dirty = '  "Minh\u0000\u0007\u061C\u202E\u2066\u2069\u200F\u2028\n\tTran"  ';
            expect(sanitizeDisplayText(dirty)).toBe('Minh Tran');
            expect(sanitizePersonName(dirty)).toBe('Minh Tran');
        });

        it('rejects email-like strings in person name slots', () => {
            expect(sanitizePersonName('student@example.com')).toBe('');
            expect(sanitizePersonName('Minh (minh@school.vn)')).toBe('');
            expect(sanitizePersonName('Minh Tran')).toBe('Minh Tran');
        });

        it('caps person names to 80 UTF-8 bytes and labels to 120 UTF-8 bytes without splitting multi-byte code points', () => {
            const vietnameseName = 'Nguyễn Thị Phương Thảo '.repeat(8);
            const boundedName = sanitizePersonName(vietnameseName);
            expect(utf8ByteLength(boundedName)).toBeLessThanOrEqual(PERSON_NAME_MAX_BYTES);
            expect(boundedName.includes('\uFFFD')).toBe(false);

            const emojiTitle = '📘'.repeat(50);
            const boundedTitle = sanitizeDisplayText(emojiTitle);
            expect(utf8ByteLength(boundedTitle)).toBeLessThanOrEqual(LABEL_MAX_BYTES);
            expect(boundedTitle.includes('\uFFFD')).toBe(false);
        });

        it('formats UTC dates deterministically', () => {
            expect(formatUtcDate(Date.UTC(2026, 11, 5, 14, 0, 0))).toBe('Dec 5, 2026');
            expect(formatUtcDate(0)).toBe('');
            expect(formatUtcDate(undefined)).toBe('');
        });
    });

    describe('all active notification templates and fallbacks', () => {
        it('renders personalized copy for every active notice kind', () => {
            expect(renderNotificationMessage({
                kind: 'homework-submitted',
                studentName: 'An Nguyen',
                homeworkTitle: 'Unit 4 Reading',
            })).toBe('An Nguyen submitted "Unit 4 Reading".');

            expect(renderNotificationMessage({
                kind: 'homework-reset',
                homeworkTitle: 'Unit 4 Reading',
            })).toBe('Your teacher removed a homework attempt for "Unit 4 Reading". Open Homework to check your current status.');

            expect(renderNotificationMessage({
                kind: 'homework-reminder',
                homeworkTitle: 'Unit 4 Reading',
            })).toBe('Your teacher reminded you to complete "Unit 4 Reading".');

            expect(renderNotificationMessage({
                kind: 'study-reminder',
                targetKind: 'personal_event',
                title: 'IELTS Reading Practice',
                leadMinutes: 15,
            })).toBe('Study block "IELTS Reading Practice" starts in 15 min.');

            expect(renderNotificationMessage({
                kind: 'study-reminder',
                targetKind: 'personal_event',
                title: 'Vocabulary Drill',
                leadMinutes: 0,
            })).toBe('Study block "Vocabulary Drill" starts now.');

            expect(renderNotificationMessage({
                kind: 'study-reminder',
                targetKind: 'academic_obligation',
                title: 'Unit 4 Reading',
                leadMinutes: 60,
            })).toBe('Homework "Unit 4 Reading" is due in 1 hour.');

            expect(renderNotificationMessage({
                kind: 'study-reminder',
                targetKind: 'academic_obligation',
                title: '',
                leadMinutes: 30,
            })).toBe('Your homework is due in 30 min.');

            expect(renderNotificationMessage({
                kind: 'thcs-homework-assigned',
                homeworkTitle: 'Grade 8 Mock 1',
                dueDate: Date.UTC(2026, 11, 20),
            })).toBe('Your teacher assigned "Grade 8 Mock 1" (due Dec 20, 2026).');

            expect(renderNotificationMessage({
                kind: 'thcs-homework-assigned',
                homeworkTitle: 'Grade 8 Mock 1',
            })).toBe('Your teacher assigned "Grade 8 Mock 1".');

            expect(renderNotificationMessage({
                kind: 'writing-submitted-teacher',
                studentName: 'Binh Le',
                taskTitle: 'Task 2 Essay',
            })).toBe('Binh Le submitted writing for "Task 2 Essay".');

            expect(renderNotificationMessage({
                kind: 'writing-submitted-student',
                taskTitle: 'Task 2 Essay',
            })).toBe('Your writing submission for "Task 2 Essay" has been received for review.');

            expect(renderNotificationMessage({
                kind: 'class-join-pending-teacher',
                studentName: 'Chi Pham',
                className: 'IELTS 7.0',
            })).toBe('Chi Pham requested to join "IELTS 7.0".');

            expect(renderNotificationMessage({
                kind: 'class-join-pending-student',
                className: 'IELTS 7.0',
            })).toBe('Your request to join "IELTS 7.0" is awaiting approval.');

            expect(renderNotificationMessage({
                kind: 'class-direct-add',
                className: 'IELTS 7.0',
            })).toBe('You were added to "IELTS 7.0".');

            expect(renderNotificationMessage({
                kind: 'class-approved',
                className: 'IELTS 7.0',
            })).toBe('Your request to join "IELTS 7.0" was approved.');

            expect(renderNotificationMessage({
                kind: 'class-rejected',
                className: 'IELTS 7.0',
            })).toBe('Your request to join "IELTS 7.0" was declined.');

            expect(renderNotificationMessage({
                kind: 'assignment-approved-teacher',
                studentName: 'Dung Hoang',
            })).toBe('Your request for Dung Hoang was approved.');

            expect(renderNotificationMessage({
                kind: 'assignment-approved-student',
                teacherName: 'Ms. Lan',
            })).toBe('Ms. Lan has been assigned as your teacher.');

            expect(renderNotificationMessage({
                kind: 'course-type-decided',
                decision: 'approved',
                typeName: 'IELTS Speaking',
            })).toBe('Your course type request for "IELTS Speaking" was approved.');

            expect(renderNotificationMessage({
                kind: 'course-type-decided',
                decision: 'rejected',
                typeName: 'IELTS Speaking',
            })).toBe('Your course type request for "IELTS Speaking" was rejected.');

            expect(renderNotificationMessage({
                kind: 'course-request-decided',
                decision: 'approved',
                requestType: 'join',
                courseName: 'Listening Intensive',
            })).toBe('Your request to join "Listening Intensive" was approved.');

            expect(renderNotificationMessage({
                kind: 'course-request-decided',
                decision: 'denied',
                requestType: 'unenroll',
                courseName: 'Listening Intensive',
            })).toBe('Your request to leave "Listening Intensive" was declined.');

            expect(renderNotificationMessage({
                kind: 'course-announcement-posted',
                teacherName: 'Mr. Tuan',
                announcementTitle: 'Mock exam schedule',
                courseName: 'IELTS Band 7',
            })).toBe('Mr. Tuan posted "Mock exam schedule" in "IELTS Band 7".');

            expect(renderNotificationMessage({
                kind: 'result-completed',
                testTitle: 'Cambridge 18 Test 1',
            })).toBe('You completed "Cambridge 18 Test 1". View your result.');

            expect(renderNotificationMessage({
                kind: 'result-reviewed',
                testTitle: 'Cambridge 18 Test 1',
            })).toBe('Your teacher reviewed your result for "Cambridge 18 Test 1". View your score.');

            expect(renderNotificationMessage({
                kind: 'feedback-saved',
                teacherName: 'Ms. Hoa',
                testTitle: 'Cambridge 18 Test 1',
            })).toBe('Ms. Hoa left feedback on "Cambridge 18 Test 1".');
        });

        it('falls back safely when display names are missing or email-like', () => {
            expect(renderNotificationMessage({
                kind: 'class-join-pending-teacher',
                studentName: 'student@test.com',
                className: '',
                classCode: 'CLS101',
            })).toBe('A student requested to join "CLS101".');

            expect(renderNotificationMessage({
                kind: 'class-join-pending-teacher',
                studentName: 'student@test.com',
                className: '',
                classCode: '',
            })).toBe('A student requested to join a class.');

            expect(renderNotificationMessage({
                kind: 'assignment-approved-teacher',
                studentName: 'student@test.com',
            })).toBe('Your request for a student was approved.');

            expect(renderNotificationMessage({
                kind: 'assignment-approved-student',
                teacherName: 'teacher@test.com',
            })).toBe('A new teacher has been assigned to you.');

            expect(renderNotificationMessage({
                kind: 'course-announcement-posted',
                teacherName: 'teacher@test.com',
                announcementTitle: '',
                courseName: '',
            })).toBe('Your teacher posted an announcement in your course.');

            expect(renderNotificationMessage({
                kind: 'feedback-saved',
                teacherName: 'teacher@test.com',
                testTitle: '',
            })).toBe('Your teacher left feedback on your result.');
        });
    });

    describe('1024-byte serialized fitting and RESULT_ID boundaries', () => {
        it('fits a 280-byte Listening solo result ID with long display names and backslash escaping under 1024 bytes', () => {
            const resultId = `listening_solo__course_material__${'a'.repeat(230)}%2E01`;
            expect(resultId.length).toBeLessThanOrEqual(280);
            expect(RESULT_ID_PATTERN.test(resultId)).toBe(true);

            const eventId = '11111111-2222-4333-8444-555555555555';
            const notice = buildCanonicalNotification({
                id: `ordinary_feedback_${resultId}_${eventId}`,
                link: `/result/${resultId}`,
                createdAt: 1765000000000,
                template: {
                    kind: 'feedback-saved',
                    teacherName: `Teacher \\ ${'Nguyễn '.repeat(20)}`,
                    testTitle: `Title \\ ${'IELTS Listening Practice '.repeat(10)}`,
                },
            });

            expect(notice).not.toBeNull();
            expect(utf8ByteLength(JSON.stringify(notice))).toBeLessThanOrEqual(NOTIFICATION_MAX_BYTES);
            expect(notice!.message).toContain('left feedback on');
        });

        it('keeps study-reminder distinct from teacher homework-reminder, bounded <= 1024 bytes, and replay-compatible', () => {
            const eventReminder = buildCanonicalNotification({
                id: 'sr_0123456789abcdef0123456789abcdef',
                link: '/student/agenda',
                createdAt: 1765000000000,
                template: {
                    kind: 'study-reminder',
                    targetKind: 'personal_event',
                    title: 'Ôn tập IELTS Reading '.repeat(20),
                    leadMinutes: 15,
                },
            })!;
            expect(eventReminder).not.toBeNull();
            expect(eventReminder.type).toBe('info');
            expect(eventReminder.title).toBe('Study reminder');
            expect(eventReminder.link).toBe('/student/agenda');
            expect(utf8ByteLength(JSON.stringify(eventReminder))).toBeLessThanOrEqual(NOTIFICATION_MAX_BYTES);

            const homeworkReminder = buildCanonicalNotification({
                id: 'sr_fedcba9876543210fedcba9876543210',
                link: '/student/homework/hw_123',
                createdAt: 1765000000000,
                template: {
                    kind: 'study-reminder',
                    targetKind: 'academic_obligation',
                    title: 'Unit 4 Reading',
                    leadMinutes: 60,
                },
            })!;
            expect(homeworkReminder.type).toBe('info');
            expect(homeworkReminder.title).toBe('Study reminder');
            expect(homeworkReminder.message).toBe('Homework "Unit 4 Reading" is due in 1 hour.');

            expect(isCompatibleNotificationReplay(
                { ...eventReminder, read: true },
                eventReminder,
                'study-reminder',
            )).toBe(true);
            expect(isCompatibleNotificationReplay(
                { ...homeworkReminder, message: 'Homework "Renamed Homework" is due in 1 hour.', read: true },
                homeworkReminder,
                'study-reminder',
            )).toBe(true);
        });
    });

    describe('occurrence-invariant 412 replay matching', () => {
        it('accepts renamed class/student replay without rewriting and preserves read: true', () => {
            const expected = buildCanonicalNotification({
                id: 'ordinary_class_join-pending_class-1_student-1_1000',
                link: '/teacher/classes/class-1',
                createdAt: 1000,
                template: {
                    kind: 'class-join-pending-teacher',
                    studentName: 'Renamed Student',
                    className: 'Renamed Class',
                },
            })!;

            const savedRenamed = {
                ...expected,
                message: 'Original Student requested to join "Original Class".',
                read: true,
            };
            expect(isCompatibleNotificationReplay(savedRenamed, expected, 'class-join-pending-teacher')).toBe(true);
        });

        it('accepts pre-cutover legacy metadata rows as compatible replays', () => {
            const expected = buildCanonicalNotification({
                id: 'ordinary_class_direct-add_class-1_student-1_1000',
                link: '/student/dashboard',
                createdAt: 1000,
                template: { kind: 'class-direct-add', className: 'IELTS 7.0' },
            })!;

            const legacyRow = {
                id: expected.id,
                type: expected.type,
                title: expected.title,
                message: 'You were added to a class.',
                link: expected.link,
                createdAt: expected.createdAt,
                read: true,
                metadata: { eventKind: 'ordinary-class', action: 'direct-add' },
            };
            expect(isCompatibleNotificationReplay(legacyRow, expected, 'class-direct-add')).toBe(true);
        });

        it('rejects tampered message, wrong link, or wrong createdAt as conflict', () => {
            const expected = buildCanonicalNotification({
                id: 'ordinary_class_direct-add_class-1_student-1_1000',
                link: '/student/dashboard',
                createdAt: 1000,
                template: { kind: 'class-direct-add', className: 'IELTS 7.0' },
            })!;

            expect(isCompatibleNotificationReplay(
                { ...expected, message: 'Click https://evil.example now!' },
                expected,
                'class-direct-add',
            )).toBe(false);
            expect(isCompatibleNotificationReplay(
                { ...expected, link: '/teacher/dashboard' },
                expected,
                'class-direct-add',
            )).toBe(false);
            expect(isCompatibleNotificationReplay(
                { ...expected, createdAt: 1001 },
                expected,
                'class-direct-add',
            )).toBe(false);
        });
    });

    describe('email rejection before truncation', () => {
        it('rejects >80-byte email-like display names before truncating', () => {
            const longEmail = `${'a'.repeat(85)}@example.com`;
            expect(sanitizePersonName(longEmail)).toBe('');
            const notice = buildCanonicalNotification({
                id: 'ordinary_class_join-pending_c1_s1_1000',
                link: '/teacher/classes/c1',
                createdAt: 1000,
                template: {
                    kind: 'class-join-pending-teacher',
                    studentName: longEmail,
                    className: 'IELTS 7',
                },
            })!;
            expect(notice.message).toBe('A student requested to join "IELTS 7".');
        });
    });
});
