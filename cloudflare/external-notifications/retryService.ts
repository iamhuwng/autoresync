import { selectRetryTargets } from '../../src/services/externalNotifications/outcomes';
import { completeDeliveryRun, countPriorAttempts, processDeliveryTargets, readRunOutcomes } from './deliveryRuns';
import { refreshRunForCommittedDeadline } from './dispatchService';
import { assertSafeId, ServiceHttpError } from './serviceErrors';
import { isTeacherOrAdmin } from './serviceHelpers';
import {
    assertCommittedTimingReady,
    assertHomeworkAudienceAuthorized,
    assertHomeworkOwner,
    type ServiceDependencies,
} from './servicePlans';
import type { DispatchServiceResult } from './serviceTypes';
import type { AuthenticatedCaller, StoredGroupConnection } from './storeTypes';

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

    const loadedRun = await store.getDeliveryRun(homeworkId, runId);
    if (!loadedRun) throw new ServiceHttpError(404, 'RUN_NOT_FOUND', `Delivery run ${runId} not found.`);
    const outcomes = await readRunOutcomes(deps, loadedRun);
    const targets = selectRetryTargets(outcomes).map(target => ({
        destinationKey: target.destinationKey,
        studentId: target.studentId,
        attemptNumber: countPriorAttempts(outcomes, target.destinationKey) + 1,
    }));
    const run = targets.length > 0
        ? refreshRunForCommittedDeadline(loadedRun, homework, deps.appOrigin)
        : loadedRun;
    const now = nowFn();
    // Honor the bot connection pinned at run creation; never silently adopt a bot connected later.
    const botConnId = loadedRun.teacherBotConnectionId ?? null;
    const activeBot = botConnId
        ? await deps.teacherBotService.getActiveTeacherBotAdapter(teacherId, botConnId)
        : null;

    let authResult: { readonly authorizedGroupConnection?: StoredGroupConnection | null } | undefined;
    if (targets.length > 0) {
        assertCommittedTimingReady(
            homework,
            run.plan.eventKind,
            now,
            run.plan.scheduledAvailableFrom,
        );
        const pendingStudentIds = targets.flatMap(target => target.studentId ? [target.studentId] : []);
        const requireGroupSendAuthority = targets.some(target => !target.studentId);
        authResult = await assertHomeworkAudienceAuthorized(
            store,
            caller,
            homework,
            run.plan.audience,
            pendingStudentIds,
            { requireGroupSendAuthority, teacherBotConnectionId: botConnId },
        );
    }
    const recordedAny = await processDeliveryTargets(deps, caller, run, targets, now, {
        ...authResult,
        teacherBotConnectionId: botConnId,
        zaloAdapter: activeBot?.adapter ?? null,
        enforcePinnedRevisions: true,
    });
    return completeDeliveryRun(deps, { ...run, teacherId, outcomes }, recordedAny, now);
}
