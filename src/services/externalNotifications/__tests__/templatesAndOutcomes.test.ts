import { describe, expect, it } from 'vitest';
import {
    GROUP_VISIBILITY_NOTICE,
    ZALO_MAX_MESSAGE_LENGTH,
    buildHomeworkAppUrl,
    buildTeacherFailureAlert,
    renderNotificationTemplate,
    selectRetryTargets,
    summarizeDeliveryOutcomes,
    type DeliveryOutcomeRecord,
} from '../index';

describe('templates and authenticated links', () => {
    it.each(['group_class', 'group_saved', 'individual'] as const)(
        'renders sanitized, bounded homework update summaries for %s',
        (scope) => {
            const rendered = renderNotificationTemplate({
                eventKind: 'homework_updated',
                scope,
                values: {
                    className: '10A',
                    groupName: 'Study group',
                    homeworkTitle: 'Reading',
                    changeSummary: `  Added\u0000   two questions\n\n${'x'.repeat(400)}  `,
                    homeworkLink: '/student/homework/hw-update',
                },
                includesGroupDestination: scope !== 'individual',
            });

            expect(rendered.isValid).toBe(true);
            expect(rendered.text).toContain('Changes: Added two questions');
            expect(rendered.text).not.toMatch(/[\u0000-\u001F]/u);
            expect(rendered.text).not.toContain('  ');
            expect(rendered.text).toContain('x'.repeat(280 - 'Added two questions'.length - 1));
        },
    );

    it('removes the empty Changes clause when an update summary is absent', () => {
        for (const changeSummary of [undefined, ' \n\t ']) {
            const rendered = renderNotificationTemplate({
                eventKind: 'homework_updated',
                scope: 'individual',
                values: {
                    homeworkTitle: 'Reading',
                    changeSummary,
                    homeworkLink: '/student/homework/hw-update',
                },
                includesGroupDestination: false,
            });

            expect(rendered.isValid).toBe(true);
            expect(rendered.text).not.toContain('Changes:');
            expect(rendered.text).not.toMatch(/\.\s*\./u);
            expect(rendered.text).not.toMatch(/\s{2,}/u);
        }
    });

    it('builds standard role-authenticated homework links via buildRoute without tokens', () => {
        expect(buildHomeworkAppUrl('hw_123')).toBe('/student/homework/hw_123');
        expect(buildHomeworkAppUrl('hw_123', 'https://kahut1.web.app/')).toBe(
            'https://kahut1.web.app/student/homework/hw_123',
        );
        expect(() => buildHomeworkAppUrl('hw_123?token=secret')).toThrow();
    });

    it('renders generic group reminder with ignore wording and group visibility notice', () => {
        const link = buildHomeworkAppUrl('hw_99', 'https://kahut1.web.app');
        const rendered = renderNotificationTemplate({
            eventKind: 'homework_deadline_reminder',
            scope: 'group_class',
            values: {
                className: 'IELTS 6.5A',
                homeworkTitle: 'Reading Passage 2',
                dueDate: 'Dec 8, 2026 10:00',
                homeworkLink: link,
            },
            includesGroupDestination: true,
        });

        expect(rendered.isValid).toBe(true);
        expect(rendered.text).toContain('Please ignore if you already submitted.');
        expect(rendered.groupVisibilityNotice).toBe(GROUP_VISIBILITY_NOTICE);
    });

    it('rejects unsupported placeholders (including hyphenated), foreign hosts, tokenized links, and >2000 chars', () => {
        const badPlaceholder = renderNotificationTemplate({
            eventKind: 'homework_assigned',
            scope: 'individual',
            customTemplate: 'Hi {{student-name}}, open {{homeworkLink}}',
            values: { homeworkLink: buildHomeworkAppUrl('hw_4') },
            includesGroupDestination: false,
        });
        expect(badPlaceholder.isValid).toBe(false);
        expect(badPlaceholder.unsupportedPlaceholders).toEqual(['student-name']);

        const foreignLink = renderNotificationTemplate({
            eventKind: 'homework_assigned',
            scope: 'individual',
            values: {
                homeworkTitle: 'Quiz',
                dueDate: 'Tomorrow',
                homeworkLink: 'https://evil.example/student/homework/hw_4',
            },
            includesGroupDestination: false,
        });
        expect(foreignLink.isValid).toBe(false);

        const oversized = renderNotificationTemplate({
            eventKind: 'homework_assigned',
            scope: 'individual',
            customTemplate: 'A'.repeat(ZALO_MAX_MESSAGE_LENGTH + 1),
            values: {},
            includesGroupDestination: false,
            maxLength: 5000, // clamped to 2000
        });
        expect(oversized.isValid).toBe(false);
        expect(oversized.maxLength).toBe(ZALO_MAX_MESSAGE_LENGTH);
    });
});

