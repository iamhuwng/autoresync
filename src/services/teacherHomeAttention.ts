import type { RouteName, RouteParams } from '../constants/routes';
import type { TeacherClassWithMembers } from './classManager';
import type { WritingSubmission } from '../types/ielts-writing.types';
import type { HomeworkAssignment } from '../types/homework.types';

export interface HomeAttentionItem {
    id: string;
    title: string;
    context: string;
    route: RouteName;
    params?: RouteParams;
    action: string;
    tone: 'red' | 'warm' | 'sage';
}

export function buildHomeAttentionItems(
    writing: WritingSubmission[], homework: HomeworkAssignment[], classes: TeacherClassWithMembers[], now: number,
): HomeAttentionItem[] {
    const items: HomeAttentionItem[] = [];
    const pending = writing.filter(row => row.markingStatus === 'pending-review').sort((a, b) => a.submittedAt - b.submittedAt);
    if (pending.length) {
        const first = pending[0];
        const className = first.context.className || classes.find(row => row.id === first.context.classId)?.name;
        items.push({ id: 'writing', title: `${pending.length} Writing ${pending.length === 1 ? 'submission' : 'submissions'}`,
            context: [first.testMeta.testTitle, className, pending.length > 1 ? `+${pending.length - 1} more` : first.studentName].filter(Boolean).join(' · '),
            route: 'TEACHER_GRADING', action: 'Grade', tone: 'red' });
    }
    // Saved progress selects overdue assignments worth inspecting, not an exact
    // count of missing students. The detail page owns roster/attempt/override truth.
    const overdue = homework.filter(row => !row.archived && (row.status === 'active' || row.status === 'past_due') &&
        Number.isFinite(row.stats?.totalAssigned) && row.stats.totalAssigned > 0 &&
        Number.isFinite(row.stats?.submitted) && row.stats.submitted >= 0 && row.stats.submitted < row.stats.totalAssigned &&
        Number.isFinite(row.scheduling?.dueDate) && row.scheduling.dueDate < now)
        .sort((a, b) => b.scheduling.dueDate - a.scheduling.dueDate);
    if (overdue.length) {
        const first = overdue[0];
        items.push({ id: 'homework', title: `${overdue.length} ${overdue.length === 1 ? 'assignment' : 'assignments'} to inspect`,
            context: `${first.title || first.materialTitle} · Due ${new Date(first.scheduling.dueDate).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}`,
            route: 'TEACHER_HOMEWORK_DETAIL', params: { homeworkId: first.id }, action: 'Inspect', tone: 'warm' });
    }
    const requests = classes.filter(row => row.status === 'active' && row.pendingRequestCount > 0)
        .sort((a, b) => b.pendingRequestCount - a.pendingRequestCount);
    const requestCount = requests.reduce((sum, row) => sum + row.pendingRequestCount, 0);
    if (requestCount) items.push({ id: 'requests', title: `${requestCount} class join ${requestCount === 1 ? 'request' : 'requests'}`,
        context: [requests[0].name, requests.length > 1 ? `+${requests.length - 1} more classes` : ''].filter(Boolean).join(' · '),
        route: 'TEACHER_CLASS_DETAIL', params: { classId: requests[0].id }, action: 'Review', tone: 'sage' });
    return items;
}
