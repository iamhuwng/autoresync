import type {
    GradingComment,
    GradingCorrection,
    WritingGradingDraft,
    WritingPendingCommentDraft,
    WritingSubmission,
    WritingSubmissionTask,
    WritingTaskGradingResult,
    WritingTaskMarkupState,
    WritingTestFormat,
} from '../../types/ielts-writing.types';
import type { FeedbackContent } from '../../components/writing-grading/TabbedFeedbackEditor';
import { calculateOverallBand, calculateTaskBand } from '../../utils/ieltsWritingBandCalculator';
import { normalizeTaskCorrections } from '../../utils/writingCorrections';
import { isMeaningfulHtml, type WritingReadinessTaskInput } from '../../utils/writingGradingReadiness';

export interface TaskScores {
    ta: number | null;
    cc: number | null;
    lr: number | null;
    gra: number | null;
}

export interface TaskEditorState {
    taskNumber: 1 | 2;
    taskType: WritingSubmissionTask['taskType'];
    promptText: string;
    promptImageUrl?: string;
    promptImageCaption?: string;
    wordMinimum: number;
    essayText: string;
    wordCount: number;
    activeTimeSeconds: number;
    markedContent: Record<string, unknown> | null;
    comments: GradingComment[];
    corrections: GradingCorrection[];
    scores: TaskScores;
    feedback: FeedbackContent;
    isVoided: boolean;
    voidReason: string;
    taskBand: number | null;
}

export interface LocalDraftBackup {
    submissionId: string;
    draft: WritingGradingDraft;
    savedAt: number;
}

export interface CommentAnchorPosition {
    commentId: string;
    anchorTop: number;
    anchorRight: number;
    anchorCenterY: number;
    anchorViewportTop: number;
}

export interface WritingGradingLocationState {
    gradingIntent?: 'grade' | 'resume' | 'import' | 'inspect';
    queueSubmissionIds?: string[];
}

export function getDraftStorageKey(submissionId: string) {
    return `kahoot_grading_draft_${submissionId}`;
}

export function getTabSessionStorageKey() {
    return 'luyentap_writing_grading_tab_session_id';
}

