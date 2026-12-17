import type { HomeworkAlertItem } from '../../../components/homework/HomeworkAlertBanner';
import type { HomeworkSubmissionTableRow } from '../../../components/homework/HomeworkSubmissionTable';
import type {
    HomeworkAssignment,
    HomeworkSubmission,
    HomeworkSubmissionStatus,
} from '../../../types/homework.types';
import { normalizeHomeworkIntegrity } from '../../../utils/integrityUtils';

export interface AssignedStudent {
    studentId: string;
    studentName: string;
    studentEmail?: string;
}

export interface RosterStudentSummary {
    uid: string;
    name: string;
    email?: string;
}

export interface HomeworkDetailSummary {
    totalAssigned: number;
    submittedCount: number;
    inProgressCount: number;
    notStartedCount: number;
    exemptedCount: number;
    completionRate: number;
    averageScore: number | null;
    highestScore: number | null;
    lowestScore: number | null;
    pendingReviewCount: number;
    onTimeCount: number;
    lateCount: number;
    needsAttentionCount: number;
}

export const DAY_IN_MS = 24 * 60 * 60 * 1000;

function formatRelativeTime(timestamp: number): string {
    const absDiff = Math.abs(timestamp - Date.now());
    const hours = Math.round(absDiff / (60 * 60 * 1000));
    const days = Math.round(absDiff / DAY_IN_MS);
    if (hours < 24) {
        return `${hours} hour${hours === 1 ? '' : 's'}`;
    }
    return `${days} day${days === 1 ? '' : 's'}`;
}

export function buildLatestSubmissionMap(
    submissions: readonly HomeworkSubmission[],
): Map<string, HomeworkSubmission> {
    const submissionMap = new Map<string, HomeworkSubmission>();
    submissions.forEach((submission) => {
        if (!submissionMap.has(submission.studentId)) {
            submissionMap.set(submission.studentId, submission);
        }
    });
    return submissionMap;
}

export function deriveAssignedStudents(
    homework: HomeworkAssignment | null,
    students: readonly RosterStudentSummary[],
    latestSubmissionByStudent: ReadonlyMap<string, HomeworkSubmission>,
): AssignedStudent[] {
    if (!homework) return [];

    if (homework.target?.type === 'class') {
        if (students.length > 0) {
            const assigned = students.map((student) => ({
                studentId: student.uid,
                studentName: student.name,
                studentEmail: student.email,
            }));
            const knownIds = new Set(assigned.map((student) => student.studentId));
            for (const submission of latestSubmissionByStudent.values()) {
                if (!knownIds.has(submission.studentId)) {
                    assigned.push({
                        studentId: submission.studentId,
                        studentName: submission.studentName || submission.studentId,
                        studentEmail: undefined,
                    });
                    knownIds.add(submission.studentId);
                }
            }
            return assigned;
        }
        return Array.from(latestSubmissionByStudent.values()).map((submission) => ({
            studentId: submission.studentId,
            studentName: submission.studentName || submission.studentId,
        }));
    }

    if (homework.target?.type === 'students') {
        const target = homework.target;
        return (target.studentIds ?? []).map((studentId, index) => ({
            studentId,
            studentName:
                target.studentNames?.[index]
                || latestSubmissionByStudent.get(studentId)?.studentName
                || studentId,
        }));
    }

    if (homework.target?.type === 'group') {
        return (homework.target.studentIds ?? []).map((studentId) => ({
            studentId,
            studentName: latestSubmissionByStudent.get(studentId)?.studentName || studentId,
        }));
    }

    return Array.from(latestSubmissionByStudent.values()).map((submission) => ({
        studentId: submission.studentId,
        studentName: submission.studentName || submission.studentId,
    }));
}

export function deriveSubmissionRows(
    homework: HomeworkAssignment | null,
    assignedStudents: readonly AssignedStudent[],
    latestSubmissionByStudent: ReadonlyMap<string, HomeworkSubmission>,
): HomeworkSubmissionTableRow[] {
    if (!homework) return [];

    const statusOrder: Record<HomeworkSubmissionTableRow['status'], number> = {
        not_started: 0,
        in_progress: 1,
        submitted: 2,
        graded: 3,
    };

    return assignedStudents
        .map((student) => {
            const submission = latestSubmissionByStudent.get(student.studentId);
            const studentOverride = homework.studentOverrides?.[student.studentId];
            const status: HomeworkSubmissionStatus = submission?.status ?? 'not_started';
            const integrityData = normalizeHomeworkIntegrity(submission?.integrity) ?? undefined;

            return {
                studentId: student.studentId,
                studentName: student.studentName,
                studentEmail: student.studentEmail,
                status,
                score: typeof submission?.percentage === 'number'
                    ? Math.round(submission.percentage)
                    : null,
                attemptNumber: submission?.attemptNumber ?? 0,
                maxAttempts: homework.config?.maxAttempts ?? null,
                timeSpent: submission?.timeSpent,
                submittedAt: submission?.submittedAt,
                isLate: Boolean(submission?.isLate),
                resultId: submission?.resultId,
                isExempted: Boolean(studentOverride?.exempted),
                reminderCount: studentOverride?.reminderCount ?? 0,
                lastRemindedAt: studentOverride?.lastRemindedAt ?? null,
                extendedDueDate: studentOverride?.dueDate ?? null,
                note: studentOverride?.notes ?? '',
                integrityData,
            };
        })
        .sort((left, right) => {
            const leftOrder = statusOrder[left.status] ?? 0;
            const rightOrder = statusOrder[right.status] ?? 0;
            const statusDelta = leftOrder - rightOrder;
            if (statusDelta !== 0) return statusDelta;
            return left.studentName.localeCompare(right.studentName, 'vi', { sensitivity: 'base' });
        });
}

