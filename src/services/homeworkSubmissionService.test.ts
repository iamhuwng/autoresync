import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HomeworkAssignment, HomeworkSubmission } from '../types/homework.types';
import type { HomeworkIntegrity } from '../types/integrity.types';

const firestoreHarness = vi.hoisted(() => {
    const store = new Map<string, Record<string, unknown>>();

    return {
        store,
        reset: () => {
            store.clear();
        },
    };
});

const mockGetHomeworkById = vi.hoisted(() => vi.fn());
const mockGetHomeworkForStudent = vi.hoisted(() => vi.fn());
const mockGetDocs = vi.hoisted(() => vi.fn());
const mockUpdateHomework = vi.hoisted(() => vi.fn());
const mockGetEffectiveHomeworkDueDate = vi.hoisted(() => vi.fn());
const mockGetStudentOverride = vi.hoisted(() => vi.fn(() => ({})));
const mockIsStudentExemptedFromHomework = vi.hoisted(() => vi.fn((..._args: unknown[]) => false));
const mockDeleteTestResult = vi.hoisted(() => vi.fn());
const mockCreateTrustedNotification = vi.hoisted(() => vi.fn());
const mockDispatchHomeworkResetNotification = vi.hoisted(() => vi.fn());
const mockStartListeningHomework = vi.hoisted(() => vi.fn());
vi.mock('../features/assessment/listening/runtime/listeningSubmissionClient', () => ({ startListeningHomework: mockStartListeningHomework }));

vi.mock('firebase/firestore', () => {
    const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

    const applyUpdates = (
        currentValue: Record<string, unknown>,
        updates: Record<string, unknown>,
    ) => ({
        ...clone(currentValue),
        ...clone(updates),
    });

    return {
        collection: vi.fn((_db: unknown, name: string) => ({ kind: 'collection', name })),
        doc: vi.fn((...args: unknown[]) => {
            if ((args[0] as { kind?: string })?.kind === 'collection') {
                const collectionRef = args[0] as { name: string };
                const id = args[1] as string;
                return { kind: 'doc', collection: collectionRef.name, id, path: `${collectionRef.name}/${id}` };
            }

            const collectionName = args[1] as string;
            const id = args[2] as string;
            return { kind: 'doc', collection: collectionName, id, path: `${collectionName}/${id}` };
        }),
        setDoc: vi.fn(async (ref: { path: string }, value: Record<string, unknown>) => {
            firestoreHarness.store.set(ref.path, clone(value));
        }),
        getDoc: vi.fn(async (ref: { path: string }) => {
            const value = firestoreHarness.store.get(ref.path);
            return {
                exists: () => value !== undefined,
                data: () => clone(value),
            };
        }),
        runTransaction: vi.fn(async (_db: unknown, callback: (transaction: {
            get: (ref: { path: string }) => Promise<{ exists: () => boolean; data: () => Record<string, unknown> }>;
            update: (ref: { path: string }, updates: Record<string, unknown>) => void;
            set: (ref: { path: string }, value: Record<string, unknown>) => void;
            delete: (ref: { path: string }) => void;
        }) => Promise<unknown>) => {
            const writes: Array<() => void> = [];
            const result = await callback({
                get: async (ref) => {
                    const value = firestoreHarness.store.get(ref.path);
                    return { exists: () => value !== undefined, data: () => clone(value ?? {}) };
                },
                update: (ref, updates) => writes.push(() => {
                    const currentValue = firestoreHarness.store.get(ref.path) ?? {};
                    firestoreHarness.store.set(ref.path, applyUpdates(currentValue, updates));
                }),
                set: (ref, value) => writes.push(() => firestoreHarness.store.set(ref.path, clone(value))),
                delete: (ref) => writes.push(() => firestoreHarness.store.delete(ref.path)),
            });
            writes.forEach((write) => write());
            return result;
        }),
        getDocs: (...args: unknown[]) => mockGetDocs(...args),
        updateDoc: vi.fn(async (ref: { path: string }, updates: Record<string, unknown>) => {
            const currentValue = firestoreHarness.store.get(ref.path) ?? {};
            firestoreHarness.store.set(ref.path, applyUpdates(currentValue, updates));
        }),
        deleteDoc: vi.fn(async (ref: { path: string }) => {
            firestoreHarness.store.delete(ref.path);
        }),
        query: vi.fn((collectionRef: { name: string }, ...constraints: Array<{ kind?: string; fieldPath?: string; op?: string; value?: unknown }>) => ({
            kind: 'query',
            collection: collectionRef.name,
            conditions: constraints.filter((constraint) => constraint.kind === 'where'),
        })),
        where: vi.fn((fieldPath: string, op: string, value: unknown) => ({
            kind: 'where',
            fieldPath,
            op,
            value,
        })),
        orderBy: vi.fn((fieldPath: string, direction: string) => ({
            kind: 'orderBy',
            fieldPath,
            direction,
        })),
    };
});

