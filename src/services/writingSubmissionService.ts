/**
 * Writing Submission Service
 * 
 * PRD-0030: IELTS Writing Test System
 * Handles CRUD for writing submissions (Firestore) and RTDB result index.
 * Includes autoSubmitFromRTDB() standalone function for end-session auto-submit.
 * 
 * @module services/writingSubmissionService
 */

import {
    doc,
    setDoc,
    getDoc,
    getDocFromServer,
    getDocs,
    updateDoc,
    deleteDoc,
    collection,
    query,
    where,
    orderBy,
    runTransaction as runFirestoreTransaction,
} from 'firebase/firestore';
import { ref, get, push, set, update, runTransaction } from 'firebase/database';
// @ts-ignore — JS service file
import { database, firestore as db, auth } from './firebase';
import { buildRoute } from '../constants/routes';
import { deepRemoveUndefined } from './draftCloudService';
import { withRestoreGuard } from './restoreGuard';
import type {
    WritingSubmission,
    WritingSubmissionForGrading,
    WritingGradingResult,
    WritingGradingDraft,
    WritingGradingAudit,
    WritingAnnotation,
    PublishedWritingGrading,
    WritingTaskMarkupState,
    WritingTaskGradingResult,
    IELTSWritingTest,
} from '../types/ielts-writing.types';
import { createTrustedNotification } from './notificationProducerClient';
import {
    buildOpaqueResultDetailLinkOrFail,
    isTrustedNotificationWorkerConfigured,
} from './resultHandleNavigation';
import { markHomeworkSubmissionGraded } from './homeworkSubmissionService';
import type { ResultContext } from '../types/solo.types';
import { resolveResultOwnership } from './resultOwnershipResolver';
import {
    buildUnresolvedResultVisibilityReportEntry,
    clearUnresolvedResultVisibilityReport,
    upsertUnresolvedResultVisibilityReport,
} from './resultVisibilityReporting.service';
import {
    getCanonicalClassIndexId,
    getCanonicalCourseIndexId,
    isScopedIndexBackfillEligible,
} from './resultVisibilityReindex.service';
import { calculateOverallBand, calculateTaskBand } from '../utils/ieltsWritingBandCalculator';
import {
    evaluateWritingSubmissionReadiness,
    isMeaningfulHtml,
    type WritingReadinessTaskInput,
} from '../utils/writingGradingReadiness';
import { normalizeTaskCorrections } from '../utils/writingCorrections';

// ═══════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════

const SUBMISSIONS_COLLECTION = 'writing_submissions';
const GRADING_DRAFTS_COLLECTION = 'writing_grading_drafts';
const AUTHORING_DRAFTS_COLLECTION = 'writing_drafts';
const WRITING_RESET_RTDB_ROOTS = [
    'test_results',
    'test_results_by_student',
    'test_results_by_session',
    'test_results_by_teacher',
    'test_results_by_course',
    'test_results_by_class',
    'test_results_solo_practice_by_student',
    'writing_grading_locks',
] as const;

const TRUSTED_NOTIFICATION_ID = /^[A-Za-z0-9_-]{1,128}$/u;
const isTrustedNotificationIdentifier = (value: unknown): value is string =>
    typeof value === 'string' && TRUSTED_NOTIFICATION_ID.test(value);

type WritingResultAcademicContext = {
    courseId?: string | null;
    courseName?: string | null;
    classId?: string | null;
    className?: string | null;
    moduleId?: string | null;
    moduleName?: string | null;
};

type WritingAutoSubmitSource = 'student' | 'teacher-end' | 'system-timeout';

interface PersistWritingResultOptions {
    resultId: string;
    studentId: string;
    studentName: string;
    sessionCode?: string;
    academicContext?: WritingResultAcademicContext;
    /**
     * When true, updates only the teacher-writable writing-grade child fields on an
     * existing `test_results/{resultId}` record via `update()` instead of rewriting the
     * entire root record with `set()` (which RTDB security rules deny for non-super_admin teachers).
     */
    updateExistingWritingGrade?: boolean;
}

interface BuildWritingResultRecordOptions {
    resultId: string;
    sessionCode?: string;
    testId: string;
    studentId: string;
    studentName: string;
    testTitle: string;
    testType: string;
    testDuration: number;
    submittedAt: number;
    timeElapsed: number;
    tasks: WritingSubmission['tasks'];
    markingStatus: 'pending-review' | 'graded';
    overallBand?: number | null;
    academicContext?: WritingResultAcademicContext;
    context?: ResultContext;
}

interface DraftWriteOptions {
    expectedDraftVersion?: number | null;
    expectedPublishedVersion?: number;
}

interface PublishGradingOptions extends DraftWriteOptions {
    reason?: string;
    skipNotification?: boolean;
}

interface DiscardDraftOptions {
    actorTeacherId: string;
    actorTeacherName?: string;
    reason: string;
}

export interface WritingDataResetPlan {
    firestoreCollections: Array<{
        collection: string;
        count: number;
        ids: string[];
    }>;
    realtimeDatabasePaths: string[];
}

function isPermissionDeniedError(error: unknown): boolean {
    if (!(error instanceof Error)) {
        return false;
    }

    const message = error.message.toLowerCase();
    return message.includes('permission denied') || message.includes('insufficient permissions');
}

async function readExistingWritingResultRecord(resultId: string): Promise<Record<string, any> | null> {
    try {
        const snapshot = await get(ref(database, `test_results/${resultId}`));
        return snapshot.exists() ? snapshot.val() : null;
    } catch (error) {
        if (isPermissionDeniedError(error)) {
            console.warn(
                '[WritingSubmission] Existing RTDB result row unreadable during grading sync, rebuilding from Firestore submission',
                error
            );
            return null;
        }

        throw error;
    }
}

function getPreferredTeacherId(...candidates: unknown[]): string | undefined {
    for (const candidate of candidates) {
        if (typeof candidate === 'string') {
            const trimmed = candidate.trim();
            if (trimmed) {
                return trimmed;
            }
        }
    }

    return undefined;
}

function extractAcademicContext(source: Record<string, any> | null | undefined): WritingResultAcademicContext | undefined {
    if (!source) {
        return undefined;
    }

    const rawContext = source.academicContext || source;
    const academicContext: WritingResultAcademicContext = {
        courseId: rawContext.courseId ?? null,
        courseName: rawContext.courseName ?? null,
        classId: rawContext.classId ?? null,
        className: rawContext.className ?? null,
        moduleId: rawContext.moduleId ?? null,
        moduleName: rawContext.moduleName ?? null,
    };

    const hasContext = Object.values(academicContext).some(value => value !== null && value !== undefined && value !== '');
    return hasContext ? academicContext : undefined;
}

function toWritingTaskIndex(tasks: WritingSubmission['tasks']) {
    return tasks.map(task => ({
        taskNumber: task.taskNumber,
        wordCount: task.wordCount,
        activeTimeSeconds: task.activeTimeSeconds,
    }));
}

function buildWritingSubmissionPreview(tasks: WritingSubmission['tasks']) {
    const text = tasks
        .map(task => `Task ${task.taskNumber}\n${task.essayText || ''}`.trim())
        .filter(Boolean)
        .join('\n\n');
    const wordCount = tasks.reduce((sum, task) => sum + (task.wordCount || 0), 0);

    return {
        text,
        wordCount,
    };
}

function mapSubmissionContextToResultContext(submission: WritingSubmission): ResultContext {
    const sourceName = submission.testMeta.testTitle;
    const timerMinutes = submission.testMeta.duration;

    if (submission.context.type === 'homework') {
        return {
            type: 'homework',
            source: {
                type: 'homework',
                id: submission.context.homeworkId || undefined,
                name: sourceName,
                submissionId: submission.id,
                classId: submission.context.classId,
                courseId: submission.context.courseId,
            },
            classId: submission.context.classId,
            courseId: submission.context.courseId,
            assignment: submission.context.homeworkId
                ? {
                    homeworkId: submission.context.homeworkId,
                    attemptNumber: submission.context.attemptNumber ?? 1,
                    isLate: submission.context.isLate,
                }
                : undefined,
            configApplied: {
                timerMinutes,
                feedbackTiming: 'after_completion',
                source: 'material_default',
            },
        };
    }

    if (submission.context.type === 'live-session') {
        return {
            type: 'class_session',
            source: {
                type: 'class',
                id: submission.context.sessionCode || undefined,
                name: sourceName,
                sessionCode: submission.context.sessionCode,
                classId: submission.context.classId,
                courseId: submission.context.courseId,
                submissionId: submission.id,
            },
            sessionCode: submission.context.sessionCode,
            classId: submission.context.classId,
            courseId: submission.context.courseId,
            configApplied: {
                timerMinutes,
                feedbackTiming: 'after_completion',
                source: 'material_default',
            },
        };
    }

    if (submission.context.courseId) {
        return {
            type: 'course_material',
            source: {
                type: 'course',
                id: submission.context.courseId,
                name: submission.context.courseName || sourceName,
                courseId: submission.context.courseId,
                classId: submission.context.classId,
                submissionId: submission.id,
            },
            courseId: submission.context.courseId,
            classId: submission.context.classId,
            configApplied: {
                timerMinutes,
                feedbackTiming: 'after_completion',
                source: 'material_default',
            },
        };
    }

    return {
        type: 'self_study',
        source: {
            type: 'library',
            id: submission.testMeta.testId,
            name: sourceName,
            submissionId: submission.id,
        },
        configApplied: {
            timerMinutes,
            feedbackTiming: 'after_completion',
            source: 'material_default',
        },
    };
}

function mapSubmissionContextTypeToResultTestType(
    contextType: WritingSubmission['context']['type']
): string {
    if (contextType === 'homework') {
        return 'homework';
    }
    if (contextType === 'solo-practice') {
        return 'practice';
    }
    return 'test';
}

function buildWritingResultRecord({
    resultId,
    sessionCode,
    testId,
    studentId,
    studentName,
    testTitle,
    testType,
    testDuration,
    submittedAt,
    timeElapsed,
    tasks,
    markingStatus,
    overallBand = null,
    academicContext,
    context,
}: BuildWritingResultRecordOptions) {
    return deepRemoveUndefined({
        resultId,
        sessionCode,
        testId,
        studentId,
        studentName,
        isGuest: false,
        totalScore: 0,
        maxScore: 0,
        percentage: 0,
        bandScore: overallBand ?? 0,
        testTitle,
        testType,
        testSkill: 'writing',
        testDuration,
        questionResults: [],
        correct: 0,
        incorrect: 0,
        partialCredit: 0,
        totalQuestions: 0,
        submittedAt,
        timeElapsed,
        createdAt: submittedAt,
        updatedAt: submittedAt,
        markingStatus,
        courseId: academicContext?.courseId ?? null,
        courseName: academicContext?.courseName ?? null,
        classId: academicContext?.classId ?? null,
        className: academicContext?.className ?? null,
        moduleId: academicContext?.moduleId ?? null,
        moduleName: academicContext?.moduleName ?? null,
        context,
        writingData: {
            submissionId: resultId,
            overallBand,
            markingStatus,
            tasks: toWritingTaskIndex(tasks),
        },
        writingSubmission: buildWritingSubmissionPreview(tasks),
    });
}