describe('outcomes and safe idempotent retry', () => {
    it('summarizes completed, partial, skipped, and failed runs truthfully', () => {
        const completed = summarizeDeliveryOutcomes([
            {
                destinationKey: 'student:s1',
                destinationKind: 'zalo_private',
                studentId: 's1',
                status: 'accepted',
                attemptedAt: 100,
            },
            {
                destinationKey: 'student:s2',
                destinationKind: 'email_fallback',
                studentId: 's2',
                status: 'fallback_email',
                attemptedAt: 101,
            },
            {
                destinationKey: 'student:s3',
                destinationKind: 'zalo_private',
                studentId: 's3',
                status: 'opted_out',
                attemptedAt: 102,
            },
        ]);
        expect(completed.status).toBe('completed');
        expect(completed.truthfulNote).toContain('does not guarantee recipient read or delivery');

        const failed = summarizeDeliveryOutcomes([
            {
                destinationKey: 'group:g1',
                destinationKind: 'zalo_group',
                status: 'failed',
                attemptedAt: 100,
            },
        ]);
        expect(failed.status).toBe('failed');
        expect(failed.truthfulNote).toContain('homework assignment remains unaffected');
    });

    it('never retries destinations that ever reached accepted, fallback_email, or opted_out', () => {
        const history: DeliveryOutcomeRecord[] = [
            {
                destinationKey: 'student:s1',
                destinationKind: 'zalo_private',
                studentId: 's1',
                status: 'accepted',
                attemptedAt: 100,
            },
            {
                destinationKey: 'student:s1',
                destinationKind: 'zalo_private',
                studentId: 's1',
                status: 'failed',
                attemptedAt: 200, // out-of-order late failure must not trigger double-send
            },
            {
                destinationKey: 'student:s2',
                destinationKind: 'email_fallback',
                studentId: 's2',
                status: 'fallback_email',
                attemptedAt: 150,
            },
            {
                destinationKey: 'student:s3',
                destinationKind: 'zalo_private',
                studentId: 's3',
                status: 'opted_out',
                attemptedAt: 150,
            },
            {
                destinationKey: 'student:s4',
                destinationKind: 'zalo_private',
                studentId: 's4',
                status: 'failed',
                attemptedAt: 150,
            },
            {
                destinationKey: 'student:s5',
                destinationKind: 'zalo_private',
                studentId: 's5',
                status: 'skipped',
                attemptedAt: 150,
            },
        ];

        const targets = selectRetryTargets(history);
        expect(targets.map(t => t.destinationKey)).toEqual(['student:s4', 'student:s5']);
    });
});

describe('buildTeacherFailureAlert', () => {
    it('uses update-specific title and dedupe key for homework update failures', () => {
        const summary = summarizeDeliveryOutcomes([
            { destinationKey: 'student:s1', destinationKind: 'zalo_private', status: 'failed', attemptedAt: 1 },
        ]);
        const alert = buildTeacherFailureAlert({
            homeworkId: 'hw-update',
            homeworkTitle: 'Reading',
            runType: 'update',
            runId: 'run-9',
            summary,
        });
        expect(alert).toMatchObject({
            title: 'Homework update notification delivery issue',
            dedupeKey: 'ext-notif-alert:hw-update:update:run-9',
        });
    });

    it('emits at most one alert with Teacher Homework Detail link and skips non-failure runs', () => {
        const partialFailure = summarizeDeliveryOutcomes([
            {
                destinationKey: 'group:g1',
                destinationKind: 'zalo_group',
                status: 'accepted',
                attemptedAt: 100,
            },
            {
                destinationKey: 'student:s1',
                destinationKind: 'zalo_private',
                studentId: 's1',
                status: 'failed',
                attemptedAt: 101,
            },
        ]);

        const alert = buildTeacherFailureAlert({
            homeworkId: 'hw_77',
            homeworkTitle: 'Grammar Review',
            runType: 'deadline_reminder',
            runId: 'run-1',
            summary: partialFailure,
        });
        expect(alert?.link).toBe('/teacher/homework/hw_77');
        expect(alert?.dedupeKey).toBe('ext-notif-alert:hw_77:deadline_reminder:run-1');

        expect(
            buildTeacherFailureAlert({
                homeworkId: 'hw_77',
                homeworkTitle: 'Grammar Review',
                runType: 'deadline_reminder',
                summary: partialFailure,
                existingAlertSent: true,
            }),
        ).toBeNull();

        const acceptedAndSkippedOnly = summarizeDeliveryOutcomes([
            {
                destinationKey: 'group:g1',
                destinationKind: 'zalo_group',
                status: 'accepted',
                attemptedAt: 100,
            },
            {
                destinationKey: 'student:s2',
                destinationKind: 'zalo_private',
                studentId: 's2',
                status: 'skipped',
                attemptedAt: 101,
            },
        ]);
        expect(
            buildTeacherFailureAlert({
                homeworkId: 'hw_77',
                homeworkTitle: 'Grammar Review',
                runType: 'assignment',
                summary: acceptedAndSkippedOnly,
            }),
        ).toBeNull();
    });

    it('blocks disallowed origins in buildHomeworkAppUrl, requires homeworkLink when referenced, and prevents retry double-send across split student keys', () => {
        expect(() => buildHomeworkAppUrl('hw_1', 'https://evil.example')).toThrow(/disallowed/u);
        expect(buildHomeworkAppUrl('hw_1', 'http://localhost:5193')).toBe(
            'http://localhost:5193/student/homework/hw_1',
        );

        const missingLink = renderNotificationTemplate({
            eventKind: 'homework_assigned',
            scope: 'individual',
            values: { homeworkTitle: 'Unit 2', dueDate: 'Fri' },
            includesGroupDestination: false,
        });
        expect(missingLink.isValid).toBe(false);

        const retryTargets = selectRetryTargets([
            {
                destinationKey: 'zalo:s1',
                destinationKind: 'zalo_private',
                studentId: 's1',
                status: 'failed',
                attemptedAt: 100,
            },
            {
                destinationKey: 'email:s1',
                destinationKind: 'email_fallback',
                studentId: 's1',
                status: 'fallback_email',
                attemptedAt: 101,
            },
            {
                destinationKey: 'group:g1',
                destinationKind: 'zalo_group',
                status: 'failed',
                attemptedAt: 102,
            },
        ]);
        expect(retryTargets.map(r => r.destinationKey)).toEqual(['group:g1']);
    });
});
