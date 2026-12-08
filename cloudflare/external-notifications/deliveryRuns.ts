import { buildGroupDestinationKey, buildStudentDestinationKey, buildTeacherFailureAlert } from '../../src/services/externalNotifications/outcomes';
import type { DeliveryOutcomeRecord, StudentRecipientProfile } from '../../src/services/externalNotifications/types';
import { executeGroupDeliveryTarget, executeStudentDeliveryTarget } from './deliveryTargets';
import { mergeDeliveryOutcomes, summarizePilotOutcomes } from './runHistory';
import {
    getAudienceEntityRef,
    getPlannedStudentIds,
    isSavedGroupMembershipStale,
    loadAuthoritativeGroupConnection,
    loadAuthoritativeStudentProfiles,
    sanitizeDeliveryOutcome,
} from './serviceHelpers';
import type { ServiceDependencies } from './servicePlans';
import type { AuthenticatedCaller, StoredDeliveryRun, StoredGroupConnection } from './storeTypes';
import type { ZaloDeliveryAdapter } from './zaloAdapter';

export function groupTargetKey(run: StoredDeliveryRun): string {
    const ref = getAudienceEntityRef(run.plan.audience);
    return buildGroupDestinationKey(ref ? `${ref.entityKind}_${ref.entityId}` : 'missing');
}

export function countPriorAttempts(outcomes: readonly DeliveryOutcomeRecord[], destinationKey: string): number {
    const matching = outcomes.filter(record => record.destinationKey === destinationKey);
    return matching.reduce((count, outcome) => Math.max(count, outcome.attemptNumber ?? 0), matching.length);
}

export interface DeliveryTarget {
    readonly destinationKey: string;
    readonly studentId?: string;
    readonly attemptNumber: number;
}

export interface ProcessDeliveryTargetsOptions {
    readonly authorizedGroupConnection?: StoredGroupConnection | null;
    readonly teacherBotConnectionId?: string | null;
    readonly zaloAdapter: ZaloDeliveryAdapter | null;
    readonly enforcePinnedRevisions?: boolean;
}

export function assignmentTargets(run: StoredDeliveryRun, outcomes: readonly DeliveryOutcomeRecord[]) {
    const targets: DeliveryTarget[] = [];
    if (run.renderedGroupMessage) targets.push({ destinationKey: groupTargetKey(run), attemptNumber: 1 });
    if (run.renderedIndividualMessage) {
        for (const studentId of getPlannedStudentIds(run.plan.audience)) {
            targets.push({ destinationKey: buildStudentDestinationKey(studentId), studentId, attemptNumber: 1 });
        }
    }
    const recorded = new Set(outcomes.map(outcome => outcome.destinationKey));
    return targets.filter(target => !recorded.has(target.destinationKey));
}

function deliverTarget(
    deps: ServiceDependencies,
    zaloAdapter: ZaloDeliveryAdapter | null,
    run: StoredDeliveryRun,
    target: DeliveryTarget,
    student: StudentRecipientProfile | undefined,
    groupConnection: StoredGroupConnection | null,
    now: number,
    enforcePinnedRevisions: boolean,
): Promise<DeliveryOutcomeRecord> {
    const common = { plan: run.plan, zaloAdapter, destinationKey: target.destinationKey, now };
    if (target.studentId) {
        const pinnedRev = run.pinnedStudentRevisions?.[target.studentId];
        let effectiveStudent = student ?? { studentId: target.studentId };
        if (enforcePinnedRevisions && pinnedRev !== undefined) {
            const currentRev = effectiveStudent.privateConnection?.destinationRevision ?? 0;
            if (pinnedRev === 0 && currentRev !== 0) {
                // Run was created before student linked Zalo; do not retarget to the newly linked DM (email fallback may still retry).
                effectiveStudent = { ...effectiveStudent, privateConnection: undefined };
            } else if (pinnedRev > 0 && currentRev !== pinnedRev) {
                return Promise.resolve({
                    destinationKey: target.destinationKey,
                    destinationKind: 'zalo_private',
                    studentId: target.studentId,
                    status: 'unavailable',
                    reason: 'Student Zalo chat was relinked since this delivery run was created; retry refused to avoid retargeting a different chat.',
                    attemptedAt: now,
                });
            }
        }
        return executeStudentDeliveryTarget({
            ...common,
            emailAdapter: deps.emailAdapter,
            student: effectiveStudent,
            homeworkId: run.homeworkId,
            homeworkTitle: run.homeworkTitle,
            runId: run.runId,
            message: run.renderedIndividualMessagesByStudent?.[target.studentId] ?? run.renderedIndividualMessage ?? '',
            textStyles: run.renderedIndividualStyles,
        });
    }
    if (enforcePinnedRevisions && run.pinnedGroupRevision !== undefined) {
        const currentRev = groupConnection?.destinationRevision ?? 0;
        if (currentRev !== run.pinnedGroupRevision) {
            return Promise.resolve({
                destinationKey: target.destinationKey,
                destinationKind: 'zalo_group',
                status: 'unavailable',
                reason: 'Zalo group was relinked since this delivery run was created; retry refused to avoid retargeting a different chat.',
                attemptedAt: now,
            });
        }
    }
    return executeGroupDeliveryTarget({
        ...common,
        groupConnection,
        message: run.renderedGroupMessage ?? '',
        textStyles: run.renderedGroupStyles,
    });
}

