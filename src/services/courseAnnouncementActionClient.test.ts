import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    get: vi.fn(),
    token: vi.fn(),
    user: { uid: 'teacher-1', getIdToken: vi.fn() },
}));
vi.mock('firebase/auth', () => ({ getAuth: () => ({ currentUser: mocks.user }) }));
vi.mock('firebase/database', () => ({
    ref: (_db: unknown, path = '') => ({ path }),
    get: mocks.get,
    query: (value: unknown) => value,
    orderByChild: (value: string) => value,
    equalTo: (value: string) => value,
}));
vi.mock('./firebase', () => ({ database: {} }));
import { notifyCourseAnnouncementCommitted } from './courseAnnouncementActionClient';

const source = { id: 'announcement-1', courseId: 'course-1', teacherId: 'teacher-1', createdAt: 1000 };
const audience = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, index) => [
    `enroll-${index}`,
    {
        id: `enroll-${index}`,
        studentId: `student-${String(index).padStart(3, '0')}`,
        courseId: 'course-1',
        status: 'active',
        enrolledAt: 500,
        expiresAt: 0,
    },
]));
const snapshot = (value: unknown) => ({ val: () => value });

describe('course announcement /events driver', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv('VITE_HOMEWORK_NOTIFICATION_URL', 'https://notify.example');
        mocks.user.getIdToken.mockResolvedValue('teacher-token');
        mocks.get.mockImplementation(({ path }: { path: string }) => Promise.resolve(snapshot(
            path.startsWith('course_announcements/') ? source
                : path.startsWith('courses/') ? 'teacher-1' : audience(10),
        )));
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.restoreAllMocks();
    });

    it('sends bounded keyed enrollmentIds pages (<= 8 per page, <= 480 B) to /events', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
            const body = JSON.parse(String(init?.body)) as { enrollmentIds: string[] };
            expect(new TextEncoder().encode(String(init?.body)).byteLength).toBeLessThanOrEqual(480);
            expect(body.enrollmentIds.length).toBeLessThanOrEqual(8);
            return new Response(JSON.stringify({
                status: 'created',
                outcomes: body.enrollmentIds.map(enrollmentId => ({ enrollmentId, status: 'created' })),
            }), { status: 200 });
        });

        const result = await notifyCourseAnnouncementCommitted('announcement-1');
        expect(result).toEqual({ status: 'written', delivered: 10, failed: 0, unknown: 0, unattempted: 0 });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        const firstPayload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
        expect(firstPayload).toEqual({
            kind: 'course-announcement-posted',
            eventId: 'announcement-1',
            enrollmentIds: ['enroll-0', 'enroll-1', 'enroll-2', 'enroll-3', 'enroll-4', 'enroll-5', 'enroll-6', 'enroll-7'],
        });
    });

    it('stops on a failed page and reports exact failed and unattempted counts', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response(JSON.stringify({ status: 'ordinary_denied' }), { status: 403 }),
        );

        expect(await notifyCourseAnnouncementCommitted('announcement-1')).toEqual({
            status: 'failed',
            delivered: 0,
            failed: 8,
            unknown: 0,
            unattempted: 2,
            code: 'ordinary_denied',
        });
    });

    it('enforces the 20-page (160 recipient) single-window budget with exact unattempted remainder', async () => {
        vi.useFakeTimers();
        mocks.get.mockImplementation(({ path }: { path: string }) => Promise.resolve(snapshot(
            path.startsWith('course_announcements/') ? source
                : path.startsWith('courses/') ? 'teacher-1' : audience(165),
        )));
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
            const body = JSON.parse(String(init?.body)) as { enrollmentIds: string[] };
            return new Response(JSON.stringify({
                status: 'created',
                outcomes: body.enrollmentIds.map(enrollmentId => ({ enrollmentId, status: 'created' })),
            }), { status: 200 });
        });

        const promise = notifyCourseAnnouncementCommitted('announcement-1');
        await vi.runAllTimersAsync();
        expect(await promise).toEqual({
            status: 'failed',
            delivered: 160,
            failed: 0,
            unknown: 0,
            unattempted: 5,
            code: 'notification_event_budget',
        });
        expect(fetchMock).toHaveBeenCalledTimes(20);
        vi.useRealTimers();
    });

    it('rejects an unowned saved source before calling /events', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch');
        mocks.get.mockResolvedValueOnce(snapshot({ ...source, teacherId: 'teacher-2' }));
        expect(await notifyCourseAnnouncementCommitted('announcement-1'))
            .toMatchObject({ status: 'failed', unattempted: 0, code: 'source_not_current' });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('preserves earlier page deliveries and reports HTTP 429 rate-limited pages as unattempted', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new Response(JSON.stringify({
                status: 'created',
                outcomes: Array.from({ length: 8 }, (_, idx) => ({ enrollmentId: `enroll-${idx}`, status: 'created' })),
            }), { status: 200 }))
            .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'rate_limited' }), { status: 429 }));

        const result = await notifyCourseAnnouncementCommitted('announcement-1');
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(result).toEqual({
            status: 'failed',
            delivered: 8,
            failed: 0,
            unknown: 0,
            unattempted: 2,
            code: 'rate_limited',
        });
    });
});