function getSubmissionRef(submissionId: string) {
    return doc(db, SUBMISSIONS_COLLECTION, submissionId);
}

function getGradingDraftRef(submissionId: string) {
    return doc(db, GRADING_DRAFTS_COLLECTION, submissionId);
}

async function getDocPreferServer(documentRef: ReturnType<typeof doc>) {
    try {
        return await getDocFromServer(documentRef);
    } catch {
        return getDoc(documentRef);
    }
}

function getCurrentPublishedGrading(submission: WritingSubmission): PublishedWritingGrading | null {
    return normalizePublishedWritingGrading(submission.publishedGrading ?? null);
}

function getCurrentPublishedVersion(submission: WritingSubmission): number {
    return submission.publishedGrading?.auditVersion ?? 0;
}

function getSortedTaskMarkupStates(
    perTask: Partial<Record<1 | 2, WritingTaskMarkupState>>
): WritingTaskMarkupState[] {
    return Object.values(perTask)
        .filter((task): task is WritingTaskMarkupState => Boolean(task))
        .sort((left, right) => left.taskNumber - right.taskNumber);
}

function normalizeTaskMarkupState(
    task: WritingTaskMarkupState,
    fallbackTimestamp: number,
): WritingTaskMarkupState {
    return {
        ...task,
        comments: Array.isArray(task.comments) ? task.comments : [],
        corrections: normalizeTaskCorrections({
            taskNumber: task.taskNumber,
            markedContent: task.markedContent,
            corrections: task.corrections,
            fallbackTimestamp,
        }),
    };
}

function normalizePerTaskMarkupStates(
    perTask: Partial<Record<1 | 2, WritingTaskMarkupState>>,
    fallbackTimestamp: number,
): Partial<Record<1 | 2, WritingTaskMarkupState>> {
    return Object.entries(perTask || {}).reduce((accumulator, [taskNumber, task]) => {
        if (!task) {
            return accumulator;
        }

        const normalizedTaskNumber = task.taskNumber ?? Number(taskNumber);
        if (normalizedTaskNumber !== 1 && normalizedTaskNumber !== 2) {
            return accumulator;
        }

        accumulator[normalizedTaskNumber] = normalizeTaskMarkupState({
            ...task,
            taskNumber: normalizedTaskNumber,
        }, fallbackTimestamp);
        return accumulator;
    }, {} as Partial<Record<1 | 2, WritingTaskMarkupState>>);
}

function normalizePublishedWritingGrading(
    publishedGrading: PublishedWritingGrading | null,
): PublishedWritingGrading | null {
    if (!publishedGrading) {
        return null;
    }

    const fallbackTimestamp = publishedGrading.updatedAt ?? publishedGrading.gradedAt ?? Date.now();
    return {
        ...publishedGrading,
        perTask: normalizePerTaskMarkupStates(publishedGrading.perTask, fallbackTimestamp),
    };
}

function normalizeWritingGradingDraft(
    draft: WritingGradingDraft | null,
): WritingGradingDraft | null {
    if (!draft) {
        return null;
    }

    const fallbackTimestamp = draft.updatedAt ?? draft.createdAt ?? Date.now();
    return {
        ...draft,
        perTask: normalizePerTaskMarkupStates(draft.perTask, fallbackTimestamp),
    };
}

function computeNormalizedTaskBand(task: WritingTaskMarkupState): number | null {
    if (task.isVoided) {
        return null;
    }
    const responseScore = task.taskNumber === 1 ? task.criteriaScores.TA : task.criteriaScores.TR;
    const { CC, LR, GRA } = task.criteriaScores;
    if (
        typeof responseScore === 'number'
        && typeof CC === 'number'
        && typeof LR === 'number'
        && typeof GRA === 'number'
    ) {
        return calculateTaskBand({
            ...(task.taskNumber === 1 ? { TA: responseScore } : { TR: responseScore }),
            CC,
            LR,
            GRA,
        });
    }
    return typeof task.taskBand === 'number' ? task.taskBand : null;
}

function buildTaskGradingResultsFromMarkup(
    perTask: Partial<Record<1 | 2, WritingTaskMarkupState>>
): WritingTaskGradingResult[] {
    return getSortedTaskMarkupStates(perTask).map((task) => {
        const computedBand = computeNormalizedTaskBand(task);
        return {
            taskNumber: task.taskNumber,
            isVoided: task.isVoided,
            voidReason: task.voidReason,
            criteriaScores: {
                ...(typeof task.criteriaScores.TA === 'number' ? { TA: task.criteriaScores.TA } : {}),
                ...(typeof task.criteriaScores.TR === 'number' ? { TR: task.criteriaScores.TR } : {}),
                CC: task.criteriaScores.CC ?? 0,
                LR: task.criteriaScores.LR ?? 0,
                GRA: task.criteriaScores.GRA ?? 0,
            },
            taskBand: computedBand ?? 0,
        };
    });
}

function buildCombinedFeedback(
    tasks: WritingTaskMarkupState[],
    selector: (task: WritingTaskMarkupState) => string | undefined
): string {
    const sections = tasks
        .map((task) => {
            const value = selector(task)?.trim();
            if (!value) {
                return null;
            }

            return tasks.length > 1
                ? `<p><strong>Task ${task.taskNumber}:</strong></p>${value}`
                : value;
        })
        .filter((value): value is string => Boolean(value));

    return sections.join('<hr />');
}

function buildCompatibilityGradingFromPublished(
    publishedGrading: PublishedWritingGrading
): WritingGradingResult {
    const tasks = getSortedTaskMarkupStates(publishedGrading.perTask);

    return {
        teacherId: publishedGrading.teacherId,
        teacherName: publishedGrading.teacherName,
        gradedAt: publishedGrading.gradedAt,
        overallBand: publishedGrading.overallBand,
        perTask: buildTaskGradingResultsFromMarkup(publishedGrading.perTask),
        feedback: {
            overall: publishedGrading.overallSummary,
            perCriteria: {
                TA: tasks.find((task) => task.taskNumber === 1)?.perCriteriaFeedback.TA,
                TR: tasks.find((task) => task.taskNumber === 2)?.perCriteriaFeedback.TR,
                CC: buildCombinedFeedback(tasks, (task) => task.perCriteriaFeedback.CC),
                LR: buildCombinedFeedback(tasks, (task) => task.perCriteriaFeedback.LR),
                GRA: buildCombinedFeedback(tasks, (task) => task.perCriteriaFeedback.GRA),
            },
        },
    };
}

function buildCompatibilityAnnotationsFromPublished(
    publishedGrading: PublishedWritingGrading
): WritingAnnotation[] {
    return getSortedTaskMarkupStates(publishedGrading.perTask)
        .flatMap((task) => {
            const commentAnnotations = task.comments
                .filter((comment) => comment.status === 'active')
                .map((comment) => ({
                    id: comment.id,
                    taskNumber: task.taskNumber,
                    type: 'comment' as const,
                    startOffset: comment.from,
                    endOffset: comment.to,
                    color: comment.color,
                    categoryId: comment.categoryLabel,
                    categoryLabel: comment.categoryLabel,
                    commentText: comment.text,
                    createdAt: comment.createdAt,
                }));
            const correctionAnnotations = task.corrections.map((correction) => ({
                id: correction.id,
                taskNumber: task.taskNumber,
                type: 'correction' as const,
                startOffset: correction.from,
                endOffset: correction.to,
                color: '#818cf8',
                categoryId: 'correction',
                categoryLabel: 'Correction',
                correctionText: correction.correctionText,
                createdAt: correction.createdAt,
            }));

            return [...commentAnnotations, ...correctionAnnotations];
        });
}

function buildAuditScoreSnapshot(
    publishedGrading: PublishedWritingGrading | null
): WritingGradingAudit['previousScores'] {
    const taskResults = publishedGrading
        ? buildTaskGradingResultsFromMarkup(publishedGrading.perTask)
        : [];

    return {
        overallBand: publishedGrading?.overallBand ?? 0,
        perTask: taskResults.map((task) => ({
            taskNumber: task.taskNumber,
            criteriaScores: Object.entries(task.criteriaScores).reduce<Record<string, number>>((accumulator, [key, value]) => {
                if (typeof value === 'number') {
                    accumulator[key] = value;
                }
                return accumulator;
            }, {}),
            taskBand: task.taskBand,
            isVoided: task.isVoided,
        })),
    };
}

function calculatePublishedOverallBand(
    submission: WritingSubmission,
    perTask: Partial<Record<1 | 2, WritingTaskMarkupState>>
): number {
    const sortedStates = getSortedTaskMarkupStates(perTask);
    const taskResults = buildTaskGradingResultsFromMarkup(perTask).filter((task) => {
        if (task.isVoided) return true;
        const raw = sortedStates.find((item) => item.taskNumber === task.taskNumber);
        if (!raw) return false;
        const responseScore = raw.taskNumber === 1 ? raw.criteriaScores.TA : raw.criteriaScores.TR;
        const hasAllScores = (
            typeof responseScore === 'number'
            && typeof raw.criteriaScores.CC === 'number'
            && typeof raw.criteriaScores.LR === 'number'
            && typeof raw.criteriaScores.GRA === 'number'
        );
        return hasAllScores || task.taskBand > 0;
    });

    if (taskResults.length === 0) {
        return 0;
    }

    return calculateOverallBand(taskResults, submission.testMeta.format);
}

function buildDraftReadinessTasks(
    submission: WritingSubmission,
    draft: WritingGradingDraft,
): WritingReadinessTaskInput[] {
    return submission.tasks.map((task) => {
        const taskState = draft.perTask[task.taskNumber];

        return {
            taskNumber: task.taskNumber,
            isVoided: taskState?.isVoided ?? false,
            responseScore: task.taskNumber === 1 ? taskState?.criteriaScores.TA : taskState?.criteriaScores.TR,
            ccScore: taskState?.criteriaScores.CC,
            lrScore: taskState?.criteriaScores.LR,
            graScore: taskState?.criteriaScores.GRA,
            summaryHtml: taskState?.taskSummary || '',
            hasPendingCommentDraft: Boolean(draft.pendingCommentDrafts?.[task.taskNumber]),
        };
    });
}

