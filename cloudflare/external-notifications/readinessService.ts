import { evaluateReadiness } from '../../src/services/externalNotifications/policy';
import type { ReadinessWarning } from '../../src/services/externalNotifications/types';
import { assertEntityAccess } from './connectionService';
import {
    getAudienceEntityRef,
    getPlannedStudentIds,
    loadAuthoritativeGroupConnection,
    loadAuthoritativeStudentProfiles,
} from './serviceHelpers';
import { assertTeacherAuthorityOverStudents, resolvePlanServerSide, type ServiceDependencies } from './servicePlans';
import type { CheckReadinessServiceInput } from './serviceTypes';
import type { AuthenticatedCaller } from './storeTypes';

function sanitizeWarning(warning: ReadinessWarning): ReadinessWarning {
    if (!('destinationId' in warning) || warning.destinationId === undefined) return warning;
    const { destinationId: _stripped, ...rest } = warning;
    return rest;
}

export async function checkReadiness(
    deps: ServiceDependencies,
    caller: AuthenticatedCaller,
    input: CheckReadinessServiceInput,
) {
    const { store, teacherBotService, isDestinationAllowed, emailAdapter, nowFn } = deps;
    const now = nowFn();

    // Resolve the authoritative teacher owner for BYO bot lookup before evaluating saved-group staleness.
    let ownerTeacherId = caller.uid;
    if (input.audience?.kind === 'class' || input.audience?.kind === 'saved_group') {
        const ref = getAudienceEntityRef(input.audience);
        if (ref) {
            ownerTeacherId = await assertEntityAccess(store, caller, ref.entityKind, ref.entityId);
        }
    }
    const activeBot = await teacherBotService.getActiveTeacherBotMetadata(ownerTeacherId);
    const botConnId = activeBot?.connectionId ?? null;

    const plan = await resolvePlanServerSide(store, caller, input, now, undefined, botConnId);
    const plannedStudentIds = getPlannedStudentIds(plan.audience);

    if (plan.audience.kind !== 'class' && plannedStudentIds.length > 0) {
        await assertTeacherAuthorityOverStudents(store, caller, ownerTeacherId, plannedStudentIds);
    }

    const emailFallbackConfigured = emailAdapter.isConfigured ? emailAdapter.isConfigured() : true;
    const automatedRemindersConfigured = deps.automatedRemindersConfigured !== false;
    const effectivePlan = emailFallbackConfigured
        ? plan
        : { ...plan, emailFallbackEnabled: false };

    const usesGroup = effectivePlan.effectiveDeliveryMode === 'group' || effectivePlan.effectiveDeliveryMode === 'both';
    const usesPrivate = effectivePlan.effectiveDeliveryMode === 'individual' || effectivePlan.effectiveDeliveryMode === 'both';
    const [group, students] = await Promise.all([
        usesGroup ? loadAuthoritativeGroupConnection(store, botConnId, effectivePlan.audience) : null,
        usesPrivate
            ? loadAuthoritativeStudentProfiles(store, botConnId, plannedStudentIds, {
                includeUserInfo: emailFallbackConfigured && effectivePlan.emailFallbackEnabled,
            })
            : [],
    ]);
    const zaloConfigured = Boolean(activeBot && activeBot.health !== 'invalid_token');
    const deniedGroup = Boolean(
        zaloConfigured && group?.destinationId && !isDestinationAllowed('zalo-group', group.destinationId),
    );
    const deniedStudents: string[] = [];
    const profiles = students.map(student => {
        const chat = student.privateConnection?.destinationId;
        const denied = Boolean(zaloConfigured && chat && !isDestinationAllowed('zalo-user', chat));
        if (denied) deniedStudents.push(student.studentId);
        const cleaned = emailFallbackConfigured ? student : { ...student, verifiedEmail: undefined };
        return denied || !zaloConfigured ? { ...cleaned, privateConnection: undefined } : cleaned;
    });
    const readiness = evaluateReadiness({
        plan: effectivePlan,
        groupConnection: zaloConfigured && !deniedGroup ? group ?? undefined : undefined,
        students: profiles,
        now,
    });

    const warnings: ReadinessWarning[] = [];
    if ((usesGroup || usesPrivate) && !zaloConfigured) {
        warnings.push({
            code: 'teacher_bot_required',
            severity: 'warning',
            message: activeBot
                ? 'Update your Zalo Bot token in settings before sending Zalo notifications.'
                : 'Connect your Zalo Bot in settings before sending Zalo notifications.',
        });
    }
    if (deniedGroup) {
        warnings.push({
            code: 'pilot_destination_denied',
            severity: 'warning',
            message: 'The linked Zalo group is blocked by the pilot allowlist.',
        });
    }
    if (deniedStudents.length) {
        warnings.push({
            code: 'pilot_destination_denied',
            severity: 'warning',
            message: 'Some linked student Zalo destinations are blocked by the pilot allowlist.',
            studentIds: deniedStudents,
        });
    }

    const combinedWarnings = [...warnings, ...readiness.warnings].map(sanitizeWarning);
    return {
        plan: effectivePlan,
        zaloConfigured,
        teacherBotConnected: Boolean(activeBot),
        ...(activeBot ? { teacherBotConnectionId: activeBot.connectionId } : {}),
        emailFallbackConfigured,
        automatedRemindersConfigured,
        readiness: warnings.length
            ? {
                  ...readiness,
                  ready: false,
                  compactSummary: warnings[0].message,
                  warnings: combinedWarnings,
              }
            : {
                  ...readiness,
                  warnings: combinedWarnings,
              },
    };
}
