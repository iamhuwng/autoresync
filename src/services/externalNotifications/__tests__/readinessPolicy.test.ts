import { describe, expect, it } from 'vitest';
import {
    evaluateReadiness,
    resolveNotificationPlan,
    resolveRuntimeEmailFallback,
    type GroupConnection,
    type StudentRecipientProfile,
} from '../index';

const NOW = Date.UTC(2026, 11, 7, 10, 0, 0);
const IN_48H = NOW + 48 * 60 * 60 * 1000;

const VERIFIED_GROUP: GroupConnection = {
    destinationId: 'zalo-grp-1',
    status: 'verified',
    displayName: 'Grade 8A Parents & Students',
    linkedByTeacherId: 'teacher-1',
    verifiedAt: NOW - 10_000,
};

function makeStudent(
    studentId: string,
    overrides: Partial<StudentRecipientProfile> = {},
): StudentRecipientProfile {
    return {
        studentId,
        displayName: `Student ${studentId}`,
        privateConnection: {
            destinationId: `zalo-u-${studentId}`,
            status: 'verified',
            confirmedByStudentAt: NOW - 10_000,
        },
        verifiedEmail: `${studentId}@pilot.example`,
        ...overrides,
    };
}

describe('evaluateReadiness', () => {
    it('returns compact ready summary with informational group visibility notice when ready', () => {
        const plan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1'] },
            dueAt: IN_48H,
            now: NOW,
        });

        const report = evaluateReadiness({
            plan,
            groupConnection: VERIFIED_GROUP,
            students: [makeStudent('s1')],
            now: NOW,
        });

        expect(report.ready).toBe(true);
        expect(report.groupReady).toBe(true);
        expect(report.compactSummary).toContain('Grade 8A');
        expect(report.warnings.map(w => w.code)).toEqual(['group_visibility_notice']);
    });

    it('falls back to verified email for Zalo-only opt-out and includes email fallback count in both-mode summary', () => {
        const plan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1', 's2'] },
            overrides: { deliveryMode: 'both', emailFallbackEnabled: true },
            dueAt: IN_48H,
            now: NOW,
        });

        const report = evaluateReadiness({
            plan,
            groupConnection: VERIFIED_GROUP,
            students: [
                makeStudent('s1'),
                makeStudent('s2', { preferences: { zaloOptOut: true, emailOptOut: false } }),
            ],
            now: NOW,
        });

        expect(report.ready).toBe(true);
        expect(report.readyPrivateCount).toBe(1);
        expect(report.emailFallbackCount).toBe(1);
        expect(report.optedOutCount).toBe(0);
        expect(report.compactSummary).toContain('1 Zalo + 1 email fallback');
    });

    it('reports structured warnings for expired group, unconfirmed/opted-out/unreachable students', () => {
        const plan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'class', classId: 'c1', studentIds: ['s1', 's2', 's3', 's4'] },
            overrides: { deliveryMode: 'both', emailFallbackEnabled: true },
            dueAt: IN_48H,
            now: NOW,
        });

        const report = evaluateReadiness({
            plan,
            groupConnection: { ...VERIFIED_GROUP, status: 'expired' },
            students: [
                makeStudent('s1'),
                makeStudent('s2', {
                    privateConnection: {
                        status: 'pending_confirmation',
                        contactDetail: { value: '0901234567' },
                    },
                    verifiedEmail: 's2@pilot.example',
                }),
                makeStudent('s3', { preferences: { zaloOptOut: true, emailOptOut: true } }),
                makeStudent('s4', {
                    privateConnection: { status: 'unlinked' },
                    verifiedEmail: undefined,
                    unverifiedContactEmail: 'unverified@example.com',
                }),
            ],
            now: NOW,
        });

        expect(report.ready).toBe(false);
        expect(report.readyPrivateCount).toBe(1);
        expect(report.emailFallbackCount).toBe(1);
        expect(report.optedOutCount).toBe(1);
        expect(report.unreachableCount).toBe(1);
        expect(report.warnings.map(w => w.code)).toEqual(
            expect.arrayContaining([
                'group_visibility_notice',
                'expired_group_connection',
                'unconfirmed_student',
                'student_opted_out',
                'no_reachable_destination',
            ]),
        );
    });

    it('ignores out-of-audience profiles, flags missing profiles, and requires destinationId + student confirmation', () => {
        const plan = resolveNotificationPlan({
            eventKind: 'homework_assigned',
            audience: { kind: 'students', studentIds: ['s1', 's2'] },
            overrides: { emailFallbackEnabled: false },
            dueAt: IN_48H,
            now: NOW,
        });

        const report = evaluateReadiness({
            plan,
            students: [
                makeStudent('s1', {
                    privateConnection: { status: 'verified', destinationId: undefined },
                }),
                makeStudent('outsider-99'),
            ],
            now: NOW,
        });

        expect(report.ready).toBe(false);
        expect(report.readyPrivateCount).toBe(0);
        expect(report.unreachableCount).toBe(2);
        expect(report.warnings.map(w => w.code)).toContain('unconfirmed_student');
        expect(report.warnings.map(w => w.code)).toContain('no_reachable_destination');
    });
});

describe('resolveRuntimeEmailFallback', () => {
    it('enforces skip, group-only teacher alert, and individual verified email fallback rules', () => {
        const student = makeStudent('s1');

        expect(
            resolveRuntimeEmailFallback({
                deliveryMode: 'none',
                emailFallbackEnabled: true,
                destinationKind: 'zalo_private',
                student,
                now: NOW,
            }),
        ).toMatchObject({ shouldFallbackToEmail: false, notifyTeacher: false });

        expect(
            resolveRuntimeEmailFallback({
                deliveryMode: 'group',
                emailFallbackEnabled: true,
                destinationKind: 'zalo_group',
                now: NOW,
            }),
        ).toMatchObject({ shouldFallbackToEmail: false, notifyTeacher: true });

        expect(
            resolveRuntimeEmailFallback({
                deliveryMode: 'individual',
                emailFallbackEnabled: true,
                destinationKind: 'zalo_private',
                student,
                now: NOW,
            }),
        ).toMatchObject({ shouldFallbackToEmail: true, emailAddress: 's1@pilot.example' });

        expect(
            resolveRuntimeEmailFallback({
                deliveryMode: 'individual',
                emailFallbackEnabled: true,
                destinationKind: 'zalo_private',
                student: makeStudent('s2', { preferences: { emailOptOut: true } }),
                now: NOW,
            }),
        ).toMatchObject({ shouldFallbackToEmail: false, notifyTeacher: true });
    });
});
