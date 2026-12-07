import { selectRetryTargets } from '../../src/services/externalNotifications/outcomes';
import { completeDeliveryRun, countPriorAttempts, processDeliveryTargets, readRunOutcomes } from './deliveryRuns';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import { isTeacherOrAdmin } from './serviceHelpers';
import { assertHomeworkAudienceAuthorized, assertHomeworkOwner, type ServiceDependencies } from './servicePlans';
import type { DispatchServiceResult } from './serviceTypes';
import type { AuthenticatedCaller } from './storeTypes';

export async function retryRun(
    deps: ServiceDependencies,
    caller: AuthenticatedCaller,
    input: { homeworkId: string; runId: string },
): Promise<DispatchServiceResult> {
    const { store, nowFn } = deps;
    const homeworkId = assertSafeId(input.homeworkId, 'homeworkId');
    const runId = assertSafeId(input.runId, 'runId');
    if (!isTeacherOrAdmin(caller)) assertHomeworkOwner(caller);
    const homework = await store.readHomework(homeworkId);
    const teacherId = assertHomeworkOwner(caller, homework?.ownerTeacherId);
    if (await store.isRestoreInProgress()) {
        throw new ServiceHttpError(409, 'RESTORE_IN_PROGRESS', 'Retry is blocked during database restore.');
    }

    const run = await store.getDeliveryRun(homeworkId, runId);
    if (!run) throw new ServiceHttpError(404, 'RUN_NOT_FOUND', `Delivery run ${runId} not found.`);
    const outcomes = await readRunOutcomes(deps, run);
    const targets = selectRetryTargets(outcomes).map(target => ({
        destinationKey: target.destinationKey,
        studentId: target.studentId,
        attemptNumber: countPriorAttempts(outcomes, target.destinationKey) + 1,
    }));
    if (targets.length > 0) {
        const pendingStudentIds = targets.flatMap(target => target.studentId ? [target.studentId] : []);
        await assertHomeworkAudienceAuthorized(store, caller, homework, run.plan.audience, pendingStudentIds);
    }
    const now = nowFn();
    const recordedAny = await processDeliveryTargets(deps, caller, run, targets, now);
    return completeDeliveryRun(deps, { ...run, teacherId, outcomes }, recordedAny, now);
}