function buildDerivedOverallSummaryFromTasks(
    submission: WritingSubmission,
    perTask: Partial<Record<1 | 2, WritingTaskMarkupState>>,
): string {
    return submission.tasks
        .map((task) => perTask[task.taskNumber])
        .filter((taskState): taskState is WritingTaskMarkupState => Boolean(taskState && !taskState.isVoided && isMeaningfulHtml(taskState.taskSummary)))
        .sort((left, right) => left.taskNumber - right.taskNumber)
        .map((taskState) => `<p><strong>Task ${taskState.taskNumber} Summary</strong></p>${taskState.taskSummary}`)
        .join('');
}

async function persistPublishedWritingProjection(
    submission: WritingSubmission,
    publishedGrading: PublishedWritingGrading,
    options: { skipFirestoreCompatibilityUpdate?: boolean } = {}
): Promise<void> {
    const normalizedPublishedGrading = normalizePublishedWritingGrading(publishedGrading) ?? publishedGrading;
    const compatibilityGrading = buildCompatibilityGradingFromPublished(normalizedPublishedGrading);
    const annotations = buildCompatibilityAnnotationsFromPublished(normalizedPublishedGrading);
    if (!options.skipFirestoreCompatibilityUpdate) {
        const submissionRef = getSubmissionRef(submission.id);
        await updateDoc(submissionRef, deepRemoveUndefined({
            grading: compatibilityGrading,
            annotations,
            markingStatus: 'graded',
            gradingDraftMeta: null,
        }));
    }

    const projectedSubmission: WritingSubmission = {
        ...submission,
        markingStatus: 'graded',
        publishedGrading: normalizedPublishedGrading,
        grading: compatibilityGrading,
        annotations,
        gradingDraftMeta: null,
    };

    const academicContext = extractAcademicContext(projectedSubmission.context as Record<string, any>);
    const resultContext = mapSubmissionContextToResultContext(projectedSubmission);
    const existingResultRecord = await readExistingWritingResultRecord(projectedSubmission.id);
    const baseResultRecord = existingResultRecord
        ? existingResultRecord
        : buildWritingResultRecord({
            resultId: projectedSubmission.id,
            sessionCode: projectedSubmission.context.sessionCode,
            testId: projectedSubmission.testMeta.testId,
            studentId: projectedSubmission.studentId,
            studentName: projectedSubmission.studentName,
            testTitle: projectedSubmission.testMeta.testTitle,
            testType: mapSubmissionContextTypeToResultTestType(projectedSubmission.context.type),
            testDuration: projectedSubmission.testMeta.duration,
            submittedAt: projectedSubmission.submittedAt,
            timeElapsed: projectedSubmission.totalElapsedTimeSeconds,
            tasks: projectedSubmission.tasks,
            markingStatus: 'graded',
            overallBand: publishedGrading.overallBand,
            academicContext,
            context: resultContext,
        });

    const syncedResultRecord = deepRemoveUndefined({
        ...baseResultRecord,
        bandScore: normalizedPublishedGrading.overallBand,
        overallFeedback: normalizedPublishedGrading.overallSummary || null,
        feedbackUpdatedAt: normalizedPublishedGrading.updatedAt,
        feedbackUpdatedBy: normalizedPublishedGrading.teacherId,
        feedbackUpdatedByTeacherId: normalizedPublishedGrading.teacherId,
        feedbackUpdatedByTeacherName: normalizedPublishedGrading.teacherName,
        updatedAt: normalizedPublishedGrading.updatedAt,
        markingStatus: 'graded',
        context: baseResultRecord.context || resultContext,
        writingData: {
            ...(baseResultRecord.writingData || {}),
            submissionId: projectedSubmission.id,
            overallBand: normalizedPublishedGrading.overallBand,
            markingStatus: 'graded',
            tasks: toWritingTaskIndex(projectedSubmission.tasks),
        },
        writingSubmission: baseResultRecord.writingSubmission || buildWritingSubmissionPreview(projectedSubmission.tasks),
    });

    await persistWritingResultRecord(syncedResultRecord, {
        resultId: projectedSubmission.id,
        studentId: projectedSubmission.studentId,
        studentName: projectedSubmission.studentName,
        sessionCode: projectedSubmission.context.sessionCode,
        academicContext,
        updateExistingWritingGrade: Boolean(existingResultRecord),
    });
}

async function persistWritingResultRecord(
    resultRecord: Record<string, any>,
    {
        resultId,
        studentId,
        studentName,
        sessionCode,
        academicContext,
        updateExistingWritingGrade = false,
    }: PersistWritingResultOptions
): Promise<void> {
    const visibilityResolution = await resolveResultOwnership({
        result: resultRecord,
        context: resultRecord.context as ResultContext | undefined,
        sessionCode: sessionCode ?? resultRecord.sessionCode ?? null,
        classId: academicContext?.classId ?? resultRecord.classId ?? null,
        courseId: academicContext?.courseId ?? resultRecord.courseId ?? null,
        homeworkId: resultRecord.context?.assignment?.homeworkId ?? null,
        writingSubmissionId: resultId,
        sourceNameSnapshot: resultRecord.testTitle ?? null,
    });

    const normalizedResultRecord = deepRemoveUndefined({
        ...resultRecord,
        visibility: visibilityResolution.visibility,
    });

    const effectiveSessionCode = sessionCode ?? normalizedResultRecord.sessionCode;
    const submittedAt =
        typeof normalizedResultRecord.submittedAt === 'number'
            ? normalizedResultRecord.submittedAt
            : Date.now();
    const percentage =
        typeof normalizedResultRecord.percentage === 'number'
            ? normalizedResultRecord.percentage
            : 0;
    const bandScore =
        typeof normalizedResultRecord.bandScore === 'number'
            ? normalizedResultRecord.bandScore
            : 0;
    const testTitle =
        typeof normalizedResultRecord.testTitle === 'string'
            ? normalizedResultRecord.testTitle
            : '';
    const markingStatus =
        typeof normalizedResultRecord.markingStatus === 'string'
            ? normalizedResultRecord.markingStatus
            : 'pending-review';

    const rootResultPath = `test_results/${resultId}`;
    const indexUpdates: Record<string, any> = {
        [`test_results_by_student/${studentId}/${resultId}`]: normalizedResultRecord,
    };

    if (effectiveSessionCode) {
        indexUpdates[`test_results_by_session/${effectiveSessionCode}/${resultId}`] = {
            resultId,
            studentId,
            studentName,
            percentage,
            bandScore,
            submittedAt,
            markingStatus,
            testTitle,
        };
    }

    const visibilityOwnerTeacherId = visibilityResolution.visibility.visibilityOwnerTeacherId;
    const teacherIndexOwnerId =
        visibilityResolution.visibility.ownershipResolved
        && visibilityOwnerTeacherId
            ? visibilityOwnerTeacherId
            : null;
    if (teacherIndexOwnerId) {
        indexUpdates[`test_results_by_teacher/${teacherIndexOwnerId}/${resultId}`] = {
            resultId,
            sessionCode: effectiveSessionCode ?? null,
            studentId,
            studentName,
            percentage,
            bandScore,
            submittedAt,
            markingStatus,
            testTitle,
            isGuest: false,
        };
    }

    if (
        visibilityResolution.visibility.ownershipResolved
        && visibilityResolution.visibility.contextType === 'solo_practice'
    ) {
        indexUpdates[`test_results_solo_practice_by_student/${studentId}/${resultId}`] = {
            resultId,
            sessionCode: effectiveSessionCode ?? null,
            testId: normalizedResultRecord.testId,
            percentage,
            submittedAt,
        };
    }

    const canWriteScopedIndexes = isScopedIndexBackfillEligible(normalizedResultRecord);
    const canonicalCourseId = getCanonicalCourseIndexId(normalizedResultRecord);
    const canonicalClassId = getCanonicalClassIndexId(normalizedResultRecord);
    const scopedModuleId =
        normalizedResultRecord.moduleId
        ?? academicContext?.moduleId
        ?? null;
    const scopedCourseId =
        canonicalCourseId
        ?? normalizedResultRecord.courseId
        ?? academicContext?.courseId
        ?? null;

    if (canWriteScopedIndexes && canonicalCourseId) {
        indexUpdates[`test_results_by_course/${canonicalCourseId}/${studentId}/${resultId}`] = {
            resultId,
            studentId,
            studentName,
            percentage,
            bandScore,
            testTitle,
            testSkill: 'writing',
            submittedAt,
            moduleId: scopedModuleId,
            markingStatus,
        };
    }

    if (canWriteScopedIndexes && canonicalClassId) {
        indexUpdates[`test_results_by_class/${canonicalClassId}/${studentId}/${resultId}`] = {
            resultId,
            studentId,
            studentName,
            percentage,
            bandScore,
            testTitle,
            testSkill: 'writing',
            submittedAt,
            courseId: scopedCourseId,
            markingStatus,
        };
    }

    // Several RTDB index rules validate against the canonical root result row.
    // When updating an existing Writing result row on teacher grade publish, update ONLY
    // the narrow teacher-writable child fields instead of overwriting the root node with set().
    if (updateExistingWritingGrade) {
        const writingGradePatch = deepRemoveUndefined({
            bandScore: normalizedResultRecord.bandScore ?? 0,
            markingStatus: normalizedResultRecord.markingStatus,
            overallFeedback: normalizedResultRecord.overallFeedback ?? null,
            feedbackUpdatedAt: normalizedResultRecord.feedbackUpdatedAt,
            feedbackUpdatedBy: normalizedResultRecord.feedbackUpdatedBy,
            feedbackUpdatedByTeacherId: normalizedResultRecord.feedbackUpdatedByTeacherId,
            feedbackUpdatedByTeacherName: normalizedResultRecord.feedbackUpdatedByTeacherName,
            updatedAt: normalizedResultRecord.updatedAt,
            writingData: normalizedResultRecord.writingData,
        });
        await update(ref(database, rootResultPath), writingGradePatch);
    } else {
        await set(ref(database, rootResultPath), normalizedResultRecord);
    }

    if (Object.keys(indexUpdates).length > 0) {
        await update(ref(database), deepRemoveUndefined(indexUpdates));
    }

    try {
        if (visibilityResolution.visibility.ownershipResolved) {
            await clearUnresolvedResultVisibilityReport(resultId);
            return;
        }

        const unresolvedEntry = buildUnresolvedResultVisibilityReportEntry({
            resultId,
            studentId,
            visibility: visibilityResolution.visibility,
            sourceLookupAttempted: visibilityResolution.sourceLookupAttempted,
            strongestKnownSourceClue: visibilityResolution.strongestKnownSourceClue,
        });
        await upsertUnresolvedResultVisibilityReport({
            resultId,
            studentId,
            visibility: visibilityResolution.visibility,
            sourceLookupAttempted: visibilityResolution.sourceLookupAttempted,
            strongestKnownSourceClue: visibilityResolution.strongestKnownSourceClue,
            existingCreatedAt: unresolvedEntry.createdAt,
        });
    } catch (error) {
        console.warn('[WritingSubmission] Non-blocking unresolved visibility report sync failed', error);
    }
}