export function createSessionId() {
    return `grading-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createTaskScores(taskNumber: 1 | 2, task?: WritingTaskMarkupState): TaskScores {
    return {
        ta: taskNumber === 1 ? task?.criteriaScores.TA ?? null : task?.criteriaScores.TR ?? null,
        cc: task?.criteriaScores.CC ?? null,
        lr: task?.criteriaScores.LR ?? null,
        gra: task?.criteriaScores.GRA ?? null,
    };
}

export function createTaskFeedback(taskNumber: 1 | 2, task?: WritingTaskMarkupState): FeedbackContent {
    return {
        taskSummary: task?.taskSummary || '',
        ta: taskNumber === 1 ? task?.perCriteriaFeedback.TA || '' : task?.perCriteriaFeedback.TR || '',
        cc: task?.perCriteriaFeedback.CC || '',
        lr: task?.perCriteriaFeedback.LR || '',
        gra: task?.perCriteriaFeedback.GRA || '',
    };
}

export function calculateLiveTaskBand(task: TaskEditorState): number | null {
    if (task.isVoided) return null;
    if (
        task.scores.ta === null
        || task.scores.cc === null
        || task.scores.lr === null
        || task.scores.gra === null
    ) {
        return null;
    }

    return task.taskNumber === 1
        ? calculateTaskBand({ TA: task.scores.ta, CC: task.scores.cc, LR: task.scores.lr, GRA: task.scores.gra })
        : calculateTaskBand({ TR: task.scores.ta, CC: task.scores.cc, LR: task.scores.lr, GRA: task.scores.gra });
}

export function calculateLiveOverallBand(
    taskStates: Partial<Record<1 | 2, TaskEditorState>>,
    format: WritingTestFormat,
): number | null {
    const tasks = Object.values(taskStates).filter((t): t is TaskEditorState => Boolean(t));
    if (tasks.length === 0) return null;

    const nonVoided = tasks.filter((t) => !t.isVoided);
    if (nonVoided.length === 0) return 0;

    const taskResults: WritingTaskGradingResult[] = [];
    for (const task of tasks) {
        if (task.isVoided) {
            taskResults.push({
                taskNumber: task.taskNumber,
                isVoided: true,
                voidReason: task.voidReason || undefined,
                criteriaScores: { CC: 0, LR: 0, GRA: 0 },
                taskBand: 0,
            });
            continue;
        }
        const liveBand = calculateLiveTaskBand(task);
        if (liveBand === null) {
            return null;
        }
        taskResults.push({
            taskNumber: task.taskNumber,
            isVoided: false,
            criteriaScores: {
                ...(task.taskNumber === 1 ? { TA: task.scores.ta! } : { TR: task.scores.ta! }),
                CC: task.scores.cc!,
                LR: task.scores.lr!,
                GRA: task.scores.gra!,
            },
            taskBand: liveBand,
        });
    }

    return calculateOverallBand(taskResults, format);
}

export function buildTaskEditorState(task: WritingSubmissionTask, markup?: WritingTaskMarkupState): TaskEditorState {
    const initial: TaskEditorState = {
        taskNumber: task.taskNumber,
        taskType: task.taskType,
        promptText: task.promptText,
        promptImageUrl: task.promptImageUrl,
        promptImageCaption: task.promptImageCaption,
        wordMinimum: task.wordMinimum,
        essayText: task.essayText,
        wordCount: task.wordCount,
        activeTimeSeconds: task.activeTimeSeconds,
        markedContent: (markup?.markedContent as Record<string, unknown> | null) || null,
        comments: markup?.comments ? [...markup.comments] : [],
        corrections: normalizeTaskCorrections({
            taskNumber: task.taskNumber,
            markedContent: markup?.markedContent || null,
            corrections: markup?.corrections,
            fallbackTimestamp: Date.now(),
        }),
        scores: createTaskScores(task.taskNumber, markup),
        feedback: createTaskFeedback(task.taskNumber, markup),
        isVoided: markup?.isVoided || false,
        voidReason: markup?.voidReason || '',
        taskBand: markup?.taskBand ?? null,
    };
    const recomputed = calculateLiveTaskBand(initial);
    if (recomputed !== null) {
        initial.taskBand = recomputed;
    }
    return initial;
}

export function buildTaskStates(
    submission: WritingSubmission,
    source?: Partial<Record<1 | 2, WritingTaskMarkupState>>,
): Partial<Record<1 | 2, TaskEditorState>> {
    return submission.tasks.reduce((acc, task) => {
        acc[task.taskNumber] = buildTaskEditorState(task, source?.[task.taskNumber]);
        return acc;
    }, {} as Partial<Record<1 | 2, TaskEditorState>>);
}

export function buildTaskMarkupState(task: TaskEditorState): WritingTaskMarkupState {
    return {
        taskNumber: task.taskNumber,
        markedContent: task.markedContent as Record<string, any> | null,
        comments: task.comments,
        corrections: task.corrections,
        isVoided: task.isVoided,
        voidReason: task.voidReason || undefined,
        criteriaScores: {
            ...(task.taskNumber === 1 && task.scores.ta !== null ? { TA: task.scores.ta } : {}),
            ...(task.taskNumber === 2 && task.scores.ta !== null ? { TR: task.scores.ta } : {}),
            ...(task.scores.cc !== null ? { CC: task.scores.cc } : {}),
            ...(task.scores.lr !== null ? { LR: task.scores.lr } : {}),
            ...(task.scores.gra !== null ? { GRA: task.scores.gra } : {}),
        },
        taskBand: calculateLiveTaskBand(task),
        taskSummary: task.feedback.taskSummary,
        perCriteriaFeedback: {
            ...(task.taskNumber === 1 ? { TA: task.feedback.ta } : { TR: task.feedback.ta }),
            CC: task.feedback.cc,
            LR: task.feedback.lr,
            GRA: task.feedback.gra,
        },
    };
}

export function buildDerivedOverallSummary(taskStates: Partial<Record<1 | 2, TaskEditorState>>) {
    return Object.values(taskStates)
        .filter((task): task is TaskEditorState => Boolean(task && !task.isVoided && isMeaningfulHtml(task.feedback.taskSummary)))
        .sort((left, right) => left.taskNumber - right.taskNumber)
        .map((task) => `<p><strong>Task ${task.taskNumber} Summary</strong></p>${task.feedback.taskSummary}`)
        .join('');
}

export function buildDraftFromPageState(
    submissionId: string,
    teacherId: string,
    teacherName: string,
    taskStates: Partial<Record<1 | 2, TaskEditorState>>,
    pendingCommentDrafts: Partial<Record<1 | 2, WritingPendingCommentDraft>>,
    previous?: WritingGradingDraft | null,
): WritingGradingDraft {
    const perTask: Partial<Record<1 | 2, WritingTaskMarkupState>> = {};
    for (const [key, task] of Object.entries(taskStates)) {
        if (task) {
            perTask[Number(key) as 1 | 2] = buildTaskMarkupState(task);
        }
    }

    return {
        submissionId,
        version: previous?.version ?? 0,
        ownerTeacherId: teacherId,
        ownerTeacherName: teacherName,
        basedOnPublishedVersion: previous?.basedOnPublishedVersion ?? 0,
        createdAt: previous?.createdAt ?? Date.now(),
        updatedAt: Date.now(),
        overallSummary: buildDerivedOverallSummary(taskStates),
        perTask,
        pendingCommentDrafts,
    };
}

export function createReadinessTaskInput(
    task: TaskEditorState,
    hasPendingCommentDraft: boolean,
): WritingReadinessTaskInput {
    return {
        taskNumber: task.taskNumber,
        isVoided: task.isVoided,
        responseScore: task.scores.ta,
        ccScore: task.scores.cc,
        lrScore: task.scores.lr,
        graScore: task.scores.gra,
        summaryHtml: task.feedback.taskSummary,
        hasPendingCommentDraft,
    };
}

export function computeCommentOrderById(comments: GradingComment[]): Record<string, number> {
    const sorted = comments
        .filter((comment) => comment.status !== 'deleted')
        .sort((a, b) => (a.from !== b.from ? a.from - b.from : a.to - b.to));
    const map: Record<string, number> = {};
    sorted.forEach((comment, idx) => {
        map[comment.id] = idx + 1;
    });
    return map;
}

export function escapeHtml(value: string) {
    return value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function convertPlainTextToCommentHtml(value: string) {
    return value
        .split(/\n{2,}/)
        .map((paragraph) => paragraph.trim())
        .filter(Boolean)
        .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br />')}</p>`)
        .join('');
}

