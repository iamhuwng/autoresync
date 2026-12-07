import { evaluateReadiness } from '../../src/services/externalNotifications/policy';
import type { ReadinessWarning } from '../../src/services/externalNotifications/types';
import {
    getPlannedStudentIds,
    loadAuthoritativeGroupConnection,
    loadAuthoritativeStudentProfiles,
} from './serviceHelpers';
import { assertTeacherAuthorityOverStudents, resolvePlanServerSide, type ServiceDependencies } from './servicePlans';
import type { CheckReadinessServiceInput } from './serviceTypes';
import type { AuthenticatedCaller } from './storeTypes';

export async function checkReadiness(deps: ServiceDependencies, caller: AuthenticatedCaller, input: CheckReadinessServiceInput) {
    const { store, zaloAdapter, emailAdapter, nowFn } = deps;
    const now = nowFn();
    const plan = await resolvePlanServerSide(store, caller, input, now);
    const plannedStudentIds = getPlannedStudentIds(plan.audience);

    if (plan.audience.kind !== 'class' && plannedStudentIds.length > 0) {
        await assertTeacherAuthorityOverStudents(store, caller, caller.uid, plannedStudentIds);
    }

    const emailFallbackConfigured = emailAdapter.isConfigured ? emailAdapter.isConfigured() : true;
    const automatedRemindersConfigured = deps.automatedRemindersConfigured !== false;
    const effectivePlan = emailFallbackConfigured
        ? plan
        : { ...plan, emailFallbackEnabled: false };

    const usesGroup = effectivePlan.effectiveDeliveryMode === 'group' || effectivePlan.effectiveDeliveryMode === 'both';
    const usesPrivate = effectivePlan.effectiveDeliveryMode === 'individual' || effectivePlan.effectiveDeliveryMode === 'both';
    const [group, students] = await Promise.all([
        usesGroup ? loadAuthoritativeGroupConnection(store, effectivePlan.audience) : null,
        usesPrivate
            ? loadAuthoritativeStudentProfiles(store, plannedStudentIds, {
                includeUserInfo: emailFallbackConfigured && effectivePlan.emailFallbackEnabled,
            })
            : [],
    ]);
    const zaloConfigured = zaloAdapter.isConfigured();
    const deniedGroup = group?.destinationId && !zaloAdapter.isDestinationAllowed('zalo-group', group.destinationId);
    const deniedStudents: string[] = [];
    const profiles = students.map(student => {
        const chat = student.privateConnection?.destinationId;
        const denied = chat && !zaloAdapter.isDestinationAllowed('zalo-user', chat);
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
    if ((usesGroup || usesPrivate) && !zaloConfigured) warnings.push({
        code: 'zalo_unconfigured', severity: 'warning', message: 'The Zalo Bot token is not configured.',
    });
    if (deniedGroup) warnings.push({
        code: 'pilot_destination_denied', severity: 'warning', message: 'The linked Zalo group is blocked by the pilot allowlist.',
    });
    if (deniedStudents.length) warnings.push({
        code: 'pilot_destination_denied', severity: 'warning',
        message: 'Some linked student Zalo destinations are blocked by the pilot allowlist.', studentIds: deniedStudents,
    });
    return {
        plan: effectivePlan,
        zaloConfigured,
        emailFallbackConfigured,
        automatedRemindersConfigured,
        readiness: warnings.length
            ? { ...readiness, ready: false, compactSummary: warnings[0].message, warnings: [...warnings, ...readiness.warnings] }
            : readiness,
    };
}