// ═══════════════════════════════════════════════════════════════
// SUBMISSION CRUD
// ═══════════════════════════════════════════════════════════════

/**
 * Create a new writing submission in Firestore.
 */
function assertSameWritingSource(saved: WritingSubmission, candidate: WritingSubmission): void {
    const sameTasks = saved.tasks?.length === candidate.tasks.length
        && saved.tasks.every((task, index) => {
            const expected = candidate.tasks[index];
            return task.taskNumber === expected.taskNumber
                && task.taskType === expected.taskType
                && task.promptText === expected.promptText
                && (task.promptImageUrl ?? null) === (expected.promptImageUrl ?? null)
                && task.wordMinimum === expected.wordMinimum
                && task.essayText === expected.essayText
                && task.wordCount === expected.wordCount
                && task.activeTimeSeconds === expected.activeTimeSeconds;
        });
    if (saved.id !== candidate.id || saved.studentId !== candidate.studentId
        || saved.studentName !== candidate.studentName
        || saved.submittedAt !== candidate.submittedAt
        || saved.testMeta?.testId !== candidate.testMeta.testId
        || saved.testMeta?.format !== candidate.testMeta.format
        || saved.testMeta?.testTitle !== candidate.testMeta.testTitle
        || saved.testMeta?.duration !== candidate.testMeta.duration
        || saved.totalElapsedTimeSeconds !== candidate.totalElapsedTimeSeconds
        || saved.pasteAttemptCount !== candidate.pasteAttemptCount
        || saved.context?.type !== candidate.context.type
        || (saved.context?.homeworkSubmissionId ?? null) !== (candidate.context.homeworkSubmissionId ?? null)
        || (saved.context?.homeworkId ?? null) !== (candidate.context.homeworkId ?? null)
        || (saved.context?.selectedTeacherId ?? null) !== (candidate.context.selectedTeacherId ?? null)
        || (saved.context?.classId ?? null) !== (candidate.context.classId ?? null)
        || (saved.context?.className ?? null) !== (candidate.context.className ?? null)
        || (saved.context?.courseId ?? null) !== (candidate.context.courseId ?? null)
        || (saved.context?.courseName ?? null) !== (candidate.context.courseName ?? null)
        || (saved.context?.moduleId ?? null) !== (candidate.context.moduleId ?? null)
        || (saved.context?.moduleName ?? null) !== (candidate.context.moduleName ?? null)
        || (saved.context?.sessionCode ?? null) !== (candidate.context.sessionCode ?? null)
        || (saved.context?.assigningTeacherId ?? null) !== (candidate.context.assigningTeacherId ?? null)
        || (saved.context?.studentNote ?? null) !== (candidate.context.studentNote ?? null)
        || (saved.context?.isLate ?? null) !== (candidate.context.isLate ?? null)
        || (saved.context?.attemptNumber ?? null) !== (candidate.context.attemptNumber ?? null)
        || (saved.context?.externalImport?.source ?? null) !== (candidate.context.externalImport?.source ?? null)
        || (saved.context?.externalImport?.importedByTeacherId ?? null) !== (candidate.context.externalImport?.importedByTeacherId ?? null)
        || (saved.context?.externalImport?.importedAt ?? null) !== (candidate.context.externalImport?.importedAt ?? null)
        || (saved.context?.externalImport?.sourceNote ?? null) !== (candidate.context.externalImport?.sourceNote ?? null)
        || !sameTasks) {
        throw new Error('Saved writing submission differs from the pending attempt');
    }
}

function isStudentHomeworkSubmission(submission: WritingSubmission): boolean {
    return submission.context.type === 'homework' && !submission.context.externalImport
        && auth.currentUser?.uid === submission.studentId;
}

function assertStudentHomeworkContext(submission: WritingSubmission): void {
    const context = submission.context;
    if (![context.homeworkId, context.homeworkSubmissionId, context.assigningTeacherId]
        .every(id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id))
        || [context.externalImport, context.sessionCode, context.classId, context.courseId,
            context.moduleId, context.selectedTeacherId].some(Boolean)) {
        throw new Error('Student-private Writing homework context is invalid');
    }
}

export async function readCommittedWritingSubmission(candidate: WritingSubmission): Promise<WritingSubmission | null> {
    if ((candidate.context.type !== 'solo-practice' && !isStudentHomeworkSubmission(candidate))
        || auth.currentUser?.uid !== candidate.studentId) {
        throw new Error('Only the submitting student can recover this Writing attempt');
    }
    if (candidate.context.type === 'homework') assertStudentHomeworkContext(candidate);
    const snapshot = await getDocFromServer(getSubmissionRef(candidate.id));
    if (!snapshot.exists()) return null;
    const saved = snapshot.data() as WritingSubmission;
    assertSameWritingSource(saved, candidate);
    return saved;
}

async function materializeStudentWritingResult(candidate: WritingSubmission): Promise<'shared' | 'held' | undefined> {
    const submission = await readCommittedWritingSubmission(candidate);
    if (!submission) throw new Error('Writing save is unconfirmed. Retry the same attempt.');
    const isHomework = submission.context.type === 'homework';
    const baseContext = mapSubmissionContextToResultContext(submission);
    const context = deepRemoveUndefined({ ...baseContext,
        selectedTeacherId: submission.context.selectedTeacherId, classId: submission.context.classId,
        source: { ...baseContext.source, classId: submission.context.classId },
    });
    const resultRecord = buildWritingResultRecord({
        resultId: submission.id, testId: submission.testMeta.testId,
        studentId: submission.studentId, studentName: submission.studentName,
        testTitle: submission.testMeta.testTitle, testType: isHomework ? 'homework' : 'practice',
        testDuration: submission.testMeta.duration, submittedAt: submission.submittedAt,
        timeElapsed: submission.totalElapsedTimeSeconds, tasks: submission.tasks,
        markingStatus: submission.markingStatus,
        overallBand: submission.publishedGrading?.overallBand ?? submission.grading?.overallBand ?? null,
        context,
    });
    const visibility = isHomework ? {
        contextType: 'homework', sourceType: 'homework', sourceId: submission.context.homeworkId,
        sourceNameSnapshot: submission.testMeta.testTitle, visibilityOwnerTeacherId: null,
        ownerResolutionSource: 'unresolved', ownershipResolved: false, unresolvedReason: 'owner_not_resolved',
        homeworkId: submission.context.homeworkId, sessionCode: null, courseId: null, classId: null, assignmentId: null,
    } : {
        contextType: 'solo_practice', sourceType: 'solo_practice', sourceId: submission.testMeta.testId,
        sourceNameSnapshot: submission.testMeta.testTitle, visibilityOwnerTeacherId: null,
        ownerResolutionSource: 'solo_practice', ownershipResolved: true, unresolvedReason: null,
        homeworkId: null, sessionCode: null, courseId: null, classId: null, assignmentId: null,
    };
    const selectedOwnership = submission.context.selectedTeacherId ? await resolveResultOwnership({
        result: resultRecord, context, writingSubmissionId: submission.id, verifiedWritingSubmission: submission,
        classId: submission.context.classId ?? null, sourceNameSnapshot: submission.testMeta.testTitle,
    }) : null;
    const normalizedResult = { ...resultRecord, visibility: selectedOwnership?.visibility ?? visibility };
    const matchesSource = (record: Record<string, any> | null) => record?.resultId === submission.id
        && record.studentId === submission.studentId && record.testId === submission.testMeta.testId
        && record.submittedAt === submission.submittedAt && record.testSkill === 'writing'
        && record.writingData?.submissionId === submission.id
        && (!isHomework || (record.createdAt === submission.submittedAt && record.testType === 'homework'
            && record.isGuest === false && record.context?.type === 'homework'
            && record.context?.source?.type === 'homework'
            && record.context?.source?.id === submission.context.homeworkId
            && record.context?.source?.submissionId === submission.id
            && record.context?.assignment?.homeworkId === submission.context.homeworkId
            && ![record.sessionCode, record.classId, record.courseId, record.moduleId,
                record.context?.sessionCode, record.context?.classId, record.context?.courseId,
                record.context?.source?.classId, record.context?.source?.courseId].some(Boolean)));
    const rootPath = `test_results/${submission.id}`;
    const studentPath = `test_results_by_student/${submission.studentId}/${submission.id}`;
    const [rootSnapshot, indexSnapshot] = await Promise.all([get(ref(database, rootPath)), get(ref(database, studentPath))]);
    if (rootSnapshot.exists() && !matchesSource(rootSnapshot.val())) throw new Error('Writing result conflicts with saved submission');
    if (indexSnapshot.exists() && !matchesSource(indexSnapshot.val())) throw new Error('Writing student index conflicts with saved submission');
    // Insert-only recovery keeps a newer grade; only a missing root is restored from the student's saved row.
    const root = await runTransaction(ref(database, rootPath), current => current === null
        ? indexSnapshot.exists() ? isHomework ? indexSnapshot.val() : { ...indexSnapshot.val(), visibility: normalizedResult.visibility } : normalizedResult
        : undefined, { applyLocally: false });
    const canonical = root.snapshot.val();
    if (!matchesSource(canonical)) throw new Error('Writing result changed during repair');
    const studentIndex = await runTransaction(ref(database, studentPath), current => current === null ? canonical : undefined, { applyLocally: false });
    if (!matchesSource(studentIndex.snapshot.val())) throw new Error('Writing student index changed during repair');
    if (isHomework) return;
    const soloIndex = await runTransaction(ref(database, `test_results_solo_practice_by_student/${submission.studentId}/${submission.id}`), current => current === null ? {
        resultId: submission.id, sessionCode: null, testId: submission.testMeta.testId,
        percentage: canonical.percentage ?? 0, submittedAt: submission.submittedAt,
    } : undefined, { applyLocally: false });
    const summary = soloIndex.snapshot.val();
    if (summary?.resultId !== submission.id || summary.testId !== submission.testMeta.testId
        || summary.submittedAt !== submission.submittedAt) throw new Error('Writing solo index conflicts with saved submission');
    if (!submission.context.selectedTeacherId) return;
    const owner = selectedOwnership?.visibility;
    if (!owner?.ownershipResolved || owner.visibilityOwnerTeacherId !== submission.context.selectedTeacherId
        || owner.sourceType !== 'class' || owner.classId !== submission.context.classId
        || canonical.visibility?.visibilityOwnerTeacherId !== owner.visibilityOwnerTeacherId
        || canonical.visibility?.sourceType !== 'class' || canonical.visibility?.classId !== owner.classId
        || (canonical.visibility?.courseId ?? null) !== owner.courseId || !canonical.visibility?.ownershipResolved) return 'held';
    const teacherKey = await runTransaction(ref(database, `teacher_result_keys/${owner.visibilityOwnerTeacherId}/${submission.id}`),
        current => current === null ? true : undefined, { applyLocally: false });
    if (teacherKey.snapshot.val() !== true) throw new Error('Writing teacher result key conflicts with saved submission');
    const courseId = getCanonicalCourseIndexId(canonical);
    const classId = getCanonicalClassIndexId(canonical);
    const scopedSummary = { resultId: submission.id, studentId: submission.studentId, studentName: submission.studentName,
        percentage: canonical.percentage ?? 0, bandScore: canonical.bandScore ?? 0, testTitle: canonical.testTitle,
        testSkill: 'writing', submittedAt: submission.submittedAt, markingStatus: canonical.markingStatus };
    const indexes: Record<string, unknown> = {};
    if (courseId) indexes[`test_results_by_course/${courseId}/${submission.studentId}/${submission.id}`] = {
        ...scopedSummary, moduleId: canonical.moduleId ?? null,
    };
    if (classId) indexes[`test_results_by_class/${classId}/${submission.studentId}/${submission.id}`] = {
        ...scopedSummary, courseId: courseId ?? null,
    };
    for (const [path, expected] of Object.entries(indexes)) {
        const repaired = await runTransaction(ref(database, path), current => current === null ? expected : undefined, { applyLocally: false });
        const actual = repaired.snapshot.val();
        if (actual?.resultId !== submission.id || actual?.studentId !== submission.studentId
            || actual?.submittedAt !== submission.submittedAt) throw new Error('Writing scoped result index conflicts with saved submission');
    }
    return 'shared';
}