export function formatVietnamDateTime(timestamp?: number) {
    if (!timestamp) return '\u2014';
    return new Date(timestamp).toLocaleString('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

export function formatVietnamTimeHHmm(timestamp?: number | null): string | null {
    if (!timestamp) return null;
    return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).format(new Date(timestamp));
}

export function getInitialActiveWritingTask(submission: WritingSubmission, preferredTask?: 1 | 2 | null): 1 | 2 {
    const availableTasks = submission.tasks
        .map((task) => task.taskNumber)
        .filter((taskNumber): taskNumber is 1 | 2 => taskNumber === 1 || taskNumber === 2)
        .sort((left, right) => left - right);

    if (preferredTask && availableTasks.includes(preferredTask)) {
        return preferredTask;
    }

    return availableTasks[0] || 1;
}

export function isVersionConflictError(errorMessage: string) {
    return errorMessage.includes('A newer published grading already exists')
        || errorMessage.includes('A newer grading draft already exists');
}

export function serializePendingCommentDrafts(
    drafts: Partial<Record<1 | 2, WritingPendingCommentDraft>>,
) {
    return JSON.stringify(
        Object.entries(drafts)
            .sort(([left], [right]) => Number(left) - Number(right))
            .map(([taskNumber, draft]) => [taskNumber, draft]),
    );
}

export function humanizeMarkingStatus(status?: string): string {
    if (status === 'graded') return 'Graded';
    if (status === 'pending-review') return 'Pending Review';
    return status || 'Pending Review';
}

export function humanizeSubmissionContext(context?: WritingSubmission['context']): string {
    if (!context) return '';
    if (context.externalImport?.source === 'external-admin-import') return 'Imported Homework';
    if (context.type === 'homework') return 'Homework';
    if (context.type === 'live-session') return 'Live Session';
    if (context.type === 'solo-practice') return 'Solo Practice';
    return '';
}