export function deriveHomeworkSummary(
    homework: HomeworkAssignment | null,
    rows: readonly HomeworkSubmissionTableRow[],
    latestSubmissionByStudent?: ReadonlyMap<string, HomeworkSubmission>,
    options?: { readonly rosterUnavailable?: boolean },
): HomeworkDetailSummary {
    const eligibleRows = rows.filter((row) => !row.isExempted);
    const submittedRows = eligibleRows.filter((row) => row.status === 'submitted' || row.status === 'graded');
    const scoredRows = eligibleRows.filter((row) => row.score !== null);
    const inProgressCount = eligibleRows.filter((row) => row.status === 'in_progress').length;
    const notStartedCount = eligibleRows.filter((row) => row.status === 'not_started').length;
    const exemptedCount = rows.filter((row) => row.isExempted).length;
    const authoritativeStatsTotal = Math.max(0, (homework?.stats?.totalAssigned ?? 0) - exemptedCount);
    const totalAssigned = options?.rosterUnavailable
        ? Math.max(eligibleRows.length, authoritativeStatsTotal)
        : (eligibleRows.length || authoritativeStatsTotal);
    const boundedSubmittedCount = Math.min(submittedRows.length, totalAssigned);
    const onTimeCount = submittedRows.filter((row) => !row.isLate).length;
    const lateCount = submittedRows.filter((row) => row.isLate).length;
    const completionRate = totalAssigned > 0
        ? Math.round((boundedSubmittedCount / totalAssigned) * 100)
        : 0;
    const averageScore = scoredRows.length > 0
        ? Math.round(scoredRows.reduce((sum, row) => sum + (row.score ?? 0), 0) / scoredRows.length)
        : null;
    const scoreValues = scoredRows.map((row) => row.score as number);
    const manuallyGraded = homework?.materialSkill === 'writing' || homework?.materialType === 'thcs-test';
    const pendingReviewCount = rows.filter((row) => {
        if (row.isExempted || !manuallyGraded) return false;
        const submission = latestSubmissionByStudent?.get(row.studentId);
        return row.status === 'submitted'
            || String(submission?.thcsData?.gradingStatus ?? '') === 'pending-review';
    }).length;
    const needsAttentionCount = rows.filter((row) => {
        if (row.isExempted) return false;
        if (homework?.status === 'past_due') {
            return row.status === 'not_started' || row.status === 'in_progress';
        }
        return row.status === 'not_started';
    }).length;

    return {
        totalAssigned,
        submittedCount: boundedSubmittedCount,
        inProgressCount,
        notStartedCount,
        exemptedCount,
        completionRate,
        averageScore,
        highestScore: scoreValues.length > 0 ? Math.max(...scoreValues) : null,
        lowestScore: scoreValues.length > 0 ? Math.min(...scoreValues) : null,
        pendingReviewCount,
        onTimeCount,
        lateCount,
        needsAttentionCount,
    };
}

export function deriveHomeworkAlerts(
    homework: HomeworkAssignment | null,
    rosterError: string | null,
    summary: HomeworkDetailSummary,
): HomeworkAlertItem[] {
    if (!homework) return [];
    const nextAlerts: HomeworkAlertItem[] = [];
    const now = Date.now();
    const availableFrom = homework.scheduling?.availableFrom;
    const dueDate = homework.scheduling?.dueDate;

    if (homework.status === 'scheduled' && availableFrom && availableFrom > now && availableFrom - now <= DAY_IN_MS) {
        nextAlerts.push({
            id: 'goes-live',
            tone: 'info',
            title: 'Goes live soon',
            message: `This homework becomes available in ${formatRelativeTime(availableFrom)}.`,
        });
    }
    if (homework.status === 'active' && typeof dueDate === 'number' && dueDate > now && dueDate - now <= DAY_IN_MS) {
        nextAlerts.push({
            id: 'deadline',
            tone: 'warning',
            title: 'Deadline approaching',
            message: `The due date is in ${formatRelativeTime(dueDate)}. ${summary.notStartedCount} students have not started yet.`,
        });
    }
    if (homework.status === 'past_due') {
        nextAlerts.push({
            id: 'past-due',
            tone: 'danger',
            title: 'Homework is past due',
            message: `${summary.notStartedCount + summary.inProgressCount} students still need follow-up after the deadline.`,
        });
    }
    if (summary.submittedCount === summary.totalAssigned && summary.totalAssigned > 0) {
        nextAlerts.push({
            id: 'complete',
            tone: 'success',
            title: 'All assigned students have submitted',
            message: 'You can review late submissions, averages, and individual results from the table below.',
        });
    }
    if (homework.target?.type === 'class' && rosterError) {
        nextAlerts.push({
            id: 'roster-error',
            tone: 'warning',
            title: 'Class roster unavailable',
            message: 'Could not load the class roster. Submission rows still show submitted students, but not-started students may be missing.',
        });
    }
    return nextAlerts;
}