export async function processDeliveryTargets(
    deps: ServiceDependencies,
    caller: AuthenticatedCaller,
    run: StoredDeliveryRun,
    targets: readonly DeliveryTarget[],
    now: number,
    options: ProcessDeliveryTargetsOptions,
) {
    const { store } = deps;
    const { homeworkId, runId } = run;
    if (!targets.length) return false;
    const botConnId = options.teacherBotConnectionId ?? run.teacherBotConnectionId ?? null;
    const studentIds = targets.flatMap(target => target.studentId ? [target.studentId] : []);
    const needsGroupTarget = targets.some(target => !target.studentId);
    const emailFallbackConfigured = deps.emailAdapter.isConfigured ? deps.emailAdapter.isConfigured() : true;
    const usePreverifiedGroup = 'authorizedGroupConnection' in options && options.authorizedGroupConnection !== undefined;
    const [rawGroupConnection, currentSavedGroupMembers, profiles] = await Promise.all([
        needsGroupTarget && !usePreverifiedGroup ? loadAuthoritativeGroupConnection(store, botConnId, run.plan.audience) : null,
        needsGroupTarget && !usePreverifiedGroup && run.plan.audience.kind === 'saved_group'
            ? store.readSavedGroupStudentIds(run.plan.audience.groupId)
            : null,
        loadAuthoritativeStudentProfiles(store, botConnId, studentIds, {
            includeUserInfo: emailFallbackConfigured && run.plan.emailFallbackEnabled,
        }),
    ]);
    const groupConnection = usePreverifiedGroup
        ? (options.authorizedGroupConnection ?? null)
        : rawGroupConnection &&
          run.plan.audience.kind === 'saved_group' &&
          (currentSavedGroupMembers === null || isSavedGroupMembershipStale(rawGroupConnection, currentSavedGroupMembers))
            ? null
            : rawGroupConnection;
    const profilesById = new Map(profiles.map(profile => [profile.studentId, profile]));
    let recordedAny = false;
    for (const target of targets) {
        const { destinationKey, studentId, attemptNumber } = target;
        const claimKey = `attempt:${homeworkId}:${runId}:${destinationKey}:${attemptNumber}`;
        if (!await store.claimDeliverySlot(claimKey, {
            claimKey, runId, destinationKey, claimedBy: caller.uid, claimedAt: now,
        })) continue;
        const rawResult = await deliverTarget(
            deps,
            options.zaloAdapter,
            run,
            target,
            studentId ? profilesById.get(studentId) : undefined,
            groupConnection,
            now,
            options.enforcePinnedRevisions === true,
        );
        const result = sanitizeDeliveryOutcome(rawResult);
        await store.appendDeliveryOutcome(homeworkId, runId, `${destinationKey}:${attemptNumber}`, { ...result, attemptNumber });
        recordedAny = true;
    }
    return recordedAny;
}

export async function readRunOutcomes(deps: ServiceDependencies, run: StoredDeliveryRun) {
    const merged = mergeDeliveryOutcomes(run.outcomes, await deps.store.listDeliveryOutcomes(run.homeworkId, run.runId));
    return merged.map(sanitizeDeliveryOutcome);
}

export async function completeDeliveryRun(deps: ServiceDependencies, run: StoredDeliveryRun, recordedAny: boolean, now: number) {
    const outcomes = await readRunOutcomes(deps, run);
    const refreshed = { ...run, outcomes, summary: summarizePilotOutcomes(outcomes), updatedAt: now };
    // A replay that loses all claims can read history but has nothing to commit.
    const saved = recordedAny ? await deps.store.saveDeliveryRun(refreshed) : refreshed;
    const alert = recordedAny ? buildTeacherFailureAlert(saved) : null;
    const claimed = alert && await deps.store.claimAlertDedupe(alert.dedupeKey, {
        dedupeKey: alert.dedupeKey,
        kind: 'teacher_failure_alert',
        teacherId: saved.teacherId,
        alert,
        createdAt: now,
    });
    return { runId: saved.runId, outcomes: saved.outcomes, summary: saved.summary, teacherFailureAlert: claimed ? alert : null };
}
