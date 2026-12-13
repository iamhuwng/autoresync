import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getTeacherDoneStudents, setTeacherDoneStudents } from './userService';

const mockGet = vi.fn();
const mockSet = vi.fn();
const mockRef = vi.fn((_db: unknown, path?: string) => ({ path }));

vi.mock('firebase/database', () => ({
    ref: (db: unknown, path?: string) => mockRef(db, path),
    get: (refArg: unknown) => mockGet(refArg),
    set: (refArg: unknown, value: unknown) => mockSet(refArg, value),
    query: vi.fn(),
    orderByChild: vi.fn(),
    equalTo: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
}));

vi.mock('./firebase', () => ({
    database: {},
}));

vi.mock('./assignmentManager', () => ({
    getAssignmentsByTeacher: vi.fn(),
}));

describe('userService teacher_student_done helpers', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('reads only valid positive timestamps from teacher_student_done/{teacherId}', async () => {
        mockGet.mockResolvedValueOnce({
            exists: () => true,
            val: () => ({
                'student-1': 1700000000000,
                'student-zero': 0,
                'student-negative': -5,
                'student-bool': true,
                'student-str': 'bad',
            }),
        });

        const result = await getTeacherDoneStudents('teacher-1');

        expect(mockRef).toHaveBeenCalledWith({}, 'teacher_student_done/teacher-1');
        expect(result).toEqual({ 'student-1': 1700000000000 });
    });

    it('writes Done maps to teacher_student_done/{teacherId} and writes null when empty', async () => {
        mockSet.mockResolvedValue(undefined);

        await setTeacherDoneStudents('teacher-1', { 'student-1': 1700000000000 });
        expect(mockRef).toHaveBeenLastCalledWith({}, 'teacher_student_done/teacher-1');
        expect(mockSet).toHaveBeenLastCalledWith(
            { path: 'teacher_student_done/teacher-1' },
            { 'student-1': 1700000000000 }
        );

        await setTeacherDoneStudents('teacher-1', {});
        expect(mockSet).toHaveBeenLastCalledWith(
            { path: 'teacher_student_done/teacher-1' },
            null
        );
    });
});