export const createSubmission = withRestoreGuard<{ success: boolean; error?: string }>(
    'WritingSubmissionCreate',
    { success: false, error: 'Blocked by restore guard' }
)(async (
    data: WritingSubmission
): Promise<{ success: boolean; error?: string }> => {
    try {
        if (data.context.type === 'solo-practice' || isStudentHomeworkSubmission(data)) {
            if (auth.currentUser?.uid !== data.studentId) throw new Error('Only the submitting student can save this Writing attempt');
            if (data.context.type === 'homework') assertStudentHomeworkContext(data);
            const sanitized = deepRemoveUndefined({ ...data, sourceActorUid: data.studentId,
                annotations: data.annotations ?? [], auditTrail: data.auditTrail ?? [] });
            await runFirestoreTransaction(db, async transaction => {
                const sourceRef = getSubmissionRef(data.id);
                const existing = await transaction.get(sourceRef);
                if (existing.exists()) assertSameWritingSource(existing.data() as WritingSubmission, data);
                else transaction.set(sourceRef, sanitized);
            });
            return { success: true };
        }
        const sanitized = deepRemoveUndefined(data);
        await setDoc(doc(db, SUBMISSIONS_COLLECTION, data.id), sanitized);
        console.log('✅ Writing submission created:', data.id);
        return { success: true };
    } catch (error) {
        console.error('❌ Failed to create writing submission:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to create submission',
        };
    }
});

export const materializeSubmissionResult = withRestoreGuard<{ success: boolean; error?: string; sharingStatus?: 'shared' | 'held' }>(
    'WritingResultMaterialize',
    { success: false, error: 'Blocked by restore guard' }
)(async (submission: WritingSubmission): Promise<{ success: boolean; error?: string; sharingStatus?: 'shared' | 'held' }> => {
    try {
        if (submission.context.type === 'solo-practice' || isStudentHomeworkSubmission(submission)) {
            const sharingStatus = await materializeStudentWritingResult(submission);
            return { success: true, ...(sharingStatus ? { sharingStatus } : {}) };
        }
        const academicContext = extractAcademicContext(submission.context as Record<string, any>);
        const resultContext = mapSubmissionContextToResultContext(submission);
        const resultRecord = buildWritingResultRecord({
            resultId: submission.id,
            sessionCode: submission.context.sessionCode,
            testId: submission.testMeta.testId,
            studentId: submission.studentId,
            studentName: submission.studentName,
            testTitle: submission.testMeta.testTitle,
            testType: mapSubmissionContextTypeToResultTestType(submission.context.type),
            testDuration: submission.testMeta.duration,
            submittedAt: submission.submittedAt,
            timeElapsed: submission.totalElapsedTimeSeconds,
            tasks: submission.tasks,
            markingStatus: submission.markingStatus,
            overallBand: submission.publishedGrading?.overallBand ?? submission.grading?.overallBand ?? null,
            academicContext,
            context: resultContext,
        });

        await persistWritingResultRecord(resultRecord, {
            resultId: submission.id,
            studentId: submission.studentId,
            studentName: submission.studentName,
            sessionCode: submission.context.sessionCode,
            academicContext,
        });

        return { success: true };
    } catch (error) {
        console.error('❌ Failed to materialize writing result:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to materialize writing result',
        };
    }
});

/**
 * Get a writing submission by ID.
 */
export async function getSubmission(
    submissionId: string
): Promise<{ success: boolean; data?: WritingSubmission; error?: string }> {
    try {
        const snap = await getDoc(doc(db, SUBMISSIONS_COLLECTION, submissionId));
        if (!snap.exists()) {
            return { success: false, error: 'Submission not found' };
        }
        return { success: true, data: snap.data() as WritingSubmission };
    } catch (error) {
        console.error('❌ Failed to get submission:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to get submission',
        };
    }
}

export async function getWritingSubmissionForGrading(
    submissionId: string,
    teacherId?: string
): Promise<{ success: boolean; data?: WritingSubmissionForGrading; error?: string }> {
    try {
        const [submissionSnap, draftSnap] = await Promise.all([
            getDocPreferServer(getSubmissionRef(submissionId)),
            getDocPreferServer(getGradingDraftRef(submissionId)),
        ]);

        if (!submissionSnap.exists()) {
            return { success: false, error: 'Submission not found' };
        }

        const submission = submissionSnap.data() as WritingSubmission;
        const draft = draftSnap.exists()
            ? (draftSnap.data() as WritingGradingDraft)
            : null;
        const normalizedPublishedGrading = getCurrentPublishedGrading(submission);
        const normalizedDraft = normalizeWritingGradingDraft(draft);

        return {
            success: true,
            data: {
                submission,
                publishedGrading: normalizedPublishedGrading,
                gradingDraft: normalizedDraft && teacherId && normalizedDraft.ownerTeacherId !== teacherId ? null : normalizedDraft,
            },
        };
    } catch (error) {
        console.error('Failed to get writing submission for grading:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to load grading submission',
        };
    }
}

export const saveGradingDraft = withRestoreGuard<{
    success: boolean;
    data?: WritingGradingDraft;
    error?: string;
}>(
    'WritingGradingDraftSave',
    { success: false, error: 'Blocked by restore guard' }
)(async (
    submissionId: string,
    draft: WritingGradingDraft,
    options: DraftWriteOptions = {}
): Promise<{ success: boolean; data?: WritingGradingDraft; error?: string }> => {
    try {
        const submissionRef = getSubmissionRef(submissionId);
        const draftRef = getGradingDraftRef(submissionId);
        const txOutcome = await runFirestoreTransaction(db, async (tx) => {
            const [submissionSnap, currentDraftSnap] = await Promise.all([
                tx.get(submissionRef),
                tx.get(draftRef),
            ]);

            if (!submissionSnap.exists()) {
                return { success: false as const, error: 'Submission not found' };
            }

            const submission = submissionSnap.data() as WritingSubmission;
            const currentDraft = currentDraftSnap.exists()
                ? (currentDraftSnap.data() as WritingGradingDraft)
                : null;
            const currentPublishedVersion = getCurrentPublishedVersion(submission);

            if (
                typeof options.expectedPublishedVersion === 'number'
                && currentPublishedVersion !== options.expectedPublishedVersion
            ) {
                return { success: false as const, error: 'A newer published grading already exists' };
            }

            if (options.expectedDraftVersion !== undefined) {
                const expectedVersion = options.expectedDraftVersion ?? 0;
                if ((currentDraft?.version ?? 0) !== expectedVersion) {
                    return { success: false as const, error: 'A newer grading draft already exists' };
                }
            }

            if (currentDraft && currentDraft.ownerTeacherId !== draft.ownerTeacherId) {
                return { success: false as const, error: 'Another teacher owns the current grading draft' };
            }

            const now = Date.now();
            const normalizedInputDraft = normalizeWritingGradingDraft(draft) ?? draft;
            const nextDraft: WritingGradingDraft = deepRemoveUndefined({
                ...normalizedInputDraft,
                submissionId,
                version: (currentDraft?.version ?? 0) + 1,
                basedOnPublishedVersion: currentPublishedVersion,
                createdAt: currentDraft?.createdAt ?? normalizedInputDraft.createdAt ?? now,
                updatedAt: now,
            }) as WritingGradingDraft;

            tx.set(draftRef, nextDraft);
            tx.update(submissionRef, {
                gradingDraftMeta: {
                    ownerTeacherId: nextDraft.ownerTeacherId,
                    ownerTeacherName: nextDraft.ownerTeacherName,
                    version: nextDraft.version,
                    basedOnPublishedVersion: nextDraft.basedOnPublishedVersion,
                    updatedAt: nextDraft.updatedAt,
                },
            });

            return { success: true as const, data: nextDraft };
        });

        return txOutcome;
    } catch (error) {
        console.error('Failed to save grading draft:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to save grading draft',
        };
    }
});

