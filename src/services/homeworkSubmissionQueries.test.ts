import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDocs } from 'firebase/firestore';
import { auth } from './firebase';
import {
    getHomeworkSubmissions,
    getStudentSubmissions,
    getStudentSubmissionsForHomework,
    resetStudentHomework,
} from './homeworkSubmissionService';

vi.mock('./firebase', () => ({ firestore: {}, auth: { currentUser: null } }));
vi.mock('./homeworkManager', () => ({}));
vi.mock('./homeworkAssignmentClient', () => ({}));
vi.mock('./notificationProducerClient', () => ({}));
vi.mock('../features/assessment/listening/runtime/listeningSubmissionClient', () => ({}));
vi.mock('firebase/firestore', () => ({
    collection: (_db: unknown, name: string) => name,
    query: (...args: unknown[]) => args,
    where: (...args: unknown[]) => args,
    orderBy: (...args: unknown[]) => args,
    getDocs: vi.fn(async () => ({ docs: [] })),
}));

describe('homework submission query scope', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        Object.assign(auth, { currentUser: { uid: 'teacher' } });
    });

    it('includes the teacher on homework, roster and reset reads', async () => {
        await getHomeworkSubmissions('hw', 'teacher');
        await getStudentSubmissions('student', 'teacher');
        await resetStudentHomework('hw', 'student');
        const teacher = ['teacherId', '==', 'teacher'];
        const student = ['studentId', '==', 'student'];
        const hw = ['homeworkId', '==', 'hw'];
        expect(vi.mocked(getDocs).mock.calls).toEqual([
            [['homework_submissions', hw, teacher]],
            [['homework_submissions', student, teacher]],
            [['homework_submissions', hw, student, teacher]],
        ]);
    });

    it('refuses a signed-out reset before reading submissions', async () => {
        Object.assign(auth, { currentUser: null });
        await expect(resetStudentHomework('hw', 'student')).rejects.toThrow('Sign in');
        expect(getDocs).not.toHaveBeenCalled();
    });

    it('preserves student attempt and transitional stats reads', async () => {
        await getStudentSubmissionsForHomework('hw', 'student');
        await getHomeworkSubmissions('hw');
        expect(vi.mocked(getDocs).mock.calls).toEqual([
            [['homework_submissions', ['homeworkId', '==', 'hw'], ['studentId', '==', 'student']]],
            [['homework_submissions', ['homeworkId', '==', 'hw']]],
        ]);
    });
});
