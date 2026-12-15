import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getCourseByCode, hardDeleteCourse } from './courseManager';
import { get, query, ref, orderByChild, equalTo, remove, update, set, type DataSnapshot } from 'firebase/database';
import { logDelete } from './auditService';

vi.mock('firebase/database');
vi.mock('./firebase', () => ({ database: {} }));
vi.mock('./auditService', () => ({ logCreate: vi.fn(), logUpdate: vi.fn(), logDelete: vi.fn() }));
vi.mock('./notificationProducerClient', () => ({
    notifyCommittedEvent: vi.fn(), createTrustedBulkNotifications: vi.fn(), createTrustedNotification: vi.fn(),
}));

describe('courseManager - getCourseByCode', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('should return course if code matches', async () => {
        const mockCourse = { id: 'c1', code: 'MATH101', name: 'Math' };
        (get as any).mockResolvedValue({
            exists: () => true,
            val: () => ({ 'c1': mockCourse })
        });

        const result = await getCourseByCode('MATH101');
        expect(result).toEqual(mockCourse);
        expect(query).toHaveBeenCalled();
    });

    it('should return null if code not found', async () => {
        (get as any).mockResolvedValue({
            exists: () => false
        });

        const result = await getCourseByCode('INVALID');
        expect(result).toBeNull();
    });
});

describe('courseManager - Archival & Deletion', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('archiveCourse: should fail if active enrollments exist', async () => {
        const { archiveCourse } = await import('./courseManager');

        // Mock snapshot.exists() as true for enrollments
        (get as any).mockResolvedValueOnce({
            exists: () => true,
            val: () => ({
                'e1': { id: 'e1', status: 'active' }
            })
        });

        const result = await archiveCourse('c1');
        expect(result.success).toBe(false);
        expect(result.error).toContain('active enrollments');
    });

    it('archiveCourse: should succeed if no active enrollments exist', async () => {
        const { archiveCourse } = await import('./courseManager');
        const { update } = await import('firebase/database');

        // Mock snapshot.exists() as false for enrollments
        (get as any).mockResolvedValueOnce({
            exists: () => false
        });

        const result = await archiveCourse('c1');
        expect(result.success).toBe(true);
        expect(update).toHaveBeenCalled();
    });

    it('restoreCourse: should clear archivedAt and hardDeleteAt', async () => {
        const { restoreCourse } = await import('./courseManager');
        const { update: mockUpdate } = await import('firebase/database');

        const result = await restoreCourse('c1');
        expect(result.success).toBe(true);
        const lastCall = vi.mocked(mockUpdate).mock.calls.find(call =>
            call[1] && 'archivedAt' in call[1]
        );
        expect(lastCall).toBeDefined();
        expect(lastCall![1]).toHaveProperty('archivedAt', null);
        expect(lastCall![1]).toHaveProperty('hardDeleteAt', null);
    });

});

describe('hardDeleteCourse', () => {
    const snapshot = (value: object | null) => ({ val: () => value } as DataSnapshot);
    const deletions = {
        'courses/c1': null,
        'course_modules/m1': null,
        'course_modules/m2': null,
        'course_materials/link1': null,
    };

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(ref).mockImplementation((_, path) => ({ path: path ?? '/' } as unknown as ReturnType<typeof ref>));
    });

    function populatedCourse() {
        vi.mocked(get).mockResolvedValueOnce(snapshot({ m1: {}, m2: {} }))
            .mockResolvedValueOnce(snapshot({ link1: {} }));
    }

    it('deletes the course, modules and links in one root update', async () => {
        populatedCourse();
        expect(await hardDeleteCourse('c1')).toEqual({ success: true });
        expect(vi.mocked(query).mock.calls.map(([source]) => source)).toEqual([
            { path: 'course_modules' }, { path: 'course_materials' },
        ]);
        expect(vi.mocked(orderByChild).mock.calls).toEqual([['courseId'], ['courseId']]);
        expect(vi.mocked(equalTo).mock.calls).toEqual([['c1'], ['c1']]);
        expect(vi.mocked(update).mock.calls).toEqual([[{ path: '/' }, deletions]]);
        expect(remove).not.toHaveBeenCalled();
        expect(logDelete).toHaveBeenCalledWith(null, 'course', 'c1', {
            action: 'hard_delete', modulesDeleted: 2, materialsDeleted: 1,
        });
    });

    it('deletes only the course when both queries are empty', async () => {
        vi.mocked(get).mockResolvedValueOnce(snapshot(null)).mockResolvedValueOnce(snapshot(null));
        expect(await hardDeleteCourse('c1')).toEqual({ success: true });
        expect(vi.mocked(update).mock.calls).toEqual([[{ path: '/' }, { 'courses/c1': null }]]);
        expect(remove).not.toHaveBeenCalled();
    });

    it.each(['modules', 'materials'])('writes nothing if %s discovery fails', async (failed) => {
        for (const dependency of ['modules', 'materials']) {
            if (dependency === failed) vi.mocked(get).mockRejectedValueOnce(new Error('read denied'));
            else vi.mocked(get).mockResolvedValueOnce(snapshot({ child: {} }));
        }
        expect(await hardDeleteCourse('c1')).toEqual({ success: false, error: 'read denied' });
        expect(update).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
        expect(set).not.toHaveBeenCalled();
        expect(logDelete).not.toHaveBeenCalled();
    });

    it('reports a denied update without retrying individual deletes or recording success', async () => {
        populatedCourse();
        vi.mocked(update).mockRejectedValueOnce(new Error('PERMISSION_DENIED'));
        expect(await hardDeleteCourse('c1')).toEqual({ success: false, error: 'PERMISSION_DENIED' });
        expect(vi.mocked(update).mock.calls).toEqual([[{ path: '/' }, deletions]]);
        expect(remove).not.toHaveBeenCalled();
        expect(set).not.toHaveBeenCalled();
        expect(logDelete).not.toHaveBeenCalled();
    });
});
