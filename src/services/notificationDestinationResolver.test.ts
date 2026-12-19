import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveNotificationDestination } from './notificationDestinationResolver';
import type { Notification } from '../types/notification.types';

const { mockGet, mockRef, mockGetDoc, mockResolveResultHandle } = vi.hoisted(() => ({
    mockGet: vi.fn(),
    mockRef: vi.fn(() => ({})),
    mockGetDoc: vi.fn(),
    mockResolveResultHandle: vi.fn(),
}));

vi.mock('./resultHandleClient', async () => {
    const actual = await vi.importActual<typeof import('./resultHandleClient')>('./resultHandleClient');
    return {
        ...actual,
        resolveResultHandle: (...args: unknown[]) => mockResolveResultHandle(...args),
    };
});

vi.mock('./reportingService', () => ({ reportingService: { reportError: vi.fn() } }));

vi.mock('firebase/database', () => ({
    equalTo: vi.fn(),
    get: mockGet,
    orderByChild: vi.fn(),
    query: vi.fn(() => ({})),
    ref: mockRef,
}));
vi.mock('firebase/firestore', () => ({
    doc: vi.fn(() => ({})),
    getDoc: mockGetDoc,
}));
vi.mock('./firebase', () => ({ auth: { currentUser: null }, database: {}, firestore: {} }));

const baseNotification = (overrides: Partial<Notification> = {}): Notification => ({
    id: 'notification-1',
    type: 'info',
    title: 'Notification',
    message: 'Open this item',
    read: false,
    createdAt: 1,
    ...overrides,
});

const studentContext = {
    userId: 'student-1',
    authUserId: 'student-1',
    currentPath: '/student/dashboard',
    role: 'student' as const,
};

const bookMetadata = {
    schemaVersion: 1 as const,
    kind: 'book' as const,
    contextType: 'book' as const,
    contextId: 'book-1',
    updateActionId: 'update-1',
    checkpointAvailable: true,
    deadlineClass: 'none' as const,
    actionClass: 'open' as const,
};

