import { evaluateDeadlineReminder } from '../../src/services/externalNotifications/policy';
import type { ReminderIndividualAction } from '../../src/services/externalNotifications/types';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import { isTeacherOrAdmin, loadAuthoritativeGroupConnection, loadAuthoritativeStudentProfiles } from './serviceHelpers';
import {
    assertHomeworkAudienceAuthorized,
    assertHomeworkOwner,
    resolvePlanServerSide,
    type ServiceDependencies,
} from './servicePlans';
import type { EvaluateRemindersServiceInput } from './serviceTypes';
import type { AuthenticatedCaller } from './storeTypes';

function studentActionPreview(action: ReminderIndividualAction) {
    return {
        studentId: action.studentId,
        action: action.action,
        effectiveDueAt: action.effectiveDueAt,
        scheduledReminderAt: action.scheduledReminderAt,
        reason: action.reason,
    };
}

export async function evaluateReminders(deps: ServiceDependencies, caller: AuthenticatedCaller, input: EvaluateRemindersServiceInput) {
    const { store, nowFn } = deps;
    const homeworkId = assertSafeId(input.homeworkId, 'homeworkId');
    if (!isTeacherOrAdmin(caller)) assertHomeworkOwner(caller);
    const homework = await store.readHomework(homeworkId);
    assertHomeworkOwner(caller, homework?.ownerTeacherId);
    const assignedAt = homework?.assignedAt ?? homework?.scheduledAvailableFrom;
    if (assignedAt === undefined) {
        throw new ServiceHttpError(409, 'HOMEWORK_TIMING_UNKNOWN', 'The committed homework assignment time is unavailable.');
    }

    if (!Array.isArray(input.students)) {
        throw new ServiceHttpError(400, 'INVALID_AUDIENCE', 'Reminder students must be an array.');
    }
    const students = input.students.map(student => ({ ...student, studentId: assertSafeId(student?.studentId, 'studentId') }));
    const now = nowFn();
    const plan = await resolvePlanServerSide(store, caller, {
        ...input, scheduledAvailableFrom: homework?.scheduledAvailableFrom,
    }, now, assignedAt);
    await assertHomeworkAudienceAuthorized(store, caller, homework, plan.audience, students.map(student => student.studentId));
    const [connection, profiles] = await Promise.all([
        loadAuthoritativeGroupConnection(store, plan.audience),
        loadAuthoritativeStudentProfiles(store, students.map(student => student.studentId)),
    ]);
    const profilesById = new Map(profiles.map(profile => [profile.studentId, profile]));
    const evaluation = evaluateDeadlineReminder({
        plan,
        homeworkLifecycle: input.homeworkLifecycle,
        students: students.map(student => ({ ...student, profile: profilesById.get(student.studentId) ?? { studentId: student.studentId } })),
        groupConnection: connection ?? undefined,
        now,
        reminderWindowMs: input.reminderWindowMs,
    });
    return { plan, evaluation: { ...evaluation, individualActions: evaluation.individualActions.map(studentActionPreview) } };
}
