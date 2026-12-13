import { beforeEach, describe, expect, it, vi } from 'vitest';
import { get, push, set, update, runTransaction } from 'firebase/database';
import { auth } from './firebase';
import { deleteDoc, getDoc, getDocFromServer, getDocs, setDoc, updateDoc, where, runTransaction as runFirestoreTransaction } from 'firebase/firestore';
import {
    autoSubmitFromRTDB,
    createSubmission,
    readCommittedWritingSubmission,
    getWritingSubmissionForGrading,
    materializeSubmissionResult,
    publishGrading,
    updateGrading,
} from './writingSubmissionService';

const {
    mockResolveResultOwnership,
    mockClearUnresolvedResultVisibilityReport,
    mockUpsertUnresolvedResultVisibilityReport,
    mockMarkHomeworkSubmissionGraded,
    mockCreateTrustedNotification,
} = vi.hoisted(() => ({
    mockResolveResultOwnership: vi.fn(),
    mockClearUnresolvedResultVisibilityReport: vi.fn(),
    mockUpsertUnresolvedResultVisibilityReport: vi.fn(),
    mockMarkHomeworkSubmissionGraded: vi.fn(),
    mockCreateTrustedNotification: vi.fn(),
}));

vi.mock('./firebase', () => ({
    database: {},
    firestore: {},
    auth: { currentUser: null },
}));

vi.mock('firebase/database', () => ({
    ref: vi.fn((_: unknown, path?: string) => path ?? '__root__'),
    get: vi.fn(),
    push: vi.fn(),
    set: vi.fn(),
    update: vi.fn(),
    runTransaction: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
    getFirestore: vi.fn(() => ({})),
    doc: vi.fn((_: unknown, ...segments: string[]) => segments.join('/')),
    setDoc: vi.fn(),
    deleteDoc: vi.fn(),
    getDoc: vi.fn(),
    getDocFromServer: vi.fn(),
    getDocs: vi.fn(),
    updateDoc: vi.fn(),
    collection: vi.fn(),
    query: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    runTransaction: vi.fn(),
}));

vi.mock('./restoreGuard', () => ({
    withRestoreGuard:
        (_serviceName: string, _safeReturn: unknown) =>
            (fn: (...args: any[]) => Promise<any>) =>
                fn,
}));

vi.mock('./notificationProducerClient', () => ({
    createTrustedNotification: mockCreateTrustedNotification,
}));

vi.mock('./homeworkSubmissionService', () => ({
    markHomeworkSubmissionGraded: mockMarkHomeworkSubmissionGraded,
}));

vi.mock('./resultOwnershipResolver', () => ({
    resolveResultOwnership: mockResolveResultOwnership,
}));

vi.mock('./resultVisibilityReporting.service', () => ({
    clearUnresolvedResultVisibilityReport: mockClearUnresolvedResultVisibilityReport,
    upsertUnresolvedResultVisibilityReport: mockUpsertUnresolvedResultVisibilityReport,
    buildUnresolvedResultVisibilityReportEntry: vi.fn((input: any) => ({
        resultId: input.resultId,
        studentId: input.studentId,
        contextType: input.visibility.contextType,
        unresolvedReason: input.visibility.unresolvedReason,
        sourceLookupAttempted: input.sourceLookupAttempted,
        strongestKnownSourceClue: input.strongestKnownSourceClue,
        ownershipResolved: false,
        createdAt: input.existingCreatedAt ?? 1000,
        updatedAt: input.now ?? 1000,
    })),
}));