vi.mock('./firebase', () => ({
    firestore: { name: 'mock-firestore' },
    auth: { currentUser: { uid: 'teacher-1' } },
}));

vi.mock('./homeworkManager', () => ({
    getHomeworkById: (...args: unknown[]) => mockGetHomeworkById(...args),
    getHomeworkForStudent: (...args: unknown[]) => mockGetHomeworkForStudent(...args),
    updateHomework: (...args: unknown[]) => mockUpdateHomework(...args),
    getEffectiveHomeworkDueDate: (...args: unknown[]) => mockGetEffectiveHomeworkDueDate(...args),
    getStudentOverride: (...args: unknown[]) => mockGetStudentOverride(...args),
    isStudentExemptedFromHomework: (...args: unknown[]) => mockIsStudentExemptedFromHomework(...args),
}));

vi.mock('./testResults.service', () => ({
    deleteTestResult: (...args: unknown[]) => mockDeleteTestResult(...args),
}));

vi.mock('./notificationProducerClient', () => ({
    notifyCommittedEvent: (event: { eventKind: string }) => event.eventKind === 'homework-reset'
        ? mockDispatchHomeworkResetNotification(event) : mockCreateTrustedNotification(event),
}));

import {
    createSubmission,
    getBookHomeworkProgress,
    getStudentHomeworkList,
    getStudentSubmissionsForHomework,
    getTeacherBookHomeworkProgress,
    HomeworkSubmissionError,
    resetStudentHomework,
    submitImportedHomeworkSubmission,
    submitHomework,
} from './homeworkSubmissionService';

it('creates Listening attempts through the trusted start service', async () => {
    mockGetHomeworkById.mockResolvedValue(buildHomework({ materialSkill: 'listening' }));
    const submission = buildSubmission({ listeningVersionId: 'version-latest' });
    mockStartListeningHomework.mockResolvedValue(submission);
    await expect(createSubmission('homework-1', 'student-1', 'Student One')).resolves.toBe(submission);
    expect(mockStartListeningHomework).toHaveBeenCalledWith({ homeworkId: 'homework-1', operationId: expect.any(String) });
});

const mockHomeworkId = 'homework-1';
const mockStudentId = 'student-1';

const buildHomework = (overrides: Partial<HomeworkAssignment> = {}): HomeworkAssignment => ({
    id: overrides.id ?? mockHomeworkId,
    createdBy: overrides.createdBy ?? 'teacher-1',
    createdAt: overrides.createdAt ?? Date.now() - 10_000,
    updatedAt: overrides.updatedAt ?? Date.now() - 5_000,
    materialId: overrides.materialId ?? 'material-1',
    materialTitle: overrides.materialTitle ?? 'Homework Material',
    materialType: overrides.materialType ?? 'test',
    materialSkill: overrides.materialSkill ?? 'reading',
    target: overrides.target ?? { type: 'students', studentIds: [mockStudentId] },
    scheduling: overrides.scheduling ?? {
        availableFrom: Date.now() - 1_000,
        dueDate: Date.now() + 60_000,
    },
    config: overrides.config ?? {
        timerMinutes: 60,
        maxAttempts: 3,
        feedbackTiming: 'after_completion',
        lateSubmissionAllowed: true,
    },
    visibility: overrides.visibility ?? {
        showTimer: true,
        showAttempts: true,
        showDueDate: true,
        showQuestionCount: true,
        showDuration: true,
    },
    status: overrides.status ?? 'active',
    stats: overrides.stats ?? {
        totalAssigned: 1,
        started: 0,
        submitted: 0,
        lateSubmissions: 0,
    },
    tags: overrides.tags ?? [],
    archived: overrides.archived ?? false,
    studentOverrides: overrides.studentOverrides ?? {},
    description: overrides.description ?? '',
});