export const projectPublishedWritingResult = withRestoreGuard<{
    success: boolean;
    error?: string;
}>(
    'WritingPublishedProjectionSync',
    { success: false, error: 'Blocked by restore guard' }
)(async (
    submissionId: string,
    publishedGrading?: PublishedWritingGrading
): Promise<{ success: boolean; error?: string }> => {
    try {
        const submissionSnap = await getDoc(getSubmissionRef(submissionId));
        if (!submissionSnap.exists()) {
            return { success: false, error: 'Submission not found' };
        }

        const submission = submissionSnap.data() as WritingSubmission;
        const gradingToProject = publishedGrading ?? submission.publishedGrading;
        if (!gradingToProject) {
            return { success: false, error: 'Published grading not found' };
        }

        await persistPublishedWritingProjection(submission, gradingToProject);
        return { success: true };
    } catch (error) {
        console.error('Failed to project published writing result:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to sync published writing result',
        };
    }
});

export const publishGrading = withRestoreGuard<{
    success: boolean;
    data?: PublishedWritingGrading;
    projectionSynced?: boolean;
    projectionError?: string;
    error?: string;
}>(
    'WritingGradingPublish',
    { success: false, error: 'Blocked by restore guard' }
)(async (
    submissionId: string,
    draft: WritingGradingDraft,
    options: PublishGradingOptions = {}
): Promise<{
    success: boolean;
    data?: PublishedWritingGrading;
    projectionSynced?: boolean;
    projectionError?: string;
    error?: string;
}> => {
    try {
        const submissionRef = getSubmissionRef(submissionId);
        const draftRef = getGradingDraftRef(submissionId);

        const commitResult = await runFirestoreTransaction(db, async (tx) => {
            const [submissionSnap, currentDraftSnap] = await Promise.all([
                tx.get(submissionRef),
                tx.get(draftRef),
            ]);

            if (!submissionSnap.exists()) {
                return { success: false as const, error: 'Submission not found' };
            }

            const submission = submissionSnap.data() as WritingSubmission;
            const currentPublished = getCurrentPublishedGrading(submission);
            const currentPublishedVersion = getCurrentPublishedVersion(submission);
            const currentDraft = currentDraftSnap.exists()
                ? (currentDraftSnap.data() as WritingGradingDraft)
                : null;
            const normalizedInputDraft = normalizeWritingGradingDraft(draft) ?? draft;

            if (
                typeof options.expectedPublishedVersion === 'number'
                && currentPublishedVersion !== options.expectedPublishedVersion
            ) {
                return { success: false as const, error: 'A newer published grading already exists' };
            }

            if (options.expectedDraftVersion !== undefined) {
                const expectedVersion = options.expectedDraftVersion ?? 0;
                if ((currentDraft?.version ?? 0) !== expectedVersion) {
                    return { success: false as const, error: 'A newer grading draft already exists' };
                }
            }

            if (currentDraft && currentDraft.ownerTeacherId !== normalizedInputDraft.ownerTeacherId) {
                return { success: false as const, error: 'Another teacher owns the current grading draft' };
            }

            for (const task of submission.tasks) {
                const taskState = normalizedInputDraft.perTask[task.taskNumber];
                if (!taskState) {
                    return { success: false as const, error: `Task ${task.taskNumber} is missing grading data` };
                }
                if (taskState.isVoided && !taskState.voidReason?.trim()) {
                    return {
                        success: false as const,
                        error: `Task ${task.taskNumber} requires a void reason before publishing`,
                    };
                }
            }

            const submissionReadiness = evaluateWritingSubmissionReadiness(
                buildDraftReadinessTasks(submission, normalizedInputDraft)
            );
            if (!submissionReadiness.canPublish) {
                return {
                    success: false as const,
                    error: submissionReadiness.firstBlockingReason || 'Draft is not ready for publishing',
                };
            }

            // Recompute taskBand authoritatively from criteriaScores before persisting.
            const normalizedPerTask = Object.entries(normalizedInputDraft.perTask).reduce<
                Partial<Record<1 | 2, WritingTaskMarkupState>>
            >((acc, [key, taskState]) => {
                if (!taskState) return acc;
                const taskNum = Number(key) as 1 | 2;
                acc[taskNum] = {
                    ...taskState,
                    taskBand: computeNormalizedTaskBand(taskState),
                };
                return acc;
            }, {});

            const now = Date.now();
            const auditVersion = currentPublishedVersion + 1;
            const derivedOverallSummary = normalizedInputDraft.overallSummary?.trim()
                || buildDerivedOverallSummaryFromTasks(submission, normalizedPerTask);
            const publishedGrading: PublishedWritingGrading = deepRemoveUndefined({
                teacherId: normalizedInputDraft.ownerTeacherId,
                teacherName: normalizedInputDraft.ownerTeacherName,
                gradedAt: now,
                updatedAt: now,
                overallBand: calculatePublishedOverallBand(submission, normalizedPerTask),
                overallSummary: derivedOverallSummary,
                auditVersion,
                perTask: normalizedPerTask,
            }) as PublishedWritingGrading;

            const compatibilityGrading = buildCompatibilityGradingFromPublished(publishedGrading);
            const annotations = buildCompatibilityAnnotationsFromPublished(publishedGrading);

            const auditEntry: WritingGradingAudit = {
                version: auditVersion,
                gradedAt: now,
                teacherId: normalizedInputDraft.ownerTeacherId,
                teacherName: normalizedInputDraft.ownerTeacherName,
                action: currentPublished ? 'regraded' : 'published',
                reason: options.reason || (currentPublished ? 'Regraded submission' : 'Initial publish'),
                previousScores: buildAuditScoreSnapshot(currentPublished),
            };

            const nextAuditTrail = [...(submission.auditTrail || []), auditEntry];

            tx.update(submissionRef, deepRemoveUndefined({
                publishedGrading,
                grading: compatibilityGrading,
                annotations,
                markingStatus: 'graded',
                gradingDraftMeta: null,
                auditTrail: nextAuditTrail,
            }));

            if (currentDraftSnap.exists()) {
                tx.delete(draftRef);
            }

            const updatedSubmission: WritingSubmission = {
                ...submission,
                publishedGrading,
                grading: compatibilityGrading,
                annotations,
                markingStatus: 'graded',
                gradingDraftMeta: null,
                auditTrail: nextAuditTrail,
            };

            return {
                success: true as const,
                publishedGrading,
                updatedSubmission,
            };
        });

        if (!commitResult.success) {
            return { success: false, error: commitResult.error };
        }

        const { publishedGrading, updatedSubmission } = commitResult;
        let projectionSynced = true;
        let projectionError: string | undefined;

        try {
            await persistPublishedWritingProjection(updatedSubmission, publishedGrading, {
                skipFirestoreCompatibilityUpdate: true,
            });
        } catch (err) {
            projectionSynced = false;
            projectionError = err instanceof Error ? err.message : 'Failed to sync result summary';
            console.warn('[WritingSubmission] RTDB result projection failed after Firestore publish:', err);
        }

        if (updatedSubmission.context?.homeworkSubmissionId) {
            await markHomeworkSubmissionGraded(updatedSubmission.context.homeworkSubmissionId, {
                bandScore: publishedGrading.overallBand,
            });
        }

        if (
            !options.skipNotification
            && isTrustedNotificationWorkerConfigured()
            && isTrustedNotificationIdentifier(updatedSubmission.studentId)
            && isTrustedNotificationIdentifier(updatedSubmission.id)
            && typeof updatedSubmission.testMeta.testTitle === 'string'
            && updatedSubmission.testMeta.testTitle.trim()
        ) {
            // Non-blocking notification dispatch with bounded timeout so slow networks never stall publish.
            void Promise.race<unknown>([
                (async () => {
                    const link = await buildOpaqueResultDetailLinkOrFail(updatedSubmission.id);
                    return createTrustedNotification({
                        producerFamily: 'writing',
                        authorityRecordId: updatedSubmission.id,
                        recipientId: updatedSubmission.studentId,
                        operationKey: `writing-graded:${updatedSubmission.id}:${publishedGrading.auditVersion}`,
                        type: 'success',
                        title: 'Writing Graded',
                        message: `${publishedGrading.teacherName ? `${publishedGrading.teacherName} has` : 'Your teacher has'} graded your essay "${updatedSubmission.testMeta.testTitle}". Overall Band: ${publishedGrading.overallBand.toFixed(1)}`,
                        link,
                    });
                })(),
                new Promise<{ status: string; code: string }>((resolve) =>
                    setTimeout(() => resolve({ status: 'unknown', code: 'notification_dispatch_timeout' }), 8_000)
                ),
            ]).then((outcome) => {
                const status = outcome && typeof outcome === 'object' && 'status' in outcome
                    ? String((outcome as { status?: unknown }).status)
                    : null;
                if (status === 'failed' || status === 'unknown') {
                    console.warn('[WritingSubmission] Non-blocking writing graded notification did not confirm:', outcome);
                }
            }).catch((error) => {
                console.warn('[WritingSubmission] Non-blocking writing graded notification failed', error);
            });
        }

        return {
            success: true,
            data: publishedGrading,
            projectionSynced,
            ...(projectionError ? { projectionError } : {}),
        };
    } catch (error) {
        console.error('Failed to publish grading:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to publish grading',
        };
    }
});

export const discardPrivateDraft = withRestoreGuard<{
    success: boolean;
    error?: string;
}>(
    'WritingGradingDraftDiscard',
    { success: false, error: 'Blocked by restore guard' }
)(async (
    submissionId: string,
    options: DiscardDraftOptions
): Promise<{ success: boolean; error?: string }> => {
    try {
        const submissionRef = getSubmissionRef(submissionId);
        const draftRef = getGradingDraftRef(submissionId);

        return await runFirestoreTransaction(db, async (tx) => {
            const [submissionSnap, draftSnap] = await Promise.all([
                tx.get(submissionRef),
                tx.get(draftRef),
            ]);

            if (!submissionSnap.exists()) {
                return { success: false, error: 'Submission not found' };
            }

            if (!draftSnap.exists()) {
                tx.update(submissionRef, { gradingDraftMeta: null });
                return { success: true };
            }

            const submission = submissionSnap.data() as WritingSubmission;
            const currentPublished = getCurrentPublishedGrading(submission);
            const auditEntry: WritingGradingAudit = {
                version: getCurrentPublishedVersion(submission),
                gradedAt: Date.now(),
                teacherId: options.actorTeacherId,
                teacherName: options.actorTeacherName,
                action: 'discarded-draft',
                reason: options.reason,
                previousScores: buildAuditScoreSnapshot(currentPublished),
            };

            tx.update(submissionRef, {
                gradingDraftMeta: null,
                auditTrail: [...(submission.auditTrail || []), auditEntry],
            });
            tx.delete(draftRef);

            return { success: true };
        });
    } catch (error) {
        console.error('Failed to discard private grading draft:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to discard grading draft',
        };
    }
});