describe('notification destination resolver', () => {
    beforeEach(() => {
        mockGet.mockReset();
        mockRef.mockClear();
        mockGetDoc.mockReset();
        mockResolveResultHandle.mockReset();
    });

    it('allows a registered legacy route after auth validation', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student/dashboard' }),
            studentContext,
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'STUDENT_DASHBOARD',
            params: {},
        });
    });

    it('blocks arbitrary and external stored links', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({ link: 'https://attacker.invalid/collect' }),
            studentContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'invalid-link' });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/admin/secrets' }),
            studentContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'invalid-link' });
    });

    it('opens selected-teacher student history only through the teacher port', async () => {
        const notice = baseNotification({ link: '/teacher/student/student-1/history' });
        await expect(resolveNotificationDestination(notice, {
            userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/lobby', role: 'teacher',
        })).resolves.toEqual({ status: 'allowed', destination: 'TEACHER_STUDENT_HISTORY', params: { studentId: 'student-1' } });
        await expect(resolveNotificationDestination(notice, studentContext))
            .resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('blocks when the current auth user no longer owns the notification', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student/dashboard' }),
            { ...studentContext, authUserId: 'other-user' },
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('keeps student routes out of the teacher port', async () => {
        const teacherContext = {
            userId: 'teacher-1',
            authUserId: 'teacher-1',
            currentPath: '/teacher/grading',
            role: 'teacher' as const,
        };

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student/dashboard' }),
            teacherContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher/grading' }),
            teacherContext,
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'TEACHER_GRADING',
            params: {},
        });
    });

    it('keeps current teacher and student producer routes compatible', async () => {
        mockGet.mockResolvedValue({ exists: () => true, val: () => ({ createdBy: 'teacher-1' }) });
        mockGetDoc.mockResolvedValue({ exists: () => true, data: () => ({ context: { assigningTeacherId: 'teacher-1' } }) });
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher/classes/CLASS1' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/teacher/classes', role: 'teacher' },
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'TEACHER_CLASS_DETAIL',
            params: { classId: 'CLASS1' },
        });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher/courses' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/teacher/courses', role: 'teacher' },
        )).resolves.toEqual({ status: 'allowed', destination: 'TEACHER_COURSES', params: {} });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher/students' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/teacher/students', role: 'teacher' },
        )).resolves.toEqual({ status: 'allowed', destination: 'TEACHER_STUDENTS', params: {} });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher/grading/writing/-FirebasePushId12345' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/lobby', role: 'teacher' },
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'TEACHER_GRADING_DETAIL',
            params: { submissionId: '-FirebasePushId12345' },
        });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student/courses/course-1' }),
            {
                ...studentContext,
                currentPath: '/student/courses',
                readCurrentState: vi.fn().mockResolvedValue({ exists: true, authorized: true }),
            },
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'STUDENT_COURSE_DETAIL',
            params: { courseId: 'course-1' },
        });
    });

    it('checks active class membership for class notices and class-targeted homework', async () => {
        mockGet.mockResolvedValueOnce({ exists: () => true, val: () => ({ students: { 'student-1': { status: 'active' } } }) });
        await expect(resolveNotificationDestination(baseNotification({ link: '/student/classes/class-1' }), studentContext)).resolves.toMatchObject({ status: 'allowed' });
        mockGetDoc.mockResolvedValueOnce({ exists: () => true, data: () => ({ target: { type: 'class', classId: 'class-1' } }) });
        mockGet.mockResolvedValueOnce({ exists: () => true, val: () => ({ status: 'active' }) });
        await expect(resolveNotificationDestination(baseNotification({ link: '/student/homework/homework-1' }), studentContext)).resolves.toMatchObject({ status: 'allowed' });
        mockGet.mockResolvedValueOnce({ exists: () => true, val: () => ({ students: { 'student-1': { status: 'pending_approval' } } }) });
        await expect(resolveNotificationDestination(baseNotification({ link: '/student/classes/class-1' }), studentContext)).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('checks result ownership and assigned grading teacher before opening replayed notices', async () => {
        mockGet.mockResolvedValue({ exists: () => true, val: () => ({ studentId: 'other-student' }) });
        await expect(resolveNotificationDestination(baseNotification({ link: '/result/result-1' }), studentContext)).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
        mockGetDoc.mockResolvedValue({ exists: () => true, data: () => ({ context: { selectedTeacherId: 'other-teacher' } }) });
        await expect(resolveNotificationDestination(baseNotification({ link: '/teacher/grading/writing/submission-1' }), { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/lobby', role: 'teacher' })).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('fails closed for foreign teacher homework and course destinations', async () => {
        mockGetDoc.mockResolvedValueOnce({
            exists: () => true,
            data: () => ({ createdBy: 'other-teacher' }),
        });
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher/homework/homework-1' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/teacher/homework', role: 'teacher' },
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });

        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({ ownerId: 'other-teacher' }),
        });
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher/courses/course-1' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/teacher/courses', role: 'teacher' },
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('maps legacy course-announcement links only for active enrolled students', async () => {
        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({ ownerId: 'teacher-1' }),
        });
        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({
                enrollment: {
                    studentId: 'student-1',
                    courseId: 'course-1',
                    status: 'active',
                    expiresAt: 0,
                },
            }),
        });
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/courses/course-1/announcements/announcement-1' }),
            studentContext,
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'STUDENT_COURSE_DETAIL',
            params: { courseId: 'course-1' },
        });

        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({ ownerId: 'teacher-1' }),
        });
        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({
                enrollment: {
                    studentId: 'student-1',
                    courseId: 'other-course',
                    status: 'active',
                    expiresAt: 0,
                },
            }),
        });
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/courses/course-1/announcements/announcement-1' }),
            studentContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('canonicalizes the legacy student results producer link with live session state', async () => {
        const readCurrentState = vi.fn().mockResolvedValue({ exists: true, authorized: true });

        await expect(resolveNotificationDestination(
            baseNotification({
                link: '/student/results',
                metadata: { classId: 'class-1', sessionCode: 'SESSION123', testName: 'Reading' },
            }),
            { ...studentContext, readCurrentState },
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'STUDENT_TEST_RESULTS',
            params: { sessionCode: 'SESSION123' },
        });
        expect(readCurrentState).toHaveBeenCalledWith(expect.objectContaining({
            destination: 'STUDENT_TEST_RESULTS',
            params: { sessionCode: 'SESSION123' },
        }));
    });

    it('requires the authenticated student to be a session player for legacy results', async () => {
        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({ players: { 'student-1': { submittedAt: 1 } } }),
        });

        await expect(resolveNotificationDestination(
            baseNotification({
                link: '/student/results',
                metadata: { sessionCode: 'SESSION123' },
            }),
            studentContext,
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'STUDENT_TEST_RESULTS',
            params: { sessionCode: 'SESSION123' },
        });

        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({ players: { 'other-student': { submittedAt: 1 } } }),
        });

        await expect(resolveNotificationDestination(
            baseNotification({
                link: '/student/results',
                metadata: { sessionCode: 'SESSION123' },
            }),
            studentContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('rejects the legacy student results link without a safe session code', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({
                link: '/student/results',
                metadata: { sessionCode: '../private' },
            }),
            studentContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'invalid-link' });
    });

    it('fails closed as stale-destination for retired live-session destinations without reading RTDB', async () => {
        const readCurrentState = vi.fn().mockResolvedValue({
            exists: true,
            authorized: true,
            active: true,
        });
        const teacherContext = {
            userId: 'teacher-1',
            authUserId: 'teacher-1',
            currentPath: '/teacher/home',
            role: 'teacher' as const,
            readCurrentState,
        };

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student-wait/LIVE123' }),
            { ...studentContext, readCurrentState },
        )).resolves.toEqual({ status: 'blocked', reason: 'stale-destination' });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student-test/LIVE123' }),
            { ...studentContext, readCurrentState },
        )).resolves.toEqual({ status: 'blocked', reason: 'stale-destination' });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher-wait/LIVE123' }),
            teacherContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'stale-destination' });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher-test/LIVE123' }),
            teacherContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'stale-destination' });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher-test/LIVE123' }),
            { ...studentContext, readCurrentState },
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });

        expect(readCurrentState).not.toHaveBeenCalled();
        expect(mockRef).not.toHaveBeenCalled();
    });

    it('resolves a valid Book destination only after current-state authorization', async () => {
        const readCurrentState = vi.fn().mockResolvedValue({ exists: true, authorized: true });

        await expect(resolveNotificationDestination(
            baseNotification({ metadata: bookMetadata }),
            { ...studentContext, readCurrentState },
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'STUDENT_PRACTICE',
            params: { materialId: 'book-1' },
        });
    });

    it('fails closed without a trusted student Book projection reader', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({ metadata: bookMetadata }),
            studentContext,
        )).resolves.toEqual({
            status: 'blocked',
            reason: 'destination-state-unavailable',
        });
        expect(mockRef).not.toHaveBeenCalled();
    });

    it('applies the Book state gate to legacy teacher and student routes', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student/practice/book-1' }),
            studentContext,
        )).resolves.toEqual({
            status: 'blocked',
            reason: 'destination-state-unavailable',
        });

        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({ ownerId: 'other-teacher' }),
        });
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher/materials/books/book-1' }),
            {
                userId: 'teacher-1',
                authUserId: 'teacher-1',
                currentPath: '/teacher/materials',
                role: 'teacher',
            },
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('fails closed without a trusted Book Homework projection reader', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({
                metadata: { ...bookMetadata, contextType: 'book-homework' },
            }),
            { ...studentContext, role: 'student' },
        )).resolves.toEqual({
            status: 'blocked',
            reason: 'destination-state-unavailable',
        });
        expect(mockRef).not.toHaveBeenCalled();
    });

    it('denies teacher Book access when ownership is missing', async () => {
        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({ title: 'Book without owner' }),
        });

        await expect(resolveNotificationDestination(
            baseNotification({ metadata: bookMetadata }),
            {
                userId: 'teacher-1',
                authUserId: 'teacher-1',
                currentPath: '/teacher/materials/books/book-1',
                role: 'teacher',
            },
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('blocks stale or unauthorized Book destinations', async () => {
        const readCurrentState = vi.fn().mockResolvedValue({ exists: true, authorized: false });

        await expect(resolveNotificationDestination(
            baseNotification({ metadata: bookMetadata }),
            { ...studentContext, readCurrentState },
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('fails closed when live destination state is unavailable', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({ metadata: bookMetadata }),
            {
                ...studentContext,
                readCurrentState: vi.fn().mockRejectedValue(new Error('temporary read failure')),
            },
        )).resolves.toEqual({ status: 'blocked', reason: 'destination-state-unavailable' });
    });

    it('fails closed for malformed structured metadata', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({ metadata: { schemaVersion: 99, kind: 'book' } }),
            studentContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'invalid-metadata' });
    });

    it('allows 167+ byte and 280-byte Listening solo result IDs containing %2E for RESULT_DETAIL', async () => {
        const listeningResultId = 'listening_solo__course_material__student-1__material_cambridge_18_test_1__course_ielts_band_7__module_listening_section_4__attempt-2026-12-05T10%2E20%2E30Z-abcdef123456';
        expect(listeningResultId.length).toBeGreaterThanOrEqual(167);
        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({ studentId: 'student-1' }),
        });

        await expect(resolveNotificationDestination(
            baseNotification({ link: `/result/${listeningResultId}` }),
            studentContext,
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'RESULT_DETAIL',
            params: { resultId: listeningResultId },
        });
    });

    it('resolves /student/agenda study-reminder notifications for students only', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student/agenda' }),
            studentContext,
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'STUDENT_AGENDA',
            params: {},
        });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student/agenda' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/lobby', role: 'teacher' },
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('accepts buildRoute-encoded %252E Listening solo links while blocking raw/double/triple encoded traversal and malformed %25ZZ escapes', async () => {
        const listeningResultId = 'listening_solo__student-1__attempt-2026-12-05T10%2E20%2E30Z';
        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({ studentId: 'student-1' }),
        });

        await expect(resolveNotificationDestination(
            baseNotification({ link: `/result/${encodeURIComponent(listeningResultId)}` }),
            studentContext,
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'RESULT_DETAIL',
            params: { resultId: listeningResultId },
        });

        const rejectedLinks = [
            '/result/foo%2Fbar',
            '/result/foo%5Cbar',
            '/result/foo%00bar',
            '/result/foo%ZZbar',
            '/result/foo%2',
            '/result/foo%252Fbar',
            '/result/foo%255Cbar',
            '/result/foo%2500bar',
            '/result/foo%25252Fbar',
            '/result/foo%25ZZbar',
            '/result/foo%252',
        ];
        for (const badLink of rejectedLinks) {
            await expect(
                resolveNotificationDestination(baseNotification({ link: badLink }), studentContext),
            ).resolves.toEqual({ status: 'blocked', reason: 'invalid-link' });
        }
    });

    it('allows TEACHER_HOME for teachers and ADMIN_OVERVIEW for admins', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher/home' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/lobby', role: 'teacher' },
        )).resolves.toEqual({ status: 'allowed', destination: 'TEACHER_HOME', params: {} });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/admin/overview' }),
            { userId: 'admin-1', authUserId: 'admin-1', currentPath: '/admin/dashboard', role: 'admin' },
        )).resolves.toEqual({ status: 'allowed', destination: 'ADMIN_OVERVIEW', params: {} });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/admin/overview' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/teacher/home', role: 'teacher' },
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('resolves historical LEGACY_REDIRECTS notification links to their canonical routes with role and state checks', async () => {
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/admin/dashboard' }),
            { userId: 'admin-1', authUserId: 'admin-1', currentPath: '/admin/overview', role: 'admin' },
        )).resolves.toEqual({ status: 'allowed', destination: 'ADMIN_OVERVIEW', params: {} });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/admin/dashboard' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/teacher/home', role: 'teacher' },
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/lobby' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/teacher/home', role: 'teacher' },
        )).resolves.toEqual({ status: 'allowed', destination: 'TEACHER_MATERIALS', params: {} });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/teacher/grading/writing' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/teacher/home', role: 'teacher' },
        )).resolves.toEqual({ status: 'allowed', destination: 'TEACHER_GRADING', params: {} });

        const readCurrentState = vi.fn().mockResolvedValue({ exists: true, authorized: true });
        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student-test-results/SESSION123' }),
            { ...studentContext, readCurrentState },
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'STUDENT_TEST_RESULTS',
            params: { sessionCode: 'SESSION123' },
        });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student/solo-test/mat-9' }),
            { ...studentContext, readCurrentState },
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'STUDENT_PRACTICE',
            params: { materialId: 'mat-9' },
        });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/student/solo-test/mat-9' }),
            { userId: 'teacher-1', authUserId: 'teacher-1', currentPath: '/teacher/home', role: 'teacher', readCurrentState },
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });
    });

    it('accepts opaque rh1_ result handles (including > 512 chars) and resolves live authz via resultHandleClient', async () => {
        const { ResultHandleClientError } = await import('./resultHandleClient');
        const longOpaqueHandle = `rh1_k2_${'A'.repeat(620)}`;

        mockResolveResultHandle.mockResolvedValueOnce({ kind: 'rtdb_result', resultId: 'res-1' });
        await expect(resolveNotificationDestination(
            baseNotification({ link: `/result/${longOpaqueHandle}` }),
            studentContext,
        )).resolves.toEqual({
            status: 'allowed',
            destination: 'RESULT_DETAIL',
            params: { resultId: longOpaqueHandle },
        });
        expect(mockResolveResultHandle).toHaveBeenCalledWith(longOpaqueHandle);
        expect(mockGet).not.toHaveBeenCalled();

        mockResolveResultHandle.mockRejectedValueOnce(new ResultHandleClientError('forbidden', 403));
        await expect(resolveNotificationDestination(
            baseNotification({ link: `/result/${longOpaqueHandle}` }),
            studentContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'unauthorized' });

        mockResolveResultHandle.mockRejectedValueOnce(new ResultHandleClientError('not_found', 404));
        await expect(resolveNotificationDestination(
            baseNotification({ link: `/result/${longOpaqueHandle}` }),
            studentContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'stale-destination' });

        mockResolveResultHandle.mockRejectedValueOnce(new ResultHandleClientError('server_unavailable', 503));
        await expect(resolveNotificationDestination(
            baseNotification({ link: `/result/${longOpaqueHandle}` }),
            studentContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'destination-state-unavailable' });

        // Legacy raw ID > 512 chars or malformed %25 escape stays rejected
        await expect(resolveNotificationDestination(
            baseNotification({ link: `/result/${'r'.repeat(513)}` }),
            studentContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'invalid-link' });

        await expect(resolveNotificationDestination(
            baseNotification({ link: '/result/res%252f1' }),
            studentContext,
        )).resolves.toEqual({ status: 'blocked', reason: 'invalid-link' });
    });
});