describe('writingSubmissionService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockResolveResultOwnership.mockReset();
        (auth as any).currentUser = null;
        (runFirestoreTransaction as any).mockImplementation(async (_db: any, callback: any) => callback({
            get: async () => ({ exists: () => false }), set: setDoc,
        }));
        (runTransaction as any).mockImplementation(async (_path: string, updater: (current: unknown) => unknown) => {
            const value = updater(null);
            return { snapshot: { val: () => value } };
        });

        mockResolveResultOwnership.mockResolvedValue({
            visibility: {
                contextType: 'class_session',
                sourceType: 'session',
                sourceId: 'SESSION-1',
                sourceNameSnapshot: 'Writing Test',
                visibilityOwnerTeacherId: 'teacher-1',
                ownerResolutionSource: 'session.createdByUserId',
                ownershipResolved: true,
                unresolvedReason: null,
                homeworkId: null,
                sessionCode: 'SESSION-1',
                courseId: null,
                classId: null,
                assignmentId: null,
            },
            sourceLookupAttempted: true,
            strongestKnownSourceClue: 'session:SESSION-1',
        });
        mockClearUnresolvedResultVisibilityReport.mockResolvedValue(undefined);
        mockUpsertUnresolvedResultVisibilityReport.mockResolvedValue(undefined);
        mockMarkHomeworkSubmissionGraded.mockResolvedValue(undefined);
        mockCreateTrustedNotification.mockResolvedValue({ success: true, notificationId: 'notification-1' });
        (setDoc as any).mockResolvedValue(undefined);
        (set as any).mockResolvedValue(undefined);
        (deleteDoc as any).mockResolvedValue(undefined);
        (getDocFromServer as any).mockImplementation((...args: unknown[]) => (getDoc as any)(...args));
        (updateDoc as any).mockResolvedValue(undefined);
        (update as any).mockResolvedValue(undefined);
    });

    function getUpdatePayload(callIndex: number) {
        return ((update as any).mock.calls[callIndex] ?? [null, {}])[1];
    }

    function getSetCall(callIndex: number) {
        return (set as any).mock.calls[callIndex] ?? [null, undefined];
    }

    it('materializes a writing result with normalized visibility ownership only', async () => {
        await materializeSubmissionResult({
            id: 'result-1',
            studentId: 'student-1',
            studentName: 'Student One',
            context: {
                type: 'live-session',
                sessionCode: 'SESSION-1',
            },
            testMeta: {
                testId: 'test-1',
                testTitle: 'Writing Test',
                format: 'full-test',
                duration: 60,
            },
            tasks: [
                {
                    taskNumber: 1,
                    taskType: 'bar-chart',
                    promptText: 'Prompt',
                    wordMinimum: 150,
                    essayText: 'Essay',
                    wordCount: 1,
                    activeTimeSeconds: 10,
                },
            ],
            submittedAt: 1000,
            totalElapsedTimeSeconds: 90,
            pasteAttemptCount: 0,
            markingStatus: 'pending-review',
            annotations: [],
            auditTrail: [],
        } as any);

        expect(mockResolveResultOwnership).toHaveBeenCalledWith(
            expect.objectContaining({
                writingSubmissionId: 'result-1',
                sessionCode: 'SESSION-1',
                homeworkId: null,
                courseId: null,
                classId: null,
            })
        );

        const canonicalWrite = getSetCall(0)[1];
        const indexUpdates = getUpdatePayload(0);
        expect(canonicalWrite).toEqual(
            expect.objectContaining({
                resultId: 'result-1',
                writingSubmission: expect.objectContaining({
                    text: expect.stringContaining('Task 1'),
                    wordCount: 1,
                }),
                visibility: expect.objectContaining({
                    visibilityOwnerTeacherId: 'teacher-1',
                    ownershipResolved: true,
                }),
            })
        );
        expect(indexUpdates['test_results_by_teacher/teacher-1/result-1']).toEqual(
            expect.objectContaining({
                resultId: 'result-1',
                studentId: 'student-1',
            })
        );
        expect(indexUpdates['test_results_by_teacher/teacher-legacy/result-1']).toBeUndefined();
        expect(mockClearUnresolvedResultVisibilityReport).toHaveBeenCalledWith('result-1');
        expect(mockUpsertUnresolvedResultVisibilityReport).not.toHaveBeenCalled();
    });

    it('materializes solo-practice writing into the dedicated student index without creating a teacher index', async () => {
        (auth as any).currentUser = { uid: 'student-solo' };


        const submission = {
            id: 'result-solo',
            studentId: 'student-solo',
            studentName: 'Student Solo',
            context: {
                type: 'solo-practice',
            },
            testMeta: {
                testId: 'test-solo',
                testTitle: 'Solo Writing Test',
                format: 'task1-only',
                duration: 30,
            },
            tasks: [],
            submittedAt: 5000,
            totalElapsedTimeSeconds: 45,
            pasteAttemptCount: 0,
            markingStatus: 'pending-review',
            annotations: [],
            auditTrail: [],
        } as any;
        (getDocFromServer as any).mockResolvedValue({ exists: () => true, data: () => submission });
        (get as any).mockResolvedValue({ exists: () => false, val: () => null });
        await expect(materializeSubmissionResult(submission)).resolves.toEqual({ success: true });

        const canonicalWrite = (runTransaction as any).mock.calls[0][1](null);
        const indexUpdates = Object.fromEntries((runTransaction as any).mock.calls.map(([path, updater]: any[]) => [path, updater(null)]));
        expect(canonicalWrite).toEqual(
            expect.objectContaining({
                resultId: 'result-solo',
                visibility: expect.objectContaining({
                    contextType: 'solo_practice',
                    ownershipResolved: true,
                }),
            })
        );
        expect(indexUpdates['test_results_solo_practice_by_student/student-solo/result-solo']).toEqual(
            expect.objectContaining({
                resultId: 'result-solo',
                testId: 'test-solo',
                submittedAt: 5000,
            })
        );
        expect(Object.keys(indexUpdates).filter((key) => key.startsWith('test_results_by_teacher/'))).toEqual([]);
        expect(mockResolveResultOwnership).not.toHaveBeenCalled();
        expect(set).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
    });


    it('keeps student Homework private and repairs the same attempt without overwriting grades', async () => {
        const candidate = { id: 'homework-result', studentId: 'student-1', studentName: 'Student One',
            context: { type: 'homework', homeworkId: 'homework-1', homeworkSubmissionId: 'attempt-1', assigningTeacherId: 'teacher-1' },
            testMeta: { testId: 'test-1', testTitle: 'Writing', format: 'task1-only', duration: 60 },
            submittedAt: 100, tasks: [], totalElapsedTimeSeconds: 90, pasteAttemptCount: 0,
            markingStatus: 'pending-review', annotations: [], auditTrail: [] } as any;
        (auth as any).currentUser = { uid: candidate.studentId };
        await expect(createSubmission(candidate)).resolves.toEqual({ success: true });
        expect(setDoc).toHaveBeenCalledTimes(1);
        const saved = { ...candidate, markingStatus: 'graded', publishedGrading: { overallBand: 8 } };
        (runFirestoreTransaction as any).mockImplementation(async (_db: any, callback: any) => callback({
            get: async () => ({ exists: () => true, data: () => saved }), set: setDoc,
        }));
        await expect(createSubmission(candidate)).resolves.toEqual({ success: true });
        expect(setDoc).toHaveBeenCalledTimes(1);
        (getDocFromServer as any).mockResolvedValue({ exists: () => true, data: () => saved });
        const records: Record<string, any> = {};
        (get as any).mockImplementation(async (path: string) => ({ exists: () => path in records, val: () => records[path] ?? null }));
        (runTransaction as any).mockImplementation(async (path: string, callback: any) => {
            const value = callback(records[path] ?? null);
            if (value !== undefined) records[path] = value;
            return { snapshot: { val: () => records[path] } };
        });
        await expect(materializeSubmissionResult(candidate)).resolves.toEqual({ success: true });
        const rootPath = 'test_results/homework-result';
        const indexPath = 'test_results_by_student/student-1/homework-result';
        expect(Object.keys(records).sort()).toEqual([rootPath, indexPath].sort());
        expect(records[rootPath]).toMatchObject({ resultId: candidate.id, testType: 'homework', bandScore: 8,
            context: { source: { id: 'homework-1', submissionId: candidate.id }, assignment: { homeworkId: 'homework-1' } },
            visibility: { contextType: 'homework', sourceType: 'homework', sourceId: 'homework-1',
                ownershipResolved: false, visibilityOwnerTeacherId: null, ownerResolutionSource: 'unresolved' } });
        const newerGrade = { ...records[rootPath], bandScore: 9, markingStatus: 'graded',
            visibility: { ...records[rootPath].visibility, ownershipResolved: true, visibilityOwnerTeacherId: 'teacher-1' } };
        records[rootPath] = newerGrade;
        delete records[indexPath];
        await expect(materializeSubmissionResult(candidate)).resolves.toEqual({ success: true });
        expect(records[rootPath]).toBe(newerGrade);
        expect(records[indexPath]).toBe(newerGrade);
        delete records[rootPath];
        await expect(materializeSubmissionResult(candidate)).resolves.toEqual({ success: true });
        expect(records[rootPath]).toBe(newerGrade);
        expect(mockResolveResultOwnership).not.toHaveBeenCalled();
        expect(set).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();

        const mismatched = { ...candidate, context: { ...candidate.context, homeworkSubmissionId: 'another-attempt' } };
        await expect(createSubmission(mismatched)).resolves.toMatchObject({ success: false });
        await expect(readCommittedWritingSubmission(mismatched)).rejects.toThrow('differs');
        (runTransaction as any).mockClear();
        records[rootPath] = { ...newerGrade, context: { ...newerGrade.context, assignment: { homeworkId: 'another-homework' } } };
        await expect(materializeSubmissionResult(candidate)).resolves.toMatchObject({ success: false, error: 'Writing result conflicts with saved submission' });
        expect(runTransaction).not.toHaveBeenCalled();
        await expect(materializeSubmissionResult({ ...candidate, context: { ...candidate.context, classId: 'class-1' } }))
            .resolves.toMatchObject({ success: false, error: 'Student-private Writing homework context is invalid' });
        (auth as any).currentUser = { uid: 'another-student' };
        await expect(readCommittedWritingSubmission(candidate)).rejects.toThrow('Only the submitting student');
    });

    it('keeps a graded solo source and result on retry, repairs missing indexes and rejects mismatched recovery', async () => {
        const candidate = { id: 'stable-solo', studentId: 'student-1', studentName: 'Student One',
            context: { type: 'solo-practice', selectedTeacherId: undefined, classId: undefined },
            testMeta: { testId: 'test-1', testTitle: 'Writing', format: 'task1-only', duration: 60 },
            submittedAt: 100, tasks: [], totalElapsedTimeSeconds: 90, pasteAttemptCount: 2,
            markingStatus: 'pending-review', annotations: [], auditTrail: [] } as any;
        const saved = { ...candidate, context: { type: 'solo-practice', selectedTeacherId: null, classId: null },
            markingStatus: 'graded', publishedGrading: { overallBand: 8 } };
        (auth as any).currentUser = { uid: candidate.studentId };
        (runFirestoreTransaction as any).mockImplementation(async (_db: any, callback: any) => callback({
            get: async () => ({ exists: () => true, data: () => saved }), set: setDoc,
        }));
        await expect(createSubmission(candidate)).resolves.toEqual({ success: true });
        await expect(createSubmission({ ...candidate, pasteAttemptCount: 0 })).resolves.toMatchObject({ success: false });
        expect(setDoc).not.toHaveBeenCalled();
        (getDocFromServer as any).mockResolvedValue({ exists: () => true, data: () => saved });
        await expect(readCommittedWritingSubmission(candidate)).resolves.toEqual(saved);
        await expect(readCommittedWritingSubmission({ ...candidate, submittedAt: 101 })).rejects.toThrow('differs');
        const graded = { resultId: candidate.id, studentId: candidate.studentId, testId: 'test-1', submittedAt: 100,
            testSkill: 'writing', bandScore: 8, markingStatus: 'graded', writingData: { submissionId: candidate.id, overallBand: 8 } };
        const records: Record<string, any> = { 'test_results/stable-solo': graded };
        (get as any).mockImplementation(async (path: string) => ({ exists: () => path in records, val: () => records[path] ?? null }));
        (runTransaction as any).mockImplementation(async (path: string, callback: any) => {
            const value = callback(records[path] ?? null);
            if (value !== undefined) records[path] = value;
            return { snapshot: { val: () => records[path] } };
        });
        await expect(materializeSubmissionResult(candidate)).resolves.toEqual({ success: true });
        expect(records['test_results/stable-solo']).toBe(graded);
        expect(records['test_results_by_student/student-1/stable-solo']).toBe(graded);
        expect(Object.keys(records).some(path => path.startsWith('teacher_result_keys/') || path.startsWith('test_results_by_teacher/'))).toBe(false);
        expect(set).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
        (getDocFromServer as any).mockRejectedValueOnce(new Error('server unavailable'));
        await expect(readCommittedWritingSubmission(candidate)).rejects.toThrow('server unavailable');
    });


    it('inserts a solo source once and restores a missing root or repairs a concurrent newer grade', async () => {
        const candidate = { id: 'repair-solo', studentId: 'student-1', studentName: 'Student One',
            context: { type: 'solo-practice' },
            testMeta: { testId: 'test-1', testTitle: 'Writing', format: 'task1-only', duration: 60 },
            submittedAt: 100, tasks: [], totalElapsedTimeSeconds: 90, pasteAttemptCount: 2,
            markingStatus: 'pending-review', annotations: [], auditTrail: [] } as any;
        (auth as any).currentUser = { uid: candidate.studentId };
        await expect(createSubmission(candidate)).resolves.toEqual({ success: true });
        expect(setDoc).toHaveBeenCalledWith('writing_submissions/repair-solo', { ...candidate, sourceActorUid: candidate.studentId });
        (getDocFromServer as any).mockResolvedValue({ exists: () => true, data: () => candidate });
        const graded = { resultId: candidate.id, studentId: candidate.studentId, testId: 'test-1', submittedAt: 100,
            testSkill: 'writing', bandScore: 8, markingStatus: 'graded', writingData: { submissionId: candidate.id, overallBand: 8 } };
        for (const scenario of ['missing-root', 'concurrent-grade']) {
            const records: Record<string, any> = scenario === 'missing-root'
                ? { 'test_results_by_student/student-1/repair-solo': graded } : {};
            (get as any).mockImplementation(async (path: string) => ({ exists: () => path in records, val: () => records[path] ?? null }));
            (runTransaction as any).mockImplementation(async (path: string, callback: any) => {
                if (scenario === 'concurrent-grade' && path === 'test_results/repair-solo') records[path] = graded;
                const value = callback(records[path] ?? null);
                if (value !== undefined) records[path] = value;
                return { snapshot: { val: () => records[path] } };
            });
            await expect(materializeSubmissionResult(candidate)).resolves.toEqual({ success: true });
            expect(records['test_results/repair-solo'].bandScore).toBe(8);
            expect(records['test_results_by_student/student-1/repair-solo'].bandScore).toBe(8);
            expect(Object.keys(records)).toHaveLength(3);
        }
        (auth as any).currentUser = { uid: 'another-student' };
        await expect(createSubmission(candidate)).resolves.toMatchObject({ success: false });
        await expect(readCommittedWritingSubmission(candidate)).rejects.toThrow('submitting student');
    });


    it('shares selected-teacher solo results only through verified class ownership and missing-only indexes', async () => {
        const submission = { id: 'teacher-solo', studentId: 'student-1', studentName: 'Student One',
            context: { type: 'solo-practice', selectedTeacherId: 'teacher-1', classId: 'class-1' },
            testMeta: { testId: 'test-1', testTitle: 'Writing', format: 'task1-only', duration: 60 },
            submittedAt: 100, tasks: [], totalElapsedTimeSeconds: 90, pasteAttemptCount: 2,
            markingStatus: 'pending-review', annotations: [], auditTrail: [] } as any;
        (auth as any).currentUser = { uid: submission.studentId };
        (getDocFromServer as any).mockResolvedValue({ exists: () => true, data: () => submission });
        const owner = { contextType: 'solo_practice', sourceType: 'class', sourceId: 'class-1',
            classId: 'class-1', courseId: 'course-1', sourceNameSnapshot: 'Writing',
            visibilityOwnerTeacherId: 'teacher-1', ownerResolutionSource: 'class.createdBy',
            ownershipResolved: true, unresolvedReason: null, homeworkId: null, sessionCode: null, assignmentId: null };
        mockResolveResultOwnership.mockResolvedValue({ visibility: owner });
        let records: Record<string, any> = {};
        (get as any).mockImplementation(async (path: string) => ({ exists: () => path in records, val: () => records[path] ?? null }));
        (runTransaction as any).mockImplementation(async (path: string, callback: any) => {
            const next = callback(records[path] ?? null);
            if (next !== undefined) records[path] = next;
            return { snapshot: { val: () => records[path] } };
        });
        await expect(materializeSubmissionResult(submission)).resolves.toEqual({ success: true, sharingStatus: 'shared' });
        expect(records['test_results/teacher-solo'].visibility).toEqual(owner);
        expect(records['test_results/teacher-solo'].context).toMatchObject({ selectedTeacherId: 'teacher-1', classId: 'class-1' });
        expect(records['teacher_result_keys/teacher-1/teacher-solo']).toBe(true);
        expect(records['test_results_by_class/class-1/student-1/teacher-solo'].resultId).toBe(submission.id);
        expect(records['test_results_by_course/course-1/student-1/teacher-solo'].resultId).toBe(submission.id);
        const graded = { ...records['test_results/teacher-solo'], bandScore: 8, markingStatus: 'graded' };
        records['test_results/teacher-solo'] = graded;
        records['test_results_by_class/class-1/student-1/teacher-solo'].bandScore = 9;
        delete records['teacher_result_keys/teacher-1/teacher-solo'];
        await expect(materializeSubmissionResult(submission)).resolves.toMatchObject({ success: true, sharingStatus: 'shared' });
        expect(records['test_results/teacher-solo']).toBe(graded);
        expect(records['test_results_by_class/class-1/student-1/teacher-solo'].bandScore).toBe(9);
        expect(records['teacher_result_keys/teacher-1/teacher-solo']).toBe(true);
        // RTDB omits null fields when a class has no course.
        mockResolveResultOwnership.mockResolvedValue({ visibility: { ...owner, courseId: null } });
        delete records['test_results/teacher-solo'].visibility.courseId;
        await expect(materializeSubmissionResult(submission)).resolves.toMatchObject({ success: true, sharingStatus: 'shared' });
        records = {};
        mockResolveResultOwnership.mockResolvedValue({ visibility: { ...owner, visibilityOwnerTeacherId: null,
            ownershipResolved: false, ownerResolutionSource: 'unresolved', unresolvedReason: 'owner_not_resolved' } });
        await expect(materializeSubmissionResult(submission)).resolves.toEqual({ success: true, sharingStatus: 'held' });
        expect(records['test_results/teacher-solo'].visibility.visibilityOwnerTeacherId).toBeNull();
        expect(Object.keys(records)).toHaveLength(3);
        expect(records['teacher_result_keys/teacher-1/teacher-solo']).toBeUndefined();
        expect(set).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
    });

    it('upserts unresolved reports and skips teacher indexes when ownership cannot be proven', async () => {
        mockResolveResultOwnership.mockResolvedValueOnce({
            visibility: {
                contextType: 'homework',
                sourceType: 'homework',
                sourceId: 'hw-1',
                sourceNameSnapshot: 'Homework 1',
                visibilityOwnerTeacherId: null,
                ownerResolutionSource: 'unresolved',
                ownershipResolved: false,
                unresolvedReason: 'owner_not_resolved',
                homeworkId: 'hw-1',
                sessionCode: null,
                courseId: null,
                classId: null,
                assignmentId: null,
            },
            sourceLookupAttempted: true,
            strongestKnownSourceClue: 'homework:hw-1',
        });

        await materializeSubmissionResult({
            id: 'result-2',
            studentId: 'student-2',
            studentName: 'Student Two',
            context: {
                type: 'homework',
                homeworkId: 'hw-1',
            },
            testMeta: {
                testId: 'test-2',
                testTitle: 'Homework Writing',
                format: 'task1-only',
                duration: 40,
            },
            tasks: [],
            submittedAt: 2000,
            totalElapsedTimeSeconds: 30,
            pasteAttemptCount: 1,
            markingStatus: 'pending-review',
            annotations: [],
            auditTrail: [],
        } as any);

        const indexUpdates = getUpdatePayload(0);
        expect(indexUpdates['test_results_by_teacher/teacher-1/result-2']).toBeUndefined();
        expect(mockUpsertUnresolvedResultVisibilityReport).toHaveBeenCalledWith(
            expect.objectContaining({
                resultId: 'result-2',
                studentId: 'student-2',
                visibility: expect.objectContaining({
                    ownershipResolved: false,
                    unresolvedReason: 'owner_not_resolved',
                }),
            })
        );
        expect(mockClearUnresolvedResultVisibilityReport).not.toHaveBeenCalled();
    });

    it('skips course and class indexes when writing ownership is unresolved', async () => {
        mockResolveResultOwnership.mockResolvedValueOnce({
            visibility: {
                contextType: 'course_material',
                sourceType: 'course',
                sourceId: 'course-9',
                sourceNameSnapshot: 'Course 9',
                visibilityOwnerTeacherId: null,
                ownerResolutionSource: 'unresolved',
                ownershipResolved: false,
                unresolvedReason: 'owner_not_resolved',
                homeworkId: null,
                sessionCode: 'SESSION-9',
                courseId: 'course-9',
                classId: 'class-9',
                assignmentId: null,
            },
            sourceLookupAttempted: true,
            strongestKnownSourceClue: 'course:course-9',
        });

        await materializeSubmissionResult({
            id: 'result-9',
            studentId: 'student-9',
            studentName: 'Student Nine',
            context: {
                type: 'live-session',
                sessionCode: 'SESSION-9',
                academicContext: {
                    courseId: 'course-9',
                    classId: 'class-9',
                    moduleId: 'module-9',
                },
            },
            testMeta: {
                testId: 'test-9',
                testTitle: 'Writing Course Result',
                format: 'task1-only',
                duration: 45,
            },
            tasks: [],
            submittedAt: 9000,
            totalElapsedTimeSeconds: 30,
            pasteAttemptCount: 0,
            markingStatus: 'pending-review',
            annotations: [],
            auditTrail: [],
        } as any);

        const indexUpdates = getUpdatePayload(0);
        expect(indexUpdates['test_results_by_course/course-9/student-9/result-9']).toBeUndefined();
        expect(indexUpdates['test_results_by_class/class-9/student-9/result-9']).toBeUndefined();
    });

    it('writes scoped indexes without crashing when canonical ownership resolves course metadata but submission academicContext is missing', async () => {
        mockResolveResultOwnership.mockResolvedValueOnce({
            visibility: {
                contextType: 'course_material',
                sourceType: 'course',
                sourceId: 'course-10',
                sourceNameSnapshot: 'Course 10',
                visibilityOwnerTeacherId: 'teacher-10',
                ownerResolutionSource: 'course',
                ownershipResolved: true,
                unresolvedReason: null,
                homeworkId: null,
                sessionCode: 'SESSION-10',
                courseId: 'course-10',
                classId: 'class-10',
                assignmentId: null,
            },
            sourceLookupAttempted: true,
            strongestKnownSourceClue: 'course:course-10',
        });

        const result = await materializeSubmissionResult({
            id: 'result-10',
            studentId: 'student-10',
            studentName: 'Student Ten',
            context: {
                type: 'live-session',
                sessionCode: 'SESSION-10',
            },
            testMeta: {
                testId: 'test-10',
                testTitle: 'Writing Session 10',
                format: 'task1-only',
                duration: 45,
            },
            tasks: [],
            submittedAt: 10_000,
            totalElapsedTimeSeconds: 30,
            pasteAttemptCount: 0,
            markingStatus: 'pending-review',
            annotations: [],
            auditTrail: [],
        } as any);

        expect(result).toEqual({ success: true });

        const indexUpdates = getUpdatePayload(0);
        expect(indexUpdates['test_results_by_course/course-10/student-10/result-10']).toEqual(
            expect.objectContaining({
                resultId: 'result-10',
                studentId: 'student-10',
                moduleId: null,
            })
        );
        expect(indexUpdates['test_results_by_class/class-10/student-10/result-10']).toEqual(
            expect.objectContaining({
                resultId: 'result-10',
                studentId: 'student-10',
                courseId: 'course-10',
            })
        );
    });

    it('does not create teacher indexes from selectedTeacherId or assigningTeacherId shortcuts when ownership is unresolved', async () => {
        mockResolveResultOwnership.mockResolvedValueOnce({
            visibility: {
                contextType: 'homework',
                sourceType: 'homework',
                sourceId: 'hw-2',
                sourceNameSnapshot: 'Homework 2',
                visibilityOwnerTeacherId: null,
                ownerResolutionSource: 'unresolved',
                ownershipResolved: false,
                unresolvedReason: 'owner_not_resolved',
                homeworkId: 'hw-2',
                sessionCode: null,
                courseId: null,
                classId: null,
                assignmentId: null,
            },
            sourceLookupAttempted: true,
            strongestKnownSourceClue: 'homework:hw-2',
        });

        await materializeSubmissionResult({
            id: 'result-4',
            studentId: 'student-4',
            studentName: 'Student Four',
            context: {
                type: 'homework',
                homeworkId: 'hw-2',
                selectedTeacherId: 'teacher-selected',
                assigningTeacherId: 'teacher-assigned',
            },
            testMeta: {
                testId: 'test-4',
                testTitle: 'Homework Writing 2',
                format: 'task1-only',
                duration: 40,
            },
            tasks: [],
            submittedAt: 4000,
            totalElapsedTimeSeconds: 60,
            pasteAttemptCount: 0,
            markingStatus: 'pending-review',
            annotations: [],
            auditTrail: [],
        } as any);

        const updates = (update as any).mock.calls.at(-1)?.[1] ?? {};
        expect(Object.keys(updates).filter((key) => key.startsWith('test_results_by_teacher/'))).toEqual([]);
        expect(updates['test_results_by_teacher/teacher-selected/result-4']).toBeUndefined();
        expect(updates['test_results_by_teacher/teacher-assigned/result-4']).toBeUndefined();
        expect(mockUpsertUnresolvedResultVisibilityReport).toHaveBeenCalledWith(
            expect.objectContaining({
                resultId: 'result-4',
                studentId: 'student-4',
                visibility: expect.objectContaining({
                    ownershipResolved: false,
                    unresolvedReason: 'owner_not_resolved',
                }),
            })
        );
        expect(mockClearUnresolvedResultVisibilityReport).not.toHaveBeenCalled();
    });

    it('carries homework attempt and late provenance into the materialized result context', async () => {
        mockResolveResultOwnership.mockResolvedValueOnce({
            visibility: {
                contextType: 'homework',
                sourceType: 'homework',
                sourceId: 'homework-import',
                sourceNameSnapshot: 'Imported Homework',
                visibilityOwnerTeacherId: 'teacher-1',
                ownerResolutionSource: 'homework.createdBy',
                ownershipResolved: true,
                unresolvedReason: null,
                homeworkId: 'homework-import',
                sessionCode: null,
                courseId: null,
                classId: null,
                assignmentId: null,
            },
            sourceLookupAttempted: true,
            strongestKnownSourceClue: 'homework:homework-import',
        });

        await materializeSubmissionResult({
            id: 'result-import',
            studentId: 'student-import',
            studentName: 'Student Import',
            context: {
                type: 'homework',
                homeworkId: 'homework-import',
                assigningTeacherId: 'teacher-1',
                attemptNumber: 3,
                isLate: true,
            },
            testMeta: {
                testId: 'test-import',
                testTitle: 'Imported Writing',
                format: 'task2-only',
                duration: 40,
            },
            tasks: [],
            submittedAt: 4500,
            totalElapsedTimeSeconds: 60,
            pasteAttemptCount: 0,
            markingStatus: 'pending-review',
            annotations: [],
            auditTrail: [],
        } as any);

        expect(getSetCall(0)[1]).toEqual(
            expect.objectContaining({
                context: expect.objectContaining({
                    assignment: {
                        homeworkId: 'homework-import',
                        attemptNumber: 3,
                        isLate: true,
                    },
                }),
            })
        );
    });

    it('syncs grading through the normalized owner instead of raw teacher fallbacks', async () => {
        mockResolveResultOwnership.mockResolvedValueOnce({
            visibility: {
                contextType: 'class_session',
                sourceType: 'session',
                sourceId: 'SESSION-3',
                sourceNameSnapshot: 'Graded Writing',
                visibilityOwnerTeacherId: 'teacher-2',
                ownerResolutionSource: 'session.createdByUserId',
                ownershipResolved: true,
                unresolvedReason: null,
                homeworkId: null,
                sessionCode: 'SESSION-3',
                courseId: null,
                classId: null,
                assignmentId: null,
            },
            sourceLookupAttempted: true,
            strongestKnownSourceClue: 'session:SESSION-3',
        });

        (getDoc as any).mockResolvedValue({
            exists: () => true,
            data: () => ({
                id: 'result-3',
                studentId: 'student-3',
                studentName: 'Student Three',
                context: {
                    type: 'live-session',
                    sessionCode: 'SESSION-3',
                },
                testMeta: {
                    testId: 'test-3',
                    testTitle: 'Graded Writing',
                    format: 'full-test',
                    duration: 60,
                },
                tasks: [],
                submittedAt: 3000,
                totalElapsedTimeSeconds: 120,
                pasteAttemptCount: 0,
                markingStatus: 'pending-review',
                annotations: [],
                auditTrail: [],
            }),
        });
        (get as any).mockImplementation((path: string) => {
            if (path === 'test_results/result-3') {
                return Promise.resolve({
                    exists: () => true,
                    val: () => ({
                        resultId: 'result-3',
                        studentId: 'student-3',
                        teacherId: 'legacy-teacher',
                        sessionCode: 'SESSION-3',
                        testTitle: 'Graded Writing',
                        testType: 'test',
                        testSkill: 'writing',
                        submittedAt: 3000,
                        timeElapsed: 120,
                        createdAt: 3000,
                    }),
                });
            }

            if (path === 'game_sessions/SESSION-3') {
                return Promise.resolve({
                    exists: () => true,
                    val: () => ({
                        createdByUserId: 'teacher-2',
                        title: 'Writing Session',
                    }),
                });
            }

            return Promise.resolve({ exists: () => false, val: () => null });
        });

        await updateGrading(
            'result-3',
            {
                teacherId: 'grader-1',
                teacherName: 'Grader One',
                gradedAt: 4000,
                overallBand: 7,
                perTask: [],
                feedback: {
                    overall: 'Good',
                    perCriteria: {
                        CC: 'cc',
                        LR: 'lr',
                        GRA: 'gra',
                    },
                },
            } as any,
            []
        );

        const canonicalWrite = getSetCall(0)[1];
        const indexUpdates = getUpdatePayload(0);
        expect(indexUpdates['test_results_by_teacher/teacher-2/result-3']).toEqual(
            expect.objectContaining({
                resultId: 'result-3',
                studentId: 'student-3',
            })
        );
        expect(indexUpdates['test_results_by_teacher/grader-1/result-3']).toBeUndefined();
        expect(canonicalWrite).toEqual(
            expect.objectContaining({
                bandScore: 7,
                feedbackUpdatedBy: 'grader-1',
                visibility: expect.objectContaining({
                    visibilityOwnerTeacherId: 'teacher-2',
                    ownershipResolved: true,
                }),
            })
        );
    });

    it('rebuilds the RTDB result record when teachers cannot read the canonical row during final submit', async () => {
        (getDoc as any).mockResolvedValue({
            exists: () => true,
            data: () => ({
                id: 'result-missing',
                studentId: 'student-missing',
                studentName: 'Student Missing',
                context: {
                    type: 'live-session',
                    sessionCode: 'SESSION-MISSING',
                },
                testMeta: {
                    testId: 'test-missing',
                    testTitle: 'Missing Result Writing',
                    format: 'task1-only',
                    duration: 45,
                },
                tasks: [],
                submittedAt: 5000,
                totalElapsedTimeSeconds: 150,
                pasteAttemptCount: 0,
                markingStatus: 'pending-review',
                annotations: [],
                auditTrail: [],
            }),
        });
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        (get as any).mockImplementation((path: string) => {
            if (path === 'test_results/result-missing') {
                return Promise.reject(new Error('Permission denied'));
            }

            if (path === 'game_sessions/SESSION-MISSING') {
                return Promise.resolve({
                    exists: () => true,
                    val: () => ({
                        createdByUserId: 'teacher-1',
                        linkedClassId: 'class-missing',
                        courseId: 'course-missing',
                        moduleId: 'module-missing',
                    }),
                });
            }

            return Promise.resolve({ exists: () => false, val: () => null });
        });

        const result = await updateGrading(
            'result-missing',
            {
                teacherId: 'teacher-1',
                teacherName: 'Teacher One',
                gradedAt: 6000,
                overallBand: 6.5,
                perTask: [],
                feedback: {
                    overall: 'Recovered from missing RTDB row',
                    perCriteria: {
                        CC: 'cc',
                        LR: 'lr',
                        GRA: 'gra',
                    },
                },
            } as any,
            []
        );

        expect(result).toEqual({ success: true });
        expect(warnSpy).toHaveBeenCalledWith(
            expect.stringContaining('Existing RTDB result row unreadable during grading sync'),
            expect.any(Error)
        );

        const canonicalWrite = getSetCall(0)[1];
        const indexUpdates = getUpdatePayload(0);
        expect(canonicalWrite).toEqual(
            expect.objectContaining({
                resultId: 'result-missing',
                studentId: 'student-missing',
                bandScore: 6.5,
                markingStatus: 'graded',
                feedbackUpdatedBy: 'teacher-1',
                context: expect.objectContaining({
                    type: 'class_session',
                    sessionCode: 'SESSION-MISSING',
                }),
            })
        );
        expect(indexUpdates['test_results_by_teacher/teacher-1/result-missing']).toEqual(
            expect.objectContaining({
                resultId: 'result-missing',
                studentId: 'student-missing',
                markingStatus: 'graded',
            })
        );
        expect(indexUpdates['test_results_by_session/SESSION-MISSING/result-missing']).toEqual(
            expect.objectContaining({
                resultId: 'result-missing',
                studentId: 'student-missing',
                markingStatus: 'graded',
            })
        );

        warnSpy.mockRestore();
    });

    it('marks linked homework attempts as graded after final writing grading', async () => {
        (getDoc as any).mockResolvedValue({
            exists: () => true,
            data: () => ({
                id: 'result-homework',
                studentId: 'student-homework',
                studentName: 'Student Homework',
                context: {
                    type: 'homework',
                    homeworkId: 'homework-1',
                    homeworkSubmissionId: 'homework-submission-1',
                },
                testMeta: {
                    testId: 'test-homework',
                    testTitle: 'Homework Writing',
                    format: 'task1-only',
                    duration: 45,
                },
                tasks: [
                    {
                        taskNumber: 1,
                        taskType: 'bar-chart',
                        promptText: 'Prompt',
                        wordMinimum: 150,
                        essayText: 'Homework essay',
                        wordCount: 2,
                        activeTimeSeconds: 90,
                    },
                ],
                submittedAt: 7000,
                totalElapsedTimeSeconds: 180,
                pasteAttemptCount: 0,
                markingStatus: 'pending-review',
                annotations: [],
                auditTrail: [],
            }),
        });
        (get as any).mockResolvedValue({ exists: () => false, val: () => null });

        const result = await updateGrading(
            'result-homework',
            {
                teacherId: 'grader-2',
                teacherName: 'Grader Two',
                gradedAt: 8000,
                overallBand: 6.5,
                perTask: [],
                feedback: {
                    overall: 'Reviewed',
                    perCriteria: {
                        CC: 'cc',
                        LR: 'lr',
                        GRA: 'gra',
                    },
                },
            } as any,
            [],
            { markingStatus: 'graded' }
        );

        expect(result).toEqual({ success: true });
        expect(mockMarkHomeworkSubmissionGraded).toHaveBeenCalledWith(
            'homework-submission-1',
            { bandScore: 6.5 }
        );
    });

    it('keeps draft grading pending and skips canonical result sync until final submit', async () => {
        (getDoc as any).mockResolvedValue({
            exists: () => true,
            data: () => ({
                id: 'result-draft',
                studentId: 'student-draft',
                studentName: 'Student Draft',
                context: {
                    type: 'live-session',
                    sessionCode: 'SESSION-DRAFT',
                },
                testMeta: {
                    testId: 'test-draft',
                    testTitle: 'Draft Writing',
                    format: 'task1-only',
                    duration: 60,
                },
                tasks: [],
                submittedAt: 3500,
                totalElapsedTimeSeconds: 120,
                pasteAttemptCount: 0,
                markingStatus: 'pending-review',
                annotations: [],
                auditTrail: [],
            }),
        });

        const result = await updateGrading(
            'result-draft',
            {
                teacherId: 'grader-1',
                teacherName: 'Grader One',
                gradedAt: 4500,
                overallBand: 6,
                perTask: [],
                feedback: {
                    overall: 'Draft feedback',
                    perCriteria: {
                        CC: 'cc',
                        LR: 'lr',
                        GRA: 'gra',
                    },
                },
            } as any,
            [],
            {
                markingStatus: 'pending-review',
            }
        );

        expect(result).toEqual({ success: true });
        expect(updateDoc).toHaveBeenCalledWith(
            'writing_submissions/result-draft',
            expect.objectContaining({
                markingStatus: 'pending-review',
                grading: expect.objectContaining({
                    overallBand: 6,
                }),
            })
        );
        expect(update).not.toHaveBeenCalled();
    });

    it('auto-submits writing results through the same canonical materialization path', async () => {
        (push as any).mockReturnValue({ key: 'result-4' });
        (get as any).mockImplementation((path: string) => {
            if (path === 'game_sessions/SESSION-4/students/student-4/writing') {
                return Promise.resolve({
                    val: () => ({
                        submitted: false,
                        task1: { text: 'Essay text', activeTimeSeconds: 12 },
                        totalElapsedTime: 90,
                        pasteAttemptCount: 4,
                    }),
                });
            }

            if (path === 'game_sessions/SESSION-4') {
                return Promise.resolve({
                    exists: () => true,
                    val: () => ({
                        linkedClassId: 'class-4',
                        courseId: 'course-4',
                        moduleId: 'module-4',
                        players: { 'student-4': {} },
                    }),
                });
            }

            return Promise.resolve({ exists: () => false, val: () => null });
        });

        await autoSubmitFromRTDB(
            'SESSION-4',
            'student-4',
            'Student Four',
            {
                id: 'test-4',
                testType: 'IELTS',
                skill: 'Writing',
                metadata: {
                    title: 'Auto Submit Writing',
                    duration: 60,
                    format: 'task1-only',
                },
                tasks: [
                {
                    taskNumber: 1,
                    taskType: 'bar-chart',
                    promptText: 'Prompt',
                    wordMinimum: 150,
                    showModelAnswerToStudent: false,
                },
                ],
                createdBy: 'teacher-legacy',
                ownerId: 'teacher-legacy',
                isPublic: true,
                createdAt: 100,
                updatedAt: 100,
            } as any
        );

        const resultUpdates = getUpdatePayload(0);
        expect(resultUpdates['test_results_by_teacher/teacher-1/result-4']).toEqual(
            expect.objectContaining({
                resultId: 'result-4',
            })
        );
        expect(setDoc).toHaveBeenCalledWith(
            expect.stringContaining('writing_submissions'),
            expect.objectContaining({
                id: 'result-4',
                studentId: 'student-4',
                pasteAttemptCount: 4,
                context: expect.objectContaining({
                    type: 'live-session',
                    sessionCode: 'SESSION-4',
                    assigningTeacherId: 'teacher-legacy',
                    classId: 'class-4',
                    courseId: 'course-4',
                    moduleId: 'module-4',
                }),
            })
        );
        expect(mockCreateTrustedNotification).toHaveBeenCalledWith({
            producerFamily: 'writing',
            authorityRecordId: 'result-4',
            recipientId: 'student-4',
            operationKey: 'writing-submitted:result-4',
            type: 'success',
            title: '\u270D\uFE0F Writing Submitted',
            message: 'Your class session essay for "Auto Submit Writing" has been submitted. A teacher will review it soon.',
            link: '/student/academic-record',
        });
    });

    it('filters pending submissions by assignment metadata instead of grading.teacherId', async () => {
        (getDocs as any).mockResolvedValue({
            forEach: (callback: (docSnap: { data: () => unknown }) => void) => {
                callback({
                    data: () => ({
                        id: 'submission-1',
                        markingStatus: 'pending-review',
                        grading: { teacherId: 'teacher-1' },
                        context: {},
                    }),
                });
                callback({
                    data: () => ({
                        id: 'submission-2',
                        markingStatus: 'pending-review',
                        context: { assigningTeacherId: 'teacher-1' },
                    }),
                });
            },
        });

        const { getPendingSubmissions } = await import('./writingSubmissionService');
        const result = await getPendingSubmissions('teacher-1');

        expect(getDocs).toHaveBeenCalledTimes(2);
        expect(vi.mocked(where).mock.calls).toEqual([
            ['context.assigningTeacherId', '==', 'teacher-1'],
            ['context.selectedTeacherId', '==', 'teacher-1'],
        ]);
        expect(result.data).toHaveLength(1);
        expect(result.data?.[0]).toMatchObject({
            id: 'submission-2',
            context: { assigningTeacherId: 'teacher-1' },
        });
    });

    it('combines both teacher assignment paths without duplicate or graded submissions', async () => {
        const pending = { id: 'pending', markingStatus: 'pending-review', context: { selectedTeacherId: 'teacher-1', assigningTeacherId: 'teacher-1' } };
        const graded = { ...pending, id: 'graded', markingStatus: 'graded' };
        const selected = { id: 'selected', markingStatus: 'pending-review', context: { selectedTeacherId: 'teacher-1' } };
        const snapshot = (rows: Array<typeof pending | typeof selected>) => ({
            forEach: (callback: (doc: { id: string; data: () => unknown }) => void) => {
                for (const row of rows) callback({ id: row.id, data: () => row });
            },
        }) as Awaited<ReturnType<typeof getDocs>>;
        vi.mocked(getDocs)
            .mockResolvedValueOnce(snapshot([pending, graded]))
            .mockResolvedValueOnce(snapshot([pending, selected]));

        const { getPendingSubmissions } = await import('./writingSubmissionService');
        expect(await getPendingSubmissions('teacher-1')).toEqual({ success: true, data: [pending, selected] });
    });

    it('reports a failed assignment query and skips reads without a teacher ID', async () => {
        vi.mocked(getDocs).mockRejectedValueOnce(new Error('offline'));
        const { getPendingSubmissions } = await import('./writingSubmissionService');
        expect(await getPendingSubmissions('teacher-1')).toEqual({ success: false, error: 'offline' });

        vi.mocked(getDocs).mockClear();
        expect(await getPendingSubmissions('')).toEqual({ success: true, data: [] });
        expect(getDocs).not.toHaveBeenCalled();
    });

    it('fails closed for malformed trusted notification identities', async () => {
        (push as any).mockReturnValue({ key: 'result-malformed' });
        (get as any).mockImplementation((path: string) => {
            if (path.includes('/writing')) {
                return Promise.resolve({ val: () => ({}) });
            }
            return Promise.resolve({ exists: () => true, val: () => ({}) });
        });

        await autoSubmitFromRTDB(
            'SESSION-MALFORMED',
            'student/bad',
            'Student Bad',
            {
                id: 'test-malformed',
                testType: 'IELTS',
                skill: 'Writing',
                metadata: { title: 'Malformed Writing', duration: 60, format: 'task1-only' },
                tasks: [],
                createdBy: 'teacher-1',
                ownerId: 'teacher-1',
            } as any,
        );

        expect(mockCreateTrustedNotification).not.toHaveBeenCalled();
    });

    it('rethrows autoSubmitFromRTDB failures and computes elapsed seconds plus format-filtered tasks', async () => {
        (push as any).mockReturnValue({ key: 'result-elapsed' });
        const startTime = 1_000_000;
        const submittedAt = startTime + 180_000;
        (get as any).mockImplementation((path: string) => {
            if (path.includes('/writing')) {
                return Promise.resolve({
                    exists: () => true,
                    val: () => ({
                        submittedAt,
                        task1: { text: 'Task one essay text', activeTimeSeconds: 95 },
                        task2: { text: 'Should be filtered out' },
                    }),
                });
            }
            if (path === 'game_sessions/SESSION-ELAPSED') {
                return Promise.resolve({
                    exists: () => true,
                    val: () => ({
                        startTime,
                        pausedDuration: 30_000,
                        players: { 'student-elapsed': {} },
                    }),
                });
            }
            return Promise.resolve({ exists: () => false, val: () => null });
        });

        await autoSubmitFromRTDB(
            'SESSION-ELAPSED',
            'student-elapsed',
            'Student Elapsed',
            {
                id: 'test-elapsed',
                testType: 'IELTS',
                skill: 'Writing',
                metadata: { title: 'Elapsed Writing', duration: 60, format: 'task1-only' },
                tasks: [
                    { taskNumber: 1, taskType: 'bar-chart', promptText: 'P1', wordMinimum: 150, showModelAnswerToStudent: false },
                    { taskNumber: 2, taskType: 'opinion', promptText: 'P2', wordMinimum: 250, showModelAnswerToStudent: false },
                ],
                createdBy: 'teacher-1',
                ownerId: 'teacher-1',
            } as any,
        );

        expect(setDoc).toHaveBeenCalledWith(
            expect.stringContaining('writing_submissions'),
            expect.objectContaining({
                totalElapsedTimeSeconds: 150,
                tasks: [expect.objectContaining({ taskNumber: 1, activeTimeSeconds: 95 })],
            }),
        );

        (setDoc as any).mockRejectedValueOnce(new Error('firestore unavailable'));
        await expect(
            autoSubmitFromRTDB(
                'SESSION-ELAPSED',
                'student-elapsed',
                'Student Elapsed',
                {
                    id: 'test-elapsed',
                    testType: 'IELTS',
                    skill: 'Writing',
                    metadata: { title: 'Elapsed Writing', duration: 60, format: 'task1-only' },
                    tasks: [{ taskNumber: 1, taskType: 'bar-chart', promptText: 'P1', wordMinimum: 150, showModelAnswerToStudent: false }],
                    createdBy: 'teacher-1',
                    ownerId: 'teacher-1',
                } as any,
            ),
        ).rejects.toThrow('firestore unavailable');
    });

    it('claims a single canonical resultId via RTDB transaction so concurrent auto-submits do not duplicate submissions', async () => {
        (push as any).mockReturnValue({ key: 'result-losing-race' });
        (runTransaction as any).mockImplementationOnce(async (_path: string, updater: (current: unknown) => unknown) => {
            // Simulate concurrent caller having already claimed 'result-winner'
            const value = updater('result-winner');
            return { snapshot: { val: () => value } };
        });
        let writingGetCalls = 0;
        (get as any).mockImplementation((path: string) => {
            if (path.includes('/writing')) {
                writingGetCalls += 1;
                return Promise.resolve({
                    exists: () => true,
                    val: () => (writingGetCalls === 1
                        ? { task1: { text: 'Essay' } }
                        : { submitted: true, reopened: false, resultId: 'result-winner', task1: { text: 'Essay' } }),
                });
            }
            if (path === 'test_results/result-winner') {
                return Promise.resolve({ exists: () => true, val: () => ({ resultId: 'result-winner' }) });
            }
            return Promise.resolve({ exists: () => true, val: () => ({}) });
        });

        await autoSubmitFromRTDB(
            'SESSION-RACE',
            'student-race',
            'Student Race',
            {
                id: 'test-race',
                testType: 'IELTS',
                skill: 'Writing',
                metadata: { title: 'Race Writing', duration: 60, format: 'task1-only' },
                tasks: [{ taskNumber: 1, taskType: 'bar-chart', promptText: 'P1', wordMinimum: 150, showModelAnswerToStudent: false }],
                createdBy: 'teacher-1',
                ownerId: 'teacher-1',
            } as any,
        );

        expect(setDoc).not.toHaveBeenCalled();
        expect(mockCreateTrustedNotification).not.toHaveBeenCalled();
    });

    it('blocks publish when a pending comment draft is still open', async () => {
        const submission = {
            id: 'submission-1',
            studentId: 'student-1',
            studentName: 'Student One',
            context: { type: 'solo-practice' },
            testMeta: {
                testId: 'test-1',
                testTitle: 'IELTS Writing',
                format: 'task1-only',
                duration: 20,
            },
            tasks: [{
                taskNumber: 1,
                taskType: 'bar-chart',
                promptText: 'Prompt',
                wordMinimum: 150,
                essayText: 'Essay text',
                wordCount: 160,
                activeTimeSeconds: 900,
            }],
            submittedAt: 100,
            totalElapsedTimeSeconds: 900,
            pasteAttemptCount: 0,
            markingStatus: 'pending-review',
            publishedGrading: null,
            gradingDraftMeta: null,
            grading: null,
            annotations: [],
            auditTrail: [],
        } as any;
        const draft = {
            submissionId: 'submission-1',
            version: 1,
            ownerTeacherId: 'teacher-1',
            ownerTeacherName: 'Teacher One',
            basedOnPublishedVersion: 0,
            createdAt: 100,
            updatedAt: 200,
            overallSummary: '',
            perTask: {
                1: {
                    taskNumber: 1,
                    markedContent: null,
                    comments: [],
                    isVoided: false,
                    criteriaScores: { TA: 6, CC: 6, LR: 6, GRA: 6 },
                    taskBand: 6,
                    taskSummary: '<p>Task summary</p>',
                    perCriteriaFeedback: { TA: '', CC: '', LR: '', GRA: '' },
                },
            },
            pendingCommentDrafts: {
                1: {
                    commentId: 'draft-comment-1',
                    taskNumber: 1,
                    anchorText: 'Essay',
                    from: 0,
                    to: 5,
                    categoryId: 'cc',
                    html: '<p>Pending draft</p>',
                },
            },
        } as any;

        (getDoc as any).mockImplementation((refPath: string) => {
            if (refPath.includes('writing_submissions')) {
                return Promise.resolve({
                    exists: () => true,
                    data: () => submission,
                });
            }

            return Promise.resolve({
                exists: () => true,
                data: () => draft,
            });
        });

        const result = await publishGrading('submission-1', draft, {
            expectedDraftVersion: 1,
            expectedPublishedVersion: 0,
            skipNotification: true,
        });

        expect(result).toEqual({
            success: false,
            error: 'Finish or cancel the open comment composer before publishing.',
        });
        expect(updateDoc).not.toHaveBeenCalled();
        expect(deleteDoc).not.toHaveBeenCalled();
    });

    it('normalizes legacy correction marks into canonical draft corrections on load', async () => {
        const submission = {
            id: 'submission-1',
            studentId: 'student-1',
            studentName: 'Student One',
            context: { type: 'solo-practice' },
            testMeta: {
                testId: 'test-1',
                testTitle: 'IELTS Writing',
                format: 'task1-only',
                duration: 20,
            },
            tasks: [{
                taskNumber: 1,
                taskType: 'bar-chart',
                promptText: 'Prompt',
                wordMinimum: 150,
                essayText: 'wrong phrase in essay',
                wordCount: 160,
                activeTimeSeconds: 900,
            }],
            submittedAt: 100,
            totalElapsedTimeSeconds: 900,
            pasteAttemptCount: 0,
            markingStatus: 'pending-review',
            publishedGrading: null,
            gradingDraftMeta: null,
            grading: null,
            annotations: [],
            auditTrail: [],
        } as any;
        const draft = {
            submissionId: 'submission-1',
            version: 1,
            ownerTeacherId: 'teacher-1',
            ownerTeacherName: 'Teacher One',
            basedOnPublishedVersion: 0,
            createdAt: 100,
            updatedAt: 200,
            overallSummary: '',
            perTask: {
                1: {
                    taskNumber: 1,
                    markedContent: {
                        type: 'doc',
                        content: [
                            {
                                type: 'paragraph',
                                content: [
                                    {
                                        type: 'text',
                                        text: 'wrong phrase',
                                        marks: [{ type: 'correctionMark', attrs: { correctionId: 'correction-1', correctionText: 'improved phrase' } }],
                                    },
                                ],
                            },
                        ],
                    },
                    comments: [],
                    isVoided: false,
                    criteriaScores: { TA: 6, CC: 6, LR: 6, GRA: 6 },
                    taskBand: 6,
                    taskSummary: '<p>Task summary</p>',
                    perCriteriaFeedback: { TA: '', CC: '', LR: '', GRA: '' },
                },
            },
            pendingCommentDrafts: {},
        } as any;

        (getDoc as any).mockImplementation((refPath: string) => {
            if (refPath.includes('writing_submissions')) {
                return Promise.resolve({
                    exists: () => true,
                    data: () => submission,
                });
            }

            return Promise.resolve({
                exists: () => true,
                data: () => draft,
            });
        });

        const result = await getWritingSubmissionForGrading('submission-1', 'teacher-1');

        expect(result.success).toBe(true);
        expect(result.data?.gradingDraft?.perTask[1]?.corrections).toEqual([
            {
                id: 'correction-1',
                taskNumber: 1,
                anchorText: 'wrong phrase',
                correctionText: 'improved phrase',
                from: 0,
                to: 12,
                createdAt: 200,
                updatedAt: 200,
            },
        ]);
    });

    it('projects canonical corrections into compatibility annotations when publishing', async () => {
        const submission = {
            id: 'submission-1',
            studentId: 'student-1',
            studentName: 'Student One',
            context: { type: 'solo-practice' },
            testMeta: {
                testId: 'test-1',
                testTitle: 'IELTS Writing',
                format: 'task1-only',
                duration: 20,
            },
            tasks: [{
                taskNumber: 1,
                taskType: 'bar-chart',
                promptText: 'Prompt',
                wordMinimum: 150,
                essayText: 'wrong phrase in essay',
                wordCount: 160,
                activeTimeSeconds: 900,
            }],
            submittedAt: 100,
            totalElapsedTimeSeconds: 900,
            pasteAttemptCount: 0,
            markingStatus: 'pending-review',
            publishedGrading: null,
            gradingDraftMeta: null,
            grading: null,
            annotations: [],
            auditTrail: [],
        } as any;
        const draft = {
            submissionId: 'submission-1',
            version: 1,
            ownerTeacherId: 'teacher-1',
            ownerTeacherName: 'Teacher One',
            basedOnPublishedVersion: 0,
            createdAt: 100,
            updatedAt: 200,
            overallSummary: '<p>Overall summary</p>',
            perTask: {
                1: {
                    taskNumber: 1,
                    markedContent: null,
                    comments: [],
                    corrections: [
                        {
                            id: 'correction-1',
                            taskNumber: 1,
                            anchorText: 'wrong phrase',
                            correctionText: 'improved phrase',
                            from: 0,
                            to: 12,
                            createdAt: 150,
                            updatedAt: 200,
                        },
                    ],
                    isVoided: false,
                    criteriaScores: { TA: 6, CC: 6, LR: 6, GRA: 6 },
                    taskBand: 6,
                    taskSummary: '<p>Task summary</p>',
                    perCriteriaFeedback: { TA: '', CC: '', LR: '', GRA: '' },
                },
            },
            pendingCommentDrafts: {},
        } as any;

        (getDoc as any).mockImplementation((refPath: string) => {
            if (refPath.includes('writing_submissions')) {
                return Promise.resolve({
                    exists: () => true,
                    data: () => submission,
                });
            }

            return Promise.resolve({
                exists: () => true,
                data: () => draft,
            });
        });
        (get as any).mockResolvedValue({
            exists: () => false,
            val: () => null,
        });

        const result = await publishGrading('submission-1', draft, {
            expectedDraftVersion: 1,
            expectedPublishedVersion: 0,
        });

        expect(result.success).toBe(true);
        expect(mockCreateTrustedNotification).toHaveBeenCalledWith({
            producerFamily: 'writing',
            authorityRecordId: 'submission-1',
            recipientId: 'student-1',
            operationKey: 'writing-graded:submission-1:1',
            type: 'success',
            title: '\uD83D\uDCCA Writing Graded',
            message: 'Teacher One has graded your essay "IELTS Writing". Overall Band: 6.0',
            link: '/student/academic-record',
        });
        const compatibilityProjectionCall = (updateDoc as any).mock.calls.find(([_refPath, payload]: [string, any]) => Array.isArray(payload?.annotations));
        expect(compatibilityProjectionCall?.[1]?.annotations).toEqual([
            {
                id: 'correction-1',
                taskNumber: 1,
                type: 'correction',
                startOffset: 0,
                endOffset: 12,
                color: '#818cf8',
                categoryId: 'correction',
                categoryLabel: 'Correction',
                correctionText: 'improved phrase',
                createdAt: 150,
            },
        ]);
    });
});