/**
 * Get recently graded submissions for a teacher (for the Teacher Grading Hub "Recently Graded" view).
 */
export async function getRecentlyGradedSubmissions(
    teacherId: string,
    maxCount = 25
): Promise<{ success: boolean; data?: WritingSubmission[]; error?: string }> {
    if (!teacherId) return { success: true, data: [] };

    try {
        const submissions = collection(db, SUBMISSIONS_COLLECTION);
        const snapshots = await Promise.all(
            ['context.assigningTeacherId', 'context.selectedTeacherId'].map(field =>
                getDocs(query(submissions, where(field, '==', teacherId)))
            )
        );
        const graded = new Map<string, WritingSubmission>();
        for (const snapshot of snapshots) {
            snapshot.forEach(docSnap => {
                const submission = docSnap.data() as WritingSubmission;
                if (
                    submission.markingStatus === 'graded'
                    && (submission.context?.assigningTeacherId === teacherId || submission.context?.selectedTeacherId === teacherId)
                ) {
                    const id = docSnap.id || submission.id;
                    graded.set(id, { ...submission, id });
                }
            });
        }
        const sorted = [...graded.values()]
            .sort((a, b) => {
                const aTime = a.publishedGrading?.updatedAt ?? a.publishedGrading?.gradedAt ?? a.grading?.gradedAt ?? a.submittedAt ?? 0;
                const bTime = b.publishedGrading?.updatedAt ?? b.publishedGrading?.gradedAt ?? b.grading?.gradedAt ?? b.submittedAt ?? 0;
                return bTime - aTime;
            })
            .slice(0, maxCount);
        return { success: true, data: sorted };
    } catch (error) {
        console.error('❌ Failed to get recently graded submissions:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to get recently graded submissions',
        };
    }
}

export interface TeacherWritingSummary {
    readonly pending: WritingSubmission[];
    readonly gradedCount: number;
    readonly totalCount: number;
    readonly activityEntries: readonly { readonly studentId: string; readonly submittedAt: number }[];
}

/**
 * Single-pass read-only summary of all writing submissions assigned to a teacher.
 * Reuses the exact same two single-field queries as `getPendingSubmissions` so Teacher Home
 * obtains both the pending Decision Inbox queue and graded/total counts with zero extra reads.
 */
export async function getTeacherWritingSummary(
    teacherId: string
): Promise<{ success: boolean; data?: TeacherWritingSummary; error?: string }> {
    if (!teacherId) {
        return {
            success: true,
            data: { pending: [], gradedCount: 0, totalCount: 0, activityEntries: [] },
        };
    }

    try {
        const submissions = collection(db, SUBMISSIONS_COLLECTION);
        const snapshots = await Promise.all(
            ['context.assigningTeacherId', 'context.selectedTeacherId'].map(field =>
                getDocs(query(submissions, where(field, '==', teacherId)))
            )
        );
        const allById = new Map<string, WritingSubmission>();
        for (const snapshot of snapshots) {
            snapshot.forEach(docSnap => {
                const submission = docSnap.data() as WritingSubmission;
                if (
                    submission.context?.assigningTeacherId === teacherId ||
                    submission.context?.selectedTeacherId === teacherId
                ) {
                    const id = docSnap.id || submission.id;
                    allById.set(id, { ...submission, id });
                }
            });
        }

        const pending: WritingSubmission[] = [];
        const activityEntries: Array<{ studentId: string; submittedAt: number }> = [];
        let gradedCount = 0;

        for (const submission of allById.values()) {
            if (submission.markingStatus === 'graded') {
                gradedCount += 1;
            } else if (submission.markingStatus === 'pending-review') {
                pending.push(submission);
            }
            if (submission.studentId && typeof submission.submittedAt === 'number' && Number.isFinite(submission.submittedAt)) {
                activityEntries.push({
                    studentId: submission.studentId,
                    submittedAt: submission.submittedAt,
                });
            }
        }

        return {
            success: true,
            data: {
                pending,
                gradedCount,
                totalCount: allById.size,
                activityEntries,
            },
        };
    } catch (error) {
        console.error('❌ Failed to get teacher writing summary:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to get teacher writing summary',
        };
    }
}

/**
 * Get pending submissions for a teacher.
 * Query each assignment field separately so the queue uses single-field indexes.
 */
export async function getPendingSubmissions(
    teacherId: string
): Promise<{ success: boolean; data?: WritingSubmission[]; error?: string }> {
    if (!teacherId) return { success: true, data: [] };

    try {
        const submissions = collection(db, SUBMISSIONS_COLLECTION);
        const snapshots = await Promise.all(
            ['context.assigningTeacherId', 'context.selectedTeacherId'].map(field =>
                getDocs(query(submissions, where(field, '==', teacherId)))
            )
        );
        const pending = new Map<string, WritingSubmission>();
        for (const snapshot of snapshots) {
            snapshot.forEach(docSnap => {
                const submission = docSnap.data() as WritingSubmission;
                if (submission.markingStatus === 'pending-review' &&
                    (submission.context?.assigningTeacherId === teacherId || submission.context?.selectedTeacherId === teacherId)) {
                    const id = docSnap.id || submission.id;
                    pending.set(id, { ...submission, id });
                }
            });
        }
        return { success: true, data: [...pending.values()] };
    } catch (error) {
        console.error('❌ Failed to get pending submissions:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to get pending submissions',
        };
    }
}

/**
 * Get all submissions for a student.
 */
export async function getSubmissionsForStudent(
    studentId: string
): Promise<{ success: boolean; data?: WritingSubmission[]; error?: string }> {
    try {
        const q = query(
            collection(db, SUBMISSIONS_COLLECTION),
            where('studentId', '==', studentId),
            orderBy('submittedAt', 'desc')
        );
        const snap = await getDocs(q);
        const submissions: WritingSubmission[] = [];

        snap.forEach((docSnap) => {
            submissions.push(docSnap.data() as WritingSubmission);
        });

        return { success: true, data: submissions };
    } catch (error) {
        console.error('❌ Failed to get student submissions:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to get student submissions',
        };
    }
}

/**
 * Get all submissions for a specific session code.
 * Used by TeacherTestResultsPage when viewing writing test results.
 */
export async function getSubmissionsBySession(
    sessionCode: string
): Promise<{ success: boolean; data?: WritingSubmission[]; error?: string }> {
    try {
        const q = query(
            collection(db, SUBMISSIONS_COLLECTION),
            where('context.sessionCode', '==', sessionCode),
            orderBy('submittedAt', 'desc')
        );
        const snap = await getDocs(q);
        const submissions: WritingSubmission[] = [];

        snap.forEach((docSnap) => {
            submissions.push(docSnap.data() as WritingSubmission);
        });

        return { success: true, data: submissions };
    } catch (error) {
        console.error('❌ Failed to get session submissions:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to get session submissions',
        };
    }
}

// ═══════════════════════════════════════════════════════════════
// AUTO-SUBMIT FROM RTDB
// [GAP-14] Standalone function used by both WritingTestPage and 
// TeacherTestMonitorPage for end-session auto-submit.
// ═══════════════════════════════════════════════════════════════

/**
 * Auto-submit a student's writing from RTDB data.
 * Reads the latest essay text from RTDB and creates a Firestore submission + RTDB result.
 * 
 * Called by:
 * - WritingTestPage (normal submit + timer expiry)
 * - TeacherTestMonitorPage (end-session auto-submit for students who haven't submitted)
 */