const buildSubmission = (overrides: Partial<HomeworkSubmission> = {}): HomeworkSubmission => ({
    id: overrides.id ?? 'submission-1',
    homeworkId: overrides.homeworkId ?? mockHomeworkId,
    studentId: overrides.studentId ?? mockStudentId,
    studentName: overrides.studentName ?? 'Student One',
    teacherId: overrides.teacherId,
    attemptNumber: overrides.attemptNumber ?? 1,
    startedAt: overrides.startedAt ?? Date.now() - 30_000,
    submittedAt: overrides.submittedAt,
    timeSpent: overrides.timeSpent,
    isLate: overrides.isLate ?? false,
    resultId: overrides.resultId,
    score: overrides.score,
    maxScore: overrides.maxScore,
    percentage: overrides.percentage,
    bandScore: overrides.bandScore,
    status: overrides.status ?? 'in_progress',
    thcsData: overrides.thcsData,
    latePenaltyApplied: overrides.latePenaltyApplied,
    studentAnswers: overrides.studentAnswers,
    attemptsNullified: overrides.attemptsNullified,
    integrity: overrides.integrity,
    listeningVersionId: overrides.listeningVersionId,
});

const seedSubmission = (submission: HomeworkSubmission) => {
    firestoreHarness.store.set(
        `homework_submissions/${submission.id}`,
        JSON.parse(JSON.stringify(submission)) as Record<string, unknown>,
    );
};

const seedCanonicalHomework = (homework: HomeworkAssignment = buildHomework()) => {
    firestoreHarness.store.set(
        `homework_assignments/${homework.id}`,
        JSON.parse(JSON.stringify(homework)) as Record<string, unknown>,
    );
};

describe('homeworkSubmissionService', () => {
    beforeEach(() => {
        firestoreHarness.reset();
        vi.clearAllMocks();
        const homework = buildHomework();
        mockGetHomeworkById.mockResolvedValue(homework);
        mockGetHomeworkForStudent.mockResolvedValue([]);
        mockGetDocs.mockImplementation(async (target: { kind: string; collection: string; conditions?: Array<{ fieldPath: string; op: string; value: unknown }> }) => {
            const docs = [...firestoreHarness.store.entries()]
                .filter(([path]) => path.startsWith(`${target.collection}/`))
                .map(([path, value]) => ({
                    id: path.slice(target.collection.length + 1),
                    ref: { kind: 'doc', collection: target.collection, id: path.slice(target.collection.length + 1), path },
                    data: () => JSON.parse(JSON.stringify(value)),
                }))
                .filter((docSnap) => (
                    target.kind !== 'query'
                        ? true
                        : (target.conditions ?? []).every((condition) => {
                            const actualValue = condition.fieldPath.split('.').reduce<unknown>((current, segment) => (
                                current && typeof current === 'object'
                                    ? (current as Record<string, unknown>)[segment]
                                    : undefined
                            ), docSnap.data());
                            return condition.op === '==' ? actualValue === condition.value : false;
                        })
                ));
            return { empty: docs.length === 0, docs };
        });
        mockGetEffectiveHomeworkDueDate.mockImplementation(
            async (currentHomework: HomeworkAssignment) => currentHomework.scheduling.dueDate,
        );
        mockGetStudentOverride.mockReturnValue({});
        mockIsStudentExemptedFromHomework.mockReturnValue(false);
        mockDeleteTestResult.mockResolvedValue(undefined);
        mockCreateTrustedNotification.mockResolvedValue({ status: 'written', delivered: 1, failed: 0, unknown: 0, unattempted: 0 });
        mockDispatchHomeworkResetNotification.mockResolvedValue('delivered');
        vi.stubEnv('VITE_HOMEWORK_NOTIFICATION_URL', 'https://qualified.test');
        mockUpdateHomework.mockResolvedValue(undefined);
    });

    it('counts each eligible student once across retakes and repairs a stale denominator', async () => {
        for (let attempt = 1; attempt <= 7; attempt++) {
            seedSubmission(buildSubmission({ id: 'attempt-' + attempt, attemptNumber: attempt, status: 'graded', isLate: true }));
        }
        seedSubmission(buildSubmission({ id: 'next', studentId: 'other' }));
        seedSubmission(buildSubmission({ id: 'excluded', studentId: 'exempt', status: 'submitted', isLate: true }));
        mockIsStudentExemptedFromHomework.mockImplementation((_homework, id) => id === 'exempt');
        try {
            await submitHomework('next', 'result-next');
            expect(mockUpdateHomework).toHaveBeenCalledWith(mockHomeworkId, {
                stats: expect.objectContaining({ started: 2, submitted: 2, lateSubmissions: 1, totalAssigned: 2, completionRate: 100 }),
            });
        } finally {
            mockIsStudentExemptedFromHomework.mockReturnValue(false);
        }
    });

    it('preserves the legacy student-list query and projection semantics', async () => {
        const homework = buildHomework();
        mockGetHomeworkForStudent.mockResolvedValue([homework]);
        seedSubmission(buildSubmission());
        const [item] = await getStudentHomeworkList(mockStudentId);

        expect(item).toMatchObject({
            homework,
            submission: { id: 'submission-1' },
            attemptsUsed: 0,
            attemptsRemaining: 3,
            canSubmit: true,
            canViewFeedback: false,
        });
        expect(mockGetHomeworkForStudent).toHaveBeenCalledWith(mockStudentId);
        expect(mockGetDocs).toHaveBeenCalledTimes(1);
    });

    it('blocks new homework attempts after an anti-cheat nullification', async () => {
        seedSubmission(buildSubmission({
            id: 'submitted-nullified',
            status: 'submitted',
            attemptsNullified: true,
            submittedAt: Date.now() - 5_000,
        }));

        await expect(
            createSubmission(mockHomeworkId, mockStudentId, 'Student One'),
        ).rejects.toMatchObject<Partial<HomeworkSubmissionError>>({
            code: 'MAX_ATTEMPTS_REACHED',
        });

        expect(mockUpdateHomework).not.toHaveBeenCalled();
    });

    it('persists integrity data and nullifies attempts on homework auto-submit', async () => {
        seedSubmission(buildSubmission({ id: 'auto-submit-target' }));

        const integrity: HomeworkIntegrity = {
            violationCount: 3,
            totalEvents: 4,
            tabSwitchCount: 2,
            totalTimeAwayMs: 18000,
            copyAttempts: 1,
            pasteAttempts: 0,
            rightClickAttempts: 0,
            fullscreenExitCount: 1,
            keyboardShortcutAttempts: 0,
            forceSubmitted: true,
            forceSubmittedBy: 'system',
            riskLevel: 'high',
            eventCount: 4,
            eventSummary: '2 tab switches, 1 copy attempt, 1 fullscreen exit',
        };

        await submitHomework(
            'auto-submit-target',
            'result-1',
            7,
            10,
            70,
            undefined,
            1200,
            integrity,
            true,
        );

        const storedSubmission = firestoreHarness.store.get('homework_submissions/auto-submit-target');

        expect(storedSubmission).toMatchObject({
            resultId: 'result-1',
            score: 7,
            maxScore: 10,
            percentage: 70,
            timeSpent: 1200,
            status: 'submitted',
            attemptsNullified: true,
            integrity,
        });
        expect(mockUpdateHomework).toHaveBeenCalledWith(mockHomeworkId, {
            stats: {
                totalAssigned: 1,
                started: 1,
                submitted: 1,
                lateSubmissions: 0,
                completionRate: 100,
            },
        });
    });

    it('notifies the assigning teacher when a student submits class homework', async () => {
        const homework = buildHomework({
            materialTitle: 'Class Writing Homework',
            target: {
                type: 'class',
                classId: 'class-1',
                className: 'Class 1',
            },
        });
        mockGetHomeworkById.mockResolvedValue(homework);
        seedCanonicalHomework(homework);
        seedSubmission(buildSubmission({
            id: 'class-writing-submission',
            teacherId: 'teacher-1',
            studentName: 'Student One',
        }));

        await submitHomework(
            'class-writing-submission',
            'writing-result-1',
            undefined,
            undefined,
            undefined,
            undefined,
            900,
        );

        expect(mockCreateTrustedNotification).toHaveBeenCalledWith({
            eventKind: 'homework-submitted',
            submissionId: 'class-writing-submission',
        });
        expect(firestoreHarness.store.get('homework_submissions/class-writing-submission')).toMatchObject({
            status: 'submitted',
        });
    });

    it('keeps the submission committed when immediate notification delivery fails', async () => {
        seedSubmission(buildSubmission({ id: 'notification-failure-submission' }));
        seedCanonicalHomework();
        mockCreateTrustedNotification.mockRejectedValue(new Error('worker unavailable'));

        await expect(submitHomework('notification-failure-submission', 'result-retry-1')).resolves.toBeUndefined();

        expect(firestoreHarness.store.get('homework_submissions/notification-failure-submission')).toMatchObject({
            status: 'submitted',
            resultId: 'result-retry-1',
        });
    });

    it('returns the accepted submission while a post-commit notice is still pending', async () => {
        seedSubmission(buildSubmission({ id: 'pending-notice', teacherId: 'teacher-1' }));
        seedCanonicalHomework();
        mockCreateTrustedNotification.mockImplementation(() => new Promise(() => {}));
        await expect(submitHomework('pending-notice', 'pending-result')).resolves.toBeUndefined();
        expect(firestoreHarness.store.get('homework_submissions/pending-notice')).toMatchObject({ status: 'submitted', resultId: 'pending-result' });
    });

    it('creates a submitted homework row for an external Writing import', async () => {
        mockGetEffectiveHomeworkDueDate.mockReturnValue(Date.now() + 60_000);

        const submission = await submitImportedHomeworkSubmission({
            submissionId: 'imported-submission',
            homeworkId: mockHomeworkId,
            studentId: mockStudentId,
            studentName: 'Student One',
            resultId: 'imported-submission',
            submittedAt: Date.now() - 5_000,
            timeSpent: 95.4,
            importedByTeacherId: 'teacher-1',
            importedAt: 12345,
            sourceNote: 'Paper script',
        });

        expect(submission).toMatchObject({
            id: 'imported-submission',
            homeworkId: mockHomeworkId,
            studentId: mockStudentId,
            studentName: 'Student One',
            teacherId: 'teacher-1',
            attemptNumber: 1,
            resultId: 'imported-submission',
            status: 'submitted',
            timeSpent: 95,
            isLate: false,
            administrativeImport: {
                source: 'external-admin-import',
                importedByTeacherId: 'teacher-1',
                importedAt: 12345,
                sourceNote: 'Paper script',
            },
        });
        expect(firestoreHarness.store.get('homework_submissions/imported-submission')).toMatchObject({
            id: 'imported-submission',
            status: 'submitted',
            resultId: 'imported-submission',
        });
        expect(mockUpdateHomework).toHaveBeenCalledTimes(1);
    });

    it('reuses an in-progress homework attempt for an external import', async () => {
        mockGetEffectiveHomeworkDueDate.mockReturnValue(Date.now() + 60_000);
        seedSubmission(buildSubmission({
            id: 'existing-attempt',
            status: 'in_progress',
            attemptNumber: 2,
            startedAt: Date.now() - 20_000,
        }));

        const submission = await submitImportedHomeworkSubmission({
            submissionId: 'new-generated-id',
            homeworkId: mockHomeworkId,
            studentId: mockStudentId,
            studentName: 'Student One',
            resultId: 'existing-attempt',
            submittedAt: Date.now() - 5_000,
            timeSpent: 15,
            importedByTeacherId: 'teacher-1',
            confirmInProgressOverwrite: true,
        });

        expect(submission).toMatchObject({
            id: 'existing-attempt',
            attemptNumber: 2,
            status: 'submitted',
            resultId: 'existing-attempt',
        });
        expect(firestoreHarness.store.get('homework_submissions/existing-attempt')).toMatchObject({
            id: 'existing-attempt',
            status: 'submitted',
            resultId: 'existing-attempt',
        });
        expect(firestoreHarness.store.get('homework_submissions/new-generated-id')).toBeUndefined();
        expect(mockUpdateHomework).toHaveBeenCalledTimes(1);
    });

    it('requires confirmation before replacing an in-progress attempt with an external import', async () => {
        seedSubmission(buildSubmission({
            id: 'existing-attempt',
            status: 'in_progress',
            attemptNumber: 2,
        }));

        await expect(submitImportedHomeworkSubmission({
            submissionId: 'new-generated-id',
            homeworkId: mockHomeworkId,
            studentId: mockStudentId,
            resultId: 'new-generated-id',
            submittedAt: Date.now() - 5_000,
            importedByTeacherId: 'teacher-1',
        })).rejects.toMatchObject({
            code: 'IN_PROGRESS_REQUIRES_CONFIRMATION',
        });

        expect(firestoreHarness.store.get('homework_submissions/existing-attempt')).toMatchObject({
            status: 'in_progress',
        });
        expect(firestoreHarness.store.get('homework_submissions/new-generated-id')).toBeUndefined();
    });

    it('resets homework attempts, linked results, and stats for a student', async () => {
        seedCanonicalHomework();
        mockGetHomeworkById.mockResolvedValue(buildHomework({
            stats: {
                totalAssigned: 4,
                started: 3,
                submitted: 2,
                lateSubmissions: 1,
                completionRate: 50,
            },
        }));

        seedSubmission(buildSubmission({
            id: 'reset-old-submission',
            teacherId: 'teacher-1',
            status: 'submitted',
            submittedAt: Date.now() - 10_000,
            resultId: 'result-1',
            isLate: true,
        }));
        seedSubmission(buildSubmission({
            id: 'reset-new-submission',
            teacherId: 'teacher-1',
            status: 'graded',
            submittedAt: Date.now() - 2_000,
            resultId: 'result-2',
            score: 9,
            maxScore: 10,
            percentage: 90,
        }));

        seedSubmission(buildSubmission({ id: 'remaining', studentId: 'other' }));
        const summary = await resetStudentHomework(mockHomeworkId, mockStudentId);

        expect(summary).toEqual({
            submissionsDeleted: 2,
            resultsDeleted: 2,
            resultCleanupComplete: true,
        });
        expect(firestoreHarness.store.has('homework_submissions/reset-old-submission')).toBe(false);
        expect(firestoreHarness.store.has('homework_submissions/reset-new-submission')).toBe(false);
        const [resetEvent] = [...firestoreHarness.store.entries()].filter(([path]) => path.startsWith('homework_reset_notification_intents/'));
        expect(resetEvent?.[1]).toMatchObject({
            schemaVersion: 1,
            homeworkId: mockHomeworkId,
            studentId: mockStudentId,
            actorUid: 'teacher-1',
            sourceSubmissionId: 'reset-old-submission',
            resultId: 'result-1',
        });
        expect(mockDeleteTestResult).toHaveBeenCalledTimes(2);
        expect(mockDeleteTestResult).toHaveBeenCalledWith('result-1');
        expect(mockDeleteTestResult).toHaveBeenCalledWith('result-2');
        expect(mockUpdateHomework).toHaveBeenCalledWith(mockHomeworkId, {
            stats: {
                totalAssigned: 4,
                started: 1,
                submitted: 0,
                lateSubmissions: 0,
                completionRate: 0,
            },
        });
        expect(mockDispatchHomeworkResetNotification).toHaveBeenCalledWith({ eventKind: 'homework-reset', eventId: resetEvent?.[0].split('/')[1] });
    });

    it('resets without a proof write when only the product verifier is configured', async () => {
        vi.stubEnv('VITE_HOMEWORK_RESULT_AUTHORITY_URL', 'https://qualified-product.test');
        vi.stubEnv('VITE_HOMEWORK_NOTIFICATION_URL', '');
        seedCanonicalHomework();
        seedSubmission(buildSubmission({ id: 'disabled-first', teacherId: 'teacher-1' }));
        seedSubmission(buildSubmission({ id: 'disabled-second', teacherId: 'teacher-1' }));
        expect(await resetStudentHomework(mockHomeworkId, mockStudentId)).toMatchObject({ submissionsDeleted: 2 });
        expect([...firestoreHarness.store.keys()].some(path => path.startsWith('homework_reset_notification_intents/'))).toBe(false);
        expect(mockDispatchHomeworkResetNotification).not.toHaveBeenCalled();
    });

    it('keeps full reset cleanup truthful with a failed linked result and sends no notice for zero attempts', async () => {
        seedCanonicalHomework();
        seedSubmission(buildSubmission({ id: 'partial-first', teacherId: 'teacher-1', resultId: 'result-fails' }));
        seedSubmission(buildSubmission({ id: 'partial-second', teacherId: 'teacher-1', resultId: 'result-ok' }));
        mockDeleteTestResult.mockRejectedValueOnce(Error('unavailable'));
        mockDispatchHomeworkResetNotification.mockImplementation(() => new Promise(() => {}));
        const result = await resetStudentHomework(mockHomeworkId, mockStudentId);
        expect(result).toMatchObject({ submissionsDeleted: 2, resultsDeleted: 1, resultCleanupComplete: false });
        expect(mockDeleteTestResult).toHaveBeenCalledTimes(2);
        mockDispatchHomeworkResetNotification.mockClear();
        expect(await resetStudentHomework(mockHomeworkId, mockStudentId)).toMatchObject({ submissionsDeleted: 0, resultsDeleted: 0 });
        expect(mockDispatchHomeworkResetNotification).not.toHaveBeenCalled();
    });

    it('does not delete submissions when homework authority is unavailable', async () => {
        seedSubmission(buildSubmission({
            id: 'missing-authority-submission',
            status: 'submitted',
            submittedAt: Date.now() - 5_000,
            resultId: 'result-missing-authority',
        }));
        mockGetHomeworkById.mockResolvedValue(undefined);

        await expect(resetStudentHomework(mockHomeworkId, mockStudentId))
            .rejects.toMatchObject({ code: 'RESET_FORBIDDEN' });

        expect(firestoreHarness.store.has('homework_submissions/missing-authority-submission')).toBe(true);
        expect(mockDispatchHomeworkResetNotification).not.toHaveBeenCalled();
    });

    it('reads trusted Book progress without mapping completion into legacy score fields', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            assignmentId: mockHomeworkId,
            completion: {
                schemaVersion: 1,
                manifestVersionId: 'manifest-1',
                recipientId: mockStudentId,
                contextId: mockHomeworkId,
                deliveryBindingId: 'delivery-1',
                bindingRevision: 1,
                completion: {
                    submittedCount: 1,
                    requiredCount: 2,
                    status: 'in_progress',
                    isComplete: false,
                },
                grading: {
                    scoredCount: 0,
                    pendingReviewCount: 1,
                    ungradedSubmittedCount: 0,
                },
                activities: [{
                    bindingId: 'activity-binding-1',
                    placementId: 'placement-1',
                    activityId: 'activity-1',
                    activityVersion: 1,
                    activityVersionId: 'activity-version-1',
                    order: 1,
                    contextMode: 'optional',
                    submitted: true,
                    gradingState: 'review_required',
                    terminalId: 'completion-1',
                }, {
                    bindingId: 'activity-binding-2',
                    placementId: 'placement-2',
                    activityId: 'activity-2',
                    activityVersion: 1,
                    activityVersionId: 'activity-version-2',
                    order: 2,
                    contextMode: 'none',
                    submitted: false,
                    gradingState: 'ungraded',
                }],
                excludedHistoricalRows: [],
            },
        }), { status: 200 })) as typeof fetch;

        const projection = await getBookHomeworkProgress(mockHomeworkId, {
            workerOrigin: 'https://worker.example.test',
            studentId: mockStudentId,
            fetchImpl,
            getIdToken: async () => 'token-1',
        });

        expect(projection?.completion).toEqual({
            submittedCount: 1,
            requiredCount: 2,
            status: 'in_progress',
            isComplete: false,
        });
        expect(projection?.grading.pendingReviewCount).toBe(1);
        expect(JSON.stringify(projection)).not.toMatch(/"percentage"|"bandScore"|"maxScore"/u);
        expect(fetchImpl).toHaveBeenCalledWith(
            new URL(`https://worker.example.test/book-homework/assignments/${mockHomeworkId}/students/${mockStudentId}/projection`),
            expect.objectContaining({
                method: 'GET',
                headers: { Authorization: 'Bearer token-1' },
            }),
        );
    });

    it('fails closed when a Book projection tries to use a legacy aggregate percentage', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            completion: {
                schemaVersion: 1,
                manifestVersionId: 'manifest-1',
                recipientId: mockStudentId,
                contextId: mockHomeworkId,
                deliveryBindingId: 'delivery-1',
                bindingRevision: 1,
                completion: {
                    submittedCount: 1,
                    requiredCount: 1,
                    status: 'completed',
                    isComplete: true,
                },
                grading: {
                    scoredCount: 0,
                    pendingReviewCount: 1,
                    ungradedSubmittedCount: 0,
                },
                activities: [],
                excludedHistoricalRows: [],
                percentage: 100,
            },
        }), { status: 200 })) as typeof fetch;

        await expect(getBookHomeworkProgress(mockHomeworkId, {
            workerOrigin: 'https://worker.example.test',
            fetchImpl,
            getIdToken: async () => 'token-1',
        })).rejects.toMatchObject({
            status: 502,
            code: 'BOOK_HOMEWORK_PROGRESS_UNAVAILABLE',
        });
    });

    it('fails closed when a valid Book projection belongs to another exact context', async () => {
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            completion: {
                schemaVersion: 1,
                manifestVersionId: 'manifest-1',
                recipientId: mockStudentId,
                contextId: 'other-homework',
                deliveryBindingId: 'delivery-1',
                bindingRevision: 1,
                completion: {
                    submittedCount: 1,
                    requiredCount: 1,
                    status: 'completed',
                    isComplete: true,
                },
                grading: {
                    scoredCount: 0,
                    pendingReviewCount: 0,
                    ungradedSubmittedCount: 1,
                },
                activities: [],
                excludedHistoricalRows: [],
            },
        }), { status: 200 })) as typeof fetch;

        await expect(getBookHomeworkProgress(mockHomeworkId, {
            workerOrigin: 'https://worker.example.test',
            studentId: mockStudentId,
            fetchImpl,
            getIdToken: async () => 'token-1',
        })).rejects.toMatchObject({
            status: 502,
            code: 'BOOK_HOMEWORK_PROGRESS_UNAVAILABLE',
        });
    });

    it('reads teacher Book progress for all students through one bounded request', async () => {
        const completion = (studentId: string) => ({
            schemaVersion: 1,
            manifestVersionId: 'manifest-1',
            recipientId: studentId,
            contextId: mockHomeworkId,
            deliveryBindingId: `delivery-${studentId}`,
            bindingRevision: 1,
            completion: {
                submittedCount: 1,
                requiredCount: 1,
                status: 'completed',
                isComplete: true,
            },
            grading: {
                scoredCount: 0,
                pendingReviewCount: 1,
                ungradedSubmittedCount: 0,
            },
            activities: [{
                bindingId: 'activity-binding-1',
                placementId: 'placement-1',
                activityId: 'activity-1',
                activityVersion: 1,
                activityVersionId: 'activity-version-1',
                order: 1,
                contextMode: 'none',
                submitted: true,
                gradingState: 'review_required',
                terminalId: `completion-${studentId}`,
            }],
            excludedHistoricalRows: [],
        });
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            assignmentId: mockHomeworkId,
            students: [
                { studentId: 'student-1', completion: completion('student-1') },
                { studentId: 'student-2', completion: completion('student-2') },
            ],
        }), { status: 200 })) as typeof fetch;

        const rows = await getTeacherBookHomeworkProgress(mockHomeworkId, {
            workerOrigin: 'https://worker.example.test',
            fetchImpl,
            getIdToken: async () => 'teacher-token',
        });

        expect(rows?.map((row) => row.studentId)).toEqual(['student-1', 'student-2']);
        expect(fetchImpl).toHaveBeenCalledTimes(1);
        expect(fetchImpl).toHaveBeenCalledWith(
            new URL(`https://worker.example.test/book-homework/assignments/${mockHomeworkId}/teacher-projection`),
            expect.objectContaining({
                method: 'GET',
                headers: { Authorization: 'Bearer teacher-token' },
            }),
        );
    });

    it('preserves teacher student rows when derived Book completion is unavailable', async () => {
        const completion = {
            schemaVersion: 1,
            manifestVersionId: 'manifest-1',
            recipientId: 'student-2',
            contextId: mockHomeworkId,
            deliveryBindingId: 'delivery-student-2',
            bindingRevision: 1,
            completion: {
                submittedCount: 0,
                requiredCount: 1,
                status: 'not_started' as const,
                isComplete: false,
            },
            grading: {
                scoredCount: 0,
                pendingReviewCount: 0,
                ungradedSubmittedCount: 0,
            },
            activities: [{
                bindingId: 'activity-binding-2',
                placementId: 'placement-2',
                activityId: 'activity-2',
                activityVersion: 1,
                activityVersionId: 'activity-version-2',
                order: 1,
                contextMode: 'required' as const,
                submitted: false,
                gradingState: 'ungraded' as const,
            }],
            excludedHistoricalRows: [],
        };
        const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
            assignmentId: mockHomeworkId,
            students: [
                { studentId: 'student-1', completion: null },
                { studentId: 'student-2', completion },
            ],
        }), { status: 200 })) as typeof fetch;

        const rows = await getTeacherBookHomeworkProgress(mockHomeworkId, {
            workerOrigin: 'https://worker.example.test',
            fetchImpl,
            getIdToken: async () => 'teacher-token',
        });

        expect(rows).toEqual([
            { studentId: 'student-1', completion: null },
            { studentId: 'student-2', completion },
        ]);
    });
});