function isRecordLike(value: unknown): value is Record<string, any> {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function matchesWritingRealtimeTarget(
    key: string,
    value: unknown,
    knownResultIds: Set<string>
): boolean {
    if (knownResultIds.has(key)) {
        return true;
    }

    if (!isRecordLike(value)) {
        return false;
    }

    const candidateIds = [
        value.resultId,
        value.submissionId,
        value.writingData?.submissionId,
    ].filter((candidate): candidate is string => typeof candidate === 'string');

    if (candidateIds.some((candidate) => knownResultIds.has(candidate))) {
        return true;
    }

    return value.testSkill === 'writing' || Boolean(value.writingData) || Boolean(value.writingSubmission);
}

function collectRealtimePaths(
    rootPath: string,
    value: unknown,
    knownResultIds: Set<string>,
    paths: Set<string>,
    segments: string[] = []
): void {
    if (!isRecordLike(value)) {
        return;
    }

    for (const [key, childValue] of Object.entries(value)) {
        const nextSegments = [...segments, key];
        const nextPath = `${rootPath}/${nextSegments.join('/')}`;

        if (matchesWritingRealtimeTarget(key, childValue, knownResultIds)) {
            paths.add(nextPath);
            continue;
        }

        collectRealtimePaths(rootPath, childValue, knownResultIds, paths, nextSegments);
    }
}

async function listCollectionDocumentIds(collectionName: string): Promise<string[]> {
    const snapshot = await getDocs(collection(db, collectionName));
    return snapshot.docs.map((docSnap) => docSnap.id);
}

export async function planWritingDataReset(): Promise<{
    success: boolean;
    data?: WritingDataResetPlan;
    error?: string;
}> {
    try {
        const [submissionIds, authoringDraftIds, gradingDraftIds, testResultsSnapshot] = await Promise.all([
            listCollectionDocumentIds(SUBMISSIONS_COLLECTION),
            listCollectionDocumentIds(AUTHORING_DRAFTS_COLLECTION),
            listCollectionDocumentIds(GRADING_DRAFTS_COLLECTION).catch(() => []),
            get(ref(database, 'test_results')),
        ]);

        const knownResultIds = new Set<string>(submissionIds);
        if (testResultsSnapshot.exists()) {
            const rootResults = testResultsSnapshot.val() as Record<string, any>;
            for (const [resultId, resultRecord] of Object.entries(rootResults)) {
                if (matchesWritingRealtimeTarget(resultId, resultRecord, knownResultIds)) {
                    knownResultIds.add(resultId);
                }
            }
        }

        const realtimePaths = new Set<string>();
        for (const rootPath of WRITING_RESET_RTDB_ROOTS) {
            const snapshot = await get(ref(database, rootPath));
            if (!snapshot.exists()) {
                continue;
            }

            collectRealtimePaths(rootPath, snapshot.val(), knownResultIds, realtimePaths);
        }

        return {
            success: true,
            data: {
                firestoreCollections: [
                    {
                        collection: SUBMISSIONS_COLLECTION,
                        count: submissionIds.length,
                        ids: submissionIds,
                    },
                    {
                        collection: AUTHORING_DRAFTS_COLLECTION,
                        count: authoringDraftIds.length,
                        ids: authoringDraftIds,
                    },
                    {
                        collection: GRADING_DRAFTS_COLLECTION,
                        count: gradingDraftIds.length,
                        ids: gradingDraftIds,
                    },
                ],
                realtimeDatabasePaths: [...realtimePaths].sort(),
            },
        };
    } catch (error) {
        console.error('Failed to plan writing data reset:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to plan writing data reset',
        };
    }
}

export const executeWritingDataReset = withRestoreGuard<{
    success: boolean;
    data?: WritingDataResetPlan;
    error?: string;
}>(
    'WritingDataResetExecute',
    { success: false, error: 'Blocked by restore guard' }
)(async (
    plan?: WritingDataResetPlan
): Promise<{ success: boolean; data?: WritingDataResetPlan; error?: string }> => {
    try {
        const resolvedPlan = plan ?? (await planWritingDataReset()).data;
        if (!resolvedPlan) {
            return { success: false, error: 'Writing data reset plan could not be resolved' };
        }

        for (const firestoreCollection of resolvedPlan.firestoreCollections) {
            for (const documentId of firestoreCollection.ids) {
                await deleteDoc(doc(db, firestoreCollection.collection, documentId));
            }
        }

        if (resolvedPlan.realtimeDatabasePaths.length > 0) {
            const updates = resolvedPlan.realtimeDatabasePaths.reduce<Record<string, null>>((accumulator, path) => {
                accumulator[path] = null;
                return accumulator;
            }, {});

            await update(ref(database), updates);
        }

        return {
            success: true,
            data: resolvedPlan,
        };
    } catch (error) {
        console.error('Failed to execute writing data reset:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : 'Failed to execute writing data reset',
        };
    }
});

export const autoSubmitFromRTDB = withRestoreGuard(
    'WritingAutoSubmit',
    undefined as void
)(async (
    sessionCode: string,
    studentUid: string,
    studentName: string,
    testData: IELTSWritingTest,
    options?: {
        submittedBy?: WritingAutoSubmitSource;
    }
): Promise<void> => {
    try {
        // Read latest essay data from RTDB
        const writingRef = ref(database, `game_sessions/${sessionCode}/students/${studentUid}/writing`);
        const sessionRef = ref(database, `game_sessions/${sessionCode}`);
        const [writingSnap, sessionSnap] = await Promise.all([
            get(writingRef),
            get(sessionRef),
        ]);
        const writingData = writingSnap.val() || {};
        const sessionData = sessionSnap.exists() ? sessionSnap.val() : {};
        const existingResultId = typeof writingData.resultId === 'string' && writingData.resultId.trim()
            ? writingData.resultId
            : null;

        if (writingData.submitted === true && writingData.reopened !== true && existingResultId) {
            const existingResultSnap = await get(ref(database, `test_results/${existingResultId}`));
            if (existingResultSnap.exists()) {
                console.log('ℹ️ Writing submission already materialized:', existingResultId);
                return;
            }
        }

        // Atomically claim a single canonical resultId in RTDB so concurrent student + teacher
        // auto-submits converge on the exact same submission ID instead of creating duplicates.
        const candidateResultId = existingResultId || push(ref(database, 'test_results')).key;
        if (!candidateResultId) {
            throw new Error('Failed to generate writing submission resultId');
        }

        let resultId = existingResultId;
        if (!resultId) {
            const claimResult = await runTransaction(
                ref(database, `game_sessions/${sessionCode}/students/${studentUid}/writing/resultId`),
                (current) => (typeof current === 'string' && current.trim() ? current : candidateResultId),
                { applyLocally: false },
            );
            const claimedValue = claimResult?.snapshot?.val?.();
            resultId = typeof claimedValue === 'string' && claimedValue.trim()
                ? claimedValue
                : candidateResultId;

            if (resultId !== candidateResultId) {
                const [latestWritingSnap, existingClaimedResultSnap] = await Promise.all([
                    get(writingRef),
                    get(ref(database, `test_results/${resultId}`)),
                ]);
                const latestWriting = latestWritingSnap?.val?.() || {};
                if (
                    latestWriting.submitted === true
                    && latestWriting.reopened !== true
                    && existingClaimedResultSnap.exists()
                ) {
                    console.log('ℹ️ Writing submission already materialized by concurrent caller:', resultId);
                    return;
                }
            }
        }

        const submittedAt = typeof writingData.submittedAt === 'number'
            ? writingData.submittedAt
            : Date.now();

        const formatTasks = (testData.tasks || []).filter((task) => {
            if (testData.metadata.format === 'task1-only') return task.taskNumber === 1;
            if (testData.metadata.format === 'task2-only') return task.taskNumber === 2;
            return true;
        });

        // Build submission tasks from test data + RTDB essay data
        const submissionTasks = formatTasks.map(task => {
            const rtdbTask = writingData[`task${task.taskNumber}`] || {};
            const essayText = rtdbTask.text || '';
            const wordCount = essayText.trim()
                ? essayText.trim().split(/\s+/).filter((w: string) => w.length > 0).length
                : 0;

            return {
                taskNumber: task.taskNumber,
                taskType: task.taskType,
                promptText: task.promptText,
                promptImageUrl: task.promptImageUrl,
                ...(task.promptImageCaption ? { promptImageCaption: task.promptImageCaption } : {}),
                wordMinimum: task.wordMinimum,
                essayText,
                wordCount,
                activeTimeSeconds: Number(rtdbTask.activeTimeSeconds) || 0,
                ...(task.modelAnswer ? { modelAnswer: task.modelAnswer } : {}),
                ...(typeof task.showModelAnswerToStudent === 'boolean'
                    ? { showModelAnswerToStudent: task.showModelAnswerToStudent }
                    : {}),
                ...(task.rubricNotes ? { rubricNotes: task.rubricNotes } : {}),
            };
        });

        const computedElapsedSeconds = typeof writingData.totalElapsedTime === 'number'
            && Number.isFinite(writingData.totalElapsedTime)
            && writingData.totalElapsedTime > 0
            ? Math.round(writingData.totalElapsedTime)
            : typeof sessionData?.startTime === 'number' && Number.isFinite(sessionData.startTime)
                ? Math.max(
                    0,
                    Math.round((submittedAt - sessionData.startTime - (Number(sessionData?.pausedDuration) || 0)) / 1000),
                )
                : 0;

        // Create Firestore submission
        const submission: WritingSubmission = {
            id: resultId,
            studentId: studentUid,
            studentName,
            context: {
                type: 'live-session',
                sessionCode,
                assigningTeacherId: getPreferredTeacherId(
                    sessionData?.createdByUserId,
                    testData.createdBy,
                    testData.ownerId,
                    sessionData?.createdBy
                ),
                classId: sessionData?.linkedClassId ?? sessionData?.classId,
                className: sessionData?.className,
                courseId: sessionData?.courseId,
                courseName: sessionData?.courseName,
                moduleId: sessionData?.moduleId,
                moduleName: sessionData?.moduleName,
            },
            testMeta: {
                testId: testData.id,
                testTitle: testData.metadata.title,
                format: testData.metadata.format,
                duration: testData.metadata.duration,
            },
            tasks: submissionTasks,
            submittedAt,
            totalElapsedTimeSeconds: computedElapsedSeconds,
            pasteAttemptCount: writingData.pasteAttemptCount || 0,
            markingStatus: 'pending-review',
            annotations: [],
            auditTrail: [],
        };

        const sanitized = deepRemoveUndefined(submission);
        await setDoc(doc(db, SUBMISSIONS_COLLECTION, resultId), sanitized);
        const materializeResult = await materializeSubmissionResult(submission);
        if (!materializeResult.success) {
            throw new Error(materializeResult.error || 'Failed to materialize writing auto-submit result');
        }

        const playerExists = Boolean(sessionData?.players?.[studentUid]);
        const sessionUpdates: Record<string, any> = {
            [`game_sessions/${sessionCode}/students/${studentUid}/writing/submitted`]: true,
            [`game_sessions/${sessionCode}/students/${studentUid}/writing/submittedAt`]: submittedAt,
            [`game_sessions/${sessionCode}/students/${studentUid}/writing/resultId`]: resultId,
            [`game_sessions/${sessionCode}/students/${studentUid}/writing/reopened`]: false,
        };

        if (playerExists) {
            sessionUpdates[`game_sessions/${sessionCode}/players/${studentUid}/submittedAt`] = submittedAt;
            sessionUpdates[`game_sessions/${sessionCode}/players/${studentUid}/isSubmitted`] = true;
            sessionUpdates[`game_sessions/${sessionCode}/players/${studentUid}/hasSubmitted`] = true;
            sessionUpdates[`game_sessions/${sessionCode}/players/${studentUid}/hasCompletedTest`] = true;
            sessionUpdates[`game_sessions/${sessionCode}/players/${studentUid}/submittedBy`] = options?.submittedBy || 'student';
            sessionUpdates[`game_sessions/${sessionCode}/players/${studentUid}/latestResultId`] = resultId;
        }

        await update(ref(database), sessionUpdates);

        console.log('✅ Writing auto-submitted:', resultId, 'for student:', studentName);

        // Fire notification (non-blocking)
        if (
            isTrustedNotificationIdentifier(studentUid)
            && isTrustedNotificationIdentifier(resultId)
            && typeof testData.metadata.title === 'string'
            && testData.metadata.title.trim()
        ) {
            void createTrustedNotification({
                producerFamily: 'writing',
                authorityRecordId: resultId,
                recipientId: studentUid,
                operationKey: `writing-submitted:${resultId}`,
                type: 'success',
                title: '\u270D\uFE0F Writing Submitted',
                message: `Your class session essay for "${testData.metadata.title}" has been submitted. A teacher will review it soon.`,
                link: buildRoute('STUDENT_ACADEMIC_RECORD'),
            }).catch(err => console.warn('[autoSubmitFromRTDB] Notification failed:', err));
        }
    } catch (error) {
        console.error('❌ Failed to auto-submit writing:', error);
        throw error;
    }
});

// Default export for convenience
const writingSubmissionService = {
    createSubmission,
    materializeSubmissionResult,
    getSubmission,
    getWritingSubmissionForGrading,
    saveGradingDraft,
    publishGrading,
    discardPrivateDraft,
    projectPublishedWritingResult,
    planWritingDataReset,
    executeWritingDataReset,
    getPendingSubmissions,
    getRecentlyGradedSubmissions,
    getSubmissionsForStudent,
    getSubmissionsBySession,
    autoSubmitFromRTDB,
};

export default writingSubmissionService;
